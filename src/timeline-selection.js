'use strict';

// Multi-select, marquee, copy / paste / duplicate. `selected` (editor.js) stays the primary clip the Inspector shows (the
// anchor); `selection` is the full set. Code elsewhere still assigns `selected = clip.id` to mean "just this clip": the set
// follows lazily, so it resets whenever `selected` no longer matches the anchor the set was built for.
let selection = new Set();
let selectionAnchor = null;
let clipClipboard = null;
let marqueeMoved = false;

function selectedSet() {
  if (selectionAnchor !== selected || (selected && !selection.has(selected))) {
    selection = new Set(selected && clips.some(clip => clip.id === selected) ? [selected] : []);
    selectionAnchor = selected;
  } else if (selection.size > 1) {
    const live = new Set(clips.map(clip => clip.id));
    for (const clipId of selection) if (!live.has(clipId)) selection.delete(clipId);
  }
  return selection;
}

const selectedClips = () => clips.filter(clip => selectedSet().has(clip.id));

function setSelection(ids, anchor = ids[0] ?? null) {
  selection = new Set(ids);
  if (anchor && !selection.has(anchor)) selection.add(anchor);
  selected = anchor;
  selectionAnchor = anchor;
}

function restoreSelection(ids) {
  const live = ids.filter(clipId => clips.some(clip => clip.id === clipId));
  if (live.length > 1 || (live.length && selected === live[0])) setSelection(live, selected && live.includes(selected) ? selected : live[0]);
}

function toggleSelection(clip) {
  const set = new Set(selectedSet());
  let anchor = selected;
  if (set.has(clip.id)) {
    set.delete(clip.id);
    if (anchor === clip.id) anchor = [...set].pop() ?? null;
  } else {
    set.add(clip.id);
    anchor = clip.id;
  }
  setSelection([...set], anchor);
}

// Shift-click: every clip on the clicked clip's lane between the anchor and the clicked clip.
function selectLaneRange(clip) {
  const anchor = active();
  if (!anchor || timelineTrack(anchor) !== timelineTrack(clip)) return setSelection([clip.id], clip.id);
  const low = Math.min(anchor.at, clip.at);
  const high = Math.max(anchor.at, clip.at);
  setSelection(clips.filter(item => timelineTrack(item) === timelineTrack(clip) && item.at >= low - 1e-6 && item.at <= high + 1e-6)
    .map(item => item.id), anchor.id);
}

// Called by dragClip first. Returns true when the gesture was handled here (modifier clicks, or moving a multi-selection).
function beginSelectionDrag(event, clip) {
  const modifier = event.ctrlKey || event.metaKey;
  if (event.target.dataset?.edge) {
    setSelection([clip.id], clip.id);
    return false;
  }
  if (modifier || event.shiftKey) {
    if (modifier) toggleSelection(clip);
    else selectLaneRange(clip);
    refresh();
    return true;
  }
  if (selectedSet().size > 1 && selectedSet().has(clip.id)) {
    dragSelection(event, clip);
    return true;
  }
  setSelection([clip.id], clip.id);
  return false;
}

function dragSelection(event, clip) {
  const group = selectedClips();
  const state = snapshot();
  const scale = zoom();
  const x = event.clientX;
  const y = event.clientY;
  const guide = $('snapGuide');
  const magnetOn = $('magnet').getAttribute('aria-pressed') === 'true';
  const saved = new Map(clips.map(item => [item, { at: item.at, videoTrack: item.videoTrack }]));
  const restore = () => {
    for (const [item, values] of saved) {
      item.at = values.at;
      if (values.videoTrack) item.videoTrack = values.videoTrack;
      else delete item.videoTrack;
    }
  };
  const visual = group.filter(item => item.track === 'visual');
  const moveVertically = clip.track === 'visual';
  const baseRank = clip.videoTrack ? videoTrackRank(clip) : 0;
  const wasMain = group.some(item => item.track === 'visual' && !item.videoTrack);
  const firstAt = Math.min(...group.map(item => item.at));
  const targets = [time];
  for (const other of clips) if (!group.includes(other)) targets.push(other.at, other.at + length(other));
  const snapDistance = 6 / scale;
  let dragging = false;
  const move = next => {
    if (next.pointerId !== event.pointerId) return;
    const pixels = next.clientX - x;
    if (!dragging && Math.abs(pixels) < 3 && !(moveVertically && Math.abs(next.clientY - y) >= 3)) return;
    dragging = true;
    const raw = Math.max(-firstAt, pixels / scale);
    let delta = Math.round(raw * 100) / 100;
    let target;
    if ($('snap').getAttribute('aria-pressed') === 'true') {
      let nearest = snapDistance;
      for (const position of targets) {
        for (const boundary of [0, length(clip)]) {
          const candidate = position - boundary - clip.at;
          if (candidate < -firstAt - 1e-9 || Math.abs(candidate - raw) > nearest) continue;
          delta = candidate;
          target = position;
          nearest = Math.abs(candidate - raw);
        }
      }
    }
    let shift = 0;
    let wanted = null;
    if (moveVertically) {
      wanted = videoLaneAt(next.clientY);
      const ranks = [...saved.values()].map(values => values.videoTrack ? Number(values.videoTrack.slice(1)) : 0);
      const rank = wanted === 'main' ? 0 : wanted === 'new' ? Math.max(0, ...ranks) + 1 : Number(wanted.slice(1));
      shift = rank - baseRank;
      // Only when every video clip can move that many tracks; otherwise the tracks stay.
      if (visual.some(item => (item.videoTrack ? videoTrackRank(item) : 0) + shift < 0)) shift = 0;
    }
    restore();
    for (const item of group) {
      item.at = Math.max(0, saved.get(item).at + delta);
      if (item.track === 'visual' && shift) {
        const rank = (saved.get(item).videoTrack ? videoTrackRank({ videoTrack: saved.get(item).videoTrack }) : 0) + shift;
        if (rank > 0) item.videoTrack = 'v' + rank;
        else delete item.videoTrack;
      }
    }
    dragView ??= { id: clip.id, zone: moveVertically };
    dragView.newTrack = wanted === 'new' && shift !== 0;
    dragView.lane = null;
    guide.hidden = target === undefined;
    if (target !== undefined) guide.style.left = target * scale + 'px';
    renderTimeline();
    draw();
  };
  const end = next => {
    if (next.pointerId !== event.pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    guide.hidden = true;
    dragView = null;
    if (next.type === 'pointercancel') {
      restore();
    } else if (!dragging) {
      // A plain click inside a multi-selection narrows it to that clip.
      setSelection([clip.id], clip.id);
      seek(clip.at);
    } else {
      // The seam nearest the pointer (as for a single clip), so dragging a block over later clips lands after them rather than back where it started.
      const pointer = (next.clientX - $('lanes').getBoundingClientRect().left) / scale;
      placeClipGroups(clips.filter(other => !group.includes(other)), group, { magnet: magnetOn, seam: 'nearest', pointer, pointerLane: overlapLane(clip) });
      if (magnetOn && wasMain) packVideoTrack(videoTrackOrder());
      if ([...saved].some(([item, values]) => item.at !== values.at || item.videoTrack !== values.videoTrack)) remember(state);
    }
    refresh();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  refresh();
}

function removeSelected(ripple) {
  const gone = selectedClips();
  if (!gone.length) return;
  remember();
  const goneSet = new Set(gone);
  const hadMain = gone.some(isMainVideo);
  clips = clips.filter(clip => !goneSet.has(clip));
  if (ripple) {
    // Right to left within each lane, so earlier positions stay valid while later clips close up.
    for (const removed of gone.slice().sort((a, b) => b.at - a.at)) {
      const lane = timelineTrack(removed);
      const removedEnd = removed.at + length(removed);
      for (const clip of clips) {
        if (timelineTrack(clip) === lane && clip.at >= removedEnd - 1e-9) clip.at = Math.max(removed.at, clip.at - length(removed));
      }
    }
  } else if (hadMain && $('magnet').getAttribute('aria-pressed') === 'true') {
    packVideoTrack(videoTrackOrder());
  }
  setSelection([], null);
  refresh();
  notify('Deleted ' + gone.length + ' clips. Press Ctrl Z to undo.');
}

// Copies of the selected clips for the clipboard: no spec scene tag, and a transition only when its other end is copied too.
function collectClipCopies() {
  const picked = selectedClips().filter(clip => !clip.asset || assets.has(clip.asset));
  const ids = new Set(picked.map(clip => clip.id));
  return picked.map(clip => {
    const copy = structuredClone(clip);
    delete copy.specScene;
    if (copy.transition && !ids.has(copy.transition.to)) delete copy.transition;
    return copy;
  }).sort((a, b) => a.at - b.at);
}

function copySelectedClips() {
  const items = collectClipCopies();
  if (!items.length) {
    notify('Select a clip to copy first.');
    return false;
  }
  clipClipboard = { items };
  // The most recent copy wins: an animation copied earlier would otherwise answer the same Ctrl V.
  if (typeof copiedAnimation !== 'undefined' && copiedAnimation) {
    copiedAnimation = undefined;
    syncAnimationClipboard();
  }
  notify('Copied ' + items.length + (items.length === 1 ? ' clip.' : ' clips.'));
  return true;
}

// Pastes `items` with fresh ids, keeping their timing relative to each other and their tracks, starting at `point`.
function insertClipCopies(items, offsetFrom, point, label) {
  const base = Math.min(...items.map(item => item.at));
  const offset = offsetFrom === 'end' ? Math.max(...items.map(item => item.at + length(item))) - base : point - base;
  const names = new Map(items.map(item => [item.id, id()]));
  const fresh = items.map(item => {
    const copy = structuredClone(item);
    copy.id = names.get(item.id);
    copy.at = Math.max(0, item.at + offset);
    delete copy.specScene;
    if (copy.transition) {
      if (names.has(copy.transition.to)) copy.transition.to = names.get(copy.transition.to);
      else delete copy.transition;
    }
    return copy;
  });
  pause();
  remember();
  placeClipGroups(clips, fresh, { magnet: $('magnet').getAttribute('aria-pressed') === 'true', seam: 'after' });
  clips.push(...fresh);
  setSelection(fresh.map(item => item.id), fresh.slice().sort((a, b) => a.at - b.at)[0].id);
  refresh();
  notify(label + ' ' + fresh.length + (fresh.length === 1 ? ' clip' : ' clips') + '. Press Ctrl Z to undo.');
}

function pasteClips() {
  const items = (clipClipboard?.items ?? []).filter(item => !item.asset || assets.has(item.asset));
  if (!items.length) {
    notify('Nothing to paste. Copy a clip first.');
    return false;
  }
  insertClipCopies(items, 'point', time, 'Pasted');
  return true;
}

function duplicateSelectedClips() {
  const items = collectClipCopies();
  if (!items.length) {
    notify('Select a clip to duplicate first.');
    return false;
  }
  insertClipCopies(items, 'end', 0, 'Duplicated');
  return true;
}

const textFieldSelector = 'input, textarea, select, [contenteditable=true]';

function connectTimelineSelection() {
  const lanes = $('lanes');
  window.addEventListener('keydown', event => {
    if (event.altKey || event.target.closest(textFieldSelector) || document.querySelector('dialog[open]')) return;
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (key === 'escape' && !command) {
      if (document.querySelector(':popover-open') || !selectedSet().size) return;
      setSelection([], null);
      refresh();
    } else if (command && !event.shiftKey && key === 'a') {
      event.preventDefault();
      if (!clips.length) return;
      setSelection(clips.map(clip => clip.id), selected && clips.some(clip => clip.id === selected) ? selected : clips[0].id);
      refresh();
      notify('Selected ' + clips.length + (clips.length === 1 ? ' clip.' : ' clips.'));
    } else if (command && !event.shiftKey && (key === 'c' || key === 'v' || key === 'd')) {
      if (key === 'c' && (window.getSelection()?.toString() ||
          event.target.closest('[data-animation-edge], [data-animation-badge], #animationPresets [aria-pressed=true]'))) return;
      if (key === 'v' && !clipClipboard) return;
      event.preventDefault();
      if (key === 'c') copySelectedClips();
      else if (key === 'v') pasteClips();
      else duplicateSelectedClips();
    }
  });
  // The browser's own Edit menu copy and paste, only while the timeline (not a text field) has the focus.
  const timelineFocus = event => !event.target.closest?.(textFieldSelector) && !document.querySelector('dialog[open]') &&
    !window.getSelection()?.toString() && (document.activeElement === document.body || document.activeElement?.closest('#timelineSection'));
  document.addEventListener('copy', event => {
    if (timelineFocus(event) && selectedSet().size && copySelectedClips()) event.preventDefault();
  });
  document.addEventListener('paste', event => {
    if (!timelineFocus(event) || !clipClipboard || event.clipboardData?.files?.length) return;
    if (pasteClips()) event.preventDefault();
  });

  // Marquee: drag on empty lane space to select the clips the box touches, across tracks (Ctrl or Cmd adds to the selection).
  const ignored = '.clip, .transition-span, .intensity-diamond, .volume-diamond, .overlay-key-diamond, .clip-animation-spans, ' +
    '.clip-animation-badge, .audio-fade-handle, .cut-marker, .roll-handle, .new-track-zone, .insert-indicator';
  lanes.addEventListener('pointerdown', event => {
    marqueeMoved = false;
    if (event.button !== 0 || !event.isPrimary || event.shiftKey || !event.target.closest('.lane') || event.target.closest(ignored)) return;
    const box = lanes.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const additive = event.ctrlKey || event.metaKey;
    const base = additive ? [...selectedSet()] : [];
    const baseAnchor = additive ? selected : null;
    let band = null;
    const hit = rect => [...lanes.querySelectorAll('.clip')].filter(node => {
      const bounds = node.getBoundingClientRect();
      return bounds.left < rect.right && bounds.right > rect.left && bounds.top < rect.bottom && bounds.bottom > rect.top;
    }).map(node => node.dataset.id);
    let ids = base;
    const move = next => {
      if (next.pointerId !== event.pointerId) return;
      if (!band && Math.hypot(next.clientX - startX, next.clientY - startY) < 4) return;
      marqueeMoved = true;
      if (!band) {
        band = document.createElement('div');
        band.className = 'marquee';
        band.setAttribute('aria-hidden', 'true');
        lanes.append(band);
      }
      const rect = {
        left: Math.min(startX, next.clientX), right: Math.max(startX, next.clientX),
        top: Math.min(startY, next.clientY), bottom: Math.max(startY, next.clientY)
      };
      Object.assign(band.style, { left: rect.left - box.left + 'px', top: rect.top - box.top + 'px',
        width: rect.right - rect.left + 'px', height: rect.bottom - rect.top + 'px' });
      ids = [...new Set([...base, ...hit(rect)])];
      for (const node of lanes.querySelectorAll('.clip')) node.classList.toggle('selected', ids.includes(node.dataset.id));
    };
    const end = next => {
      if (next.pointerId !== event.pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      band?.remove();
      if (!marqueeMoved) return;
      if (next.type === 'pointercancel') ids = base;
      const first = clips.filter(clip => ids.includes(clip.id)).sort((a, b) => a.at - b.at)[0];
      setSelection(ids, baseAnchor && ids.includes(baseAnchor) ? baseAnchor : first?.id ?? null);
      refresh();
      if (ids.length) notify(ids.length === 1 ? '1 clip selected.' : ids.length + ' clips selected.');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });
  // The click that ends a marquee drag must not also move the playhead.
  lanes.addEventListener('click', event => {
    if (!marqueeMoved) return;
    marqueeMoved = false;
    event.stopPropagation();
  }, true);
}

// The Inspector's line above the anchor clip's controls when several clips are selected.
function appendSelectionSummary(panel) {
  const count = selectedSet().size;
  if (count < 2) return;
  const box = document.createElement('div');
  box.className = 'multi-select';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Selected clips');
  const text = document.createElement('strong');
  text.textContent = count + ' clips selected';
  const actions = [['Delete', false], ['Ripple delete', true]].map(([label, ripple]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.title = label + ' all ' + count + ' selected clips';
    button.onclick = () => removeSelected(ripple);
    return button;
  });
  const hint = document.createElement('p');
  hint.className = 'secondary';
  hint.textContent = 'Showing the main clip. Drag any selected clip to move them together.';
  box.append(text, ...actions, hint);
  panel.append(box);
}
