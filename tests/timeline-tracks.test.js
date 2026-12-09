'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'timeline-tracks.js'), 'utf8'), context);
const call = (name, ...args) => {
  const result = vm.runInContext(name, context)(...args);
  return result && typeof result === 'object' ? JSON.parse(JSON.stringify(result)) : result;
};

let counter = 0;
const clip = (at, len, extra = {}) => ({ id: 'c' + ++counter, track: 'visual', asset: 'a', at, start: 0, end: len, ...extra });
const starts = list => list.map(item => [item.id, item.at]);

test('seam insert on a contiguous track shifts later clips right', () => {
  const a = clip(0, 2), b = clip(2, 2), c = clip(4, 2), x = clip(10, 1);
  const seam = call('nearestSeam', [a, b, c], 2.2);
  assert.equal(seam.slot, 1);
  call('insertAtSeam', [a, b, c], x, seam);
  assert.deepEqual([a.at, x.at, b.at, c.at], [0, 2, 3, 5]);
  assert.deepEqual(call('findOverlaps', [a, b, c, x]), []);
});

test('nearest seam picks the closest boundary, including the track end', () => {
  const a = clip(0, 2), b = clip(2, 2);
  assert.equal(call('nearestSeam', [a, b], 3.9).slot, 2);
  assert.equal(call('nearestSeam', [a, b], 0.1).slot, 0);
  assert.equal(call('nearestSeam', [a, b], 1.4).slot, 1);
});

test('a clip that fits the gap is placed without moving anything', () => {
  const a = clip(0, 2), b = clip(5, 2), x = clip(9, 1);
  call('insertAtSeam', [a, b], x, { slot: 1, at: 2, anchor: 'gapStart' });
  assert.deepEqual([a.at, x.at, b.at], [0, 2, 5]);
  const y = clip(9, 1);
  call('insertAtSeam', [a, b], y, { slot: 1, at: 5, anchor: 'gapEnd' });
  assert.equal(y.at, 4);
});

test('a clip that does not fit ripples only the clips it would overlap', () => {
  const a = clip(0, 2), b = clip(3, 2), c = clip(9, 2), x = clip(20, 2);
  call('insertAtSeam', [a, b, c], x, { slot: 1, at: 2, anchor: 'gapStart' });
  assert.deepEqual([a.at, x.at, b.at, c.at], [0, 2, 4, 9]);
});

test('resolveOverlaps pushes later clips and is stable on ties', () => {
  const a = clip(0, 3), b = clip(1, 2), c = clip(1, 1), d = clip(10, 1);
  call('resolveOverlaps', [a, b, c, d]);
  assert.deepEqual(call('findOverlaps', [a, b, c, d]), []);
  assert.equal(b.at, 3);
  assert.equal(c.at, 5);
  assert.equal(d.at, 10);
});

test('overlap rule covers video lanes and audio lanes separately', () => {
  const v = clip(0, 4), w = clip(1, 2, { videoTrack: 'v1' }), au = { id: 'au', track: 'audio', at: 0, start: 0, end: 4 };
  const ex = { id: 'ex', track: 'audio', audioTrack: 'extracted-audio-1', at: 0, start: 0, end: 4 };
  assert.deepEqual(call('findOverlaps', [v, w, au, ex]), []);
  const au2 = { id: 'au2', track: 'audio', at: 3, start: 0, end: 2 };
  assert.equal(call('findOverlaps', [au, au2]).length, 1);
  assert.throws(() => call('assertNoOverlaps', [au, au2]));
  call('resolveAllTracks', [au, au2]);
  call('assertNoOverlaps', [au, au2]);
});

test('title, overlay and effect clips are free to overlap', () => {
  const t1 = { id: 't1', track: 'title', at: 0, start: 0, end: 3 }, t2 = { id: 't2', track: 'title', at: 1, start: 0, end: 3 };
  assert.deepEqual(call('findOverlaps', [t1, t2]), []);
});

test('planDrop on the main track with the magnet inserts at the nearest seam', () => {
  const a = clip(0, 2), b = clip(2, 2), x = clip(10, 1, { videoTrack: 'v1' });
  const plan = JSON.parse(JSON.stringify(call('planDrop', { clips: [a, b, x], moving: x, lane: 'main', at: 1.5, pointer: 1.9, magnet: true, tolerance: .1 })));
  assert.equal(plan.mode, 'insert');
  assert.equal(plan.seam.slot, 1);
  call('applyDropPlan', [a, b, x], x, plan, true);
  assert.equal(x.videoTrack, undefined);
  assert.deepEqual([a.at, x.at, b.at], [0, 2, 3]);
});

test('planDrop on the main track without the magnet places in a gap and inserts when it would overlap', () => {
  const a = clip(0, 2), b = clip(6, 2), x = clip(20, 1);
  const free = call('planDrop', { clips: [a, b, x], moving: x, lane: 'main', at: 3, pointer: 3.5, magnet: false, tolerance: .1 });
  assert.equal(free.mode, 'place');
  const hit = call('planDrop', { clips: [a, b, x], moving: x, lane: 'main', at: 0.5, pointer: 1, magnet: false, tolerance: .1 });
  assert.equal(hit.mode, 'insert');
  call('applyDropPlan', [a, b, x], x, hit, false);
  call('assertNoOverlaps', [a, b, x]);
  assert.equal(b.at, 6);
});

test('dropping on an occupied overlay track creates a new track unless the pointer is at a seam', () => {
  const a = clip(0, 2, { videoTrack: 'v1' }), b = clip(2, 2, { videoTrack: 'v1' }), x = clip(10, 1);
  const list = [a, b, x];
  const middle = call('planDrop', { clips: list, moving: x, lane: 'v1', at: 0.5, pointer: 1, magnet: false, tolerance: .2 });
  assert.equal(middle.mode, 'new-track');
  assert.equal(middle.track, 'v2');
  const seam = call('planDrop', { clips: list, moving: x, lane: 'v1', at: 1.5, pointer: 2.05, magnet: false, tolerance: .2 });
  assert.equal(seam.mode, 'insert');
  call('applyDropPlan', list, x, seam, false);
  assert.equal(x.videoTrack, 'v1');
  call('assertNoOverlaps', list);
  assert.deepEqual([a.at, x.at, b.at], [0, 2, 3]);
});

test('the new-track drop area creates the next track id', () => {
  const a = clip(0, 2, { videoTrack: 'v1' }), b = clip(0, 2, { videoTrack: 'v3' }), x = clip(5, 1);
  const plan = call('planDrop', { clips: [a, b, x], moving: x, lane: 'new', at: 1, pointer: 1, magnet: true, tolerance: .1 });
  assert.equal(plan.mode, 'new-track');
  assert.equal(plan.track, 'v4');
  call('applyDropPlan', [a, b, x], x, plan, true);
  assert.equal(x.videoTrack, 'v4');
  assert.equal(x.at, 1);
});

test('empty tracks disappear because tracks are derived from clips', () => {
  const a = clip(0, 2, { videoTrack: 'v1' }), b = clip(0, 2, { videoTrack: 'v2' });
  assert.deepEqual(call('usedVideoTracks', [a, b]), ['v1', 'v2']);
  delete a.videoTrack;
  assert.deepEqual(call('usedVideoTracks', [a, b]), ['v2']);
  assert.equal(call('newVideoTrackId', [a, b]), 'v3');
  assert.equal(call('newVideoTrackId', [a]), 'v1');
});

test('tracks survive a project manifest round trip and bad ids fall back to the main track', () => {
  const list = [clip(0, 2), clip(0, 2, { videoTrack: 'v1' }), clip(1, 2, { videoTrack: 'v2' }),
    clip(0, 2, { videoTrack: 'bogus' }), { id: 'au', track: 'audio', videoTrack: 'v1', at: 0, start: 0, end: 1 }];
  const back = JSON.parse(JSON.stringify({ version: 2, state: { clips: list } })).state.clips;
  call('normalizeVideoTracks', back);
  assert.deepEqual(back.map(item => item.videoTrack), [undefined, 'v1', 'v2', undefined, undefined]);
  assert.deepEqual(call('usedVideoTracks', back), ['v1', 'v2']);
});

test('fuzz: random drops never leave overlaps', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let round = 0; round < 40; round++) {
    const list = [];
    for (let i = 0; i < 8; i++) list.push(clip(0, 1 + Math.floor(random() * 3), { videoTrack: random() < .5 ? undefined : 'v' + (1 + Math.floor(random() * 2)) }));
    for (const lane of ['visual', 'v1', 'v2']) {
      const items = list.filter(item => call('overlapLane', item) === lane);
      let edge = 0;
      for (const item of items) { item.at = edge; edge += (item.end - item.start) + (random() < .3 ? 1 : 0); }
    }
    for (let step = 0; step < 25; step++) {
      const moving = list[Math.floor(random() * list.length)];
      const lanes = ['main', 'v1', 'v2', 'new'];
      const lane = lanes[Math.floor(random() * 4)];
      const magnet = random() < .5;
      const plan = call('planDrop', { clips: list, moving, lane, at: random() * 12, pointer: random() * 12, magnet, tolerance: .3 });
      call('applyDropPlan', list, moving, plan, magnet);
      call('resolveAllTracks', list);
      call('assertNoOverlaps', list);
    }
  }
});

test('gaps: laneGaps, closeLaneGap and closeAllLaneGaps', () => {
  const a = clip(0, 2), b = clip(3, 1), c = clip(6, 2), other = clip(1, 1, { videoTrack: 'v1' });
  const list = [c, a, b, other];
  const gaps = call('laneGaps', list, 'visual');
  assert.deepEqual(gaps.map(gap => [gap.start, gap.end, gap.before.id, gap.after.id]), [[2, 3, a.id, b.id], [4, 6, b.id, c.id]]);
  assert.deepEqual(call('laneGaps', list, 'v1'), []);
  call('closeLaneGap', list, 'visual', { start: 2, end: 3 });
  assert.deepEqual(starts([a, b, c, other]), [[a.id, 0], [b.id, 2], [c.id, 5], [other.id, 1]]);
  call('closeAllLaneGaps', list, 'visual');
  assert.deepEqual([a.at, b.at, c.at, other.at], [0, 2, 3, 1]);
  call('assertNoOverlaps', list);
  const first = clip(5, 1), second = clip(9, 1);
  assert.equal(call('closeAllLaneGaps', [first, second], 'visual'), 1);
  assert.deepEqual([first.at, second.at], [5, 6]);
});

test('paste places a main-track group at the seam after the playhead and ripples later clips', () => {
  const a = clip(0, 2), b = clip(2, 2), c = clip(4, 2);
  const p1 = clip(2.5, 1), p2 = clip(3.5, 1);
  call('placeClipGroups', [a, b, c], [p1, p2], { magnet: false, seam: 'after' });
  assert.deepEqual([p1.at, p2.at], [4, 5]);
  assert.deepEqual([a.at, b.at, c.at], [0, 2, 6]);
  call('assertNoOverlaps', [a, b, c, p1, p2]);
});

test('paste into a free main-track gap stays put with the magnet off and packs with it on', () => {
  const a = clip(0, 2), b = clip(10, 2), p = clip(4, 1);
  call('placeClipGroups', [a, b], [p], { magnet: false });
  assert.equal(p.at, 4);
  const q = clip(4, 1);
  call('placeClipGroups', [a, b], [q], { magnet: true });
  assert.equal(q.at, 2);
  assert.equal(b.at, 3);
});

test('paste onto an occupied overlay spot goes to a new track above; free spots keep their track', () => {
  const o = clip(0, 4, { videoTrack: 'v1' });
  const busy = clip(1, 1, { videoTrack: 'v1' }), free = clip(1, 1, { videoTrack: 'v2' });
  call('placeClipGroups', [o], [busy, free], { magnet: false });
  assert.equal(free.videoTrack, 'v2');
  assert.equal(busy.videoTrack, 'v3');
  call('assertNoOverlaps', [o, busy, free]);
});

test('paste onto an occupied audio lane ripple-inserts', () => {
  const a = clip(0, 4, { track: 'audio' }), b = clip(4, 2, { track: 'audio' });
  const p = clip(1, 2, { track: 'audio' });
  call('placeClipGroups', [a, b], [p], {});
  assert.equal(p.at, 4);
  assert.equal(b.at, 6);
});

test('title clips are never moved by placement', () => {
  const t = { id: 't', track: 'title', at: 1, start: 0, end: 3 }, p = { id: 'p', track: 'title', at: 1, start: 0, end: 3 };
  call('placeClipGroups', [t], [p], {});
  assert.equal(p.at, 1);
});

test('rolling edit limits and apply', () => {
  const a = clip(0, 3, { start: 1, end: 4 }), b = clip(3, 3, { start: 2, end: 5, at: 3 });
  const limits = call('rollLimits', a, b, 6);
  assert.ok(Math.abs(limits.min - -1) < 1e-9 || Math.abs(limits.min - -2) < 1e-9);
  assert.ok(Math.abs(limits.min - Math.max(1 / 30 - 3, -2)) < 1e-9);
  assert.ok(Math.abs(limits.max - 2) < 1e-9); // A's media ends at 6, so +2
  const from = { aEnd: a.end, bStart: b.start, bAt: b.at };
  assert.equal(call('applyRoll', a, b, from, 0.5, limits), 0.5);
  assert.deepEqual([a.at, a.start, a.end, b.at, b.start, b.end], [0, 1, 4.5, 3.5, 2.5, 5]);
  assert.equal(a.at + (a.end - a.start), b.at);
  call('applyRoll', a, b, from, 99, limits);
  assert.equal(a.end, 6);
  call('applyRoll', a, b, from, -99, limits);
  assert.ok(a.end - a.start >= 1 / 30 - 1e-9);
  assert.equal(b.start, 2 + limits.min);
});

test('rolling edit cannot start B before its media start or shrink below a frame', () => {
  const a = clip(0, 5), b = clip(5, 5, { start: 0.4, end: 5.4 });
  const limits = call('rollLimits', a, b, 100);
  assert.equal(limits.min, -0.4);
  assert.ok(Math.abs(limits.max - (5 - 1 / 30)) < 1e-9);
});

test('rollSeams finds only touching pairs on a lane', () => {
  const a = clip(0, 2), b = clip(2, 2), c = clip(5, 2), o = clip(0, 2, { videoTrack: 'v1' });
  const pairs = call('rollSeams', [a, b, c, o], 'visual');
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].a.id, a.id);
  assert.equal(call('rollSeams', [a, b, c, o], 'v1').length, 0);
});
