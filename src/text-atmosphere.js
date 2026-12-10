'use strict';

const textAtmosphereSurfaces = new WeakMap();
const textAtmosphereGeometry = new WeakMap();

function atmosphereSurface(frame, name, width, height) {
  if (!textAtmosphereSurfaces.has(frame)) textAtmosphereSurfaces.set(frame, {});
  const layers = textAtmosphereSurfaces.get(frame);
  const ctx = layers[name] ??= document.createElement('canvas').getContext('2d', { willReadFrequently: name === 'ink' });
  if (ctx.canvas.width !== width || ctx.canvas.height !== height) {
    ctx.canvas.width = width;
    ctx.canvas.height = height;
  }
  return ctx;
}

function smokeSmooth(t) {
  const p = clamp(t, 0, 1);
  return p * p * (3 - 2 * p);
}

function smokeNoise(x, y) {
  const left = Math.floor(x);
  const top = Math.floor(y);
  const u = smokeSmooth(x - left);
  const v = smokeSmooth(y - top);
  const seed = Math.imul(left, 1640531513) ^ Math.imul(top, 374761393);
  const a = stableTextRandom(seed);
  const b = stableTextRandom(Math.imul(left + 1, 1640531513) ^ Math.imul(top, 374761393));
  const c = stableTextRandom(Math.imul(left, 1640531513) ^ Math.imul(top + 1, 374761393));
  const d = stableTextRandom(Math.imul(left + 1, 1640531513) ^ Math.imul(top + 1, 374761393));
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}

function textAtmosphereSources(frame, image, clip, index, anchor) {
  const font = titleCanvasFont(clip);
  const fixed = !clip.textLoop && document.fonts.check(font, clip.text);
  const key = fixed ? JSON.stringify([image.width, image.height, index, anchor, clip.text, font,
    clip.textUnderline, clip.textStrike, clip.textColor, clip.textAppearance]) : null;
  const cached = textAtmosphereGeometry.get(clip);
  if (fixed && cached?.key === key) return cached.ink;
  const scale = Math.min(1, 320 / image.width, 224 / image.height);
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const unit = Math.max(5, clip.size * scale);
  const ink = atmosphereSurface(frame, 'ink', width, height);
  ink.clearRect(0, 0, width, height);
  ink.drawImage(image, 0, 0, width, height);
  const { data } = ink.getImageData(0, 0, width, height);
  const cells = new Map();
  const cellWidth = Math.max(4, Math.round(unit * .72));
  const cellHeight = Math.max(4, Math.round(unit * .96));
  const stride = Math.ceil(width / cellWidth);
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha < 12) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
      if (alpha < 80) continue;
      const cell = Math.floor(y / cellHeight) * stride + Math.floor(x / cellWidth);
      let source = cells.get(cell);
      if (!source) cells.set(cell, source = { cell, x: 0, y: 0, mass: 0 });
      source.x += x * alpha;
      source.y += y * alpha;
      source.mass += alpha;
    }
  }
  if (right < left) return null;
  let sources = [...cells.values()].filter(source => source.mass >= unit * 38)
    .map(({ cell, mass, x, y }) => ({ seed: cell, x: x / mass, y: y / mass }));
  if (!sources.length) sources = [{ seed: 0, x: (left + right) / 2, y: (top + bottom) / 2 }];
  const geometry = { width, height, unit, left, top, right, bottom, sources };
  if (fixed) textAtmosphereGeometry.set(clip, { key, ink: geometry });
  return geometry;
}

function atmosphereGradient(ctx, x, y, radius, stops) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  return gradient;
}

// Soft billowing puffs (radial gradients on a quarter-size surface) rise from the ink and thin out.
function drawSmokePuffs(ctx, sources, x0, y0, unit, u, amount, spread, tint) {
  for (const { x, y, seed } of sources) {
    for (let j = 0; j < 3; j++) {
      const h1 = stableTextRandom(seed * 3 + j + 157);
      const h2 = stableTextRandom(seed * 5 + j + 619);
      const age = clamp(u * 1.5 + h1 * .45 - .15, 0, 1);
      if (age <= 0) continue;
      const alpha = Math.min(.5, amount * (1 - age) ** 1.4 * smokeSmooth(age / .15) * (.28 + .3 * h2));
      if (alpha < .01) continue;
      const px = x - x0 + unit * ((h2 - .5) * .6 + (h1 - .45) * 1.1 * age + .22 * Math.sin(age * 4.5 + h1 * 9)) * spread;
      const py = y - y0 - unit * (.1 + 1.3 * age) * spread;
      const radius = unit * spread * (.32 + .7 * age);
      const r = Math.round(196 - tint * 14), g = Math.round(202 - tint * 4), b = Math.round(212 + tint * 14);
      const c = 'rgba(' + r + ',' + g + ',' + b + ',';
      ctx.fillStyle = atmosphereGradient(ctx, px, py, radius,
        [[0, c + alpha + ')'], [.45, c + alpha * .55 + ')'], [1, c + '0)']]);
      ctx.fillRect(px - radius, py - radius, radius * 2, radius * 2);
    }
  }
}

// Additive tongues of fire: layered elliptical gradients (red skirt, orange body, pale core) that flicker with seeded sines.
function drawFlameTongues(ctx, sources, x0, y0, unit, elapsed, amount, spread) {
  ctx.globalCompositeOperation = 'lighter';
  for (const { x, y, seed } of sources) {
    for (let j = 0; j < 2; j++) {
      const h1 = stableTextRandom(seed * 7 + j + 769);
      const h2 = stableTextRandom(seed * 11 + j + 93);
      const flicker = .72 + .2 * Math.sin(elapsed * (8 + h1 * 7) + h1 * 40) + .1 * Math.sin(elapsed * (17 + h2 * 9) + h2 * 30);
      const height = unit * spread * (1.0 + .9 * h2) * flicker * (j ? .6 : 1) * Math.sqrt(amount);
      if (height < 1.5) continue;
      const width = unit * spread * (.42 + .2 * h1) * (j ? .7 : 1) * (.6 + .4 * amount);
      const lean = Math.sin(elapsed * (3 + h1 * 3) + h2 * 20) * .22 + (h1 - .5) * .3;
      const bx = x - x0 + (h2 - .5) * unit * .5;
      const by = y - y0 + unit * .2;
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(lean);
      ctx.scale(width, height);
      const a = Math.min(1, amount * (j ? 1 : .8));
      ctx.fillStyle = atmosphereGradient(ctx, 0, -.45, .62, [[0, 'rgba(255,238,175,' + a + ')'],
        [.3, 'rgba(255,170,50,' + a * .8 + ')'], [.65, 'rgba(225,70,12,' + a * .35 + ')'], [1, 'rgba(120,20,0,0)']]);
      ctx.fillRect(-1.2, -1.3, 2.4, 1.5);
      ctx.restore();
    }
  }
  ctx.globalCompositeOperation = 'source-over';
}

function drawFlameEmbers(ctx, sources, x0, y0, unit, u, elapsed, amount) {
  ctx.globalCompositeOperation = 'lighter';
  for (const { x, y, seed } of sources) {
    const random = stableTextRandom(seed + 243);
    if (random < .5) continue;
    const age = (u * 1.4 + random + elapsed * .4) % 1;
    ctx.fillStyle = 'rgba(255,190,90,' + clamp(amount * (1 - age) * .9, 0, 1) + ')';
    ctx.beginPath();
    ctx.arc(x - x0 + Math.sin(seed + age * 5) * unit * .6 * age, y - y0 - unit * (.4 + age * 2.2),
      Math.max(.6, unit * .035 * (1 - age * .5)), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
}

function drawTextAtmosphere(target, image, clip, style, index, anchor, elapsed = 0) {
  const progress = clamp(style.progress, 0, 1);
  if (progress >= .985) {
    target.drawImage(image, 0, 0);
    return;
  }
  if (progress <= .004) return;
  const frame = target.canvas;
  const flame = style.type === 'Flame';
  const density = presetRatio(style.options, flame ? 'flameIntensity' : 'smokeDensity');
  const ink = textAtmosphereSources(frame, image, clip, index, anchor);
  if (!ink) return;
  const { width, height, unit, sources } = ink;
  const spread = Math.sqrt(presetRatio(style.options, 'glow'));
  const tint = presetRatio(style.options, 'tint');
  const u = style.leaving ? 1 - progress : progress;
  const x0 = Math.max(0, Math.floor(ink.left - unit * (spread * 1.7 + .3)));
  const y0 = Math.max(0, Math.floor(ink.top - unit * (spread * 2.6 + .3)));
  const x1 = Math.min(width, Math.ceil(ink.right + unit * (spread * 1.7 + .3) + 1));
  const y1 = Math.min(height, Math.ceil(ink.bottom + unit * .85 + 1));
  const w = x1 - x0;
  const h = y1 - y0;
  const box = [x0 * frame.width / width, y0 * frame.height / height, w * frame.width / width, h * frame.height / height];
  const sx = image.width / frame.width;
  const sy = image.height / frame.height;
  const present = smokeSmooth(progress / (flame ? .2 : .22));
  // Letters stay readable: soft and blurred at first, crisp from about a third of the way.
  const sharp = smokeSmooth((progress - (flame ? .06 : .12)) / (flame ? .3 : .5));
  const soft = atmosphereSurface(frame, 'soft', w, h);
  soft.clearRect(0, 0, w, h);
  soft.imageSmoothingQuality = 'high';
  soft.drawImage(image, box[0] * sx, box[1] * sy, box[2] * sx, box[3] * sy, 0, 0, w, h);
  target.save();
  target.globalAlpha *= present * (1 - sharp);
  target.drawImage(soft.canvas, box[0] - 1, box[1], box[2], box[3]);
  target.drawImage(soft.canvas, box[0] + 1, box[1], box[2], box[3]);
  target.restore();
  target.save();
  target.globalAlpha *= present * sharp;
  target.drawImage(image, 0, 0);
  target.restore();
  if (!density) return;
  const air = atmosphereSurface(frame, 'air', w, h);
  air.clearRect(0, 0, w, h);
  if (flame) {
    const amount = density * smokeSmooth(u / .12) * (1 - smokeSmooth((u - .5) / .5));
    const heat = (1 - progress) ** 1.2 * density;
    if (heat > .01) {
      // The letters glow orange from inside while they burn.
      air.save();
      air.drawImage(soft.canvas, 0, 0);
      air.globalCompositeOperation = 'source-in';
      air.fillStyle = mixTitleTint('#ff7a1c', '#ffb743', tint * .4);
      air.fillRect(0, 0, w, h);
      air.restore();
      target.save();
      target.globalCompositeOperation = 'lighter';
      target.globalAlpha *= Math.min(1, heat * .9) * present;
      target.drawImage(air.canvas, ...box);
      target.restore();
      air.clearRect(0, 0, w, h);
    }
    if (amount > .01) {
      drawFlameTongues(air, sources, x0, y0, unit, elapsed, amount, spread);
      drawFlameEmbers(air, sources, x0, y0, unit, u, elapsed, amount);
      target.save();
      target.globalCompositeOperation = 'lighter';
      target.drawImage(air.canvas, ...box);
      target.restore();
    }
    return;
  }
  const amount = density * smokeSmooth(u / .1) * (1 - smokeSmooth((u - .35) / .65));
  if (amount < .01) return;
  drawSmokePuffs(air, sources, x0, y0, unit, u, amount, spread, tint);
  target.drawImage(air.canvas, ...box);
}
