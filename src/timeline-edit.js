'use strict';

// Close gap and Delete left / Delete right (CapCut's "Close gap", "Delete left", "Delete right").
// The pure gap maths lives in timeline-tracks.js; this file draws the gaps, runs the commands and wires the menus.

const magnetOnReason = 'The main track magnet keeps this track closed up.';
let gapMenuTarget = null;

function laneLabel(lane) {
  if (lane === 'visual') return 'Video';
  if (isVideoTrackId(lane)) return 'Video ' + (Number(lane.slice(1)) + 1);
  const row = document.querySelector('.tracks [data-mix-track="' + CSS.escape(lane) + '"] .track-name');
  return row?.textContent || 'Audio';
}

function laneGapsAllowed(lane) {
  return !(lane === 'visual' && $('magnet').getAttribute('aria-pressed') === 'true');
}

// The lane the Close all gaps commands work on: the selected clip's lane, else the main track.
function gapCommandLane(clip = active()) {
  return (clip && overlapLane(clip)) || 'visual';
}

// Returns null when Close all gaps can run on this lane, else a plain reason.
function closeAllGapsBlocked(lane) {
  if (!laneGapsAllowed(lane)) return magnetOnReason;
  if (!laneGaps(clips, lane).length) return 'There are no gaps on this track.';
  return null;
}

function closeGap(lane, gap) {
  if (!laneGapsAllowed(lane)) return notify(magnetOnReason);
  pause();
  remember();
  closeLaneGap(clips, lane, gap);
  refresh();
  notify('Closed the gap. Press Ctrl Z to undo.');
}

function closeAllGaps(lane) {
  const blocked = closeAllGapsBlocked(lane);
  if (blocked) return notify(blocked);
  pause();
  remember();
  closeAllLaneGaps(clips, lane);
  refresh();
  notify('Closed every gap on ' + laneLabel(lane) + '. Press Ctrl Z to undo.');
}

function renderLaneGaps() {
  const scale = zoom();
  const lanes = new Set(clips.map(overlapLane).filter(Boolean));
  for (const lane of lanes) {
    if (!laneGapsAllowed(lane)) continue;
    const row = document.querySelector('.lane[data-track="' + CSS.escape(lane) + '"]');
    if (!row) continue;
    for (const gap of laneGaps(clips, lane)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'lane-gap';
      button.style.left = gap.start * scale + 'px';
      button.style.width = (gap.end - gap.start) * scale + 'px';
      const size = (gap.end - gap.start).toFixed(2) + ' s';
      button.title = 'Gap of ' + size + '. Right-click or press Enter to close it.';
      button.setAttribute('aria-label', 'Gap of ' + size + ' on ' + laneLabel(lane) + '. Press Enter to close it.');
      button.onkeydown = event => {
        if (event.key !== 'Enter' && event.key !== 'Delete' && event.key !== 'Backspace') return;
        event.preventDefault();
        event.stopPropagation();
        closeGap(lane, gap);
      };
      button.oncontextmenu = event => showGapMenu(event, lane, gap);
      row.append(button);
    }
  }
}

function showGapMenu(event, lane, gap) {
  event.preventDefault();
  event.stopPropagation();
  gapMenuTarget = { lane, gap };
  const menu = $('gapMenu');
  const hide = action => () => {
    menu.hidePopover();
    action();
  };
  $('menuCloseGap').onclick = hide(() => closeGap(lane, gap));
  const blocked = closeAllGapsBlocked(lane);
  const all = $('menuCloseAllGapsHere');
  all.disabled = Boolean(blocked);
  all.title = blocked ?? '';
  all.onclick = hide(() => closeAllGaps(lane));
  if (!menu.matches(':popover-open')) menu.showPopover();
  menu.style.left = clamp(event.clientX, 8, Math.max(8, innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top = clamp(event.clientY, 8, Math.max(8, innerHeight - menu.offsetHeight - 8)) + 'px';
  menu.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
}

// Delete left / right: the clip to cut is the selected one when the playhead is inside it, else the main-track clip there.
function deleteSideTarget() {
  const chosen = active();
  if (canSplitClip(chosen)) return chosen;
  return clips.find(clip => isMainVideo(clip) && canSplitClip(clip)) ?? null;
}

function deleteSideBlocked(side) {
  return deleteSideTarget() ? null : 'Couldn’t delete ' + side + ' at this position. Put the playhead inside a clip.';
}

function deleteSide(side) {
  const target = deleteSideTarget();
  if (!target) return notify(deleteSideBlocked(side));
  pause();
  remember();
  const right = splitClipAtPlayhead(target);
  const removed = side === 'left' ? target : right;
  const kept = side === 'left' ? right : target;
  clips = clips.filter(clip => clip !== removed);
  if (magneticVideo(kept)) packVideoTrack(videoTrackOrder());
  selected = kept.id;
  refresh();
  notify('Deleted the part of “' + clipLabelText(kept) + '” ' + side + ' of the playhead. Press Ctrl Z to undo.');
}

// Enabled state and reasons for the toolbar button and the clip menu entries.
function syncTimelineEditButtons() {
  const blocked = closeAllGapsBlocked(gapCommandLane());
  const button = $('closeGaps');
  button.disabled = Boolean(blocked);
  button.title = blocked ?? 'Close every gap on this track, keeping its first clip in place';
}

function syncClipMenuEdits(clip, editClip) {
  const lane = gapCommandLane(clip);
  const blocked = closeAllGapsBlocked(lane);
  const all = $('menuCloseAllGaps');
  all.disabled = Boolean(blocked);
  all.title = blocked ?? '';
  all.onclick = editClip(() => closeAllGaps(lane));
  for (const side of ['left', 'right']) {
    const item = $(side === 'left' ? 'menuDeleteLeft' : 'menuDeleteRight');
    const reason = canSplitClip(clip) ? null : deleteSideBlocked(side);
    item.disabled = Boolean(reason);
    item.title = reason ?? '';
    item.onclick = editClip(() => {
      if (canSplitClip(active())) deleteSide(side);
      else refresh();
    });
  }
}

function connectTimelineEdit() {
  $('closeGaps').onclick = () => closeAllGaps(gapCommandLane());
}

function timelineEditKey(event) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
  const key = event.key.toLowerCase();
  if (key !== 'q' && key !== 'w') return false;
  event.preventDefault();
  deleteSide(key === 'q' ? 'left' : 'right');
  return true;
}
