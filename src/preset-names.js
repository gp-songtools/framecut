'use strict';

// Every preset name is unique across Video effects, Body effects, Transitions, Animations and Text, so a preset that
// is renamed or removed keeps working in saved projects, autosave and undo history through this one table.
// Renaming or removing a preset requires an entry here (tests/presets.test.js checks that every target exists).
// A value is the new name, or { name, options } when the old preset becomes a setting of the survivor.
const LEGACY_PRESET_NAMES = (() => {
  const directions = ['Left', 'Right', 'Up', 'Down'];
  const family = (map, from, to) => { for (const direction of directions) map[from + ' ' + direction] = to + ' ' + direction; };
  const effect = {
    'Vibration Flash': 'Flash Vibration',
    'Film Scratch': 'Film Scratches',
    Afterimage: { name: 'Body Trail', options: { style: 'Ghost' } },
    'Big Eyes': 'Anime Eyes',
    'Black flash': { name: 'Black and White Flash', options: { tone: 0 } },
    'White flash': { name: 'Black and White Flash', options: { tone: 100 } },
    'Digital Artifacts': 'Data Moshing',
    // A pre-merge 'Motion Blur' (horizontal) cannot be told apart from a current one, so it opens at the default 45 degrees.
    'Oblique Blur': { name: 'Motion Blur', options: { angle: 45 } },
    'Split Clone': 'Shadow Clone',
    'Neon Outline': { name: 'Body Outline', options: { style: 'Neon' } },
    // Outline and trail look-alikes became Styles of one effect each (the old Saber and Double colours carry over).
    'Body Neon Outline': { name: 'Body Outline', options: { style: 'Neon' } },
    'Double Outline': { name: 'Body Outline', options: { style: 'Double', outlineHue: 293 } },
    'Dashed Line': { name: 'Body Outline', options: { style: 'Dashed' } },
    'Saber/Laser Outline': { name: 'Body Outline', options: { style: 'Saber', outlineHue: 145 } },
    'Ghost Trail': { name: 'Body Trail', options: { style: 'Ghost' } },
    'Step Print': { name: 'Body Trail', options: { style: 'Step' } },
    'Rainbow Trail': { name: 'Body Trail', options: { style: 'Rainbow' } },
    // Soft Glow became Bloom's Softness setting; Neon Edge is Neon Outline with the image left undarkened.
    'Soft Glow': { name: 'Bloom', options: { softness: 100 } },
    'Neon Edge': { name: 'Neon Outline (Video)', options: { darken: 0 } }
  };
  const transition = {
    'Zoom In': 'Zoom Through', 'Zoom Out': 'Zoom Back', Flicker: 'Flicker Cut', 'RGB Split': 'RGB Split Cut', Whirl: 'Whirl Twist'
  };
  // Transitions have their standard names back (Wipe, Slide, Swipe); projects saved after the temporary Sweep / Glide / Streak
  // rename map back. Projects saved before it already use the standard names, so they need no entry. The animations were renamed
  // instead (In / Out), per slot, so 'Wipe Left' means a transition only in the transition slot.
  family(transition, 'Sweep', 'Wipe');
  family(transition, 'Glide', 'Slide');
  family(transition, 'Streak', 'Swipe');
  const miniZoom = { name: 'Mini Zoom', options: { fade: 100 } };
  const entrance = {
    ...Object.fromEntries(['Slide', 'Swipe'].flatMap(f => directions.map(d => [f + ' ' + d, f + ' In ' + d]))),
    'Mini-Zoom + Fade': miniZoom, 'RGB Split': 'RGB Shift', Pendulum: 'Pendulum Swing', Strobe: 'Strobe Blink', Unfold: 'Vertical Unfold'
  };
  const exit = {
    ...Object.fromEntries(['Slide', 'Wipe', 'Swipe'].flatMap(f => directions.map(d => [f + ' ' + d, f + ' Out ' + d]))),
    'Mini-Zoom + Fade': miniZoom, 'RGB Split': 'RGB Shift', 'Page Curl': 'Curl Away', Pendulum: 'Pendulum Swing', Strobe: 'Strobe Blink'
  };
  const combo = { '3D Zoom': '3D Zoom Pulse', Flip: 'Flip Over' };
  const text = {
    'Fade Character': 'Letter by Letter', Bounce: 'Bounce Text', 'Mask Reveal': 'Circle Reveal', Smoke: 'Smoke Text',
    Flash: 'Flash Glow', 'RGB Split': 'RGB Split Text', Pixelate: 'Pixel Text', Scanlines: 'Scanline Text'
  };
  for (const direction of directions) text['Slide ' + direction] = 'Slide Text ' + direction;
  const textIn = { ...text, 'Blur In': 'Blur Text In', 'Glitch In': 'Glitch Text In' };
  const textOut = { ...text, 'Blur Out': 'Blur Text Out', 'Glitch Out': 'Glitch Text Out' };
  const textLoop = {
    Flicker: 'Flicker Loop', Strobe: 'Strobe Loop', Pendulum: 'Pendulum Loop', Wobble: 'Wobble Loop', Ripple: 'Letter Ripple'
  };
  return { effect, transition, entrance, exit, combo, textIn, textOut, textLoop };
})();

// Preset slots a clip can hold and the legacy table each one uses (title clips keep text names in entrance/exit too).
function legacyKind(clip, slot) {
  if (clip.track === 'title') return { entrance: 'textIn', fadeIn: 'textIn', exit: 'textOut', fadeOut: 'textOut' }[slot] ?? slot;
  return { fadeIn: 'entrance', fadeOut: 'exit' }[slot] ?? slot;
}

function legacyPreset(kind, name) {
  const hit = Object.hasOwn(LEGACY_PRESET_NAMES[kind] ?? {}, name) ? LEGACY_PRESET_NAMES[kind][name] : undefined;
  return hit === undefined ? { name } : typeof hit === 'string' ? { name: hit } : hit;
}

function currentPresetName(kind, name) {
  return typeof name === 'string' ? legacyPreset(kind, name).name : name;
}

// Rewrites old preset names on one clip in place (preset slots, per-preset settings, body effect adjustments).
// Returns true when anything changed.
function migrateClipPresets(clip) {
  let changed = false;
  const renameSlot = (slot, kind) => {
    const old = clip[slot];
    if (typeof old !== 'string') return;
    const hit = legacyPreset(kind, old);
    if (hit.name === old) return;
    clip[slot] = hit.name;
    changed = true;
    if (!hit.options) return;
    const options = clip.presetOptions?.[slot === 'fadeIn' ? 'entrance' : slot === 'fadeOut' ? 'exit' : slot]?.[hit.name];
    const optionSlot = ['fadeIn', 'fadeOut'].includes(slot) ? (slot === 'fadeIn' ? 'entrance' : 'exit') : slot;
    clip.presetOptions = { ...clip.presetOptions, [optionSlot]: { ...clip.presetOptions?.[optionSlot],
      [hit.name]: { ...hit.options, ...options } } };
  };
  for (const slot of ['effect', 'entrance', 'exit', 'fadeIn', 'fadeOut', 'combo', 'textIn', 'textOut', 'textLoop']) {
    renameSlot(slot, legacyKind(clip, slot));
  }
  if (typeof clip.transition?.type === 'string') {
    const name = currentPresetName('transition', clip.transition.type);
    if (name !== clip.transition.type) {
      clip.transition = { ...clip.transition, type: name };
      changed = true;
    }
  }
  const options = clip.presetOptions;
  if (options && typeof options === 'object') {
    for (const [slot, byType] of Object.entries(options)) {
      if (!byType || typeof byType !== 'object') continue;
      const kind = legacyKind(clip, slot);
      for (const old of Object.keys(byType)) {
        const hit = legacyPreset(kind, old);
        if (hit.name === old) continue;
        // Settings saved under the old name carry over; settings already saved under the new name win.
        byType[hit.name] = { ...hit.options, ...byType[old], ...byType[hit.name] };
        delete byType[old];
        changed = true;
      }
    }
  }
  const adjustments = clip.bodyEffectAdjustments;
  if (adjustments && typeof adjustments === 'object') {
    for (const old of Object.keys(adjustments)) {
      const name = currentPresetName('effect', old);
      if (name === old) continue;
      adjustments[name] = { ...adjustments[old], ...adjustments[name] };
      delete adjustments[old];
      changed = true;
    }
  }
  return changed;
}

function migrateAllPresets(list) {
  let changed = false;
  for (const clip of list) if (clip && migrateClipPresets(clip)) changed = true;
  return changed;
}

// Every preset a clip slot can hold today, by slot. Used by tests/presets.test.js and the uniqueness rule.
function presetCatalog() {
  const unique = list => [...new Set(list)];
  const video = unique(['Cinematic', 'Stylize', 'Nightclub', ...lookFilterEffects, ...trendingEffects, ...glitchVideoEffects, ...lightVideoEffects,
    ...blurVideoEffects, ...retroVideoEffects, ...partyVideoEffects, ...textureVideoEffects, ...artisticVideoEffects,
    ...splitVideoEffects, ...frameVideoEffects]);
  const body = unique(subjectEffects);
  const entrance = unique([...fadeAnimations, 'Black', 'White', ...motionAnimations, ...zoomAnimations, ...slideAnimations,
    ...rotationAnimations, ...glitchAnimations, ...perspectiveAnimations, 'Lens Open']);
  const exit = unique([...fadeAnimations, 'Black', 'White', ...motionAnimations, ...zoomExitAnimations, ...slideExitAnimations,
    ...rotationExitAnimations, ...glitchExitAnimations, 'Lens Close']);
  const textShared = [...textTypingPresets, ...textKineticPresets, ...textRevealPresets, ...textGlowPresets,
    ...textPerspectivePresets, ...textGlitchPresets];
  const textIn = unique([...textShared, 'Wipe In', 'Blur Text In', 'Glow In', 'Glitch Text In']);
  const textOut = unique([...textShared, 'Wipe Out', 'Blur Text Out', 'Glitch Text Out']);
  const textLoop = unique([...textLoopPresets, ...textJitterLoops, ...textSpinLoops, ...textWordColorLoops, ...textColorLoops]);
  return {
    // Per-slot lists (what a clip's preset can be).
    slots: { effect: [...video, ...body, ...['Black and white', 'High contrast', 'Soft blur']], transition: unique(transitionTypes),
      entrance, exit, combo: unique(comboTypes), textIn, textOut, textLoop },
    // Families that share one namespace (In and Out are the same preset in two directions).
    families: { 'Video effects': video, 'Body effects': body, Transitions: unique(transitionTypes),
      'Animations In/Out': unique([...entrance, ...exit]), 'Animations Combo': unique(comboTypes),
      'Text In/Out': unique([...textIn, ...textOut]), 'Text Loop': textLoop }
  };
}
