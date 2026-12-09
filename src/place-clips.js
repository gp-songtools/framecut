'use strict';

// Pure helpers (no DOM): parse a Video sequence, match chosen files to its scenes, plan clip positions.

function parseVideoSequence(body, stats) {
  const scenes = [];
  let skipped = 0;
  for (const raw of String(body || '').split(/\r\n|\n|\r/)) {
    if (!raw.trim()) continue;
    const match = /^\s*\[(\d+):(\d{2}(?:\.\d+)?)\]\s*(\S.*?)\s*$/.exec(raw);
    if (!match) {
      skipped++;
      continue;
    }
    const name = match[3];
    const number = /^(\d+)_/.exec(name);
    const range = /_(\d+)-(\d+)\.[A-Za-z0-9]+$/.exec(name);
    scenes.push({
      line: scenes.length + 1,
      time: Number(match[1]) * 60 + Number(match[2]),
      name,
      scene: number ? parseInt(number[1], 10) : null,
      startSec: range ? parseInt(range[1], 10) : null,
      endSec: range ? parseInt(range[2], 10) : null
    });
  }
  if (stats) stats.skipped = skipped;
  return scenes;
}

function fileSceneNumber(name) {
  const match = /^0*(\d+)[_\s.-]/.exec(String(name));
  return match ? parseInt(match[1], 10) : null;
}

function sceneMatchesName(scene, name, exactOnly) {
  if (name === scene.name || String(name).toLowerCase() === scene.name.toLowerCase()) return 'name';
  if (!exactOnly && scene.scene != null && fileSceneNumber(name) === scene.scene) return 'number';
  return '';
}

function matchSceneFiles(scenes, files) {
  const byScene = scenes.map(() => -1);
  const how = scenes.map(() => '');
  const used = new Set();
  const take = (sceneIndex, fileIndex, kind) => {
    byScene[sceneIndex] = fileIndex;
    how[sceneIndex] = kind;
    used.add(fileIndex);
  };
  const byName = files.map((file, index) => index).sort((a, b) =>
    files[a].name < files[b].name ? -1 : files[a].name > files[b].name ? 1 : a - b);
  scenes.forEach((scene, i) => {
    const hit = files.findIndex((file, index) => !used.has(index) && file.name === scene.name);
    if (hit >= 0) take(i, hit, 'name');
  });
  scenes.forEach((scene, i) => {
    if (byScene[i] >= 0) return;
    const hit = byName.find(index => !used.has(index) && files[index].name.toLowerCase() === scene.name.toLowerCase());
    if (hit != null) take(i, hit, 'name');
  });
  scenes.forEach((scene, i) => {
    if (byScene[i] >= 0 || scene.scene == null) return;
    const hit = byName.find(index => !used.has(index) && fileSceneNumber(files[index].name) === scene.scene);
    if (hit != null) take(i, hit, 'number');
  });
  return { byScene, how, unmatched: files.map((file, index) => index).filter(index => !used.has(index)) };
}

function sceneLength(scenes, i) {
  const scene = scenes[i];
  if (scene.startSec != null && scene.endSec != null && scene.endSec - scene.startSec > 0) return scene.endSec - scene.startSec;
  const next = scenes[i + 1];
  if (next && next.time - scene.time > 0) return next.time - scene.time;
  return null;
}

// Back-to-back plan in Video sequence order. options: songZero, replace, durations (by file index),
// existing (by scene index: null or {length} for a clip already on the timeline).
// Every slot uses a full file (start 0, end duration) or keeps the clip already there; scenes with
// nothing to place are skipped without leaving a gap.
function planPlacement(scenes, byScene, options = {}) {
  const { songZero = 0, replace = false, durations = [], existing = [] } = options;
  const slots = [];
  const missing = [];
  const unreadable = [];
  let at = songZero;
  scenes.forEach((scene, i) => {
    const file = byScene[i];
    const hasFile = file != null && file >= 0;
    const duration = hasFile ? durations[file] : 0;
    const old = existing[i] || null;
    let slot = null;
    if (hasFile && duration > 0 && (replace || !old)) slot = { scene: i, file, kept: false, length: duration, start: 0, end: duration };
    else if (old) slot = { scene: i, file: -1, kept: true, length: old.length };
    if (hasFile && !(duration > 0)) unreadable.push(i);
    if (!slot) {
      if (!hasFile) missing.push(i);
      return;
    }
    slot.at = at;
    at += slot.length;
    const wanted = sceneLength(scenes, i);
    slot.diff = wanted == null ? 0 : slot.length - wanted;
    slots.push(slot);
  });
  return { slots, missing, unreadable, end: at };
}

// Drive files may report application/octet-stream for a video; fall back to the extension.
function driveVideoType(name, type) {
  const given = String(type || '').toLowerCase();
  if (given.startsWith('video/')) return given;
  if (given && given !== 'application/octet-stream') return '';
  const kinds = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska' };
  return kinds[(/\.([A-Za-z0-9]+)$/.exec(String(name)) || [])[1]?.toLowerCase()] || '';
}

// UI

let placeState = null;

function placeText(node, text, className) {
  const element = document.createElement(node);
  if (text != null) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function placeSongZero() {
  const audio = active();
  if (audio?.track === 'audio') {
    const name = assets.get(audio.asset)?.name || 'the audio clip';
    return {
      zero: audio.at - audio.start,
      text: 'Song time 0 is the start of ' + name + ' on the timeline (' + formatTime(Math.max(0, audio.at - audio.start)) + ').'
    };
  }
  return {
    zero: 0,
    text: 'No audio clip is selected, so song time 0 is the start of the timeline. ' +
      'To line clips up with the song, select the full-song audio clip first.'
  };
}

function openPlaceFilePicker() {
  $('placeFiles').click();
}

// fileList holds File objects, or lazy Drive entries {name, size, type, driveId} that are downloaded when Place is clicked.
function startPlaceClips(fileList, options = {}) {
  const spec = activeFramecutSongSpec();
  const stats = {};
  const scenes = parseVideoSequence(spec?.video, stats);
  const files = [...fileList].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  if (!files.length) return;
  placeState = { scenes, files, stats, match: matchSceneFiles(scenes, files), zero: placeSongZero(), busy: false, done: false,
    source: options.source || 'local', folderLabel: options.folderLabel || '' };
  renderPlaceDialog();
  const dialog = $('placeDialog');
  if (!dialog.open) dialog.showModal();
}

function renderPlaceDialog() {
  const state = placeState;
  const { scenes, files, match } = state;
  $('placeZero').textContent = state.zero.text;
  $('placeSource').hidden = state.source !== 'drive';
  $('placeSource').textContent = state.source === 'drive' ? 'Clips from Google Drive: ' + state.folderLabel + '. Only the matched files are downloaded.' : '';
  const list = $('placeScenes');
  list.replaceChildren();
  scenes.forEach((scene, i) => {
    const item = placeText('li');
    const file = match.byScene[i];
    item.append(placeText('span', formatTime(scene.time) + ' ' + scene.name, 'place-scene'));
    if (file < 0) item.append(placeText('span', 'Missing', 'spec-stale'));
    else item.append(placeText('span', files[file].name + (match.how[i] === 'number' ? ' (matched by scene number)' : '')));
    list.append(item);
  });
  $('placeSkippedLines').hidden = !state.stats.skipped;
  $('placeSkippedLines').textContent = state.stats.skipped
    ? state.stats.skipped + (state.stats.skipped === 1 ? ' line' : ' lines') + ' in the Video sequence could not be read and were skipped.' : '';
  $('placeUnmatched').hidden = !match.unmatched.length;
  const unmatched = $('placeUnmatchedList');
  unmatched.replaceChildren(...match.unmatched.map(index => placeText('li', files[index].name)));
  $('placeMagnetNote').hidden = $('magnet').getAttribute('aria-pressed') !== 'true';
  const matched = match.byScene.some(index => index >= 0);
  $('placeOptions').hidden = state.busy || state.done;
  $('placeScenesBox').hidden = state.done;
  $('placeResult').hidden = !state.done;
  $('placeGo').hidden = state.done;
  $('placeGo').disabled = !matched || state.busy;
  $('placeCancel').textContent = state.done ? 'Close' : 'Cancel';
  $('placeCancel').disabled = state.busy;
}

function placeClipForScene(scene) {
  return clips.filter(clip => clip.track === 'visual' && (clip.specScene
    ? clip.specScene === scene.name
    : sceneMatchesName(scene, assets.get(clip.asset)?.name || '', false)));
}

async function runPlaceClips() {
  const state = placeState;
  if (!state || state.busy) return;
  pause();
  state.busy = true;
  renderPlaceDialog();
  const replace = $('placeReplace').checked;
  const mute = $('placeMute').checked;
  const { scenes, files, match } = state;
  const revision = projectRevision;
  const notPlaced = [];
  const loaded = new Map();
  const durations = [];
  const wanted = [...new Set(match.byScene.filter(index => index >= 0))];
  // Google's sign-in popup must open from this click, so start it before any other await.
  let signInError;
  if (wanted.some(index => files[index].driveId)) {
    try { await SongDrive.signIn(); } catch (error) { signInError = error; }
  }
  for (const [n, index] of wanted.entries()) {
    let file = files[index];
    if (file.driveId) {
      notify('Downloading ' + (n + 1) + ' of ' + wanted.length + ': ' + file.name + '…');
      try {
        if (signInError) throw signInError;
        const type = driveVideoType(file.name, file.type);
        if (!type) throw Error('not a video file');
        const blob = await SongDrive.download(file.driveId);
        file = new File([blob], file.name, { type: driveVideoType(file.name, blob.type) || type });
      } catch (error) {
        if (revision !== projectRevision) {
          $('placeDialog').close();
          return;
        }
        notPlaced.push(files[index].name + ': failed to download (' + driveError(error) + ')');
        continue;
      }
    }
    notify('Loading clips… ' + (n + 1) + ' of ' + wanted.length);
    try {
      if (!file.type.startsWith('video/')) throw Error('not a video file');
      const assetId = id();
      const asset = await loadMediaAsset(file, assetId);
      if (revision !== projectRevision) {
        releaseMediaAsset(asset);
        state.busy = false;
        $('placeDialog').close();
        return;
      }
      assets.set(assetId, asset);
      loaded.set(index, assetId);
      durations[index] = asset.duration;
    } catch (error) {
      if (revision !== projectRevision) {
        $('placeDialog').close();
        return;
      }
      notPlaced.push(files[index].name + ': failed to load (' + String(error.message).replace(files[index].name, '').trim() + ')');
    }
  }
  const magnet = $('magnet').getAttribute('aria-pressed') === 'true';
  const existingByScene = scenes.map(scene => placeClipForScene(scene).sort((x, y) => x.at - y.at));
  const plan = planPlacement(scenes, match.byScene, {
    songZero: state.zero.zero, replace, durations,
    existing: existingByScene.map(list => (list.length ? { length: length(list[0]) } : null))
  });
  const slots = plan.slots;
  const keptClips = new Set(slots.filter(slot => slot.kept).map(slot => existingByScene[slot.scene][0]));
  const remove = new Set();
  slots.forEach(slot => {
    if (!slot.kept) existingByScene[slot.scene].forEach(clip => remove.add(clip));
  });
  const placed = slots.map(slot => (slot.kept
    ? existingByScene[slot.scene][0]
    : { id: id(), track: 'visual', asset: loaded.get(slot.file), at: 0, start: 0, end: slot.end, volume: mute ? 0 : 1, specScene: scenes[slot.scene].name }));
  const usedAssets = new Set(placed.map(clip => clip.asset));
  for (const assetId of loaded.values()) {
    if (usedAssets.has(assetId)) continue;
    releaseMediaAsset(assets.get(assetId));
    assets.delete(assetId);
  }
  const notes = [];
  let total = 0;
  if (placed.length) {
    remember();
    clips = clips.filter(clip => !remove.has(clip));
    const others = clips.filter(clip => clip.track === 'visual' && !placed.includes(clip));
    total = plan.end - state.zero.zero;
    let start = Math.max(0, state.zero.zero);
    for (let moved = true; moved;) {
      moved = false;
      for (const clip of others) {
        const end = clip.at + length(clip);
        if (clip.at < start - 1e-6 && end > start + 1e-6) {
          start = end;
          moved = true;
        }
      }
    }
    if (start > Math.max(0, state.zero.zero) + 1e-6) notes.push('The run starts at ' + formatTime(start) + ', after a clip that was already there.');
    let cursor = start;
    placed.forEach(clip => {
      clip.at = cursor;
      cursor += length(clip);
    });
    const after = others.filter(clip => clip.at >= start - 1e-6);
    if (after.length) {
      const first = Math.min(...after.map(clip => clip.at));
      if (first < cursor - 1e-6) {
        after.forEach(clip => { clip.at += cursor - first; });
        notes.push('Clips that were already on the track after this point moved later, so nothing overlaps.');
      }
    }
    clips.push(...placed.filter(clip => !keptClips.has(clip)));
    if (magnet) {
      const rank = new Map(placed.map((clip, index) => [clip, index + 1]));
      packVideoTrack(clips.filter(clip => clip.track === 'visual').sort((a, b) => a.at - b.at || (rank.get(a) || 0) - (rank.get(b) || 0)));
      if (placed[0].at > 1e-6 || start > 1e-6 || state.zero.zero > 1e-6) notes.push('The magnet is on, so the video track starts at 0 and the clips may not line up with song time.');
    }
    selected = placed[0].id;
    seek(placed[0].at);
    if (duration() * zoom() > $('scroll').clientWidth) {
      fitZoom(true);
      zoomChosen = false;
    }
    refresh();
  }
  renderBin();
  state.busy = false;
  state.done = true;
  const sceneLabel = scene => (scene.scene != null ? 'Scene ' + String(scene.scene).padStart(2, '0') : scene.name);
  const lengthNotes = slots.filter(slot => Math.abs(slot.diff) >= 0.05).map(slot =>
    sceneLabel(scenes[slot.scene]) + ' clip is ' + Math.abs(slot.diff).toFixed(1) + ' s ' + (slot.diff > 0 ? 'longer' : 'shorter') + ' than the scene');
  plan.unreadable.forEach(index => notPlaced.push(scenes[index].name + ': the file has no readable length'));
  notify(placed.length ? 'Placed ' + placed.length + (placed.length === 1 ? ' clip.' : ' clips.') : 'No clips were placed.');
  renderPlaceResult(placed.length, total, plan.missing.map(index => scenes[index].name), notPlaced, lengthNotes, notes,
    match.unmatched.map(index => files[index].name));
  renderPlaceDialog();
}

function renderPlaceResult(count, total, missing, notPlaced, lengthNotes, notes, unmatched) {
  const box = $('placeResult');
  box.replaceChildren(placeText('p', count === 0 ? 'No clips were placed.'
    : 'Placed ' + count + (count === 1 ? ' clip' : ' clips') + ' back to back, ' + formatTime(total) + ' in all.'));
  notes.forEach(text => box.append(placeText('p', text, 'spec-note')));
  const group = (title, items) => {
    if (!items.length) return;
    box.append(placeText('p', title, 'spec-stale'));
    const list = placeText('ul');
    list.append(...items.map(text => placeText('li', text)));
    box.append(list);
  };
  group('Missing scenes (skipped, no gap left):', missing);
  group('Not placed:', notPlaced);
  group('Clip length compared with the scene (for information):', lengthNotes);
  group('Files that matched no scene:', unmatched);
}

async function removePlacedClips() {
  const placed = clips.filter(clip => clip.specScene);
  if (!placed.length) return;
  const count = placed.length + (placed.length === 1 ? ' clip' : ' clips');
  if (!await confirmDialog('Remove the ' + count + ' placed from the song spec? The media stays in the bin.',
    'Remove ' + count, 'Remove placed clips')) return;
  const left = clips.filter(clip => clip.specScene);
  if (!left.length) return;
  pause();
  remember();
  clips = clips.filter(clip => !clip.specScene);
  if (left.some(clip => clip.track === 'visual') && $('magnet').getAttribute('aria-pressed') === 'true') {
    packVideoTrack(videoTrackOrder());
  }
  if (!clips.some(clip => clip.id === selected)) selected = null;
  refresh();
  notify('Removed ' + count + ' placed from the song spec. Press Ctrl Z to undo.');
}

function connectPlaceClips() {
  $('placeFiles').onchange = () => {
    const files = [...$('placeFiles').files];
    $('placeFiles').value = '';
    if (files.length) startPlaceClips(files);
  };
  $('placeGo').onclick = runPlaceClips;
  $('removePlaced').onclick = removePlacedClips;
  $('placeCancel').onclick = () => $('placeDialog').close();
  $('placeDialog').addEventListener('cancel', event => {
    if (placeState?.busy) event.preventDefault();
  });
  $('placeDialog').addEventListener('close', () => {
    placeState = null;
    $('placeReplace').checked = false;
    $('placeMute').checked = true;
  });
}
