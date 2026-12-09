import sys
sys.path.insert(0,'/tmp/claude-0/-home-user/78cf4318-8da5-5f4b-875e-73112e56b780/scratchpad/p')
from ed import rep
E='effects.js'
rep(E,"'Flash Vibration', 'Rebound Swing', 'Black flash', 'White flash'];","'Flash Vibration', 'Rebound Swing'];")
rep(E,"'Digital Artifacts', 'Chromatic Screen Tear'","'Chromatic Screen Tear'")
rep(E,"'Oblique Blur', 'Gaussian Blur', 'Motion Blur',","'Gaussian Blur', 'Motion Blur',")
rep(E,"'Film Scratches', 'Dust'","'Film Scratches', 'Dust'")
rep(E,"  'Black and White Flash', 'Vibration Flash'];\nconst textureVideoEffects","  'Black and White Flash'];\nconst textureVideoEffects")
rep(E,"'Cherry Blossoms', 'Film Scratch',\n  'Water Droplets'","'Cherry Blossoms',\n  'Water Droplets'")
rep(E,"const cloneTrailEffects = ['Shadow Clone', 'Ghost Trail', 'Step Print', 'Rainbow Trail', 'Afterimage', 'Split Clone'];","const cloneTrailEffects = ['Shadow Clone', 'Ghost Trail', 'Step Print', 'Rainbow Trail'];")
rep(E,"['Big Head', 'Big Eyes', 'Bobblehead'","['Big Head', 'Bobblehead'")
rep(E,"const beatFlashEffects = ['Flash Vibration', 'Black flash', 'White flash', 'Beat Zoom', 'Club Strobe',\n  'Black and White Flash', 'Vibration Flash'];","const beatFlashEffects = ['Flash Vibration', 'Beat Zoom', 'Club Strobe', 'Black and White Flash'];")
# trending black/white flash branch
rep(E,"""  if (effect === 'Black flash' || effect === 'White flash') {
    target.globalCompositeOperation = 'source-atop';
    target.globalAlpha = beat * strength * .76;
    target.fillStyle = effect === 'White flash' ? '#fff' : '#000';
    target.fillRect(0, 0, w, h);
    return;
  }
""","")
# party
rep(E,"""  if (effect === 'Beat Zoom' || effect === 'Vibration Flash') {
    const vibration = effect === 'Vibration Flash';
    const amount = strength * beat;
    const motion = amount * presetRatio(options, 'movement');
    const zoom = 1 + motion * (vibration ? .055 : .34);
    const y = vibration ? Math.sin(elapsed * 54) * h * .052 * motion : 0;
    target.globalAlpha = vibration ? strength : Math.min(1, beat * 3) * strength;
    target.drawImage(source, w * (1 - zoom) / 2, h * (1 - zoom) / 2 + y, w * zoom, h * zoom);
    if (vibration) {
      target.globalAlpha = amount * .42;
      target.fillStyle = '#dfa4ff';
      target.fillRect(0, 0, w, h);
    }
    return;
  }
  const alternating = effect === 'Black and White Flash';
  const dark = Math.floor(elapsed / .88) % 2 === 1;
  target.globalAlpha = strength * (alternating ? beat * .63 : beat ** 2 * .72);
  target.fillStyle = alternating ? (dark ? '#000' : '#fff') : '#bbd9ff';
""","""  if (effect === 'Beat Zoom') {
    const amount = strength * beat;
    const zoom = 1 + amount * presetRatio(options, 'movement') * .34;
    target.globalAlpha = Math.min(1, beat * 3) * strength;
    target.drawImage(source, w * (1 - zoom) / 2, h * (1 - zoom) / 2, w * zoom, h * zoom);
    return;
  }
  const alternating = effect === 'Black and White Flash';
  target.globalAlpha = strength * (alternating ? beat * .63 : beat ** 2 * .72);
  target.fillStyle = alternating ? flashToneColor(options, elapsed) : '#bbd9ff';
""")
rep(E,"function drawTrendingEffect(","""// Black and White Flash colour: tone 0 is black, 100 is white, around 50 it alternates on the beat.
function flashToneColor(options, elapsed) {
  const tone = presetValue(options, 'tone');
  if (tone <= 33) return '#000';
  if (tone >= 67) return '#fff';
  return Math.floor(elapsed / .88) % 2 === 1 ? '#000' : '#fff';
}

function drawTrendingEffect(""")
rep(E,"""  if (clip.effect === 'Black flash' || clip.effect === 'White flash') {
    target.save();
    target.globalAlpha = strength * beat * .76;
    target.globalCompositeOperation = blend;
    target.fillStyle = clip.effect === 'White flash' ? '#fff' : '#000';""","""  if (clip.effect === 'Black and White Flash') {
    target.save();
    target.globalAlpha = strength * beat * .63;
    target.globalCompositeOperation = blend;
    target.fillStyle = flashToneColor(options, sourceTime);""")
rep(E,"if (effect === 'Film Scratches' || effect === 'Old Film')","if (effect === 'Film Scratches' || effect === 'Old Film')")
rep(E,"""  } else if (effect === 'Film Scratch') {
    paintFilmMarks(target, elapsed, strength, true, true, presetRatio(options, 'density'));
""","")
rep(E,"const oblique = effect === 'Oblique Blur';","const oblique = effect === 'Motion Blur';")
rep(E,"  Afterimage: { delays: [.25, .16, .077], spacing: .014, colors: ['#7ef9ee'], opacity: .45 },\n  'Split Clone': { delays: [0, 0], spacing: .2, colors: [], opacity: .89 }\n","  'Rainbow Trail__': 0\n") if False else None
