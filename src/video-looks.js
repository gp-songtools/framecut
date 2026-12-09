'use strict';

// Batch 3 of the Video effects: realistic Rain, the adjustable Vignette, the Cartoon and Comic Book rasters and the colour
// filter set of the Looks group. Every frame is a pure function of time (seeded hashes, never Math.random or Date.now),
// so preview, scrubbing and export match. Nothing here uses a full-frame CSS filter (20+ ms each in software canvas):
// the grades are blend-mode layers, the luma tints are built on quarter-size surfaces, and the toon passes read a
// ~400 px sample. The look colours are fixed grading colours, never the UI accent.

// ---------------------------------------------------------------- Rain

// Falling streaks in three depths (far: fine and faint, near: long, bright, fast and soft), a slight wind angle, splashes
// and ripples along the bottom, and a faint cool wet tint. Drawn with source-atop by drawTextureVideoEffect.
const rainDepths = [
  { count: 170, length: .055, speed: .8, width: .0012, alpha: .4, color: '196,214,232', soft: false },
  { count: 70, length: .1, speed: 1.35, width: .0019, alpha: .5, color: '216,231,246', soft: false },
  { count: 24, length: .15, speed: 2.2, width: .0028, alpha: .5, color: '238,246,255', soft: true }
];

function drawRain(target, elapsed, strength, options) {
  const { width: w, height: h } = target.canvas;
  const unit = Math.min(w, h);
  const density = presetRatio(options, 'density');
  const size = presetRatio(options, 'particle');
  const slant = .2;
  const norm = Math.hypot(slant, 1);
  // Cool, slightly darker wet look.
  const wet = target.createLinearGradient(0, 0, 0, h);
  wet.addColorStop(0, 'rgba(70,98,132,.2)');
  wet.addColorStop(1, 'rgba(20,34,56,.3)');
  target.globalAlpha = strength;
  target.fillStyle = wet;
  target.fillRect(0, 0, w, h);
  target.lineCap = 'round';
  rainDepths.forEach((depth, level) => {
    const count = Math.round(depth.count * density);
    const path = new Path2D();
    for (let i = 0; i < count; i++) {
      const seed = level * 977 + i;
      const length = unit * depth.length * size * (.8 + .4 * pn(seed, 1));
      const span = h + length * 2;
      const phase = (pn(seed, 3) + elapsed * depth.speed * (.85 + .3 * pn(seed, 2)) * h / span) % 1;
      const y = phase * span - length;
      const x = pn(seed, 4) * (w + h * slant) - h * slant + y * slant;
      path.moveTo(x - length * slant / norm, y - length / norm);
      path.lineTo(x, y);
    }
    target.strokeStyle = 'rgba(' + depth.color + ',' + depth.alpha + ')';
    target.globalAlpha = strength;
    if (depth.soft) {
      target.lineWidth = unit * depth.width * size * 3.4;
      target.strokeStyle = 'rgba(' + depth.color + ',' + depth.alpha * .32 + ')';
      target.stroke(path);
      target.strokeStyle = 'rgba(' + depth.color + ',' + depth.alpha + ')';
    }
    target.lineWidth = Math.max(.7, unit * depth.width * size);
    target.stroke(path);
  });
  // Splashes: an expanding flat ring and a few droplets hopping up, each on its own seeded cycle.
  const splashes = Math.round(30 * density);
  target.lineWidth = Math.max(.8, unit * .0018);
  for (let i = 0; i < splashes; i++) {
    const period = .5 + .4 * pn(i, 11);
    const cycle = elapsed / period + pn(i, 12);
    const age = cycle % 1;
    const index = Math.floor(cycle);
    const x = pn(i, index, 13) * w;
    const row = pn(i, index, 14);
    const y = h * (.86 + .12 * row);
    const reach = unit * (.016 + .04 * age) * (.6 + .7 * row);
    const fade = (1 - age) ** 1.6;
    target.globalAlpha = strength * fade * .65;
    target.strokeStyle = '#dbe9f6';
    target.beginPath();
    target.ellipse(x, y, reach, reach * .28, 0, 0, Math.PI * 2);
    target.stroke();
    if (age < .55) {
      const rise = Math.sin(age / .55 * Math.PI) * unit * .03 * (.6 + .6 * row);
      target.fillStyle = '#eef6ff';
      target.beginPath();
      for (let k = -1; k <= 1; k++) {
        const dx = k * reach * .55;
        const dy = y - rise * (1 - Math.abs(k) * .35);
        target.moveTo(x + dx + unit * .0022, dy);
        target.arc(x + dx, dy, unit * .0022, 0, Math.PI * 2);
      }
      target.fill();
    }
  }
}

// ---------------------------------------------------------------- Vignette

// Soft darkening toward the edges. Size is where the clear centre ends, Feather how long the fade is, Roundness blends
// an ellipse that follows the frame (0) into a circle (100). The gradient is eased so there is no visible rim.
function drawVignette(target, w, h, strength, options) {
  const amount = presetRatio(options, 'vignetteAmount');
  const size = presetRatio(options, 'vignetteSize');
  const feather = presetRatio(options, 'vignetteFeather');
  const round = presetRatio(options, 'vignetteRound');
  const diag = Math.hypot(w, h) / 2;
  const rx = w / Math.SQRT2 + (diag - w / Math.SQRT2) * round;
  const ry = h / Math.SQRT2 + (diag - h / Math.SQRT2) * round;
  const inner = .08 + size * .92;
  const outer = inner + .04 + feather * 1.1;
  const gradient = target.createRadialGradient(0, 0, 0, 0, 0, 1);
  for (let i = 0; i <= 8; i++) {
    const r = i / 8 * Math.max(outer, 1.2);
    const t = clamp((r - inner) / (outer - inner), 0, 1);
    gradient.addColorStop(i / 8, 'rgba(4,5,8,' + (amount * t * t * (3 - 2 * t)).toFixed(4) + ')');
  }
  target.save();
  target.translate(w / 2, h / 2);
  target.scale(rx * Math.max(outer, 1.2), ry * Math.max(outer, 1.2));
  target.globalAlpha = strength;
  target.fillStyle = gradient;
  target.fillRect(-w, -h, w * 2, h * 2);
  target.restore();
}

// ---------------------------------------------------------------- Cartoon and Comic Book

const toonBuffers = new Map();

function toonBuffer(key, size, make) {
  let buffer = toonBuffers.get(key);
  if (!buffer || buffer.length !== size) {
    if (toonBuffers.size > 8) toonBuffers.clear();
    buffer = make(size);
    toonBuffers.set(key, buffer);
  }
  return buffer;
}

// Both looks work on a ~400 px sample: an edge-preserving smooth (a blurred copy that gives way to the original near
// edges), the colour flattened into a few lightness bands with the hue kept (not per-channel steps like Posterize),
// and ink outlines from a luminance gradient, thresholded and thickened. Comic Book adds a regular halftone dot grid
// sized by darkness in the shadows and mid-tones, bolder lines and punchier colour; it has no random speckle at all.
function drawToonRaster(target, source, effect, strength, surface, options) {
  const comic = effect === 'Comic Book';
  const { width: w, height: h } = source;
  const unit = Math.min(w, h);
  const scale = Math.min(1, (comic ? 340 : 360) / Math.max(w, h));
  const W = Math.max(8, Math.round(w * scale));
  const H = Math.max(8, Math.round(h * scale));
  const sample = surface('toonSample', W, H);
  sample.clearRect(0, 0, W, H);
  sample.imageSmoothingEnabled = true;
  sample.drawImage(source, 0, 0, W, H);
  const soft = softLayer(surface, 'toonSoft', sample.canvas, comic ? 3 : 4, 2);
  const full = surface('toonSoftFull', W, H);
  full.clearRect(0, 0, W, H);
  full.imageSmoothingEnabled = true;
  full.drawImage(soft.canvas, 0, 0, W, H);
  const original = sample.getImageData(0, 0, W, H).data;
  const smooth = full.getImageData(0, 0, W, H).data;
  const luma = toonBuffer('luma' + W + 'x' + H, W * H, size => new Float32Array(size));
  const edges = toonBuffer('edge' + W + 'x' + H, W * H, size => new Float32Array(size));
  const bands = toonBuffer('band' + W + 'x' + H, W * H, size => new Uint8Array(size));
  const image = toonBuffer('image' + W + 'x' + H, W * H, () => sample.createImageData(W, H));
  const pixels = new Uint32Array(image.data.buffer);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const j = i;
      luma[y * W + x] = (original[i] * .2126 + original[i + 1] * .7152 + original[i + 2] * .0722) * .55 +
        (smooth[j] * .2126 + smooth[j + 1] * .7152 + smooth[j + 2] * .0722) * .45;
    }
  }
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const p = y * W + x;
      const gx = luma[p - W + 1] + 2 * luma[p + 1] + luma[p + W + 1] - luma[p - W - 1] - 2 * luma[p - 1] - luma[p + W - 1];
      const gy = luma[p + W - 1] + 2 * luma[p + W] + luma[p + W + 1] - luma[p - W - 1] - 2 * luma[p - W] - luma[p - W + 1];
      edges[p] = (Math.abs(gx) + Math.abs(gy)) * .25;
    }
  }
  const threshold = (comic ? 18 : 20) * presetRatio(options, 'edge');
  const band = (comic ? 46 : 28) * presetRatio(options, 'levels');
  const saturation = comic ? 1.85 : 1.45;
  const lift = comic ? .6 : .82;
  // Lightness table: lift a little (flat colour reads brighter than a photo), then soft-stepped bands, so the band edges
  // are short smooth ramps rather than pixel stairs.
  const bandOf = toonBuffer('bands', 256, size => new Float32Array(size));
  for (let v = 0; v < 256; v++) {
    const level = 255 * Math.pow(v / 255, lift) / band;
    const floor = Math.floor(level);
    const mix = clamp((level - floor - .38) / .24, 0, 1);
    bandOf[v] = Math.min(255, (floor + mix * mix * (3 - 2 * mix)) * band);
  }
  const keepScale = .7 / (threshold * 1.4);
  const inkScale = 1 / (threshold * 1.1);
  const wide = comic;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      const i = p * 4;
      // Keep the original where there is an edge, the smooth copy everywhere else.
      const edge = edges[p];
      const keep = edge * keepScale > .7 ? .7 : edge * keepScale;
      const r = smooth[i] + (original[i] - smooth[i]) * keep;
      const g = smooth[i + 1] + (original[i + 1] - smooth[i + 1]) * keep;
      const b = smooth[i + 2] + (original[i + 2] - smooth[i + 2]) * keep;
      const raw = r * .2126 + g * .7152 + b * .0722;
      const q = bandOf[raw | 0];
      const ratio = raw > 2 ? Math.min(3, q / raw) : 1;
      let m = edge;
      if (x > 0 && edges[p - 1] > m) m = edges[p - 1];
      if (y > 0 && edges[p - W] > m) m = edges[p - W];
      if (wide) {
        if (x < W - 1 && edges[p + 1] > m) m = edges[p + 1];
        if (y < H - 1 && edges[p + W] > m) m = edges[p + W];
      }
      let ink = (m - threshold) * inkScale;
      ink = ink < 0 ? 0 : ink > 1 ? 1 : ink;
      const keepColor = 1 - ink;
      let red = (q + (r * ratio - q) * saturation) * keepColor + 16 * ink;
      let green = (q + (g * ratio - q) * saturation) * keepColor + 12 * ink;
      let blue = (q + (b * ratio - q) * saturation) * keepColor + 26 * ink;
      bands[p] = q * keepColor;
      red = red < 0 ? 0 : red > 255 ? 255 : red;
      green = green < 0 ? 0 : green > 255 ? 255 : green;
      blue = blue < 0 ? 0 : blue > 255 ? 255 : blue;
      pixels[p] = 0xff000000 | (blue << 16) | (green << 8) | red;
    }
  }
  sample.putImageData(image, 0, 0);
  target.globalAlpha = strength;
  target.imageSmoothingEnabled = true;
  target.drawImage(sample.canvas, 0, 0, w, h);
  if (!comic) return;
  // Halftone dots on a regular staggered grid; size follows how dark the flat colour is (none in the lights).
  const pitch = Math.max(5, unit * .0185);
  const dotSize = presetRatio(options, 'dot');
  target.fillStyle = '#1d1430';
  target.globalAlpha = strength * .5;
  target.beginPath();
  for (let row = 0, y = pitch * .5; y < h; row++, y += pitch * .5) {
    for (let x = (row % 2 ? .5 : 0) * pitch; x < w; x += pitch) {
      const q = bands[Math.min(H - 1, (y * scale) | 0) * W + Math.min(W - 1, (x * scale) | 0)];
      if (q > 150) continue;
      const radius = pitch * .5 * Math.sqrt((150 - q) / 150) * 1.1 * dotSize;
      if (radius < .6) continue;
      target.moveTo(x + radius, y);
      target.arc(x, y, radius, 0, Math.PI * 2);
    }
  }
  target.fill();
}

// ---------------------------------------------------------------- Looks: colour filter set

// Each look is a short list of grading layers: [blend mode, colour, alpha] fills, 'self' layers (the picture laid over
// itself for contrast) and a luma split tone. It is graded on a copy at full strength and laid back over the picture
// with source-atop at clip intensity x the look's Strength, so strength 0 is the original and the alpha channel is kept.
const lookRecipes = {
  Film: [['overlay', '#f2c38a', .42], ['lighten', '#18130f', 1], ['self', 'overlay', .16]],
  Vintage: [['source-over', '#dcc6a2', .24], ['lighten', '#43362a', 1], ['overlay', '#e8a860', .3]],
  'Teal and Orange': [['self', 'overlay', .28], ['split', '#0e8a9c', .26, '#ff8a2c', .5]],
  'Black and White': [['color', '#808080', 1]],  // contrast layer is added before the grey (see drawLookFilter)
  Warm: [['overlay', '#ff9a3c', .55], ['multiply', '#fff0e0', .7]],
  Cool: [['overlay', '#3d8cff', .45], ['multiply', '#e6eeff', .7]],
  Moody: [['self', 'overlay', .32], ['color', '#808080', .45], ['multiply', '#9aaab6', 1]],
  Pastel: [['source-over', '#cdc4d8', .28], ['screen', '#e9d9f2', .2], ['overlay', '#ffb9d2', .32]],
  Vivid: [['self', 'overlay', .75], ['self', 'overlay', .5]],
  'Sepia Tone': [['color', '#a56f3c', 1], ['lighten', '#20150c', 1], ['darken', '#f2e4c6', 1]],
  Noir: [['self', 'overlay', .9], ['self', 'hard-light', .3], ['color', '#808080', 1], ['vignette', .55]],
  'Golden Hour': [['overlay', '#ffa030', .62], ['glow', .42]]
};

// Soft gradients (the Noir vignette, the Golden Hour sun glow) are baked once per frame size and laid on 1:1: a scaled
// draw with a blend mode costs about three times as much.
const lookGradients = new Map();

function lookGradient(kind, w, h) {
  const key = kind + w + 'x' + h;
  let canvas = lookGradients.get(key);
  if (canvas) return canvas;
  if (lookGradients.size > 6) lookGradients.clear();
  canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const gradient = kind === 'vignette'
    ? ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * .3, w / 2, h / 2, Math.hypot(w, h) * .56)
    : ctx.createRadialGradient(w * .78, h * .22, 0, w * .78, h * .22, Math.hypot(w, h) * .62);
  gradient.addColorStop(0, kind === 'vignette' ? '#fff' : '#ffb468');
  gradient.addColorStop(1, kind === 'vignette' ? '#8c8c8c' : '#000');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);
  lookGradients.set(key, canvas);
  return canvas;
}

function lookSplitTone(copy, surface, source, shadow, shadowAlpha, lightColor, lightAlpha) {
  const { width: w, height: h } = source;
  const qw = Math.max(2, Math.round(w / 4));
  const qh = Math.max(2, Math.round(h / 4));
  const luma = surface('lookLuma', qw, qh);
  luma.globalCompositeOperation = 'source-over';
  luma.globalAlpha = 1;
  luma.drawImage(source, 0, 0, qw, qh);
  luma.globalCompositeOperation = 'saturation';
  luma.fillStyle = '#808080';
  luma.fillRect(0, 0, qw, qh);
  const light = surface('lookLight', qw, qh);
  light.globalCompositeOperation = 'source-over';
  light.drawImage(luma.canvas, 0, 0);
  light.globalCompositeOperation = 'multiply';
  light.fillStyle = lightColor;
  light.fillRect(0, 0, qw, qh);
  const dark = surface('lookDark', qw, qh);
  dark.globalCompositeOperation = 'source-over';
  dark.drawImage(luma.canvas, 0, 0);
  dark.globalCompositeOperation = 'difference';
  dark.fillStyle = '#fff';
  dark.fillRect(0, 0, qw, qh);
  dark.globalCompositeOperation = 'multiply';
  dark.fillStyle = shadow;
  dark.fillRect(0, 0, qw, qh);
  const weight = Math.max(shadowAlpha, lightAlpha);
  const tint = surface('lookTint', qw, qh);
  tint.globalCompositeOperation = 'source-over';
  tint.clearRect(0, 0, qw, qh);
  tint.globalAlpha = lightAlpha / weight;
  tint.drawImage(light.canvas, 0, 0);
  tint.globalCompositeOperation = 'lighter';
  tint.globalAlpha = shadowAlpha / weight;
  tint.drawImage(dark.canvas, 0, 0);
  tint.globalAlpha = 1;
  copy.globalCompositeOperation = 'screen';
  copy.globalAlpha = weight;
  copy.imageSmoothingEnabled = true;
  copy.drawImage(tint.canvas, 0, 0, w, h);
}

function drawLookFilter(target, source, effect, strength, surface, options) {
  const { width: w, height: h } = source;
  const copy = surface('lookCopy');
  copy.save();
  copy.globalCompositeOperation = 'source-over';
  copy.globalAlpha = 1;
  copy.clearRect(0, 0, w, h);
  copy.drawImage(source, 0, 0);
  if (effect === 'Black and White') {
    // Contrast first (on the colour picture), then the grey: at 100% a gentle S-curve, more above, flatter below.
    const contrast = presetRatio(options, 'contrast');
    copy.globalCompositeOperation = contrast >= 1 ? 'overlay' : 'source-over';
    copy.globalAlpha = contrast >= 1 ? clamp(.28 + (contrast - 1) * .55, 0, 1) : (1 - contrast) * .5;
    if (contrast >= 1) copy.drawImage(source, 0, 0);
    else {
      copy.fillStyle = '#808080';
      copy.fillRect(0, 0, w, h);
    }
  }
  for (const [mode, color, alpha, color2, alpha2] of lookRecipes[effect]) {
    copy.globalAlpha = 1;
    if (mode === 'self') {
      copy.globalCompositeOperation = color;
      copy.globalAlpha = alpha;
      copy.drawImage(source, 0, 0);
    } else if (mode === 'split') {
      lookSplitTone(copy, surface, source, color, alpha, color2, alpha2);
    } else if (mode === 'vignette' || mode === 'glow') {
      copy.globalCompositeOperation = mode === 'glow' ? 'screen' : 'multiply';
      copy.globalAlpha = color;
      copy.drawImage(lookGradient(mode, w, h), 0, 0);
    } else {
      copy.globalCompositeOperation = mode;
      copy.globalAlpha = alpha;
      copy.fillStyle = color;
      copy.fillRect(0, 0, w, h);
    }
  }
  copy.restore();
  target.globalCompositeOperation = 'source-atop';
  target.globalAlpha = clamp(strength * presetRatio(options, 'lookStrength'), 0, 1);
  target.drawImage(copy.canvas, 0, 0);
  target.globalAlpha = 1;
}
