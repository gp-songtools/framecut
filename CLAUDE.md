# Framecut

## Project summary

- Framecut is a browser-based video editor built with vanilla JavaScript, Canvas 2D, Web Audio, WebAssembly, and MediaRecorder. `build.py` bundles `src/` into a standalone `index.html` for offline use and GitHub Pages.

## Commands

- Run commands from the directory containing `build.py`. The current Windows checkout is `C:\Users\pcare\Framecut\Framecut`.
- Build on Windows with `py build.py`. Use `python build.py` on the GitHub Actions Ubuntu runner with Python 3.12. The build uses only Python’s standard library.
- If the sandboxed Windows launcher reports `No installed Python found!`, run `py` with approved host access to the installed Python.
- Open the generated page in Chrome with `& 'C:\Program Files\Google\Chrome\Application\chrome.exe' (Resolve-Path .\index.html).Path` in PowerShell.
- For a served check, run `py -m http.server 8765 --bind 127.0.0.1` and open `http://127.0.0.1:8765/` in Chrome.
- Syntax-check changed JavaScript with `node --check src/editor.js`, substituting each changed file. There is no checked-in lint or test runner.
  Run `node --test tests/lyrics-timing.test.js` for lyric alignment regressions.
- Test the edited flow in desktop Chrome using generated media. For rendering changes, check preview and an actual export. Inspect the streams with `ffprobe -v error -show_entries stream=codec_type,codec_name -of compact output.webm`.
- On an authorized release, run `git push origin main`. Confirm `origin` is `https://github.com/gp-songtools/framecut.git` first.
- Dispatch the existing workflow with `gh workflow run pages.yml --repo gp-songtools/framecut --ref main` when an authorized redeploy is needed.
- Find the run with `gh run list --repo gp-songtools/framecut --workflow pages.yml --limit 1`. Monitor it with `gh run watch <run-id> --repo gp-songtools/framecut --interval 8 --exit-status`.
- Smoke-test the deployed change at `https://gp-songtools.github.io/framecut/` after the build and deploy jobs succeed.

## Architecture and key files

- Follow `design-system/framecut/MASTER.md` (tokens, track colours, type, components) and `design-system/framecut/pages/editor.md` (layout plan) for UI changes. UI fonts (Space Grotesk, Atkinson Hyperlegible Next) live in `src/ui-fonts/` and are embedded by `build.py`; `src/fonts/` is only for text-clip fonts. `src/media-tabs.js` switches the Media column's tabs. Nothing below 13px; numbers use tabular figures.
- Edit `src/index.html` for markup and CSS. `build.py` concatenates the shared-scope JS files in a fixed order and embeds vendor assets, models, and fonts.
- Keep `assets` and `clips` distinct in `src/editor.js`. Assets hold media elements and blob URLs. Clips reference an asset ID and store editable timeline settings.
- Use `clip.at` for timeline position and `clip.start` / `clip.end` for source in/out in seconds. Convert with `clip.start + position - clip.at`.
- Use `snapshot()` / `remember()` for undoable edits. History clones clips and stores aspect ratio and track mix. Assets stay available across undo/redo.
- Use `refresh()` when an edit needs to update timeline, Inspector, and preview. Use `renderFrame()` as the shared compositing path for preview and export.
- Cut transitions are centred on the cut, as in CapCut (`docs/capcut-transitions.md`): the window is `[cut - D/2, cut + D/2)` with linear progress, the outgoing clip plays past its out-point and the incoming clip starts before its in-point, holding the edge frame when the media runs out (the Inspector and cut menu say how long). Both sides come from per-clip muted clones (`incomingClones`, `in:` and `out:` keys in `editor.js`) that play in sync, seek before drawing and fall back to their last good frame, so no transition frame is dropped. After the cut the incoming clip stays on its clone until its own element presents in-sync frames (sync-based hand-off). `updateIncomingWindow()` keeps at most 4 clones alive near the playhead. Plain cuts (no transition) are warmed the same way as zero-length transitions (`rebuildTransitionCuts` marks them `plain`): when the next clip uses a different asset, `renderFrame` pre-seeks that asset's main element to the in-point up to 1.5 s ahead (kept paused and probed, never the visible asset); when both clips share one element (it must seek at the cut) the next clip gets an `in:` clone that starts playing 0.4 s before the cut and covers the picture until the main element presents in-sync frames. Plain-cut clones count in the cap of 4. Measure changes here with generated frame-counter videos and a real export.
- Use `timeline-edit.js` for Close gap and Delete left / right. Gaps (`laneGaps`, `closeLaneGap`, `closeAllLaneGaps` in `timeline-tracks.js`) are the empty spans between neighbouring clips on a video or audio lane; they draw as hatched `.lane-gap` buttons (hover/focus; right-click or Enter/Delete closes one, later clips on that lane move left, one undo step). **Close all gaps** (toolbar **Close gaps**, clip menu, gap menu) packs the selected clip's lane (default main) keeping its first clip in place; it is disabled with a reason on the main track while the magnet is on. Delete left / right (Q / W, clip menu) split the selected clip (else the main-track clip) at the playhead via `splitClipAtPlayhead()` (shared with `split()`) and drop one side in one undo step; the magnetic main track packs, other lanes keep a gap.
- Keep cut transitions separate from clip animations. Cut transitions belong to adjacent visual clips. `animation-panel.js` handles presets, previews, drag/drop, timeline spans, and clipboard actions.
- Keep text In, Out, and Loop in `text-animations.js` and `text-atmosphere.js`. Video and image clips use In, Out, and Combo.
- Reuse `overlays.js` for layer transforms and `preset-controls.js` for per-preset settings. Keep draggable timeline diamonds and Inspector lists in sync with source-time keyframes.
- Route clip effects and spanning effect-track clips through `effects.js`. Keep Video, Body, and Photo branches distinct. Generative Photo effects are deferred.
- Use `person-model.js` and `subject-tracking.js` for masks and subject lock. Use `body-detail-tracking.js` for MediaPipe face/hand landmarks and `body-compositing.js` for occlusion, outlines, and trails.
- Keep waveform analysis in `audio-waveforms.js`. Cache peaks by source asset. Use bundled Mediabunny for timestamp-aware video audio and Web Audio decoding for standalone audio and fallback.
- Use `extracted-audio.js` for independent audio playback and lanes. Extracted clips have `track: 'audio'` and a unique `audioTrack` lane ID.
- Use `timelineTrack(clip)` for operations scoped to a specific lane. `track-mixer.js` combines clip volume/keyframes, the track mixer, and `audio-fades.js` gain.
- Use `timeline-tracks.js` (pure, Node-testable: `tests/timeline-tracks.test.js`) for lane rules. Video and audio lanes never overlap: `resolveAllTracks()` runs at the start of `refresh()` as the safety net, `assertNoOverlaps()` is for tests, and Title/Overlay/Effect lanes are exempt (they layer by design). Dragging uses `planDrop()` / `applyDropPlan()`: a drop that would overlap inserts at the nearest seam (`nearestSeam`, `insertAtSeam`: it fills the gap if it fits, else ripples later clips right just enough); on the main track with the magnet on a drop is always a seam insert and the track is re-packed. Trimming clamps at the neighbour's edge, except the magnetic main track, which ripples. Snap distance is 6 px.
- Overlay video tracks: the main track is the `track: 'visual'` clips without `clip.videoTrack`; overlay clips are also `track: 'visual'` with `videoTrack: 'v1'`, `'v2'`, ... (higher draws in front). Tracks exist only while they hold clips (`usedVideoTracks`), so lanes, headers and mixer rows (`syncVideoTracks()` in `editor.js`, mix keys `v1`... via `timelineTrack()`) appear and vanish with the clips; **Delete track** asks first and is one undo step. Dropping a clip above the top video lane ("Drop here for a new track") or onto an occupied spot of an overlay track makes a new track; dropping on a seam between two touching overlay clips inserts. Main-only logic (transitions, magnet, Place clips, `nextVisual`) uses `isMainVideo()` / `videoTrackOrder()`. `renderFrame()` draws overlay clips after the main clip and its transition, lower tracks first; an overlay whose asset is already held by another clip draws from a muted `ov:` clone (no audio from that one). Project manifest version 2 adds `videoTrack` (version 1 still opens); `topVisualAt()` / `visualClipsAt()` in `overlays.js` pick the front-most video clip for handles and subject tracking.
- Use `timeline-range.js` for timeline range selection and preview looping.
- Use `audio-visualizers.js` for audio clip visualizers ported from AuraLyrics. `clip.visualizer` holds the settings. Each frame is a function of source time: stateful analysis is replayed over the preceding two seconds, so preview, scrubbing and export match.
- Use `song-spec.js` to mount the shared Song spec panel (library `SongSpec.mountPanel`) and a "From the song spec" box. It reads the shared store (`SongSpec.store`) on every origin and writes the Timed lyrics section (owner `framecut`) through `store.update` (asking first when `confirmReason` returns text). Open file… and dropping a `.songspec.md` on Media replace the browser copy after confirming. Keep `src/songspec.js` (v1.4.0) byte-identical to the GP Song Tools canonical copy.
- Use `place-clips.js` for **Place clips…** on the song spec's Video sequence row. Pure functions parse the sequence and match chosen files to scenes (exact name, then `NN_` scene number). The dialog places visual clips tagged `clip.specScene` in one undo step. Song time 0 is `audio.at - audio.start` of the selected audio clip, else timeline 0. Clips are placed at full file length, back to back in Video sequence order starting at song time 0 (`planPlacement`); a scene with no usable file is skipped without leaving a gap and listed as missing. A scene that already has a clip keeps it (moved into its slot) unless Replace existing clips is on. Nothing is dropped for overlap: other visual clips after the run ripple later, and a clip before song time 0 that overlaps moves the run start after it. With the magnet on the track is then packed from 0, and the result says so. Length versus scene length is informational only; the user trims. Mute clip audio (on by default) sets `volume: 0`, the same per-clip mute the Inspector shows.
- Use `framecut-drive.js` for Google Drive: Place clips from Drive (reads `clips/`), exports to `exports/` (Save to Google Drive too, plus the header Drive menu's Save last export), and project files in `projects/`. It uses `src/songdrive.js`, a byte-identical bundled copy of the toolsmenu library (check with `node toolsmenu/songspec/check-copies.js`). Never edit that copy. Start every Drive action with `SongDrive.signIn()` straight from the click, before any await. Place clips downloads only matched Drive files when Place is clicked. Exports are never overwritten (a name that exists gets (2), (3)); project files are updated in place. `buildProjectFileBlob()` in `project-files.js` builds the project blob for both local and Drive saves.
- Use timed LRC for lyric clips. Timed lyrics saved to the Song Spec use the lyrics box times, which match song time only for the full master audio.
- Use `lyrics-timing.js` for word alignment and attach timings in source time. Use `lyric-transcription.js` for audio from the selected trim and transcription providers.
- Use `src/autosave.js` for the working copy: it reuses `buildProjectFileBlob()`, stores each asset's bytes once under a content key, rewrites the manifest in one transaction (debounced ~1.5 s after `remember()` and edits, and on `pagehide`), skips the untouched demo, shows the footer "Saved in this browser at …" status, and restores through `openProjectFile()` after a Restore/Discard dialog. Save/Open mark it clean, New clears it, and a quota error stops it with a one-time notice.
- Use `project-files.js` for offline project files. Save a versioned JSON manifest plus original media bytes in one `.framecut` file. Stage restored media before replacing the active project.
- Export in `renderExport()` through canvas capture and the Web Audio mix with MediaRecorder. The browser creates the output download from a blob.
- Deploy via `.github/workflows/pages.yml`. Actions rebuilds from committed source and publishes only `_site/index.html`.

## Decisions and constraints

- Keep the one-file offline build. Bundle dependencies, fonts, and models locally. Cloud Whisper, the browser speech service, and Google sign-in and Google Drive (`drive.file` scope only, loaded on first Drive click) are optional, user-initiated requests.
- The page loads the suite's Cloudflare Web Analytics beacon (`static.cloudflareinsights.com`, no cookies; privacy is covered by the suite Privacy & credits page) as an external script before `</body>` in `src/index.html`; `build.py` leaves it external. Everything else stays bundled, and the editor works offline when the beacon fails to load.
- Follow the GP Song Tools conventions: footer links (Privacy & credits, More GP Song Tools, Source), SVG tab icon, tool colour `--fc` (dark #38BDF8, light #0369A1) as `--accent`, and a light theme through `prefers-color-scheme` with tokens in `:root` in `src/index.html`. The preview monitor stays dark in both themes. Exported video content must never use the UI accent.
- Make editor changes in `src/`. Root `index.html` and `_site/` are generated and ignored by Git.
- Treat `main` as a deployment branch. Preserve the existing repository files and history. Push only when the user authorizes it.
- Keep imported media, drafts, personal test files, and credentials out of Git and the Pages artifact. The deployed app and repository are public.
- Autosave keeps a working copy in IndexedDB (`framecut-autosave`) and offers recovery after a crash or closed tab. Save Project still writes the `.framecut` file (media and settings), and Open Project reads it. Undo history starts fresh on open and on restore. The copy never leaves the browser.
- Keep snapping toggleable and independent of the main-track magnet. Dragging and trimming snap to nearby clip edges and the playhead with a guide.
- On no video or audio lane may two clips overlap (drag, trim, split, paste, place, import, undo): enforce it through `timeline-tracks.js`, not per edit path.
- With the magnet on, keep the visual track contiguous on move, trim, and Delete. Insert new visual clips at the boundary nearest the playhead.
- With the magnet off, append new visual clips and preserve gaps on regular Delete. Keep Ripple Delete scoped to the selected lane.
- Reuse the Inspector’s paired slider and exact-value controls with their history handling.
- Keep effect intensity, layer transforms, and volume independently keyframeable. Retain easing and curve editing for intensity and transforms.
- Give each extraction its own lane and media element. Copy source timing, mix settings, volume keys, and fades. Silence the video’s embedded audio after extraction.
- Keep duration controls and handles for regular audio, extracted audio, and video with readable embedded audio. Apply fades on top of existing volume automation and mute.
- Keep background removal and replacement on-device. Preserve feather, expand/shrink, and smoothing in preview and transparent export. Keep mask preview as a preview aid.
- For CapCut comparisons, use verified read-only inspection evidence and label inference. Skip User Data, drafts, and personal media.

## Known gotchas

- A Pages project lives under `/framecut/`. Keep it working from that subpath, `file://`, and normal static hosting.
- Use Git and Actions to deploy the large single-file build. Keep the generated copy out of commit history.
- The person model uses single-threaded WASM with CPU fallback. Face and hand models load from bundled blobs. The current build works without cross-origin isolation.
- MediaRecorder codec support varies by browser. Keep the supported-format checks, retain the transparent VP8 WebM path, and use Chrome as the verified baseline.
- Export records in real time. Keep the tab open during export. Check actual encoded alpha over a contrasting background when changing the mask pipeline.
- `decodeAudioData()` can shift audio that starts late relative to video. Use the timestamp-aware reader for embedded waveforms where available.
- Waveforms reflect original source audio. Trim, move, split, zoom, and scroll should change the mapping or viewport while mix level leaves the waveform shape alone.
- Fade lengths are in seconds, share the clip duration, and clamp when trimmed. Splitting keeps the fades at the outside edges.
- Keep genuinely silent videos free of fade controls. Hide embedded audio controls after extraction. Keep video fade handles clear of cut controls and keyframe diamonds.
- Validate both pupil origins and gaze through head turns. Match palms to the locked subject and handle hand occlusion. Keep wings behind the shoulders and trails consistent across playback, scrubbing, and export.

- # Multi-Agent Delegation Rules
When acting as the primary session (Opus), operate as a **Tech Lead and Architect**. Conserve primary context and rate limits by delegating execution work to specialized subagents whenever possible.
- **Required in every session:** Follow the Orchestration Workflow below for every task. Use `haiku-helper` for exploration, searches, and git status/log/diff checks, and `sonnet-worker` for implementation, tests, and builds. The primary session plans, reviews the changes, and handles pushes and PRs.
## Available Subagents
1. **`haiku-helper` (Fast Scout & Clerk)**
- **When to delegate:** File discovery, searching across the codebase (`Grep`/`Glob`), checking git status or commit logs, reading configuration files, and summarizing documentation.
- **Constraint:** Read-only tasks. Do not ask `haiku-helper` to write or edit code.
2. **`sonnet-worker` (Builder & Tester)**
- **When to delegate:** Implementing features from a finalized specification, writing unit or integration tests, refactoring isolated modules, fixing localized bugs, and running test/build suites.
- **Constraint:** Always provide clear requirements, target file paths, and expected behavior when invoking `sonnet-worker`.
## Orchestration Workflow
1. **Explore First:** Before planning changes, dispatch `haiku-helper` to locate relevant files and summarize existing patterns.
2. **Design & Plan:** Synthesize the findings in the main session and outline the architectural plan or edge cases.
3. **Delegate Implementation:** Hand off well-scoped coding, refactoring, and test-writing tasks to `sonnet-worker`. You may launch multiple `sonnet-worker` instances in parallel for independent modules.
4. **Review & Verify:** Inspect the changes made by `sonnet-worker` (or have `haiku-helper` summarize `git diff`) to ensure architectural alignment before concluding the task.

