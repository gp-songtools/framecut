'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'place-clips.js'), 'utf8'), context);
const call = (name, ...args) => vm.runInContext(name, context)(...args);
const plain = value => JSON.parse(JSON.stringify(value));
const parse = (body, stats) => plain(call('parseVideoSequence', body, stats));

test('parses scenes, padded or not, and skips odd lines', () => {
  const stats = {};
  const scenes = parse('[00:00.00] 01_Intro_00-12.mp4\n\n[00:12.50] 2_Verse_12-26.mp4\nnot a line\n[01:05.00] 03_Outro_65-130.mp4\n[00:30] plain.mp4', stats);
  assert.equal(scenes.length, 4);
  assert.equal(stats.skipped, 1);
  assert.deepEqual(scenes[0], { line: 1, time: 0, name: '01_Intro_00-12.mp4', scene: 1, startSec: 0, endSec: 12 });
  assert.equal(scenes[1].time, 12.5);
  assert.equal(scenes[1].scene, 2);
  assert.equal(scenes[2].time, 65);
  assert.equal(scenes[2].endSec, 130);
  assert.deepEqual([scenes[3].scene, scenes[3].startSec, scenes[3].endSec], [null, null, null]);
});

const scenes = parse('[00:00.00] 01_Intro_00-12.mp4\n[00:12.00] 02_Verse1_12-26.mp4\n[00:26.00] 03_Chorus_26-39.mp4');

test('matches by exact name, case, then scene number, each file once', () => {
  const files = [{ name: '02_verse1_12-26.MP4' }, { name: '01_Intro_00-12.mp4' }, { name: '1_Other.mp4' }, { name: '99_Extra_00-05.mp4' }];
  const match = plain(call('matchSceneFiles', scenes, files));
  assert.deepEqual(match.byScene, [1, 0, -1]);
  assert.deepEqual(match.unmatched, [2, 3]);
});

test('falls back to the scene number, first file in name order wins', () => {
  const files = [{ name: '03_b_x.mp4' }, { name: '03_a_x.mp4' }, { name: '001-Intro.mov' }];
  const match = plain(call('matchSceneFiles', scenes, files));
  assert.deepEqual(match.byScene, [2, -1, 1]);
  assert.deepEqual(match.how, ['number', '', 'number']);
  assert.deepEqual(match.unmatched, [0]);
});

test('scene length from the name, the next line, or unknown', () => {
  const list = parse('[00:00.00] a.mp4\n[00:10.00] b_20-20.mp4\n[00:25.00] 01_X_5-9.mp4');
  assert.equal(call('sceneLength', list, 0), 10);
  assert.equal(call('sceneLength', list, 1), 15);
  assert.equal(call('sceneLength', list, 2), 4);
  assert.equal(call('sceneLength', list.slice(0, 1), 0), null);
});

const planOf = (byScene, options) => plain(call('planPlacement', scenes, byScene, options));

test('plans full-length clips back to back in scene order from song zero', () => {
  const plan = planOf([0, 1, 2], { songZero: 5, durations: [30, 10, 7] });
  assert.deepEqual(plan.slots.map(slot => [slot.scene, slot.at, slot.start, slot.end, slot.kept]), [
    [0, 5, 0, 30, false], [1, 35, 0, 10, false], [2, 45, 0, 7, false]
  ]);
  assert.equal(plan.end, 52);
  assert.deepEqual(plan.slots.map(slot => slot.diff), [18, -4, -6]);
});

test('skips missing scenes without a gap and reports them', () => {
  const plan = planOf([0, -1, 1], { durations: [12, 13] });
  assert.deepEqual(plan.slots.map(slot => [slot.scene, slot.at]), [[0, 0], [2, 12]]);
  assert.deepEqual(plan.missing, [1]);
});

test('reports unreadable files instead of dropping them silently', () => {
  const plan = planOf([0, 1, 2], { durations: [12, 0, NaN] });
  assert.deepEqual(plan.slots.map(slot => slot.scene), [0]);
  assert.deepEqual(plan.unreadable, [1, 2]);
  assert.deepEqual(plan.missing, []);
});

test('keeps an existing clip in its slot unless replacing', () => {
  const existing = [null, { length: 9 }, null];
  const keep = planOf([0, 1, 2], { durations: [12, 14, 13], existing });
  assert.deepEqual(keep.slots.map(slot => [slot.scene, slot.kept, slot.at, slot.length]), [[0, false, 0, 12], [1, true, 12, 9], [2, false, 21, 13]]);
  const replace = planOf([0, 1, 2], { durations: [12, 14, 13], existing, replace: true });
  assert.deepEqual(replace.slots.map(slot => [slot.kept, slot.at, slot.length]), [[false, 0, 12], [false, 12, 14], [false, 26, 13]]);
});

test('an existing clip fills a scene whose file is missing or unreadable', () => {
  const existing = [{ length: 8 }, { length: 9 }, null];
  const plan = planOf([-1, 1, -1], { durations: [0, 0], existing, replace: true });
  assert.deepEqual(plan.slots.map(slot => [slot.scene, slot.kept, slot.at]), [[0, true, 0], [1, true, 8]]);
  assert.deepEqual(plan.missing, [2]);
  assert.deepEqual(plan.unreadable, [1]);
});

test('treats Drive files as video by type, or by extension when the type is generic', () => {
  assert.equal(call('driveVideoType', 'a.mp4', 'video/mp4'), 'video/mp4');
  assert.equal(call('driveVideoType', 'a.mp4', 'application/octet-stream'), 'video/mp4');
  assert.equal(call('driveVideoType', 'A.MOV', ''), 'video/quicktime');
  assert.equal(call('driveVideoType', 'a.webm', undefined), 'video/webm');
  assert.equal(call('driveVideoType', 'a.txt', 'application/octet-stream'), '');
  assert.equal(call('driveVideoType', 'a.mp4', 'image/png'), '');
  assert.equal(call('driveVideoType', 'noext', ''), '');
});
