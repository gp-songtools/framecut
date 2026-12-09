'use strict';

// Working copy of the project in IndexedDB (database "framecut-autosave"). It stays in this browser.
// Media bytes are stored once per content key; the manifest is rewritten on every save, in one transaction.
const autosaveDebounce = 1500;
const autosaveFingerprintBytes = 256 * 1024;
let autosaveTimer = 0;
let autosaveChain = Promise.resolve();
let autosaveDisabled = false;
let autosaveQuotaShown = false;
let autosaveDirtyCopy = false;
let autosaveRestoring = false;
let autosaveLastState = null;
let autosaveDb = null;

function autosaveOpen() {
  autosaveDb ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('framecut-autosave', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('media');
      request.result.createObjectStore('meta');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return autosaveDb;
}

function autosaveDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error('Autosave failed.'));
  });
}

function autosaveRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function autosaveFingerprint(entry, blob) {
  const head = await blob.slice(0, autosaveFingerprintBytes).arrayBuffer();
  const tail = blob.size > autosaveFingerprintBytes ? await blob.slice(-autosaveFingerprintBytes).arrayBuffer() : new ArrayBuffer(0);
  const middle = blob.size > 3 * autosaveFingerprintBytes
    ? await blob.slice(blob.size >> 1, (blob.size >> 1) + 65536).arrayBuffer() : new ArrayBuffer(0);
  const bytes = new Uint8Array(head.byteLength + middle.byteLength + tail.byteLength);
  bytes.set(new Uint8Array(head));
  bytes.set(new Uint8Array(middle), head.byteLength);
  bytes.set(new Uint8Array(tail), head.byteLength + middle.byteLength);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...hash.slice(0, 12)].map(byte => byte.toString(16).padStart(2, '0')).join('') +
    '-' + blob.size + '-' + entry.kind + '-' + entry.id;
}

function formatAutosaveTime(when) {
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(when);
}

function autosaveStatus(text) {
  $('autosaveStatus').textContent = text;
}

function autosaveQuotaError(error) {
  return error && (error.name === 'QuotaExceededError' || error.code === 22);
}

async function writeAutosave(clean) {
  if (autosaveDisabled || openingProject || exporting) return;
  const stateKey = projectEditState();
  const { blob } = buildProjectFileBlob();
  const headerBytes = new Uint8Array(await blob.slice(0, projectHeaderBytes).arrayBuffer());
  const manifestLength = new DataView(headerBytes.buffer).getUint32(projectSignature.length, true);
  const prefix = await blob.slice(0, projectHeaderBytes + manifestLength).arrayBuffer();
  const manifest = JSON.parse(new TextDecoder().decode(prefix.slice(projectHeaderBytes)));
  let offset = projectHeaderBytes + manifestLength;
  const pieces = [];
  for (const entry of manifest.media) {
    const piece = blob.slice(offset, offset + entry.size);
    offset += entry.size;
    pieces.push({ key: await autosaveFingerprint(entry, piece), piece });
  }
  const db = await autosaveOpen();
  const existing = new Set(await autosaveRequest(db.transaction('media').objectStore('media').getAllKeys()));
  const transaction = db.transaction(['media', 'meta'], 'readwrite');
  const done = autosaveDone(transaction);
  const mediaStore = transaction.objectStore('media');
  const keep = new Set(pieces.map(item => item.key));
  for (const { key, piece } of pieces) if (!existing.has(key)) mediaStore.put(piece, key);
  for (const key of existing) if (!keep.has(key)) mediaStore.delete(key);
  const state = currentProjectState().name;
  transaction.objectStore('meta').put({
    prefix, keys: pieces.map(item => item.key), name: state, clips: clips.length,
    savedAt: Date.now(), clean, stateKey
  }, 'current');
  await done;
  autosaveDirtyCopy = !clean;
  autosaveLastState = stateKey;
  return Date.now();
}

function runAutosave(clean = false) {
  autosaveChain = autosaveChain.then(async () => {
    if (autosaveDisabled) return;
    try {
      autosaveStatus('Saving…');
      const when = await writeAutosave(clean);
      autosaveStatus(when ? 'Saved in this browser at ' + formatAutosaveTime(when) : '');
    } catch (error) {
      autosaveStatus('');
      if (autosaveQuotaError(error)) {
        autosaveDisabled = true;
        if (!autosaveQuotaShown) {
          autosaveQuotaShown = true;
          notify('Not enough browser storage to keep a recovery copy. Save project to keep your work.');
        }
      }
    }
  });
  return autosaveChain;
}

function autosaveTick() {
  autosaveTimer = 0;
  if (autosaveDisabled || openingProject || exporting) return Promise.resolve();
  const state = projectEditState();
  if (state === savedProjectState) {
    // Back at the saved state: a stale unsaved copy would only mislead recovery.
    return autosaveDirtyCopy ? deleteAutosave() : Promise.resolve();
  }
  if (state === autosaveLastState) return Promise.resolve();
  return runAutosave(false);
}

function scheduleAutosave() {
  if (autosaveDisabled || autosaveRestoring) return;
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(autosaveTick, autosaveDebounce);
}

function deleteAutosave() {
  autosaveChain = autosaveChain.then(async () => {
    try {
      const db = await autosaveOpen();
      const transaction = db.transaction(['media', 'meta'], 'readwrite');
      const done = autosaveDone(transaction);
      transaction.objectStore('media').clear();
      transaction.objectStore('meta').clear();
      await done;
    } catch { /* nothing to delete or storage unavailable */ }
    autosaveDirtyCopy = false;
    autosaveLastState = null;
    autosaveStatus('');
  });
  return autosaveChain;
}

function clearAutosave() {
  clearTimeout(autosaveTimer);
  autosaveTimer = 0;
  return deleteAutosave();
}

// The saved file now equals the working copy, so recovery has nothing to offer.
function markAutosaveClean() {
  if (autosaveRestoring) return;
  clearTimeout(autosaveTimer);
  autosaveTimer = 0;
  return runAutosave(true);
}

function flushAutosave() {
  if (!autosaveTimer) return;
  clearTimeout(autosaveTimer);
  autosaveTick();
}

async function readAutosaveMeta() {
  try {
    const db = await autosaveOpen();
    return await autosaveRequest(db.transaction('meta').objectStore('meta').get('current'));
  } catch {
    return undefined;
  }
}

async function restoreAutosave(meta) {
  const db = await autosaveOpen();
  const store = db.transaction('media').objectStore('media');
  const parts = [meta.prefix];
  for (const key of meta.keys) {
    const piece = await autosaveRequest(store.get(key));
    if (!piece) throw Error('The recovery copy is incomplete.');
    parts.push(piece);
  }
  const revision = projectRevision;
  autosaveRestoring = true;
  try {
    await openProjectFile(new File(parts, 'recovered.framecut'));
  } finally {
    autosaveRestoring = false;
  }
  if (projectRevision === revision) return false;
  // The project is not in any saved file yet: keep the leave-page warning and keep the copy as unsaved.
  savedProjectState = '\0restored';
  autosaveDirtyCopy = true;
  autosaveLastState = projectEditState();
  autosaveStatus('Restored from the recovery copy saved at ' + formatAutosaveTime(meta.savedAt));
  return true;
}

function askAutosaveRestore(meta) {
  const dialog = $('restoreDialog');
  const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(meta.savedAt);
  $('restoreText').textContent = (meta.name.trim() || 'Untitled project') + ', ' + meta.clips +
    (meta.clips === 1 ? ' clip' : ' clips') + ', last changed ' + when + '.';
  return new Promise(resolve => {
    const finish = answer => {
      $('restoreConfirm').onclick = $('restoreDiscard').onclick = dialog.oncancel = null;
      if (dialog.open) dialog.close();
      resolve(answer);
    };
    $('restoreConfirm').onclick = () => finish(true);
    $('restoreDiscard').onclick = () => finish(false);
    dialog.oncancel = event => { event.preventDefault(); finish(false); };
    dialog.showModal();
    $('restoreConfirm').focus();
  });
}

async function connectAutosave() {
  if (!window.indexedDB) return;
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushAutosave(); });
  window.addEventListener('pagehide', flushAutosave);
  // Name, ratio and mix edits that are not history steps; the tick skips unchanged state.
  for (const type of ['input', 'change', 'pointerup', 'keyup']) document.addEventListener(type, scheduleAutosave, true);
  const meta = await readAutosaveMeta();
  if (!meta || meta.clean || meta.stateKey === projectEditState()) return;
  if (await askAutosaveRestore(meta)) {
    try {
      if (await restoreAutosave(meta)) return;
    } catch (error) {
      notify('Could not restore the recovery copy. ' + error.message);
    }
    return;
  }
  await deleteAutosave();
}
