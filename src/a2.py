import sys
sys.path.insert(0,'/tmp/claude-0/-home-user/78cf4318-8da5-5f4b-875e-73112e56b780/scratchpad/p')
from ed import rep
E='effects.js'
rep(E,"opacity: .65 },\n  Afterimage: { delays: [.25, .16, .077], spacing: .014, colors: ['#7ef9ee'], opacity: .45 },\n  'Split Clone': { delays: [0, 0], spacing: .2, colors: [], opacity: .89 }\n","opacity: .65 }\n")
rep(E,"    if (name === 'Split Clone' && index === 0) target.scale(-1, 1);\n","")
rep(E,"""  if (effect === 'Big Eyes' || effect === 'Anime Eyes') {
    const anime = effect === 'Anime Eyes';
""","""  if (effect === 'Anime Eyes') {
""")
rep(E,"[.58, anime ? .88 : .61], amount, surface);\n      if (!anime) continue;\n","[.58, .88], amount, surface);\n")
rep(E,"['Big Head', 'Bobblehead', 'Pixel Face', 'Emoji Face', 'Glitch Head',\n  '3D Sunglasses', 'Neon Mask', 'Anime Eyes',","['Big Head', 'Anime Eyes', 'Bobblehead', 'Pixel Face', 'Emoji Face', 'Glitch Head',\n  '3D Sunglasses', 'Neon Mask',")
rep('body-detail-tracking.js',"  'Big Eyes', 'Anime Eyes',","  'Anime Eyes',")
P='preset-controls.js'
rep(P,"  'Flash Vibration': ['movement'], 'Vibration Flash': ['movement'], 'Beat Zoom': ['movement'],","  'Flash Vibration': ['movement'], 'Beat Zoom': ['movement'], 'Black and White Flash': ['tone'],")
rep(P,"'Digital Artifacts': ['shift', 'density'],\n  'Data Moshing'","'Data Moshing'")
rep(P,"'Film Scratches': ['density'], 'Film Scratch': ['density'],","'Film Scratches': ['density'],")
rep(P,"'Zoom Blur', 'Oblique Blur', 'Pixelate'","'Zoom Blur', 'Motion Blur', 'Pixelate'")
rep(P,"['Oblique Blur', 'Gaussian Blur', 'Motion Blur',","['Gaussian Blur', 'Motion Blur',")
rep(P,"  pulse: percentControl('Flash decay (%)', 25, 250),","  pulse: percentControl('Flash decay (%)', 25, 250),\n  tone: percentControl('Flash colour (0 black, 50 both, 100 white)', 0, 100, 50),\n  fade: percentControl('Fade (%)', 0, 100, 0),")
rep(P,"if (type === 'Mini-Zoom + Fade' || [...zoomAnimations, ...zoomExitAnimations].includes(type)) return ['pace', 'zoom'];","if (type === 'Mini Zoom') return ['pace', 'zoom', 'fade'];\n  if ([...zoomAnimations, ...zoomExitAnimations].includes(type)) return ['pace', 'zoom'];")
rep('text-animations.js',"'Letter by Letter',\n  'Fade Character', 'Bounce Character'","'Letter by Letter',\n  'Bounce Character'")
rep('editor.js',"const motionAnimations = ['Slide + Fade', 'Mini-Zoom + Fade'];","const motionAnimations = ['Slide + Fade'];")
rep('editor.js',"  else if (type === 'Mini Zoom') x = y = .87 + .13 * alpha;","  else if (type === 'Mini Zoom') {\n    x = y = .87 + .13 * alpha;\n    target.globalAlpha *= 1 - presetRatio(options, 'fade') * (1 - alpha);\n  }")
rep('editor.js',"""  } else if (animation.type === 'Mini-Zoom + Fade') {
    const zoom = amount * presetRatio(animation.options, 'zoom');
    const scale = 1 - .18 * zoom;
    target.translate(width * zoom * .09, height * zoom * .09);
    target.scale(scale, scale);
""","")
rep('animation-panel.js',"'Dissolve', 'Mini-Zoom + Fade']]","'Dissolve']]")
