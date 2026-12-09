'use strict';

// Lens Blur (bokeh), Smart Sharpen and the film looks Film Grain, Super 8, 1998 and Kodak/Fuji Film Emulations.
// Every frame is a pure function of time: grain, flicker, weave and dust come from seeded hashes (glitchNoise), never
// Math.random or Date.now, so preview, scrubbing and export match. The looks are painted on a private copy of the clip and
// laid back with source-atop, so transparent areas (cut-outs) stay transparent.
const filmTiles = new Map();

// A 256x256 tile of grain around mid-grey: roughly Gaussian luminance noise with a little independent colour noise.
// A well-mixed integer hash (lowbias32) for the grain tiles; glitchNoise leaves visible diagonal structure at this scale.
function grainHash(value) {
  let x = value | 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

function filmGrainTile(index) {
  let tile = filmTiles.get(index);
  if (tile) return tile;
  tile = document.createElement('canvas');
  tile.width = tile.height = 256;
  const ctx = tile.getContext('2d');
  const image = ctx.createImageData(256, 256);
  for (let i = 0; i < 65536; i++) {
    const seed = Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(i, 0x85ebca6b);
    const luma = grainHash(seed) + grainHash(seed ^ 0x1111) + grainHash(seed ^ 0x2222) + grainHash(seed ^ 0x3333) - 2;
    const o = i * 4;
    for (let c = 0; c < 3; c++) {
      const tint = grainHash(seed ^ (0x4444 + c * 0x1357)) - .5;
      image.data[o + c] = clamp(128 + luma * 96 + tint * 40, 0, 255);
    }
    image.data[o + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  // Soften the pixel noise into clumps (real grain is a cloud of crystals, not a pixel grid) and wrap it seamlessly.
  const soft = document.createElement('canvas');
  soft.width = soft.height = 256;
  const softCtx = soft.getContext('2d');
  softCtx.filter = 'blur(.85px)';
  for (const dx of [-256, 0, 256]) for (const dy of [-256, 0, 256]) softCtx.drawImage(tile, dx, dy);
  filmTiles.set(index, soft);
  return soft;
}

// Grain laid on with the overlay blend: strongest in the mid-tones, fading in deep shadows and bright highlights, like film.
// The scaled tile is baked once into a field a little larger than the frame, so each frame is a single cheap 1:1 draw at a
// seeded offset (a pattern fill with a scaling transform costs several times more).
const grainFields = new Map();

function grainField(w, h, size, variant) {
  const key = w + 'x' + h + ':' + size + ':' + variant;
  let field = grainFields.get(key);
  if (field) return field;
  if (grainFields.size > 9) grainFields.clear();
  field = document.createElement('canvas');
  field.width = Math.ceil(w * 1.2);
  field.height = Math.ceil(h * 1.2);
  const ctx = field.getContext('2d');
  const pattern = ctx.createPattern(filmGrainTile(variant), 'repeat');
  pattern.setTransform(new DOMMatrix().translate(variant * 61, variant * 37).scale(Math.max(.6, Math.min(w, h) / 720 * 1.3 * size)));
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, field.width, field.height);
  grainFields.set(key, field);
  return field;
}

function paintRealGrain(ctx, elapsed, alpha, size, rate = 24) {
  const { width: w, height: h } = ctx.canvas;
  const frame = Math.floor(elapsed * rate);
  const field = grainField(w, h, size, Math.floor(glitchNoise(frame * 3571 + 5) * 3));
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.drawImage(field, -Math.floor(glitchNoise(frame * 131 + 1) * (field.width - w)), -Math.floor(glitchNoise(frame * 197 + 2) * (field.height - h)));
  ctx.restore();
}

// Draws `source` into a reduced surface with a blur; filters on a quarter-size canvas cost a fraction of full-size ones.
function softLayer(surface, name, source, blurPx, divisor = 4) {
  const { width: w, height: h } = source;
  const layer = surface(name, Math.max(2, Math.round(w / divisor)), Math.max(2, Math.round(h / divisor)));
  layer.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
  layer.filter = 'blur(' + Math.max(.2, blurPx / divisor) + 'px)';
  layer.drawImage(source, 0, 0, layer.canvas.width, layer.canvas.height);
  layer.filter = 'none';
  return layer;
}

// ---------------------------------------------------------------- Lens Blur

// A real lens blur: the picture goes soft towards the edges (sharp centre), and bright highlights turn into soft round discs.
// Everything is built on a quarter-size canvas (blur, discs and the focus mask are all soft) and upscaled once.
function drawLensBlur(target, source, strength, surface, radiusScale) {
  const { width: w, height: h } = source;
  const unit = Math.min(w, h);
  const diag = Math.hypot(w, h) / 2;
  const mix = softLayer(surface, 'lensMix', source, unit * .022 * radiusScale);
  const qw = mix.canvas.width;
  const qh = mix.canvas.height;
  const k = qw / w;
  // Highlights found on a small copy become discs; they are larger and brighter towards the edges, where the blur is stronger.
  const gw = 112;
  const gh = Math.max(2, Math.round(gw * h / w));
  const small = surface('lensSmall', gw, gh);
  small.clearRect(0, 0, gw, gh);
  small.drawImage(source, 0, 0, gw, gh);
  const pixels = small.getImageData(0, 0, gw, gh).data;
  const luma = (x, y) => {
    const i = (y * gw + x) * 4;
    return pixels[i] * .3 + pixels[i + 1] * .59 + pixels[i + 2] * .11;
  };
  mix.save();
  mix.globalCompositeOperation = 'screen';
  let count = 0;
  for (let y = 1; y < gh - 1 && count < 260; y++) {
    for (let x = 1; x < gw - 1; x++) {
      const l = luma(x, y);
      if (l < 170) continue;
      if (l < luma(x - 1, y) || l < luma(x + 1, y) || l < luma(x, y - 1) || l < luma(x, y + 1)) continue;
      const px = (x + .5) / gw * w;
      const py = (y + .5) / gh * h;
      const edge = clamp(Math.hypot(px - w / 2, py - h / 2) / diag, 0, 1);
      const radius = unit * (.011 + .034 * edge) * radiusScale * k;
      const i = (y * gw + x) * 4;
      const energy = (l - 150) / 105;
      const colour = pixels[i] + ',' + pixels[i + 1] + ',' + pixels[i + 2];
      mix.fillStyle = 'rgba(' + colour + ',' + clamp(.16 + .22 * energy, 0, .42) + ')';
      mix.beginPath();
      mix.arc(px * k, py * k, radius, 0, Math.PI * 2);
      mix.fill();
      mix.strokeStyle = 'rgba(' + colour + ',' + clamp(.12 + .2 * energy, 0, .34) + ')';
      mix.lineWidth = Math.max(.6, radius * .12);
      mix.stroke();
      count++;
    }
  }
  // Sharp in the middle, soft outside: the blurred layer is erased towards the centre.
  mix.globalCompositeOperation = 'destination-out';
  const focus = mix.createRadialGradient(qw / 2, qh / 2, diag * .14 * k, qw / 2, qh / 2, diag * .86 * k);
  focus.addColorStop(0, 'rgba(0,0,0,.96)');
  focus.addColorStop(.35, 'rgba(0,0,0,.8)');
  focus.addColorStop(.75, 'rgba(0,0,0,.18)');
  focus.addColorStop(1, 'rgba(0,0,0,0)');
  mix.fillStyle = focus;
  mix.fillRect(0, 0, qw, qh);
  mix.restore();
  target.globalAlpha = strength;
  target.imageSmoothingEnabled = true;
  target.imageSmoothingQuality = 'low';
  target.drawImage(mix.canvas, 0, 0, w, h);
}

// ---------------------------------------------------------------- Smart Sharpen

// Unsharp masking and local contrast: a grey-centred high-pass (picture minus its blur) applied with the overlay blend. The
// blur and its inversion are made on a quarter-size canvas; only blends touch the full frame.
function drawSharpenEffect(target, source, strength, surface, threshold) {
  const { width: w, height: h } = source;
  const unit = Math.min(w, h);
  const amount = clamp(1.6 / Math.sqrt(Math.max(.25, threshold)), .45, 2.4);
  const low = softLayer(surface, 'sharpLow', source, unit * .0016);
  low.globalCompositeOperation = 'difference';
  low.fillStyle = '#fff';
  low.fillRect(0, 0, low.canvas.width, low.canvas.height);
  low.globalCompositeOperation = 'source-over';
  const high = surface('sharpHigh');
  high.globalCompositeOperation = 'source-over';
  high.globalAlpha = 1;
  high.drawImage(source, 0, 0);
  high.globalAlpha = .5;
  high.imageSmoothingQuality = 'low';
  high.drawImage(low.canvas, 0, 0, w, h);
  high.globalAlpha = 1;
  const result = surface('sharpResult');
  result.globalCompositeOperation = 'source-over';
  result.globalAlpha = 1;
  result.drawImage(source, 0, 0);
  result.globalCompositeOperation = 'overlay';
  for (let pass = 0, left = amount * 1.25; left > 0 && pass < 3; pass++, left -= 1) {
    result.globalAlpha = clamp(left, 0, 1);
    result.drawImage(high.canvas, 0, 0);
  }
  result.globalCompositeOperation = 'source-over';
  result.globalAlpha = 1;
  target.globalAlpha = strength;
  target.drawImage(result.canvas, 0, 0);
}

// ---------------------------------------------------------------- Film looks

// Per stock: a gentle contrast/saturation lift (the picture blended over itself), a colour response laid on with multiply
// and the halation colour of bright edges. No full-frame CSS filters: those are many times slower than blends.
const filmStockLooks = {
  'Kodak-style': { punch: .34, response: 'rgba(255,214,168,.3)', halation: '#ff6a2a' },
  'Fuji-style': { punch: .26, response: 'rgba(188,240,214,.34)', halation: '#ff9a6a' }
};

function paintHalation(copy, surface, source, unit, colour, alpha) {
  const layer = surface('filmHalo', Math.max(2, Math.round(source.width / 4)), Math.max(2, Math.round(source.height / 4)));
  layer.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
  layer.filter = 'brightness(.62) contrast(3.2) blur(' + Math.max(.5, unit * .012 / 4) + 'px)';
  layer.drawImage(source, 0, 0, layer.canvas.width, layer.canvas.height);
  layer.filter = 'none';
  layer.globalCompositeOperation = 'multiply';
  layer.fillStyle = colour;
  layer.fillRect(0, 0, layer.canvas.width, layer.canvas.height);
  layer.globalCompositeOperation = 'source-over';
  copy.save();
  copy.globalCompositeOperation = 'screen';
  copy.globalAlpha = alpha;
  copy.imageSmoothingQuality = 'low';
  copy.drawImage(layer.canvas, 0, 0, source.width, source.height);
  copy.restore();
}

// Rounded film gate: dark border with soft rounded corners plus a gentle vignette, baked once per frame size.
const gateFrames = new Map();

function gateFrame(w, h) {
  const key = w + 'x' + h;
  let canvas = gateFrames.get(key);
  if (canvas) return canvas;
  if (gateFrames.size > 4) gateFrames.clear();
  canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const unit = Math.min(w, h);
  const vignette = ctx.createRadialGradient(w / 2, h / 2, unit * .3, w / 2, h / 2, Math.hypot(w, h) * .56);
  vignette.addColorStop(0, 'rgba(18,8,4,0)');
  vignette.addColorStop(1, 'rgba(18,8,4,.62)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
  const inset = unit * .022;
  ctx.filter = 'blur(' + Math.max(1, unit * .006) + 'px)';
  ctx.fillStyle = 'rgba(10,5,3,.94)';
  ctx.beginPath();
  ctx.rect(-unit * .1, -unit * .1, w + unit * .2, h + unit * .2);
  ctx.roundRect(inset, inset, w - inset * 2, h - inset * 2, unit * .075);
  ctx.fill('evenodd');
  gateFrames.set(key, canvas);
  return canvas;
}

function camcorderWash(w, h) {
  const key = 'wash' + w + 'x' + h;
  let canvas = gateFrames.get(key);
  if (canvas) return canvas;
  if (gateFrames.size > 4) gateFrames.clear();
  canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(60,48,38,.2)';
  ctx.fillRect(0, 0, w, h);
  const pitch = Math.max(1, Math.round(Math.min(w, h) / 420));
  ctx.fillStyle = 'rgba(8,8,16,.1)';
  for (let y = 0; y < h; y += pitch * 2) ctx.fillRect(0, y, w, pitch);
  gateFrames.set(key, canvas);
  return canvas;
}

function drawFilmLook(target, source, effect, elapsed, strength, surface, stock, options) {
  const { width: w, height: h } = source;
  const unit = Math.min(w, h);
  const grainSize = presetRatio(options, 'grain');
  const copy = surface('filmLook');
  copy.save();
  copy.globalCompositeOperation = 'source-over';
  copy.globalAlpha = 1;
  copy.imageSmoothingEnabled = true;
  copy.clearRect(0, 0, w, h);
  let finish = strength;
  if (effect === 'Film Grain') {
    // Fine natural grain only: no colour grade, no softening.
    copy.drawImage(source, 0, 0);
    paintRealGrain(copy, elapsed, .8, grainSize);
  } else if (effect === 'Super 8') {
    const frame = Math.floor(elapsed * 18);
    // Gate weave: the picture wobbles a little in the gate, a touch more every few frames (the dark gate border covers the edge).
    const jerk = glitchNoise(frame * 41 + 9) < .12 ? 2.2 : 1;
    const dx = Math.round((glitchNoise(frame * 53 + 1) - .5) * unit * .014 * jerk);
    const dy = Math.round((glitchNoise(frame * 67 + 2) - .5) * unit * .011 * jerk);
    copy.drawImage(source, dx, dy);
    // Soft focus: a blurred copy of the picture mixed back in.
    copy.globalAlpha = .5;
    copy.imageSmoothingQuality = 'low';
    copy.drawImage(softLayer(surface, 'filmSoft', source, unit * .006).canvas, dx, dy, w, h);
    // Faded, warm picture; the strength of the warm lift is also the projector flicker, frame to frame.
    const flicker = (glitchNoise(frame * 97 + 5) - .5) * .12 + Math.sin(elapsed * 2.1) * .015;
    copy.globalAlpha = clamp(.3 + flicker, 0, 1);
    copy.fillStyle = 'rgb(150,104,68)';
    copy.fillRect(0, 0, w, h);
    copy.globalAlpha = 1;
    copy.drawImage(gateFrame(w, h), 0, 0);
    paintFilmMarks(copy, elapsed, .7, false, false, presetRatio(options, 'density'));
    paintRealGrain(copy, elapsed, .6, grainSize * 1.35, 18);
  } else if (effect === '1998') {
    // Consumer camcorder: colour smeared sideways, a little soft and washed out, faint scanlines and a date stamp.
    copy.drawImage(source, 0, 0);
    // Soft and smeared: a quarter-size copy blurred sideways (colour and brightness both bleed to the right), mixed back in.
    const smear = softLayer(surface, 'filmBleed', source, unit * .003);
    const bleed = surface('filmBleed2', smear.canvas.width, smear.canvas.height);
    bleed.clearRect(0, 0, smear.canvas.width, smear.canvas.height);
    for (let step = -2; step <= 4; step++) {
      bleed.globalAlpha = .34 / (1 + Math.abs(step - 1) * .45);
      bleed.drawImage(smear.canvas, step * 1.5, 0);
    }
    bleed.globalAlpha = 1;
    copy.globalAlpha = .6;
    copy.imageSmoothingQuality = 'low';
    copy.drawImage(bleed.canvas, 0, 0, w, h);
    copy.globalAlpha = 1;
    // Washed, slightly crushed contrast with a warm cast, and faint scanlines (baked once).
    copy.drawImage(camcorderWash(w, h), 0, 0);
    paintRealGrain(copy, elapsed, .14, grainSize);
    copy.font = '700 ' + Math.max(12, Math.round(unit * .052)) + 'px "Courier New", ui-monospace, monospace';
    copy.textAlign = 'right';
    copy.textBaseline = 'top';
    copy.fillStyle = '#ff9d2e';
    copy.shadowColor = 'rgba(255,110,0,.75)';
    copy.shadowBlur = unit * .008;
    copy.fillText('DEC 09 1998', w * .94, h * .06);
  } else {
    const look = filmStockLooks[stock] ?? filmStockLooks['Kodak-style'];
    copy.drawImage(source, 0, 0);
    // Contrast and saturation: the picture overlaid on itself.
    copy.globalCompositeOperation = 'overlay';
    copy.globalAlpha = look.punch;
    copy.drawImage(source, 0, 0);
    copy.globalCompositeOperation = 'multiply';
    copy.globalAlpha = 1;
    copy.fillStyle = look.response;
    copy.fillRect(0, 0, w, h);
    copy.globalCompositeOperation = 'source-over';
    paintHalation(copy, surface, source, unit, look.halation, .5);
    finish = strength * presetRatio(options, 'grade');
  }
  copy.restore();
  target.globalCompositeOperation = 'source-atop';
  target.globalAlpha = clamp(finish, 0, 1);
  target.drawImage(copy.canvas, 0, 0);
  target.globalAlpha = 1;
}
