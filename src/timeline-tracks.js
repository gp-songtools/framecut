'use strict';

// Pure helpers for timeline lanes: video tracks (main + overlay tracks v1, v2, ...), seam inserts and the
// no-overlap rule. They only read and write clip.at / clip.videoTrack, so Node tests can load this file on its own.
// Overlay video clips are ordinary `track: 'visual'` clips with `videoTrack: 'vN'`; the main track has no videoTrack.

const trackEpsilon = 1e-6;
const videoTrackPattern = /^v[1-9]\d*$/;
const tlLength = clip => clip.end - clip.start;

function isVideoTrackId(value) {
  return typeof value === 'string' && videoTrackPattern.test(value);
}

function isMainVideo(clip) {
  return clip?.track === 'visual' && !clip.videoTrack;
}

// 'main' for the main track, otherwise the overlay track id.
function videoTrackId(clip) {
  return clip.videoTrack || 'main';
}

function videoTrackRank(clip) {
  return clip.videoTrack ? Number(clip.videoTrack.slice(1)) : 0;
}

// Lane key of clips that must never overlap (video and audio lanes), else null.
function overlapLane(clip) {
  if (clip.track === 'visual') return clip.videoTrack || 'visual';
  if (clip.track === 'audio') return clip.audioTrack || 'audio';
  return null;
}

// Overlay track ids in use, lowest first. Tracks exist only while they hold clips.
function usedVideoTracks(list) {
  const ids = new Set();
  for (const clip of list) if (clip.track === 'visual' && isVideoTrackId(clip.videoTrack)) ids.add(clip.videoTrack);
  return [...ids].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

function newVideoTrackId(list) {
  const ids = usedVideoTracks(list);
  return 'v' + (ids.length ? Number(ids[ids.length - 1].slice(1)) + 1 : 1);
}

// Clears an unknown or malformed videoTrack so a clip falls back to the main track.
function normalizeVideoTracks(list) {
  for (const clip of list) {
    if (clip.track !== 'visual' || !isVideoTrackId(clip.videoTrack)) delete clip.videoTrack;
  }
  return list;
}

const byStart = (a, b) => a.at - b.at;

function sortedLane(list, lane, except) {
  return list.filter(clip => clip !== except && overlapLane(clip) === lane).sort(byStart);
}

function overlapsAny(others, at, len) {
  return others.some(other => at < other.at + tlLength(other) - trackEpsilon && at + len > other.at + trackEpsilon);
}

// Every boundary a clip can be inserted at: the start of each clip (flush against it, slot i) and its end (slot i + 1).
function seamCandidates(others) {
  const seams = [];
  for (const [index, other] of others.entries()) {
    seams.push({ slot: index, at: other.at, anchor: 'gapEnd' });
    seams.push({ slot: index + 1, at: other.at + tlLength(other), anchor: 'gapStart' });
  }
  return seams;
}

function nearestSeam(others, point) {
  let best = null;
  for (const seam of seamCandidates(others)) {
    if (!best || Math.abs(seam.at - point) < Math.abs(best.at - point) - trackEpsilon) best = seam;
  }
  return best ?? { slot: 0, at: 0, anchor: 'gapStart' };
}

// Seams where two clips touch (the start of a clip that begins where the previous one ends).
function touchingSeams(others) {
  const seams = [];
  for (let index = 1; index < others.length; index++) {
    const at = others[index].at;
    if (Math.abs(at - (others[index - 1].at + tlLength(others[index - 1]))) < trackEpsilon) seams.push({ slot: index, at, anchor: 'gapStart' });
  }
  return seams;
}

// Puts `moving` at the seam among `others` (sorted, without `moving`). It goes into the gap when it fits, flush against the
// seam side; otherwise it starts the gap and later clips are pushed right just far enough. Returns the clips that moved.
function insertAtSeam(others, moving, seam) {
  const len = tlLength(moving);
  const gapStart = seam.slot > 0 ? others[seam.slot - 1].at + tlLength(others[seam.slot - 1]) : 0;
  const gapEnd = seam.slot < others.length ? others[seam.slot].at : Infinity;
  const moved = [moving];
  if (len <= gapEnd - gapStart + trackEpsilon) {
    moving.at = seam.anchor === 'gapEnd' && gapEnd !== Infinity ? gapEnd - len : gapStart;
    return moved;
  }
  moving.at = gapStart;
  let edge = gapStart + len;
  for (let index = seam.slot; index < others.length; index++) {
    const push = edge - others[index].at;
    if (push <= trackEpsilon) break;
    others[index].at += push;
    moved.push(others[index]);
    edge = others[index].at + tlLength(others[index]);
  }
  return moved;
}

// Contiguous from 0, in the given order (the main track with the magnet on).
function packClips(order) {
  let at = 0;
  for (const clip of order) {
    clip.at = at;
    at += tlLength(clip);
  }
}

// Pushes later clips right until none overlap (stable on ties). Returns how many moved.
function resolveOverlaps(list) {
  const order = list.map((clip, index) => ({ clip, index })).sort((a, b) => a.clip.at - b.clip.at || a.index - b.index);
  let edge = -Infinity;
  let moved = 0;
  for (const { clip } of order) {
    if (clip.at < edge - trackEpsilon) {
      clip.at = edge;
      moved++;
    }
    edge = clip.at + tlLength(clip);
  }
  return moved;
}

// The single enforcement point: every video and audio lane is made overlap-free.
function resolveTrack(list, lane) {
  return resolveOverlaps(list.filter(clip => overlapLane(clip) === lane));
}

function resolveAllTracks(list) {
  const lanes = new Set();
  for (const clip of list) {
    const lane = overlapLane(clip);
    if (lane) lanes.add(lane);
  }
  let moved = 0;
  for (const lane of lanes) moved += resolveTrack(list, lane);
  return moved;
}

// Pairs of overlapping clips on any enforced lane (for tests and assertions).
function findOverlaps(list) {
  const found = [];
  const lanes = new Map();
  for (const clip of list) {
    const lane = overlapLane(clip);
    if (lane) (lanes.get(lane) ?? lanes.set(lane, []).get(lane)).push(clip);
  }
  for (const [lane, items] of lanes) {
    items.sort(byStart);
    for (let index = 1; index < items.length; index++) {
      const previous = items[index - 1];
      if (items[index].at < previous.at + tlLength(previous) - trackEpsilon) found.push({ lane, a: previous, b: items[index] });
    }
  }
  return found;
}

function assertNoOverlaps(list) {
  const found = findOverlaps(list);
  if (found.length) throw Error('Clips overlap on ' + found[0].lane + ': ' + found[0].a.id + ' and ' + found[0].b.id);
}

// Decides where a dragged clip lands. `lane` is the track under the pointer: 'main', an overlay id, 'new' (the drop area
// above the top track), or for audio the clip's own lane. `kind` is 'video' or 'audio'.
// Returns { track, mode: 'place' | 'insert' | 'new-track', at, seam? }; `track` is 'main' or an overlay id.
function planDrop({ clips: list, moving, lane, at, pointer, magnet, tolerance }) {
  const len = tlLength(moving);
  const video = moving.track === 'visual';
  if (video && lane === 'new') return { track: newVideoTrackId(list.filter(clip => clip !== moving)), mode: 'new-track', at };
  const key = video ? (lane === 'main' ? 'visual' : lane) : lane;
  const others = sortedLane(list, key, moving);
  const track = video ? lane : key;
  const main = video && lane === 'main';
  at = Math.max(0, at);
  if (main && magnet) return { track, mode: 'insert', at, seam: nearestSeam(others, pointer) };
  if (!overlapsAny(others, at, len)) return { track, mode: 'place', at };
  if (video && !main) {
    const near = touchingSeams(others).filter(seam => Math.abs(seam.at - pointer) <= tolerance)
      .sort((a, b) => Math.abs(a.at - pointer) - Math.abs(b.at - pointer))[0];
    if (near) return { track, mode: 'insert', at, seam: near };
    return { track: newVideoTrackId(list.filter(clip => clip !== moving)), mode: 'new-track', at };
  }
  return { track, mode: 'insert', at, seam: nearestSeam(others, pointer) };
}

// Applies a plan to the clips. Does not touch the origin lane (callers re-pack it on commit).
function applyDropPlan(list, moving, plan, magnet) {
  if (plan.mode === 'new-track') {
    moving.at = plan.at;
    moving.videoTrack = plan.track;
    return;
  }
  if (moving.track === 'visual') {
    if (plan.track === 'main') delete moving.videoTrack;
    else moving.videoTrack = plan.track;
  }
  if (plan.mode === 'place') {
    moving.at = plan.at;
    return;
  }
  const key = overlapLane(moving);
  const others = sortedLane(list, key, moving);
  insertAtSeam(others, moving, plan.seam);
  if (plan.track === 'main' && magnet) {
    const order = others.slice();
    order.splice(plan.seam.slot, 0, moving);
    packClips(order);
  }
}
