'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

// Load the real preset lists. Anything that touches the DOM at load time gets a stub that accepts every call.
const stub = new Proxy(function () {}, { get: (_, key) => key === Symbol.toPrimitive ? () => 0 : stub, apply: () => stub, construct: () => stub });
const context = vm.createContext({ document: stub, window: stub, navigator: stub, CSS: stub, console });
for (const name of ['text-animations.js', 'text-atmosphere.js', 'effects.js', 'preset-lists.js', 'preset-names.js', 'preset-controls.js', 'stickers.js', 'overlay-particles.js']) {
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
  assert.ok(catalog.families['Body effects'].includes('Body Outline'));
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

test('transitions keep the standard Wipe, Slide and Swipe names and the animations were renamed to avoid them', () => {
  for (const name of ['Wipe Left', 'Slide Up', 'Swipe Right']) assert.ok(catalog.slots.transition.includes(name));
  for (const name of ['Sweep Left', 'Glide Up', 'Streak Right']) assert.ok(!catalog.slots.transition.includes(name));
  assert.ok(catalog.slots.entrance.includes('Slide In Left') && catalog.slots.exit.includes('Wipe Out Left'));
  // Projects saved after the temporary Sweep/Glide/Streak rename and before it both end on the standard names.
  assert.equal(migrate({ id: 'a', track: 'visual', transition: { to: 'b', type: 'Sweep Left', duration: 1 } }).clip.transition.type, 'Wipe Left');
  assert.equal(migrate({ id: 'a', track: 'visual', transition: { to: 'b', type: 'Wipe Left', duration: 1 } }).changed, false);
  // 'Wipe Left' differs by slot: the old exit animation moves to Wipe Out Left.
  const exit = migrate({ id: 'a', track: 'visual', entrance: 'Slide Left', exit: 'Wipe Left', presetOptions: { exit: { 'Wipe Left': { pace: 5 } } } });
  assert.deepEqual([exit.clip.entrance, exit.clip.exit], ['Slide In Left', 'Wipe Out Left']);
  assert.deepEqual(exit.clip.presetOptions.exit, { 'Wipe Out Left': { pace: 5 } });
  assert.equal(migrate(exit.clip).changed, false);
});

test('Oblique Blur becomes Motion Blur at 45 degrees', () => {
  const { clip } = migrate({ id: 'a', track: 'visual', effect: 'Oblique Blur' });
  assert.equal(clip.effect, 'Motion Blur');
  assert.deepEqual(clip.presetOptions.effect, { 'Motion Blur': { angle: 45 } });
});

test('outline and trail look-alikes map to one effect with a Style', () => {
  const style = (old, name, options) => assert.deepEqual(legacy.effect[old], { name, options });
  style('Double Outline', 'Body Outline', { style: 'Double', outlineHue: 293 });
  style('Dashed Line', 'Body Outline', { style: 'Dashed' });
  style('Saber/Laser Outline', 'Body Outline', { style: 'Saber', outlineHue: 145 });
  style('Body Neon Outline', 'Body Outline', { style: 'Neon' });
  style('Ghost Trail', 'Body Trail', { style: 'Ghost' });
  style('Step Print', 'Body Trail', { style: 'Step' });
  style('Rainbow Trail', 'Body Trail', { style: 'Rainbow' });
});

test('sticker and animated overlay names are unique and do not clash with any other preset', () => {
  const names = get('[...stickerNames, ...overlayAnimationPresets]');
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.length >= 29);
  const others = new Set([].concat(...Object.values(catalog.families)));
  // The sticker 'Rainbow' predates this check and shares its name with the Video effect only (separate clip kinds).
  assert.deepEqual(names.filter(name => others.has(name)), ['Rainbow']);
  for (const old of ['Star', 'Heart', 'Fire', 'Thumbs Up', 'Speech Bubble', 'Rainbow']) assert.ok(names.includes(old));
  assert.deepEqual(get('stickerNames.filter(name => !stickerGroups.includes(stickerArt[name].group))'), []);
});

test('sticker motion is periodic, loops, and old stickers stay static', () => {
  const still = get("stickerMotion({ preset: 'Star', overlayMotion: '', start: 0 }, 1.234)");
  assert.deepEqual(still, { bob: 0, angle: 0, scale: 1, pop: 1, alpha: 1 });
  const a = get("stickerMotion({ preset: 'Heart', overlayMotion: 'Default', start: 0 }, 3.2)");
  const b = get("stickerMotion({ preset: 'Heart', overlayMotion: 'Default', start: 0 }, 4.8)");
  assert.deepEqual(a, b);
  assert.equal(get("stickerMotion({ preset: 'Star', overlayMotion: 'Pop in', start: 0 }, 0).pop"), 0);
});
