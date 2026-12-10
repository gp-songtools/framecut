// Cut transitions that need more than a crossfade. drawTransition (editor.js) calls drawFxTransition(type, progress, context,
// incomingContext, { beat }) with the outgoing frame already on `context` and the incoming frame on `incomingContext`.
// Every frame is a pure function of progress (seeded hashes, no Math.random / Date.now). Progress 0 is exactly the outgoing
// frame and progress 1 exactly the incoming one: each effect ramps to zero strength at both ends. Blurs are accumulated on
// quarter-size surfaces and upscaled (full-frame CSS filters cost about 20 ms each in software canvas).

const fxSurfaces = new Map();
const fxSmooth = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const fxSmoother = x => { x = clamp(x, 0, 1); return x * x * x * (x * (x * 6 - 15) + 10); };
const fxBell = p => Math.sin(Math.PI * clamp(p, 0, 1)) ** 2;
const fxHash = (a, b = 0) => {
  const n = Math.sin(a * 12.9898 + b * 78.233 + 3.1) * 43758.5453;
  return n - Math.floor(n);
};

function fxSurface(name, width, height) {
  let surface = fxSurfaces.get(name);
  if (!surface) {
    surface = document.createElement('canvas').getContext('2d');
    fxSurfaces.set(name, surface);
  }
  if (surface.canvas.width !== width || surface.canvas.height !== height) {
    surface.canvas.width = width;
    surface.canvas.height = height;
  }
  surface.imageSmoothingQuality = 'medium';
  return surface;
}

// The two frames crossfaded (m = share of the incoming one). Cheap when m is 0 or 1.
function fxMixed(A, B, m, w, h) {
  if (m <= 0) return A;
  if (m >= 1) return B;
  const mix = fxSurface('mix', w, h);
  mix.globalAlpha = 1;
  mix.drawImage(A, 0, 0);
  mix.globalAlpha = m;
  mix.drawImage(B, 0, 0);
  mix.globalAlpha = 1;
  return mix.canvas;
}

function fxBackdrop(context, w, h) {
  context.globalAlpha = 1;
  context.fillStyle = '#08090b';
  context.fillRect(0, 0, w, h);
}

// Draws what `paint(c, t, images)` draws (images: the `sources`, drawn with c.drawImage(image, 0, 0, w, h)), once sharp at
// t = 0 and once as an average of `count` samples t in [-.5, .5] on a surface 1/div the size (a motion or zoom blur; the
// sources are shrunk once first so every sample is cheap). `blur` (0..1) is how much of the blurred version replaces the sharp one.
function fxLayer(context, sources, paint, { blur = 0, alpha = 1, count = 15, div = 4, name = 'blur', glow = 0 } = {}) {
  if (alpha <= 0) return;
  const { width: w, height: h } = context.canvas;
  const b = clamp(blur, 0, 1);
  if (b < .985) {
    context.save();
    context.globalAlpha = alpha;
    paint(context, 0, sources);
    context.restore();
  }
  if (b < .01) return;
  const sw = Math.max(2, Math.round(w / div));
  const sh = Math.max(2, Math.round(h / div));
  const surface = fxSurface(name, sw, sh);
  surface.clearRect(0, 0, sw, sh);
  const small = sources.map((image, i) => {
    const copy = fxSurface(name + 'Source' + i, sw, sh);
    copy.clearRect(0, 0, sw, sh);
    copy.drawImage(image, 0, 0, sw, sh);
    return copy.canvas;
  });
  const n = count | 1;
  const half = Math.floor(n / 2);
  for (let i = 0; i < n; i++) {
    const t = i === 0 ? 0 : (i % 2 ? 1 : -1) * Math.ceil(i / 2) / half * .5;
    surface.save();
    surface.scale(sw / w, sh / h);
    surface.globalAlpha = 1 / (i + 1);
    paint(surface, t, small);
    surface.restore();
  }
  context.save();
  context.globalAlpha = alpha * (b < .985 ? b : 1);
  context.drawImage(surface.canvas, 0, 0, w, h);
  if (glow) {
    context.globalCompositeOperation = 'lighter';
    context.globalAlpha = glow * alpha;
    context.drawImage(surface.canvas, 0, 0, w, h);
  }
  context.restore();
}

// Camera transform about the frame centre.
function fxCamera(c, w, h, sx, sy, rotation = 0, tx = 0, ty = 0) {
  c.translate(w / 2 + tx, h / 2 + ty);
  c.rotate(rotation);
  c.scale(sx, sy);
  c.translate(-w / 2, -h / 2);
}

function fxCover(angle, w, h) {
  const c = Math.abs(Math.cos(angle));
  const s = Math.abs(Math.sin(angle));
  return Math.max(c + s * h / w, c + s * w / h);
}

function fxFlash(context, w, h, alpha, color = '#fff') {
  if (alpha <= .004) return;
  context.save();
  context.globalAlpha = Math.min(1, alpha);
  context.fillStyle = color;
  context.fillRect(0, 0, w, h);
  context.restore();
}

// ---- Whirl Twist: a smooth swirl (twist grows toward the centre) computed per pixel on a reduced surface ----

const whirlGrid = { w: 0, h: 0, dx: null, dy: null, ring: null, radius: 0 };

function whirlWarp(source, name, sw, sh, twist, zoom) {
  if (whirlGrid.w !== sw || whirlGrid.h !== sh) {
    const count = sw * sh;
    Object.assign(whirlGrid, { w: sw, h: sh, dx: new Float32Array(count), dy: new Float32Array(count), ring: new Uint16Array(count) });
    whirlGrid.radius = Math.hypot(sw / 2, sh / 2);
    for (let y = 0, i = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++, i++) {
        const dx = x + .5 - sw / 2;
        const dy = y + .5 - sh / 2;
        whirlGrid.dx[i] = dx;
        whirlGrid.dy[i] = dy;
        whirlGrid.ring[i] = Math.min(Math.ceil(whirlGrid.radius), Math.round(Math.hypot(dx, dy)));
      }
    }
  }
  const { dx, dy, ring, radius } = whirlGrid;
  const input = fxSurface(name + 'In', sw, sh);
  input.drawImage(source, 0, 0, sw, sh);
  const pixels = input.getImageData(0, 0, sw, sh).data;
  const output = fxSurface(name + 'Out', sw, sh);
  const result = output.createImageData(sw, sh);
  const out = result.data;
  const rings = Math.ceil(radius) + 1;
  const cosines = new Float32Array(rings);
  const sines = new Float32Array(rings);
  const scale = 1 / zoom;
  for (let r = 0; r < rings; r++) {
    const u = Math.min(1, r / radius);
    const angle = twist * (1 - u) * (1 - u);
    cosines[r] = Math.cos(angle) * scale;
    sines[r] = Math.sin(angle) * scale;
  }
  const cx = sw / 2 - .5;
  const cy = sh / 2 - .5;
  const maxX = sw - 1;
  const maxY = sh - 1;
  for (let i = 0, o = 0; i < dx.length; i++, o += 4) {
    const k = ring[i];
    const c = cosines[k];
    const s = sines[k];
    let x = cx + dx[i] * c - dy[i] * s;
    let y = cy + dx[i] * s + dy[i] * c;
    x = x < 0 ? 0 : x > maxX ? maxX : x;
    y = y < 0 ? 0 : y > maxY ? maxY : y;
    const x0 = x | 0;
    const y0 = y | 0;
    const x1 = x0 < maxX ? x0 + 1 : x0;
    const y1 = y0 < maxY ? y0 + 1 : y0;
    const fx = x - x0;
    const fy = y - y0;
    const a = (y0 * sw + x0) * 4;
    const b = (y0 * sw + x1) * 4;
    const d = (y1 * sw + x0) * 4;
    const e = (y1 * sw + x1) * 4;
    const w00 = (1 - fx) * (1 - fy);
    const w10 = fx * (1 - fy);
    const w01 = (1 - fx) * fy;
    const w11 = fx * fy;
    out[o] = pixels[a] * w00 + pixels[b] * w10 + pixels[d] * w01 + pixels[e] * w11;
    out[o + 1] = pixels[a + 1] * w00 + pixels[b + 1] * w10 + pixels[d + 1] * w01 + pixels[e + 1] * w11;
    out[o + 2] = pixels[a + 2] * w00 + pixels[b + 2] * w10 + pixels[d + 2] * w01 + pixels[e + 2] * w11;
    out[o + 3] = 255;
  }
  output.putImageData(result, 0, 0);
  return output.canvas;
}

function fxWhirl(p, context, A, B, w, h) {
  const maxTwist = 5.2;
  const sw = Math.round(w * .36);
  const sh = Math.round(h * .36);
  const m = fxSmooth((p - .42) / .16);
  const layer = (image, name, twist, alpha) => {
    const amount = twist * maxTwist;
    const sharp = clamp(1 - amount / .12, 0, 1);
    context.save();
    context.globalAlpha = alpha;
    if (sharp > 0) context.drawImage(image, 0, 0);
    if (sharp < 1) {
      context.globalAlpha = alpha * (1 - sharp);
      context.drawImage(whirlWarp(image, name, sw, sh, amount, 1 + .32 * twist), 0, 0, w, h);
    }
    context.restore();
  };
  fxBackdrop(context, w, h);
  if (m < 1) layer(A, 'whirlA', clamp(p / .5, 0, 1) ** 2, 1);
  if (m > 0) layer(B, 'whirlB', clamp((1 - p) / .5, 0, 1) ** 2, m);
}

// ---- Spin: the whole frame turns once across the transition ----

function fxSpin(p, context, A, B, w, h, direction) {
  const turn = direction * Math.PI * 2;
  const theta = turn * fxSmoother(p);
  const speed = 30 * p * p * (1 - p) * (1 - p);
  const spread = Math.abs(turn) * speed * .03;
  const source = fxMixed(A, B, fxSmooth((p - .44) / .12), w, h);
  fxBackdrop(context, w, h);
  fxLayer(context, [source], (c, t, [img]) => {
    const angle = theta + t * spread * direction;
    const k = fxCover(angle, w, h);
    fxCamera(c, w, h, k, k, angle);
    c.drawImage(img, 0, 0, w, h);
  }, { blur: spread / .05, count: 11, div: 3, name: 'spin' });
}

// ---- Zoom Through / Zoom Back / Speed Ramp: scale with radial (zoom) blur ----

function fxZoomLayer(context, image, w, h, scale, spread, alpha, extra = {}) {
  fxLayer(context, [image], (c, t, [img]) => {
    const k = scale * Math.exp(spread * t);
    fxCamera(c, w, h, k, k);
    c.drawImage(img, 0, 0, w, h);
  }, { blur: spread / .08, alpha, count: 13, div: 5, name: 'zoom', ...extra });
}

function fxZoomThrough(p, context, A, B, w, h) {
  const qa = clamp(p / .5, 0, 1);
  const qb = clamp((p - .5) / .5, 0, 1);
  const m = fxSmooth((p - .4) / .17);
  fxBackdrop(context, w, h);
  if (m < 1) fxZoomLayer(context, A, w, h, Math.exp(Math.log(3.2) * qa ** 2), .55 * qa ** 2.5, 1);
  if (m > 0) fxZoomLayer(context, B, w, h, 1 + .6 * (1 - qb) ** 2.2, .45 * (1 - qb) ** 2, m);
  fxFlash(context, w, h, .55 * fxSmooth(1 - Math.abs(p - .49) / .1));
}

function fxZoomBack(p, context, A, B, w, h) {
  const shrink = fxSmooth(p / .75);
  const fade = 1 - fxSmooth((p - .06) / .5);
  fxBackdrop(context, w, h);
  fxZoomLayer(context, B, w, h, 1 + 1.1 * (1 - fxSmooth(p)) ** 1.6, .4 * (1 - p) ** 2, 1);
  fxZoomLayer(context, A, w, h, 1 - .6 * shrink, .75 * Math.sin(Math.PI * clamp(p / .8, 0, 1)) ** 2, fade);
}

function fxSpeedRamp(p, context, A, B, w, h) {
  const qa = clamp(p / .5, 0, 1);
  const qb = clamp((p - .5) / .5, 0, 1);
  const m = fxSmooth((p - .42) / .16);
  fxBackdrop(context, w, h);
  if (m < 1) fxZoomLayer(context, A, w, h, 1 + 1.7 * qa ** 3, .75 * qa ** 2.2, 1, { glow: .12 * qa });
  if (m > 0) fxZoomLayer(context, B, w, h, 1 + .9 * (1 - qb) ** 3, .6 * (1 - qb) ** 2.2, m, { glow: .12 * (1 - qb) });
  // Speed lines radiating from the centre, strongest at the cut.
  const level = fxBell(p) ** 1.5;
  if (level > .01) {
    const frame = Math.floor(p * 36);
    const diagonal = Math.hypot(w, h) / 2;
    context.save();
    context.translate(w / 2, h / 2);
    context.lineCap = 'round';
    context.strokeStyle = '#fff';
    for (let i = 0; i < 34; i++) {
      const angle = fxHash(i, frame) * Math.PI * 2;
      const inner = diagonal * (.18 + .5 * fxHash(i, frame + 9));
      const outer = inner + diagonal * (.25 + .35 * fxHash(i, frame + 17));
      context.globalAlpha = level * (.14 + .3 * fxHash(i, 5));
      context.lineWidth = 1 + 3 * fxHash(i, 23);
      context.beginPath();
      context.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
      context.lineTo(Math.cos(angle) * outer, Math.sin(angle) * outer);
      context.stroke();
    }
    context.restore();
    fxFlash(context, w, h, .22 * level * level);
  }
}

// ---- Whips and blurs ----

function fxSwipe(type, p, context, A, B, w, h) {
  const [x, y] = motionDirections[type.split(' ')[1]];
  const e = p < .5 ? 4 * p ** 3 : 1 - 4 * (1 - p) ** 3;
  const speed = p < .5 ? 12 * p * p : 12 * (1 - p) * (1 - p);
  const length = .18 * speed;
  fxBackdrop(context, w, h);
  fxLayer(context, [A, B], (c, t, [from, to]) => {
    c.translate(x * w * (e + t * length), y * h * (e + t * length));
    c.drawImage(from, 0, 0, w, h);
    c.drawImage(to, -x * w, -y * h, w, h);
  }, { blur: speed * 1.1, count: 17, div: 5, name: 'swipe' });
}

function fxVerticalBlur(p, context, A, B, w, h) {
  const source = fxMixed(A, B, fxSmooth((p - .28) / .44), w, h);
  const length = .62 * Math.sin(Math.PI * p) ** 2.6;
  fxBackdrop(context, w, h);
  fxLayer(context, [source], (c, t, [img]) => {
    c.translate(0, h * t * length);
    c.drawImage(img, 0, 0, w, h);
  }, { blur: length / .03, count: 21, div: 5, name: 'vblur' });
}

function fxShakyInhale(p, context, A, B, w, h) {
  const up = clamp(p / .5, 0, 1);
  const down = clamp((p - .5) / .5, 0, 1);
  const zoom = p < .5 ? up ** 2 : (1 - down) ** 3;
  const shake = p < .5 ? up ** 1.6 : (1 - down) ** 2;
  const source = fxMixed(A, B, fxSmooth((p - .45) / .1), w, h);
  const x = w * .07 * shake * (Math.sin(p * 97) + .6 * Math.sin(p * 151 + 1));
  const y = h * .07 * shake * (Math.cos(p * 113) + .5 * Math.sin(p * 173));
  const rotation = .05 * shake * Math.sin(p * 131);
  const angle = p * 61;
  const length = .045 * w * shake;
  fxBackdrop(context, w, h);
  fxLayer(context, [source], (c, t, [img]) => {
    const k = 1 + .34 * zoom + .03 * shake;
    fxCamera(c, w, h, k, k, rotation, x + Math.cos(angle) * length * t, y + Math.sin(angle) * length * t);
    c.drawImage(img, 0, 0, w, h);
  }, { blur: shake * 1.6, count: 9, div: 3, name: 'shake' });
  fxFlash(context, w, h, .14 * fxSmooth(1 - Math.abs(p - .5) / .08));
}

function fxSlowMotionBlur(p, context, A, B, w, h) {
  const level = fxBell(p);
  const source = fxMixed(A, B, fxSmoother(p), w, h);
  fxBackdrop(context, w, h);
  fxLayer(context, [source], (c, t, [img]) => {
    const k = 1 + .14 * level * (t + .5);
    fxCamera(c, w, h, k, k, .04 * level * t, w * .02 * level * Math.cos(t * 14), h * .02 * level * Math.sin(t * 14) - h * .03 * level * t);
    c.drawImage(img, 0, 0, w, h);
  }, { blur: level * 3.5, count: 15, div: 5, name: 'dream', glow: .2 * level });
}

// ---- Colour and digital ----

function fxRgbSplit(p, context, A, B, w, h) {
  const source = fxMixed(A, B, fxSmooth((p - .43) / .14), w, h);
  const shift = w * .095 * Math.sin(Math.PI * p) ** 3.2;
  fxBackdrop(context, w, h);
  if (shift < .6) {
    context.drawImage(source, 0, 0);
    return;
  }
  // The frame with its left and right edge columns stretched sideways, so a shifted channel never leaves a bare edge.
  const pad = Math.ceil(shift * 1.15);
  const wide = fxSurface('splitWide', w + 2 * pad, h);
  wide.drawImage(source, pad, 0);
  wide.drawImage(source, 0, 0, 1, h, 0, 0, pad, h);
  wide.drawImage(source, w - 1, 0, 1, h, pad + w, 0, pad, h);
  const channel = fxSurface('channel', w + 2 * pad, h);
  // Green stays in place: the frame multiplied by green is the base; red and blue are added shifted either way.
  context.drawImage(source, 0, 0);
  context.globalCompositeOperation = 'multiply';
  context.fillStyle = '#00ff00';
  context.fillRect(0, 0, w, h);
  context.globalCompositeOperation = 'lighter';
  [['#ff0000', -1], ['#0000ff', 1]].forEach(([color, side]) => {
    channel.globalCompositeOperation = 'source-over';
    channel.drawImage(wide.canvas, 0, 0);
    channel.globalCompositeOperation = 'multiply';
    channel.fillStyle = color;
    channel.fillRect(0, 0, w + 2 * pad, h);
    context.drawImage(channel.canvas, Math.round(-pad - side * shift), Math.round(side * shift * .12));
  });
  context.globalCompositeOperation = 'source-over';
}

function fxFlicker(p, context, A, B, w, h) {
  const cells = 22;
  const cell = Math.floor(p * cells);
  const showB = fxHash(cell, 3) < p;
  const level = Math.sin(Math.PI * p) ** 1.5;
  context.drawImage(showB ? B : A, 0, 0);
  const dim = fxHash(Math.floor(p * 61), 5);
  const dip = dim > .6 ? (dim - .6) / .4 : 0;
  fxFlash(context, w, h, .6 * dip * level, '#05070a');
  const surge = fxHash(Math.floor(p * 47), 9);
  if (surge > .82) fxFlash(context, w, h, .22 * level * (surge - .82) / .18, '#fff4d8');
}

function fxGlitch(p, context, A, B, w, h) {
  const bands = 18;
  const weights = [];
  let total = 0;
  for (let i = 0; i < bands; i++) {
    weights.push(.45 + fxHash(i, 2));
    total += weights[i];
  }
  const step = Math.floor(p * 45);
  let y = 0;
  for (let i = 0; i < bands; i++) {
    const rows = i === bands - 1 ? h - y : Math.round(h * weights[i] / total);
    const switchAt = .13 + .74 * fxHash(i, 1);
    const near = Math.abs(p - switchAt);
    const active = near < .08 ? fxSmooth(1 - near / .08) : 0;
    let image = p >= switchAt ? B : A;
    if (near < .05 && fxHash(i, step) < .5) image = image === A ? B : A;
    const shift = Math.round(active * w * .09 * (fxHash(i, step + 7) * 2 - 1));
    if (rows > 0 && (image === B || shift)) {
      context.drawImage(image, 0, y, w, rows, shift, y, w, rows);
      if (shift) context.drawImage(image, 0, y, w, rows, shift + (shift > 0 ? -w : w), y, w, rows);
    }
    if (active > .05) {
      context.save();
      context.globalCompositeOperation = 'screen';
      context.globalAlpha = .4 * active;
      context.fillStyle = ['#ff0937', '#00ff90', '#2347ff'][(i + step) % 3];
      context.fillRect(0, y + Math.floor(rows * .3), w, Math.max(1, Math.floor(rows * .2)));
      context.restore();
    }
    y += rows;
  }
}

// ---- Luma Wipe: outgoing brightness (ranked, so the reveal runs evenly) decides when each pixel turns into the incoming frame ----

function fxLuma(p, context, incomingContext, w, h) {
  const { width, height } = lumaMask;
  lumaContext.clearRect(0, 0, width, height);
  lumaContext.drawImage(context.canvas, 0, 0, width, height);
  const mask = lumaContext.getImageData(0, 0, width, height);
  const data = mask.data;
  const count = width * height;
  const values = new Float32Array(count);
  const bins = 256;
  const histogram = new Uint32Array(bins);
  for (let i = 0; i < count; i++) {
    const x = i % width;
    const y = (i / width) | 0;
    const luma = (data[i * 4] * .2126 + data[i * 4 + 1] * .7152 + data[i * 4 + 2] * .0722) / 255;
    // A little diagonal gradient breaks ties on flat frames so they still wipe.
    const value = luma * .85 + .15 * (1 - (x / width + y / height) / 2);
    values[i] = value;
    histogram[Math.min(bins - 1, Math.floor(value * bins))]++;
  }
  const cumulative = new Float32Array(bins);
  let seen = 0;
  for (let i = 0; i < bins; i++) {
    cumulative[i] = (seen + histogram[i] / 2) / count;
    seen += histogram[i];
  }
  const soft = .22;
  // Everything is revealed by 90% of the way through, starting gently.
  const reveal = Math.min(1, p / .9) ** 1.3;
  for (let i = 0; i < count; i++) {
    const rank = cumulative[Math.min(bins - 1, Math.floor(values[i] * bins))];
    data[i * 4 + 3] = 255 * (1 - clamp((reveal * (1 + soft) - (1 - rank)) / soft, 0, 1));
  }
  lumaContext.putImageData(mask, 0, 0);
  // Incoming frame minus the not-yet-revealed part (destination-out is fast; destination-in / source-in on a full-size
  // canvas cost about 18 ms in software canvas).
  const masked = fxSurface('luma', w, h);
  masked.globalCompositeOperation = 'source-over';
  masked.drawImage(incomingContext.canvas, 0, 0);
  masked.globalCompositeOperation = 'destination-out';
  masked.drawImage(lumaMask, 0, 0, w, h);
  masked.globalCompositeOperation = 'source-over';
  context.drawImage(masked.canvas, 0, 0);
}

// ---- Pulses: Transformation Cut and Beat Sync ----

function fxTransformation(p, context, A, B, w, h) {
  const bell = fxBell(p);
  const source = fxMixed(A, B, fxSmooth((p - .32) / .36), w, h);
  fxBackdrop(context, w, h);
  fxLayer(context, [source], (c, t, [img]) => {
    const z = 1 + .22 * bell + .06 * bell * t;
    fxCamera(c, w, h, z * (1 + .22 * bell), z, .1 * Math.sin(Math.PI * 2 * p) * bell ** .5);
    c.drawImage(img, 0, 0, w, h);
  }, { blur: bell * 1.5, count: 11, div: 4, name: 'trans' });
  fxFlash(context, w, h, .3 * bell * bell, '#ffe1a9');
}

function fxBeatSync(p, context, A, B, w, h, beat) {
  const at = clamp(beat, .15, .85);
  const u = p < at ? .5 * p / at : .5 + .5 * (p - at) / (1 - at);
  const source = fxMixed(A, B, fxSmooth(u), w, h);
  const edge = fxSmooth(p / .08) * fxSmooth((1 - p) / .08);
  const pulse = fxSmooth(1 - Math.abs(p - at) / .2) ** 2 * edge;
  fxBackdrop(context, w, h);
  fxLayer(context, [source], (c, t, [img]) => {
    const k = 1 + .11 * pulse * (1 + .5 * t);
    fxCamera(c, w, h, k, k);
    c.drawImage(img, 0, 0, w, h);
  }, { blur: pulse * 1.6, count: 9, div: 4, name: 'beat' });
  fxFlash(context, w, h, .2 * pulse, '#ddedff');
}

const fxFamilies = new Set(['Whirl Twist', 'Spin Clockwise', 'Spin Counterclockwise', 'Zoom Through', 'Zoom Back', 'Speed Ramp',
  'Vertical Blur', 'Shaky Inhale', 'Slow-Motion Blur', 'RGB Split Cut', 'Flicker Cut', 'RGB Glitch', 'Luma Wipe',
  'Transformation Cut', 'Beat Sync']);

function usesFxTransition(type) {
  return fxFamilies.has(type) || type.startsWith('Swipe ');
}

function drawFxTransition(type, p, context, incomingContext, { beat = .62 } = {}) {
  const { width: w, height: h } = context.canvas;
  if (type === 'Luma Wipe') return fxLuma(p, context, incomingContext, w, h);
  const A = captureTransitionFrame(context.canvas);
  const B = incomingContext.canvas;
  if (type.startsWith('Swipe ')) return fxSwipe(type, p, context, A, B, w, h);
  switch (type) {
    case 'Whirl Twist': return fxWhirl(p, context, A, B, w, h);
    case 'Spin Clockwise': return fxSpin(p, context, A, B, w, h, 1);
    case 'Spin Counterclockwise': return fxSpin(p, context, A, B, w, h, -1);
    case 'Zoom Through': return fxZoomThrough(p, context, A, B, w, h);
    case 'Zoom Back': return fxZoomBack(p, context, A, B, w, h);
    case 'Speed Ramp': return fxSpeedRamp(p, context, A, B, w, h);
    case 'Vertical Blur': return fxVerticalBlur(p, context, A, B, w, h);
    case 'Shaky Inhale': return fxShakyInhale(p, context, A, B, w, h);
    case 'Slow-Motion Blur': return fxSlowMotionBlur(p, context, A, B, w, h);
    case 'RGB Split Cut': return fxRgbSplit(p, context, A, B, w, h);
    case 'Flicker Cut': return fxFlicker(p, context, A, B, w, h);
    case 'RGB Glitch': return fxGlitch(p, context, A, B, w, h);
    case 'Transformation Cut': return fxTransformation(p, context, A, B, w, h);
    case 'Beat Sync': return fxBeatSync(p, context, A, B, w, h, beat);
  }
}
