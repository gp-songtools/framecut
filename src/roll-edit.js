'use strict';

// Rolling edit ("adjoin cut"): where two clips touch on one video or audio lane, a grip on the seam moves the cut. A's out-point
// and B's in-point change together and B's `at` moves by the same amount, so nothing else on the lane moves. The pure rules
// (`rollSeams`, `rollLimits`, `applyRoll`) live in timeline-tracks.js; this file draws the grip and handles drag and keys.

let rollFocusKey = null;
let rollActiveKey = null;
let rollLastKey = '';
let rollLastAt = 0;
let rollTipTimer = 0;

const rollPairKey = (a, b) => a.id + '|' + b.id;
const rollMediaDuration = clip => assets.get(clip.asset)?.duration ?? Infinity;

function rollTip() {
  let tip = document.getElementById('rollTip');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = 'rollTip';
    tip.className = 'roll-tip mono';
    tip.hidden = true;
    tip.setAttribute('role', 'status');
    document.body.append(tip);
  }
  return tip;
}

function showRollTip(a, b, x, y) {
  const tip = rollTip();
  tip.textContent = 'Cut ' + formatTime(b.at) + ' · ' + clipLabelText(a) + ' ' + length(a).toFixed(2) + ' s · ' + clipLabelText(b) + ' ' + length(b).toFixed(2) + ' s';
  tip.hidden = false;
  const width = tip.offsetWidth;
  tip.style.left = Math.max(4, Math.min(window.innerWidth - width - 4, x - width / 2)) + 'px';
  tip.style.top = Math.max(4, y) + 'px';
}

function hideRollTip() {
  clearTimeout(rollTipTimer);
  rollTip().hidden = true;
}

// After a roll the cut transitions around A and B must still fit the new clip lengths.
function clampRollTransitions(a, b) {
  if (!isMainVideo(a) || !isMainVideo(b)) return;
  const order = videoTrackOrder();
  const before = order[order.indexOf(a) - 1];
  for (const clip of [before, a, b]) {
    if (!clip?.transition) continue;
    const next = nextVisual(clip, order);
    if (next && next.id === clip.transition.to) clip.transition.duration = transitionDuration(clip, next, clip.transition.duration);
  }
}

function rollSnapTargets(a, b) {
  const targets = [time];
  for (const other of clips) if (other !== a && other !== b) targets.push(other.at, other.at + length(other));
  return targets;
}

function rollDrag(event, a, b) {
  if (event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  pause();
  const state = snapshot();
  const from = { aEnd: a.end, bStart: b.start, bAt: b.at };
  const limits = rollLimits(a, b, rollMediaDuration(a));
  const scale = zoom();
  const guide = $('snapGuide');
  const targets = rollSnapTargets(a, b);
  const snapDistance = 6 / scale;
  const x = event.clientX;
  const key = rollPairKey(a, b);
  rollActiveKey = key;
  const place = delta => {
    applyRoll(a, b, from, delta, limits);
  };
  const move = next => {
    if (next.pointerId !== event.pointerId) return;
    const raw = (next.clientX - x) / scale;
    let delta = Math.round(raw * 100) / 100;
    let target;
    if ($('snap').getAttribute('aria-pressed') === 'true') {
      let nearest = snapDistance;
      for (const position of targets) {
        const candidate = position - from.bAt;
        if (candidate < limits.min - 1e-9 || candidate > limits.max + 1e-9 || Math.abs(candidate - raw) > nearest) continue;
        delta = candidate;
        target = position;
        nearest = Math.abs(candidate - raw);
      }
    }
    place(delta);
    guide.hidden = target === undefined;
    if (target !== undefined) guide.style.left = target * scale + 'px';
    renderTimeline();
    draw();
    showRollTip(a, b, next.clientX, event.clientY - 52);
  };
  const end = next => {
    if (next.pointerId !== event.pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    guide.hidden = true;
    rollActiveKey = null;
    hideRollTip();
    if (next.type === 'pointercancel') {
      a.end = from.aEnd;
      b.start = from.bStart;
      b.at = from.bAt;
    } else if (a.end !== from.aEnd) {
      clampRollTransitions(a, b);
      remember(state);
    }
    refresh();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

// Arrow keys: one frame (1/30 s), Shift one second. A burst of presses on one seam is one undo step.
function rollKeyStep(event, a, b) {
  const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
  if (!step) return;
  event.preventDefault();
  event.stopPropagation();
  const key = rollPairKey(a, b);
  const limits = rollLimits(a, b, rollMediaDuration(a));
  const from = { aEnd: a.end, bStart: b.start, bAt: b.at };
  const wanted = step * (event.shiftKey ? 1 : rollFrame);
  const state = snapshot();
  const moved = applyRoll(a, b, from, wanted, limits);
  if (Math.abs(moved) < 1e-9) return;
  const now = performance.now();
  if (!(rollLastKey === key && now - rollLastAt < 900)) remember(state);
  rollLastKey = key;
  rollLastAt = now;
  clampRollTransitions(a, b);
  rollFocusKey = key;
  refresh();
  const handle = document.querySelector('.roll-handle[data-roll="' + CSS.escape(key) + '"]');
  const rect = handle?.getBoundingClientRect();
  if (rect) showRollTip(a, b, rect.left + rect.width / 2, rect.top - 40);
  clearTimeout(rollTipTimer);
  rollTipTimer = setTimeout(hideRollTip, 1600);
}

function renderRollHandles() {
  const scale = zoom();
  const lanes = new Set(clips.map(overlapLane).filter(Boolean));
  for (const lane of lanes) {
    const row = document.querySelector('.lane[data-track="' + CSS.escape(lane) + '"]');
    if (!row) continue;
    for (const { a, b } of rollSeams(clips, lane)) {
      const key = rollPairKey(a, b);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'roll-handle';
      button.dataset.roll = key;
      if (rollActiveKey === key) button.classList.add('rolling');
      const picked = selectedSet();
      if (picked.has(a.id) && picked.has(b.id)) button.classList.add('sel-ab');
      const node = row.querySelector('.clip[data-id="' + CSS.escape(b.id) + '"]');
      button.style.left = b.at * scale - 12 + 'px';
      // Grip sits in the band above the clip (video and audio lanes keep one), clear of the trim handles.
      button.style.top = Math.max(1, (node ? node.offsetTop : 28) - 26) + 'px';
      const label = 'Roll edit between ' + clipLabelText(a) + ' and ' + clipLabelText(b);
      button.setAttribute('aria-label', label);
      button.title = label + '. Drag, or use the arrow keys (Shift for one second).';
      button.onpointerdown = event => rollDrag(event, a, b);
      button.onkeydown = event => rollKeyStep(event, a, b);
      row.append(button);
      if (rollFocusKey === key) {
        rollFocusKey = null;
        button.focus({ preventScroll: true });
      }
    }
  }
}
