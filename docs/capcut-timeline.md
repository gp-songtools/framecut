# How CapCut desktop handles basic timeline editing

Static analysis of the installed Windows app, CapCut **9.7.1.4203**, done on 2026-12-09. It covers the main-track magnet, snapping, the common edit commands, removing media, playback across a plain cut, and autosave. It is a companion to `docs/capcut-transitions.md` and uses the same files and labels.

## Short answers

| Question | Answer | Confidence |
| --- | --- | --- |
| Main track with the magnet on? | Clips are packed end to end from 0. Every insert, delete, trim and speed change on the main track calls one "re-pack" routine that recomputes all start times from the durations, so following clips move up or back and no gap survives. | Re-pack routine and its callers verified. That the gate is the magnet flag is inferred (shared accessor). |
| Main track with the magnet off? | Gaps are allowed. A draft-compatibility script reports "segments on main track are discontinuous" only when `maintrack_adsorb` is false. | Verified. |
| Where do added clips go? | At the playhead. Several clips are added as one operation. On the main track with the magnet on they are inserted and the track is re-packed. | Playhead placement verified for click-add. Order and full length inferred. |
| Snapping? | On by default, stored per user (`timeline_settings` / `adsorb_enabled`) and separate from the magnet. A dragged clip's start and end both snap to other clips' starts and ends within **6 pixels** at the current zoom. The playhead shows a snapped state. | Edge pairs and 6 px verified. Markers and beats unknown. |
| Delete vs ripple delete? | Both exist as separate commands. With the magnet on, a plain delete on the main track already closes the gap. "Delete left" and "Delete right" split at the playhead and remove one side. There is a "Close gap" command for gaps. | Commands verified. Exact keyboard bindings unknown. |
| Removing a library item that is in use? | Not settled. The draft keeps its own material list and the timeline can be deleted without touching the library, which suggests the two are independent. | Unknown. |
| Next clip at a plain cut? | A preload manager opens and seeks a reader for the next clip shortly before the cut (a 200 ms window is hard-coded in the scheduler), keeps at most 2 ready preload tasks, and hands the prepared reader over at the cut. A global decoder pool exists behind a setting. | Scheduler constants and log strings verified. Default lead time inferred. |
| Autosave and recovery? | Each save writes the draft JSON through a file transaction. A separate backup manager keeps timestamped copies (`.save.bak`, `.close.bak`, `.load.bak`, `.restore.bak`) with a default interval of 600 (units not verified). After a crash the app shows "CapCut quit unexpectedly" and "Do you want to recover the unsaved project?". | Names and defaults verified. Trigger frequency unknown. |

## Scope, method and labels

Inspected read-only: `%LOCALAPPDATA%\CapCut\Apps\9.7.1.4203\` (program folder only). User Data, drafts, caches and media were not opened. CapCut was not run.

| File | Role | SHA-256 |
| --- | --- | --- |
| `videoeditor.dll` | Draft and timeline model (`lvve`, `lyra`) | `5b10d494602e1b31226bfe4e408788a07a0a2f7ba16a8dabc672277005218512` |
| `cccreator.dll` | Playback engine (`vesdk`, `TE*`) | `bc706ec9adafe474bd0d3a105470ab8e0b7386beb0dd301842a6fe4a69299897` |
| `VECreator.dll` | Desktop UI, including the timeline view models and embedded QML | `492f40554f2405dc91867953d7fe51bf546d8dfa4d1417aeb22d34e3166827d8` |
| `Resources\po\en.po` | English UI text | `36e60ace2f9dd8288900a86b2d0024c818b2e1ddd0c34b56e81d8ecf43af5f89` |

The hashes match the files analysed for `docs/capcut-transitions.md`.

Tools:

- REA `inspect_native_exports` for file identity and the export inventory of `videoeditor.dll` (33,105 exports at 22,600 addresses; evidence `ev_dc1bc1e4…`). REA evidence lives in the session that produced it.
- Small Python scripts in a scratch folder: an export and import parser, a rip-relative `LEA` scanner that maps strings to the functions that load them (function bounds from `.pdata`), and `capstone` disassembly. REA's decompiler was not run on these DLLs (73 to 281 MB).
- The UI's QML is stored in `VECreator.dll` as Qt resources, mostly zlib-compressed. 2,067 QML and JavaScript files were extracted to the scratch folder for reading. They are not in this repository.

Addresses below are RVAs. "String" means text read from the file.

- **Verified**: read directly in the shipped code, data or text. This is static evidence, not observed behaviour.
- **Inferred**: a conclusion drawn from verified facts.
- **Unknown**: the evidence does not settle it.

Many small accessors share one address (identical code folding). In particular `Config::get_maintrack_adsorb` (`videoeditor.dll` `0x140f30`) is one of 39 exported names at that address, so a call to it cannot be told apart from the other 38 by address alone.

In CapCut's code "adsorb" (and sometimes "absorb") means both the main-track magnet (`maintrack_adsorb`) and auto snapping (`adsorb_enabled`).

## 1. Main track and magnet

### Verified

- The draft stores the magnet as `config.maintrack_adsorb`. A default draft template in `VECreator.dll` sets `"maintrack_adsorb":true`. The model has `Config::set_maintrack_adsorb` and a `GlobalConfigClient::setMainTrackAdsorb` request (`videoeditor.dll` `0x179efb0`, undo action `DRAFT_SET_MAIN_TRACK_ADSORB_ACTION`).
- UI text: "Main track magnet", "Turn on main track magnet", "Main track is locked. Couldn't turn on main track magnet." (`pc_main_rail_locked_magnetic_attraction_cannot_turnd_on`), and "Main track magnet can't be turned off when using transcript-based editing" (`pc_text_cut_mode_lock_cant_change`).
- UI text `main_quick_cut_keep`: "When the main track magnet is turned on, clips remain connected after parts are deleted."
- The main track is the first track. A downgrade-compatibility Lua script embedded in `videoeditor.dll` (string at `0x31f2520`, version gate `44.0.0`) reads `project.tracks[1]` as the main track. When `maintrack_adsorb == false` it walks the main-track segments and fails with "segments on main track are discontinuous" if any `target_timerange.start` is greater than the previous segment's end. So gaps on the main track are possible with the magnet off. The check does not run when the magnet is on.
- `DraftUpdate::adjust_track_target_start_time` (`0x10b7360`) lays out a track's start times from segment durations, back to back (see `capcut-transitions.md`, section 1). It is called from:
  - `DraftUpdate::insert_segment` (`0x10bd1b0`, call at `0x10bd371`), after a check that reads a boolean through the shared accessor at `0x140f30`.
  - `DraftUpdate::remove_segment` (`0x10c16e0`, call at `0x10c193d`) and `DraftUpdate::clip_segment` (`0x10ba280`, call at `0x10bab70`), when `find_edit_draft_rule_config(track type, …)` (`0x10402a0`) returns 1. That function looks up a rule table built at startup; its contents were not recovered.
  - `DraftUpdate::update_segment_time_range` (`0x10c5f10`) and `update_segment_time_range_by_source` (`0x10c7000`), plus about 20 unnamed callers.
- `normalizeAdsorbedMainTrackAfterTimeRangeUpdate` (`0x2301380`, in `lyra\service\patch\helper\timeline_edit_operator`) does: if the shared boolean is set, find the segment's track; if it is the main track, call `adjust_track_target_start_time`, then `update_draft_duration_if_needed`, and log "[TimelineEditOperator] normalized adsorbed main track after duration update".
- A repair task "fix other main track to sub video track" (`0x10cb140`) keeps only one main track; `main_track_duplicate_repair_task.cpp` and "[DraftError] main track duplicated" exist.
- UI logs for the UI side of the magnet: "cut segment in main track with absorb" (in `MainTimeLineSegmentViewModel::cutLeftStarted`, `VECreator.dll` `0x26b52b0`), "handle linkage for main track absorb", "main track absorb opened".
- Linkage is a separate setting: "When linkage is turned on, the selected items will move or get deleted with the clips on the main track." It can cover text, stickers, effects, filters, adjustments, audio, sound effects, text to speech and overlay clips (`pc_maintrack_linkage_panel_cliptype_*`).

### Inferred

- The boolean read through `0x140f30` in `insert_segment` and the normalisation function is `maintrack_adsorb`. The function name says "adsorbed main track" and the address is the exported `get_maintrack_adsorb`, but 38 other accessors share it.
- With the magnet on, every edit that changes a main-track clip's length or presence ends in a full re-pack: insert pushes later clips right, delete pulls them left, trim and speed changes move everything after the edited clip. The track starts at 0 and never has gaps.
- With the magnet off, insert, delete and trim leave other main-track clips where they are, so gaps appear. Insert onto an occupied range is handled by the "track mode" placement code (section 4).
- The first clip on the main track starts at 0 with the magnet on, because the re-pack lays out from 0.

### Unknown

- The contents of the edit-draft rule table, so whether delete and trim re-pack depends on the magnet alone or also on track type.
- Whether a main-track move with the magnet on is an insert at the drop point (clips swap order) or a plain move. Strings "handle drag on main track" and `RippleMoveSegments` exist, but the drop logic was not followed.

## 2. Adding several clips at once

### Verified

- Click-to-add from the media panel goes through `MainTimeLineCanvasUtilsModelImpl::clickResourcesAdd` (`VECreator.dll` `0x2685120`). It logs "click resource add, track type: %d, material count: %d" (several materials in one call) and fails with "timeline or canvas or cursor is null", so it needs the playhead ("cursor").
- For one resource kind (an anchor property read from the resource) the start time is shifted relative to the playhead: "before" subtracts the clip duration, "center" subtracts half of it, "after" leaves it. So the playhead is the reference time.
- Dropping files from Explorer calls `viewModel.importFiles(dropArea, drop.urls)` with the whole list (QML).
- Placement logs: "add segment, start time: %ld, track index: %d, new track: %s, track type: %d" (`0x267cc60`), "cannot place on upper track, create new track" and "track mode placement above main: %s, place track index: %d" (`0x268d6e0`), "operate_failed.click_add, track full".

### Inferred

- Several clips are added in one operation, in the order given (selection order in the panel, list order on drop), one after another starting at the playhead.
- Each clip keeps its full source length. No code was found that trims an added clip to fit, and the magnet re-pack uses each segment's own duration.
- On the main track with the magnet on, the batch is inserted at the playhead and the re-pack pushes later clips right. With the magnet off, or on other tracks, clips that would overlap existing ones go to a new track above.

### Unknown

- Whether a playhead inside a main-track clip inserts at that clip's start, its end, or the nearer boundary. The before/center/after code above applies to a resource anchor, not to that choice.

## 3. Snapping

### Verified

- Auto snapping is a toggle ("Auto snapping", "Turn on auto snapping", toolbar icons `auto_snapping_on.svg` and `auto_snapping_off.svg`). The model `MainTimeLineAdsorbModelImpl` (`main_timeline_adsorb_impl.cpp`) reads it from `timeline_settings` / `adsorb_enabled` in its constructor (`0x2a0b760`), so the choice is per user, not per draft. It is separate from the main-track magnet.
- `MainTimeLineAdsorbModelImpl::adsorbSegment` (`0x2a0d3f0`) computes the threshold as `trunc(6.0 / scale)` where `scale` comes from a view-model method that is also used to convert time to pixels (`0x2a0eeeb` multiplies a time by it). So the snap distance is **6 pixels** at the current zoom, converted to time.
- For each other segment on the candidate track (segments with a flag at offset `0x23a` are skipped) it tests, in this order: dragged start vs other start, dragged end vs other end, dragged start vs other end, dragged end vs other start. The first match within the threshold wins.
- A second helper (`0x2a0ecf0`, same 6 px) snaps to the midpoint of a range for one segment kind (type id 45), with separate switches for snapping the dragged start and end.
- The playhead has a snapped state: `cursor.viewModel.adsorbed` switches the playhead head icon to `header_adsorb_pressed.svg` and colours the line with the brand colour (QML).
- A UI seek log ("viewmodel seekToTrackLayoutTime requestedLayoutTime:%lld resolvedLayoutTime:%lld … snapped:%d") shows that a requested playhead time can be snapped before seeking.

### Inferred

- Snapping applies while dragging and while trimming (the adsorb model is passed to the drag-and-drop code; "operate_failed.drag_drop canvas or adsorb_model … is null").
- The playhead is a snap target for clip edges, and clip edges are snap targets when dragging the playhead.

### Unknown

- Whether markers and beat points are snap targets. Markers (`timeline_time_mark_*`) and beats ("Auto mark beats", `SoundBeatsItem::beatTimeToPos`) exist, but no snapping code was tied to them.
- Whether the snap threshold changes with screen DPI.

## 4. Edit commands, multi-select and tracks

### Verified

- Split: "split segment in main track by default", "no select segment: split segment in main track" (`0x23bfc80`). With nothing selected, split cuts the main-track clip under the playhead. Refused when the main track is locked.
- Delete left and delete right: "Delete left", "Delete right", "Couldn't delete left at this position". Text `main_quick_cut_keep` describes them as shortcuts that delete part of a clip.
- Ripple delete and ripple move are separate operations: `MultiChoiceClient::rippleDeleteSegments` (`0x17bb730`) and `rippleMoveSegments` (`0x17bb940`), errors "ripple move request has invalid time range" and "Ripple would overflow the timeline." (`VECreator.dll`). They are also exposed to the built-in agent (`RippleDeleteTool`, `RippleMoveTool`).
- Close gap: "Close gap" (`pc_close_gap`), `MultiChoiceClient::multiMoveCloseGapSegments` (`0x17ba260`), a remote switch `timeline_close_gap.enable`, and a QML layer that highlights gaps (`MainTimeLineCloseGapViewModel`).
- Trim handles: each clip has left and right trim handles (`cutLeftStarted` … `cutLeftFinished`, cursor `cutLeft.svg`). Where two clips touch, an "adjoin cut" handle trims both at once (`MainTimeLineTrackViewModel::adjoinCutStart`, `0x2654340`), which is a rolling edit.
- Copy and paste: `CommonClient::pasteSegment`, `MultiChoiceClient::multiCopySegments`, `multiPasteSegments`, `CopyMoveSegmentCache`, attribute copy and paste (`attribute_copy_paste.cpp`). Paste logs "paste placement on track mode, above main: %s, target track count: %d" (`0x268bd70`) and `handleToMainTrackTrackModePaste` (`videoeditor.dll` `0x2085d90`).
- Multi-select: `MultiChoiceClient` handles move, copy, paste, ripple delete, ripple move and close gap for several segments; `multiTrackModeMoveSegments` moves a selection spanning tracks.
- Moving between tracks: "drag segment drop, track info count: %d track mode: %s", "handle drop on track mode", "cannot place on upper track, create new track".
- Overlays: overlay video tracks are called "vice" or sub video tracks. Transitions are main-track only ("Transitions can only be added to main track."), and a repair path notes "Transition of picture-in-picture lost". `DraftUpdate::modify_render_index_paste_to_sub` adjusts render order when pasting onto an overlay track.

### Inferred

- Plain delete on a main-track clip with the magnet on behaves like ripple delete, because `remove_segment` ends in the re-pack. On other tracks, or with the magnet off, it leaves a gap.
- Paste and drop that would overlap an existing clip place the clip on a free or new track above ("track mode"), rather than overwriting.
- Duplicate is copy plus paste at the clip's end. No separate segment-duplicate command was found (the "Duplicate" string is for projects).

### Unknown

- Keyboard bindings for each command.
- Whether a moved overlay clip can be dropped onto the main track with the magnet on (strings "check can place on main track: %s" and "need main track: %s" exist).

## 5. Removing a library item that is in use

### Verified

- The draft keeps its own material list (`materials.videos`, referenced by segment `material_id`). `DraftStore::removeMaterial` and `removeMaterialByID` (`0x12df950`) exist in the model.
- Deleting a whole timeline says "Everything on this timeline will be deleted. You can still find the clips in the media panel."
- The media panel marks items on the timeline as "Added" (`pc_added`).
- Missing media has its own handling: `Resources\lost-material.jpg`, "Clips lost on current timeline", "Error: local material lost", "Link the media files or delete the corresponding clips."

### Inferred

- The library and the timeline are independent lists, so removing a library item probably does not delete clips that use it.

### Unknown

- What CapCut does when a library item in use is removed: whether it warns, refuses, removes the clips, or keeps them. No confirmation text for this case was found. A runtime test would settle it.

## 6. Playback across a plain cut

All addresses are in `cccreator.dll`.

### Verified

- The engine has a preload subsystem: `TEPreloadManagerFirst.cpp`, `TEPreloadManagerRuntime.cpp`, `TEGlobalPreloadDispatch.cpp`, `TEPreloadTask.cpp`, `TEAudioReaderUnitPreloader.cpp`, queue names `VE-preloadManagerQueue` and `VE-AudioReaderUnitPreloadQueue`.
- `findNextPreloadTargetClipOpt` (`0x652320`) looks up the next fragment boundary and compares it with the current play time plus **200,000 µs** (`add rax, 0x30d40` at `0x6527f4` and `0x652843`). It logs "[OPT] Schedule clip preload sourceClipPath = %s, current play time = %lld preload time = %lld". The reverse-play version is `findReverseNextPreloadTargetClip` (`0x64ea80`).
- `parserPreloadStrategy` (`0x64bd30`) reads a JSON strategy with `availableMemory`, `preloadAdvancedTime`, `720PUseSoftDecoder`, `preloadMaxNum`, `enablePredictStrategy` and `predictRatio`.
- "ready preload tasks is limit max 2" (`0x666a40`) and "preload number reach max" cap the number of prepared clips.
- The preload task opens the next clip and seeks it to its trim point: "preload next clip start to seek", "preload success with seek, mCanceled:%d, trimPos:%lld, currentTime:%lld", "preload next clip success without seek" (`0x66cea0`).
- At the cut the prepared reader is reused: "preload success, reuse reader", "before seek clip, bSeekReady:%d, GetReaderPreload:%d, trimpos:%lld, getReaderCost:%lld", "try reunit video reader, fromPreload:%d".
- A first-frame preload exists for the start of playback ("start first reader preload", setting `ve_enable_first_reader_preload_preview`).
- Settings that shape this: `ve_enable_global_decoder_pool` (`setDecoderPoolSize`, `resetDecoderPool`, `DecoderPool`), `ve_opt_video_decoder_reuse_preload`, `ve_enable_memory_based_preload_time`, `ve_stop_preload_timeout`, `ve_forbidden_clip_preload`, `veabtest_crossplat_maxPreloadReaderCnt`, `veabtest_enable_preload_use_frame_cache`.
- Unused preloaded readers are dropped (`clearUnusedPreloadReader`) and there is a cap "preloaded reader unit size exceeded max" (`0x627af0`). Audio has its own reader preloader.

### Inferred

- Before a plain cut the engine opens a reader for the next clip, creates its decoder and seeks it to the clip's in-point in the background, so the first frame after the cut is ready. At most two clips are prepared ahead.
- The lead time is `preloadAdvancedTime` from the strategy JSON, with 200 ms as the built-in window when no strategy is set.
- With the global decoder pool on, decoders are reused across clips rather than created at each cut.

### Unknown

- The default values in the preload strategy and which `ve_*` switches are on in this install (they come from remote settings).
- Whether the preview drops, repeats or waits for a frame when the preload is late.

## 7. Autosave and recovery

### Verified

- Every draft save goes through `DraftStore::saveDraftJsonSync` (`videoeditor.dll` `0x12e5d10`): it starts an `IOManager` transaction, writes the draft files with `DraftIO::writeRawDraftFile`, commits, and copies files with "[draft save] saveDraftJsonSync copy_file exception…" on failure. Backup names include `draft_content.json.bak`, `draft_info.json.bak`, `template.json.bak` and `draft.extra.bak`.
- A backup manager (`draft_backup_manager.cpp`, `DraftBackupManager::backupDraftJsonFileAsync`) writes copies into a `projectBackUp` folder, named `<name>_<yyyyMMddhhmmss>` plus one of `.save.bak`, `.close.bak`, `.load.bak`, `.restore.bak` or `.default.bak` (`0x533d630`). Old copies are removed above a count limit ("remove old backup file %s ret: %d, curFileCount: %d, limitCount: %d").
- Its settings (`0x534c1e0`): `draft_backup_manager.enabled` (default false), `draft_backup_config.load_draft_count_list`, `save_draft_count_list`, `close_draft_count_list` (no built-in default), and `draft_backup_config.save_draft_interval` (default **600**). Others: `draft_backup_config.auto_restore_enable`, `draft_backup_config.show_restore_dialog`.
- Closing the window saves: "[draft save] save draft start", "[draft save] need save draft:%d" (in `MainWindowViewModel::realClose`, `0x5831a70`).
- UI text: "Auto saved: %1" (`pc_auto_save_local`), "Project edited will be saved automatically." (`pc_draft_auto_save`), "CapCut quit unexpectedly" (`pc_abnormal_exit_detected`), "CapCut exited unexpectedly" (`pc_quit_unexpect`), "Do you want to recover the unsaved project?" (`pc_whether_to_restore_unsaved`).
- Restore logs: "[back up] create draft from backup: %s, status:%d", "[back up] restore %s to draft[%s] %d", "[draft load] restore draft start".

### Inferred

- Ordinary autosave writes the draft after edits (the "Auto saved: time" label updates), not on a fixed timer; the transaction makes each write all-or-nothing.
- `save_draft_interval` = 600 is in seconds, so a timed backup copy at most every 10 minutes, when the backup manager is switched on remotely.
- After a crash, the next start detects the abnormal exit and offers to restore the unsaved project from the newest backup.

### Unknown

- How soon after an edit an autosave runs (debounce or interval).
- How an abnormal exit is detected (a marker file or the crash handler `VECrashHandler.exe`).
- The units of `save_draft_interval` and the remote values of the count lists.

## How to settle the open questions

A runtime test with generated media would settle most of the unknowns. It needs someone to run CapCut, which creates a draft in User Data, so it was not part of this inspection.

1. Import three short colour-bar clips with burned-in names. Put the playhead inside the second clip and add two clips at once, with the magnet on and then off. Note where they land and in what order.
2. With the magnet off, leave a gap on the main track, then turn the magnet on and see whether the gap closes at once or at the next edit.
3. Drag a clip slowly towards a marker and a beat point to see whether it snaps.
4. Delete a library item that is used on the timeline and record the dialog and the result.
5. Make an edit and watch the draft folder's modified times to measure the autosave delay. Kill the process and restart to see the recovery prompt.
