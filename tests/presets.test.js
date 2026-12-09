'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

// Load the real preset lists. Anything that touches the DOM at load time gets a stub that accepts every call.
const stub = new Proxy(function () {}, { get: (_, key) => key === Symbol.toPrimitive ? () => 0 : stub, apply: () => stub, construct: () => stub });
const context = vm.createContext({ document: stub, window: stub, navigator: stub, CSS: stub, console });
for (const name of ['text-animations.js', 'text-atmosphere.js', 'effects.js', 'preset-lists.js', 'preset-names.js', 'preset-controls.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8'), context, { filename: name });
}
const get = expression => JSON.parse(JSON.stringify(vm.runInContext(expression, context)));
const catalog = get('presetCatalog()');
const legacy = get('LEGACY_PRESET_NAMES');
const target = value => typeof value === 'string' ? value : value.name;

test('every preset name is used by one preset only', () => {
  const owners = new Map();
  for (const [family, names] of Object.entries(catalog.families)) {
    assert.equal(new Set(names).size, names.length, family + ' lists a name twice');
    for (const name of names) owners.set(name, [...(owners.get(name) ?? []), family]);
  }
  const clashes = [...owners].filter(([, families]) => families.length > 1);
  assert.deepEqual(clashes, []);
});

test('the Video effects neon outline shows as Neon Outline and the body one has its own name', () => {
  assert.equal(get('effectPresetLabel(videoNeonOutline)'), 'Neon Outline');
  assert.ok(catalog.families['Body effects'].includes('Body Neon Outline'));
  assert.ok(!catalog.families['Body effects'].includes('Neon Outline'));
});

test('every legacy name points at a preset that exists in the same slot', () => {
  for (const [kind, table] of Object.entries(legacy)) {
    assert.ok(catalog.slots[kind], 'unknown slot ' + kind);
    for (const [old, value] of Object.entries(table)) {
      assert.ok(catalog.slots[kind].includes(target(value)), kind + ': ' + old + ' -> ' + target(value) + ' does not exist');
    }
  }
});

test('a legacy name is never also a current preset of its slot (it would be renamed away)', () => {
  for (const [kind, table] of Object.entries(legacy)) {
    for (const old of Object.keys(table)) {
      assert.ok(!catalog.slots[kind].includes(old), kind + ': ' + old + ' is still a preset');
    }
  }
});

test('the merged presets and their old names', () => {
  const names = [].concat(...Object.values(catalog.slots));
  for (const gone of ['Vibration Flash', 'Film Scratch', 'Afterimage', 'Big Eyes', 'Black flash', 'White flash', 'Digital Artifacts',
    'Oblique Blur', 'Split Clone', 'Mini-Zoom + Fade', 'Fade Character']) {
    assert.ok(!names.includes(gone), gone + ' should be gone');
  }
  assert.equal(target(legacy.effect['Vibration Flash']), 'Flash Vibration');
  assert.equal(target(legacy.effect['Digital Artifacts']), 'Data Moshing');
  assert.equal(target(legacy.textIn['Fade Character']), 'Letter by Letter');
  assert.deepEqual(legacy.effect['White flash'].options, { tone: 100 });
});

const migrate = clip => {
  context.clipUnderTest = clip;
  const changed = vm.runInContext('migrateClipPresets(clipUnderTest)', context);
  return { changed, clip: get('clipUnderTest') };
};

test('migrating a clip renames every slot and carries settings over', () => {
  const { changed, clip } = migrate({
    id: 'a', track: 'visual', effect: 'Black flash', entrance: 'Mini-Zoom + Fade', exit: 'Page Curl', combo: 'Flip',
    transition: { to: 'b', type: 'Zoom In', duration: 1 },
    presetOptions: { effect: { 'Black flash': { pulse: 80 } }, entrance: { 'Mini-Zoom + Fade': { zoom: 120 } } }
  });
  assert.equal(changed, true);
  assert.equal(clip.effect, 'Black and White Flash');
  assert.equal(clip.entrance, 'Mini Zoom');
  assert.equal(clip.exit, 'Curl Away');
  assert.equal(clip.combo, 'Flip Over');
  assert.equal(clip.transition.type, 'Zoom Through');
  assert.deepEqual(clip.presetOptions.effect, { 'Black and White Flash': { tone: 0, pulse: 80 } });
  assert.deepEqual(clip.presetOptions.entrance, { 'Mini Zoom': { fade: 100, zoom: 120 } });
});

test('migrating keeps names that did not change and is idempotent', () => {
  const { changed, clip } = migrate({ id: 'a', track: 'visual', effect: 'Strobe', entrance: 'Zoom In', transition: { to: 'b', type: 'Cross Dissolve', duration: 1 } });
  assert.equal(changed, false);
  assert.equal(clip.entrance, 'Zoom In');
  const first = migrate({ id: 'b', track: 'title', text: 'x', textIn: 'Slide Up', textOut: 'Glitch Out', textLoop: 'Ripple' });
  assert.deepEqual([first.clip.textIn, first.clip.textOut, first.clip.textLoop], ['Slide Text Up', 'Glitch Text Out', 'Letter Ripple']);
  assert.equal(migrate(first.clip).changed, false);
});

test('title clips use the text tables for the legacy entrance and exit fields', () => {
  const { clip } = migrate({ id: 'c', track: 'title', text: 'x', entrance: 'Bounce', fadeOut: 'Smoke',
    bodyEffectAdjustments: {} });
  assert.equal(clip.entrance, 'Bounce Text');
  assert.equal(clip.fadeOut, 'Smoke Text');
});

test('body effect adjustments follow a renamed body effect', () => {
  const { clip } = migrate({ id: 'd', track: 'effect', effect: 'Split Clone', bodyEffectAdjustments: { 'Split Clone': { size: 120 } } });
  assert.equal(clip.effect, 'Shadow Clone');
  assert.deepEqual(clip.bodyEffectAdjustments, { 'Shadow Clone': { size: 120 } });
});
