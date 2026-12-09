'use strict';

// Preset name lists shared by the editor, the panels and tests/presets.test.js. Every preset name is unique across
// Video effects, Body effects, Transitions, Animations (In/Out, Combo) and Text (In/Out, Loop); renaming or removing
// one needs a LEGACY_PRESET_NAMES entry in preset-names.js.
const subjectEffects = ['Body Effects', 'AI Portrait', 'Magic Brush', ...outlineEffects, ...cloneTrailEffects, ...poseBodyEffects];
const animatedEffects = ['Cinematic', 'Stylize', 'Nightclub', ...lookFilterEffects, ...trendingEffects, ...glitchVideoEffects,
  ...lightVideoEffects, ...blurVideoEffects, ...retroVideoEffects, ...partyVideoEffects, ...textureVideoEffects,
  ...artisticVideoEffects, ...splitVideoEffects, ...frameVideoEffects, ...photoEffects, ...subjectEffects];
const fadeAnimations = ['Opacity Fade', 'Dissolve', 'Blur', 'Focus'];
const motionAnimations = ['Slide + Fade'];
const zoomAnimations = ['Zoom In', 'Zoom Out', 'Mini Zoom', 'Crystal Zoom', 'Bounce In', 'Elastic In', 'Pop In', 'Expand', 'Vertical Unfold'];
const zoomExitAnimations = ['Zoom Out', 'Zoom In', 'Mini Zoom', 'Crystal Zoom', 'Bounce Out', 'Elastic Out',
  'Pop Out', 'Shrink', 'Collapse', 'Fold Out'];
const rotationAnimations = ['Rotate', 'Spin In', 'Spin Up', 'Flip', 'Page Turn', 'Fold In', 'Swing In', 'Pendulum Swing'];
const rotationExitAnimations = ['Rotate Out', 'Spin Out', 'Spin Down', 'Fall Down', 'Flip', 'Page Turn',
  'Curl Away', 'Peel Off', 'Whirlwind', 'Swing Out', 'Pendulum Swing'];
const glitchAnimations = ['Vertical Shake', 'Horizontal Shake', 'Glitch In', 'RGB Shift', 'Chromatic Aberration', 'Flicker', 'Strobe Blink', 'Stretch In', 'Warp In'];
const glitchExitAnimations = ['Vertical Shake', 'Horizontal Shake', 'Glitch Out', 'RGB Shift',
  'Chromatic Aberration', 'TV Off', 'Shatter', 'Pixelate Out', 'Flash Out', 'Flicker', 'Strobe Blink',
  'Stretch Out', 'Warp Out'];
const perspectiveAnimations = ['3D Zoom', 'Cube Flip', 'Tilt In', 'Slant In', 'Roll In'];
const cameraCombos = ['3D Zoom Pulse', '3D Zoom Pro', 'Distort Left', 'Distort Right', 'Stretch and Distort', 'Pan Left', 'Pan Right', 'Train'];
const rotationCombos = ['Spinning Top', 'Spin and Zoom', 'Spin Rise', 'Spin Fall', 'Flip Over', 'Roll',
  'Twirl', 'Whirl', 'Ferris Wheel', 'Pirate Ship', 'Roller Coaster'];
const splitCombos = ['Bisect', 'Split Vertical', 'Split Horizontal', 'Unfold', 'Enlarge'];
const chainedCombos = ['Fade In + Zoom Out', 'Zoom In + Fade Out', 'Slide Left + Slide Right',
  'Bounce In + Bounce Out', 'Spinning Top Left + Spinning Top Right'];
const comboGroups = {
  'Zoom and Bounce': ['Zoom', 'Bounce', 'Pendulum', 'Wobble', 'Rock Vertically', 'Rock Horizontally'],
  '3D and Camera Movement': cameraCombos,
  'Rotations & Spins': rotationCombos,
  'Splits and Mirrors': splitCombos,
  'Chained Combo Presets': chainedCombos
};
const comboTypes = Object.values(comboGroups).flat();
const basicTransitions = ['Page Curl', 'Cross Dissolve', 'Luma Wipe'];
const motionDirections = { Left: [-1, 0], Right: [1, 0], Up: [0, -1], Down: [0, 1] };
// Animation names carry In / Out so they never clash with the cut transitions Wipe, Slide and Swipe (Left / Right / Up / Down).
const slideAnimations = ['Slide In', 'Swipe In', 'Push'].flatMap(family =>
  Object.keys(motionDirections).map(direction => family + ' ' + direction));
const slideExitAnimations = [
  ...['Slide Out', 'Wipe Out', 'Swipe Out', 'Push'].flatMap(family => Object.keys(motionDirections).map(direction => family + ' ' + direction)),
  'Drop Out', 'Fly Out'
];
const motionPresets = [
  ...['Wipe', 'Slide', 'Swipe'].flatMap(family => Object.keys(motionDirections).map(direction => family + ' ' + direction)),
  'Spin Clockwise', 'Spin Counterclockwise', 'Zoom Through', 'Zoom Back', 'Whirl Twist'
];
const cameraPresets = ['Vertical Blur', 'Shaky Inhale', 'Slow-Motion Blur'];
const distortionPresets = ['RGB Glitch', 'RGB Split Cut', 'Flicker Cut'];
const revealPresets = ['3D Cube', 'Mask Reveal', 'Transformation Cut'];
const rhythmPresets = ['Speed Ramp', 'Beat Sync', 'AI-assisted'];
const transitionTypes = [...basicTransitions, ...motionPresets, ...cameraPresets, ...distortionPresets, ...revealPresets, ...rhythmPresets];
