'use strict';

// Body distortion (Big Head, Bobblehead, Slim Body, Stretch Body, Long Legs, Glitch Head, Neon Mask, Anime Eyes,
// 3D Sunglasses, Emoji Face, Pixel Face) and the two moody looks that rebuild the picture (Smoke Body, Shatter Body).
// Every frame is a pure function of time and the picture (seeded hashes only). Work happens on crops of the head or body,
// never full-frame CSS filters, and the person is always cut out with the refined matte from body-looks.js so nothing
// outside the person (background, held objects) is moved.

const warpScratch = new Map();
// A 2D context that is cheap to read back (small scratch canvases for pixel work).
function warpPixels(name, width, height) {
  let ctx = warpScratch.get(name);
  if (!ctx) {
    ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    warpScratch.set(name, ctx);
  }
  if (ctx.canvas.width !== width || ctx.canvas.height !== height) {
    ctx.canvas.width = width;
    ctx.canvas.height = height;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, width, height);
  return ctx;
}

// A surface from the effect's surface cache with its state reset and cleared.
function warpSurface(surface, name, width, height) {
  const ctx = surface(name, Math.max(2, Math.round(width)), Math.max(2, Math.round(height)));
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  return ctx;
}

const warpDistance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// ------------------------------------------------------------------ Background behind the person

// Fills the area the person covers from the picture around them: a diffusion fill on a small grid (coarse, then fine), so the
// gaps a warp or a shatter opens show a plausible, smooth surrounding. `paintSource(ctx)` draws the picture in frame pixels.
const backdropCache = new WeakMap();
function bodyBackdrop(paintSource, body, edge, bounds) {
  const cached = backdropCache.get(edge);
  if (cached?.body === body.media && cached.x === bounds.x && cached.y === bounds.y && cached.w === bounds.w) return cached.result;
  const result = buildBackdrop(paintSource, body, edge, bounds);
  backdropCache.set(edge, { body: body.media, x: bounds.x, y: bounds.y, w: bounds.w, result });
  return result;
}

function buildBackdrop(paintSource, body, edge, bounds) {
  const grow = .3;
  const region = { x: bounds.x - bounds.w * grow, y: bounds.y - bounds.h * grow, w: bounds.w * (1 + 2 * grow), h: bounds.h * (1 + 2 * grow) };
  const k = 224 / Math.max(region.w, region.h);
  const gw = Math.max(8, Math.round(region.w * k));
  const gh = Math.max(8, Math.round(region.h * k));
  const n = gw * gh;
  const image = warpPixels('backdropImage', gw, gh);
  image.setTransform(k, 0, 0, k, -region.x * k, -region.y * k);
  paintSource(image);
  image.setTransform(1, 0, 0, 1, 0, 0);
  const rgba = image.getImageData(0, 0, gw, gh).data;
  const matte = warpPixels('backdropMatte', gw, gh);
  matte.setTransform(k, 0, 0, k, -region.x * k, -region.y * k);
  drawBodyMaskImage(matte, body, edge.canvas);
  matte.setTransform(1, 0, 0, 1, 0, 0);
  const alpha = matte.getImageData(0, 0, gw, gh).data;
  let unknown = new Uint8Array(n);
  for (let i = 0; i < n; i++) unknown[i] = alpha[i * 4 + 3] > 8 || rgba[i * 4 + 3] < 128 ? 1 : 0;
  const grown = new Uint8Array(unknown);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      if (!unknown[y * gw + x]) continue;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < gw && yy < gh) grown[yy * gw + xx] = 1;
        }
      }
    }
  }
  unknown = grown;
  const value = new Float32Array(n * 3);
  let sum = [0, 0, 0], known = 0;
  for (let i = 0; i < n; i++) {
    if (unknown[i]) continue;
    for (let c = 0; c < 3; c++) {
      value[i * 3 + c] = rgba[i * 4 + c];
      sum[c] += rgba[i * 4 + c];
    }
    known++;
  }
  const mean = known ? sum.map(v => v / known) : [40, 40, 50];
  const relax = (vals, free, w, h, sweeps) => {
    for (let s = 0; s < sweeps; s++) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (!free[i]) continue;
          const l = x > 0 ? i - 1 : i, r = x < w - 1 ? i + 1 : i, u = y > 0 ? i - w : i, d = y < h - 1 ? i + w : i;
          for (let c = 0; c < 3; c++) vals[i * 3 + c] = (vals[l * 3 + c] + vals[r * 3 + c] + vals[u * 3 + c] + vals[d * 3 + c]) / 4;
        }
      }
    }
  };
  // Coarse level first so the fill reaches deep into large holes, then refine at full grid size.
  const cw = Math.max(4, Math.round(gw / 6)), ch = Math.max(4, Math.round(gh / 6));
  const coarse = new Float32Array(cw * ch * 3);
  const coarseFree = new Uint8Array(cw * ch);
  const weight = new Float32Array(cw * ch);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      const ci = Math.min(ch - 1, Math.floor(y * ch / gh)) * cw + Math.min(cw - 1, Math.floor(x * cw / gw));
      if (unknown[i]) continue;
      weight[ci]++;
      for (let c = 0; c < 3; c++) coarse[ci * 3 + c] += value[i * 3 + c];
    }
  }
  for (let i = 0; i < cw * ch; i++) {
    if (weight[i]) for (let c = 0; c < 3; c++) coarse[i * 3 + c] /= weight[i];
    else {
      coarseFree[i] = 1;
      for (let c = 0; c < 3; c++) coarse[i * 3 + c] = mean[c];
    }
  }
  relax(coarse, coarseFree, cw, ch, 300);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      if (!unknown[i]) continue;
      const fx = Math.max(0, Math.min(cw - 1, (x + .5) * cw / gw - .5));
      const fy = Math.max(0, Math.min(ch - 1, (y + .5) * ch / gh - .5));
      const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(cw - 1, x0 + 1), y1 = Math.min(ch - 1, y0 + 1);
      const ax = fx - x0, ay = fy - y0;
      for (let c = 0; c < 3; c++) {
        value[i * 3 + c] = (coarse[(y0 * cw + x0) * 3 + c] * (1 - ax) + coarse[(y0 * cw + x1) * 3 + c] * ax) * (1 - ay) +
          (coarse[(y1 * cw + x0) * 3 + c] * (1 - ax) + coarse[(y1 * cw + x1) * 3 + c] * ax) * ay;
      }
    }
  }
  // Fine level: each unknown cell takes the nearest known colours along its row (left and right, weighted by closeness), so
  // stripes and edges beside the person carry on into the gap; then a few sweeps smooth it.
  for (let y = 0; y < gh; y++) {
    let lastKnown = -1;
    const nextKnown = new Int32Array(gw).fill(-1);
    let nk = -1;
    for (let x = gw - 1; x >= 0; x--) {
      if (!unknown[y * gw + x]) nk = x;
      nextKnown[x] = nk;
    }
    for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      if (!unknown[i]) {
        lastKnown = x;
        continue;
      }
      const right = nextKnown[x];
      if (lastKnown < 0 && right < 0) continue;
      const dl = lastKnown < 0 ? Infinity : x - lastKnown;
      const dr = right < 0 ? Infinity : right - x;
      const wl = dl === Infinity ? 0 : 1 / (dl * dl), wr = dr === Infinity ? 0 : 1 / (dr * dr);
      const li = y * gw + lastKnown, ri = y * gw + right;
      for (let c = 0; c < 3; c++) {
        value[i * 3 + c] = ((wl ? value[li * 3 + c] * wl : 0) + (wr ? value[ri * 3 + c] * wr : 0)) / (wl + wr);
      }
    }
  }
  relax(value, unknown, gw, gh, 4);
  const out = warpPixels('backdropOut', gw, gh);
  const data = out.createImageData(gw, gh);
  for (let i = 0; i < n; i++) {
    data.data[i * 4] = value[i * 3];
    data.data[i * 4 + 1] = value[i * 3 + 1];
    data.data[i * 4 + 2] = value[i * 3 + 2];
    data.data[i * 4 + 3] = 255;
  }
  out.putImageData(data, 0, 0);
  return { canvas: out.canvas, region };
}

// The area the person covers (matte grown by a couple of pixels) filled from the backdrop, in a crop layer.
function backdropFill(ctx, rect, s, body, edge, backdrop, grow) {
  ctx.setTransform(s, 0, 0, s, -rect.x * s, -rect.y * s);
  const r = grow;
  for (const [ox, oy] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) drawBodyMaskImage(ctx, body, edge.canvas, ox, oy);
  ctx.globalCompositeOperation = 'source-in';
  ctx.drawImage(backdrop.canvas, backdrop.region.x, backdrop.region.y, backdrop.region.w, backdrop.region.h);
  ctx.globalCompositeOperation = 'source-over';
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

// The person's crop rectangle in frame pixels, clipped to the frame, and the crop's pixel scale.
function bodyCropRect(body, edge, frameW, frameH) {
  const b = bodyBoundsPx(body, edge);
  const pad = Math.max(b.w, b.h) * .03;
  const x0 = Math.max(0, b.x - pad), y0 = Math.max(0, b.y - pad);
  const x1 = Math.min(frameW, b.x + b.w + pad), y1 = Math.min(frameH, b.y + b.h + pad);
  const rect = { x: x0, y: y0, w: Math.max(2, x1 - x0), h: Math.max(2, y1 - y0) };
  return { rect, bounds: b, s: Math.min(1, 800 / Math.max(rect.w, rect.h)) };
}

// The person cut out of the picture, in a crop layer.
function warpCutout(surface, name, paintSource, body, edge, rect, s) {
  const ctx = warpSurface(surface, name, rect.w * s, rect.h * s);
  ctx.setTransform(s, 0, 0, s, -rect.x * s, -rect.y * s);
  paintSource(ctx);
  ctx.globalCompositeOperation = 'destination-in';
  drawBodyMaskImage(ctx, body, edge.canvas);
  ctx.globalCompositeOperation = 'source-over';
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return ctx;
}

// ------------------------------------------------------------------ Body shape: Slim, Stretch, Long Legs

function legsInFrame(body, anchors, frameH) {
  const joints = body.joints ?? personPoseFor(body.media) ?? {};
  return ['left', 'right'].some(side => ['Knee', 'Ankle'].some(part => {
    const joint = joints[side + part];
    if (!joint || (joint.confidence ?? 1) < .5) return false;
    const [, y] = projectBodyPoint(body, joint.x, joint.y);
    return y > 0 && y < frameH * 1.02;
  })) && anchors.hips;
}

function warpBodyShape(target, effect, strength, surface, subject, paintSource, anchors, geometry) {
  const body = subject.bodySource;
  const edge = refinedBodyMask(body);
  if (!edge) return;
  const { width: fw, height: fh } = target.canvas;
  const amount = strength * (body.pose?.opacity ?? 1) * Math.min(1.6, geometry.size);
  const slim = effect === 'Slim Body';
  if (effect === 'Long Legs' && !legsInFrame(body, anchors, fh)) return;
  const stretchK = effect === 'Long Legs' ? 1 + .85 * amount : 1 + .75 * amount;
  const crop = bodyCropRect(body, edge, fw, fh);
  const { bounds, s } = crop;
  const rect = { ...crop.rect };
  const shoulderAt = anchors.shoulder[1];
  const hipAt = anchors.hips ? anchors.hips[1] : shoulderAt + bounds.h * .42;
  // Only the rows from where the reshaping begins are cut out and redrawn; the head and the rows above stay untouched.
  let startAt;
  if (slim) startAt = shoulderAt - bounds.h * .03;
  else if (effect === 'Long Legs') startAt = hipAt;
  else startAt = shoulderAt + (hipAt - shoulderAt) * .55;
  startAt = Math.max(rect.y, Math.min(rect.y + rect.h - 4, Math.floor(startAt)));
  rect.h -= startAt - rect.y;
  rect.y = startAt;
  const cw = Math.ceil(rect.w * s), ch = Math.ceil(rect.h * s);
  const shoulderY = (shoulderAt - rect.y) * s;
  const hipY = (hipAt - rect.y) * s;
  const bodyH = bounds.h * s;
  const cut = warpCutout(surface, 'warpCut', paintSource, body, edge, rect, s);
  const backdrop = bodyBackdrop(paintSource, body, edge, bounds);
  const startY = 0;
  const outH = slim ? ch : ch + Math.ceil((stretchK - 1) * ch) + 6;
  const warped = warpSurface(surface, 'warpOut', cw, outH);
  if (slim) {
    const axis = (anchors.torso[0] - rect.x) * s;
    const shrink = Math.min(.42, .24 * amount);
    const scaleAt = mid => {
      const ramp = smoothBand(startY, startY + bodyH * .14, mid);
      const late = smoothBand(hipY, hipY + bodyH * .5, mid);
      return 1 - shrink * ramp * (1 - .3 * late);
    };
    // Bands of rows that share one horizontal scale (a new band when the scale has moved by about a pixel at the edges).
    let y = startY;
    while (y < ch) {
      const first = scaleAt(y + 2);
      let end = Math.min(ch, y + 4);
      while (end < ch && Math.abs(scaleAt(end + 2) - first) < .004) end = Math.min(ch, end + 4);
      const scale = scaleAt((y + end) / 2);
      warped.drawImage(cut.canvas, 0, y, cw, end - y, axis * (1 - scale), y, cw * scale, end - y);
      y = end;
    }
  } else {
    const ramp = bodyH * .28;
    const stretchAt = mid => 1 + (stretchK - 1) * smoothBand(0, ramp, mid - startY);
    let dest = startY;
    let y = startY;
    while (y < ch) {
      const first = stretchAt(y + 2);
      let end = Math.min(ch, y + 4);
      while (end < ch && Math.abs(stretchAt(end + 2) - first) < .012) end = Math.min(ch, end + 4);
      const k = stretchAt((y + end) / 2);
      const d0 = Math.round(dest), d1 = Math.round(dest + (end - y) * k);
      if (d1 > d0) warped.drawImage(cut.canvas, 0, y, cw, end - y, 0, d0, cw, d1 - d0);
      dest += (end - y) * k;
      y = end;
    }
  }
  // What the body used to cover (from the same start row) shows the surroundings, then the reshaped person goes on top.
  const fs = s * .5;
  const fill = warpSurface(surface, 'warpFill', cw * .5, ch * .5);
  backdropFill(fill, rect, fs, body, edge, backdrop, 2.5);
  fill.clearRect(0, 0, cw * .5, startY * .5);
  // Only where the reshaped person no longer covers (a boosted alpha, so soft interior pixels count as covered).
  fill.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 4; i++) fill.drawImage(warped.canvas, 0, 0, cw, ch, 0, 0, fill.canvas.width, fill.canvas.height);
  fill.globalCompositeOperation = 'source-over';
  target.save();
  target.imageSmoothingEnabled = true;
  target.imageSmoothingQuality = 'high';
  target.drawImage(fill.canvas, rect.x, rect.y, rect.w, rect.h);
  target.drawImage(warped.canvas, 0, startY, cw, outH - startY, rect.x, rect.y + startY / s, cw / s, (outH - startY) / s);
  target.restore();
}

// ------------------------------------------------------------------ Head helpers

// Head centre (between crown and chin), half head height, and roll from the face mesh (or the pose landmarks).
function warpHeadInfo(anchors, geometry) {
  const mesh = anchors.meshPoint;
  let centre, half, roll = anchors.angle ?? 0;
  const off = p => offsetBodyAnchor(p, geometry);
  if (mesh) {
    const crown = mesh(10), chin = mesh(152);
    if (!crown || !chin) return null;
    centre = off([(crown[0] + chin[0]) / 2, (crown[1] + chin[1]) / 2]);
    half = warpDistance(crown, chin) / 2;
    const a = mesh(33), b = mesh(263);
    if (a && b) roll = Math.atan2(b[1] - a[1], b[0] - a[0]);
  } else if (anchors.head && anchors.top) {
    centre = off(anchors.head);
    half = warpDistance(anchors.top, anchors.head);
    const eyes = [...anchors.pupils].sort((p, q) => p[0] - q[0]);
    if (eyes.length === 2) roll = Math.atan2(eyes[1][1] - eyes[0][1], eyes[1][0] - eyes[0][0]);
  } else return null;
  half = Math.max(half, anchors.size * .07);
  if (!(half > 4)) return null;
  return { centre, half, roll };
}

// An upright crop of the head and hair (cut out with the matte, faded out below the chin so it blends into the neck).
function warpHeadCrop(surface, name, paintSource, body, edge, head) {
  const { centre, half, roll } = head;
  const hw = half * 1.9, up = half * 2, down = half * 1.8;
  const w = Math.max(4, Math.ceil(hw * 2)), h = Math.max(4, Math.ceil(up + down));
  const ctx = warpSurface(surface, name, w, h);
  const cos = Math.cos(roll), sin = Math.sin(roll);
  ctx.setTransform(cos, -sin, sin, cos, hw - cos * centre[0] - sin * centre[1], up + sin * centre[0] - cos * centre[1]);
  paintSource(ctx);
  ctx.globalCompositeOperation = 'destination-in';
  drawBodyMaskImage(ctx, body, edge.canvas);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const fade = ctx.createLinearGradient(0, up + half * 1.05, 0, up + half * 1.75);
  fade.addColorStop(0, 'rgba(0,0,0,1)');
  fade.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, w, h);
  const side = ctx.createLinearGradient(0, 0, w, 0);
  side.addColorStop(0, 'rgba(0,0,0,0)');
  side.addColorStop(.1, 'rgba(0,0,0,1)');
  side.addColorStop(.9, 'rgba(0,0,0,1)');
  side.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = side;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';
  return { canvas: ctx.canvas, w, h, hw, up, head };
}

function placeHeadCrop(target, crop, { pivot = [0, 0], sx = 1, sy = 1, wobble = 0, dx = 0, dy = 0 } = {}) {
  const { centre, roll } = crop.head;
  target.save();
  target.imageSmoothingEnabled = true;
  target.imageSmoothingQuality = 'high';
  target.translate(dx, dy);
  target.translate(pivot[0], pivot[1]);
  target.rotate(wobble);
  target.scale(sx, sy);
  target.translate(-pivot[0], -pivot[1]);
  target.translate(centre[0], centre[1]);
  target.rotate(roll);
  target.drawImage(crop.canvas, -crop.hw, -crop.up);
  target.restore();
}

function warpBigHead(target, effect, elapsed, amount, surface, body, edge, paintSource, head, geometry) {
  const crop = warpHeadCrop(surface, 'warpHead', paintSource, body, edge, head);
  const { centre, half, roll } = head;
  const down = [-Math.sin(roll), Math.cos(roll)];
  const pivot = [centre[0] + down[0] * half * 1.15, centre[1] + down[1] * half * 1.15];
  const grow = .62 * geometry.size * amount;
  let sx = 1 + grow, sy = 1 + grow, wobble = 0, lift = 0;
  if (effect === 'Bobblehead') {
    // A springy head: the swell breathes, the head tips side to side on the neck and squashes as it bounces.
    const spring = Math.sin(elapsed * 7.4);
    const settle = .72 + .28 * Math.sin(elapsed * 2.3 + 1);
    wobble = (Math.sin(elapsed * 6.1) * .17 + Math.sin(elapsed * 9.7 + 1.3) * .05) * settle * amount;
    sx = 1 + grow * (1 + .12 * spring);
    sy = 1 + grow * (1 - .14 * spring);
    lift = -Math.abs(spring) * half * .1 * amount;
  }
  placeHeadCrop(target, crop, { pivot, sx, sy, wobble, dy: lift });
}

// ------------------------------------------------------------------ Glitch Head

function warpScanlines() {
  return bodyLookBake('warpScanlines', 4, 3, ctx => {
    ctx.fillStyle = 'rgba(0,0,0,.42)';
    ctx.fillRect(0, 0, 4, 1);
  });
}

function warpGlitchHead(target, elapsed, amount, surface, body, edge, paintSource, head) {
  const crop = warpHeadCrop(surface, 'warpHead', paintSource, body, edge, head);
  const { w, h } = crop;
  // Glitch pulses: one short burst in most 1.7 s cycles, seeded, with the face left alone in between.
  const cycle = 1.7;
  const n = Math.floor(elapsed / cycle);
  const local = elapsed - n * cycle;
  let pulse = 0;
  for (const [salt, strengthScale] of [[0, 1], [41, .6]]) {
    const start = lookHash(n * 7 + 3 + salt) * (cycle - .5);
    const length = .16 + lookHash(n * 7 + 5 + salt) * .2;
    if (lookHash(n * 7 + 6 + salt) > (salt ? .55 : .12) && local >= start && local < start + length) {
      pulse = Math.max(pulse, Math.sin(Math.PI * (local - start) / length) * strengthScale);
    }
  }
  const tick = Math.floor(elapsed * 30);
  const bands = warpPixels('glitchBands', w, h);
  // Horizontal slices, offset sideways during a pulse.
  let y = 0, band = 0;
  while (y < h) {
    const rows = Math.max(2, Math.round(h * (.025 + lookHash(tick * 13 + band * 5) * .09)));
    const active = lookHash(tick * 29 + band * 7 + 1) > .45;
    const shift = pulse > .02 && active ? (lookHash(tick * 31 + band * 3 + 2) - .5) * 2 * w * .26 * pulse : 0;
    const height = Math.min(rows, h - y);
    bands.drawImage(crop.canvas, 0, y, w, height, shift, y, w, height);
    y += height;
    band++;
  }
  // RGB channel split, a hint always and strong in a pulse.
  const split = Math.round(w * (.006 + .045 * pulse));
  const source = bands.getImageData(0, 0, w, h).data;
  const output = bands.createImageData(w, h);
  const result = output.data;
  const lift = Math.round(pulse * 3 * (lookHash(tick + 9) - .5));
  for (let row = 0; row < h; row++) {
    const base = row * w;
    const rowB = Math.min(h - 1, Math.max(0, row + lift)) * w;
    for (let x = 0; x < w; x++) {
      const left = base + Math.max(0, x - split), right = rowB + Math.min(w - 1, x + split), mid = base + x;
      const i = mid * 4;
      result[i] = source[left * 4];
      result[i + 1] = source[mid * 4 + 1];
      result[i + 2] = source[right * 4 + 2];
      result[i + 3] = Math.max(source[left * 4 + 3], source[mid * 4 + 3], source[right * 4 + 3]);
    }
  }
  const mosh = warpPixels('glitchMosh', w, h);
  mosh.putImageData(output, 0, 0);
  // Blocky datamosh pulses: patches smeared from elsewhere in the head, pixelated and sometimes tinted.
  if (pulse > .2) {
    const count = 2 + Math.round(pulse * 4);
    const tiny = warpPixels('glitchBlock', 24, 24);
    for (let i = 0; i < count; i++) {
      const bw = Math.round(w * (.12 + lookHash(tick * 5 + i * 11) * .22));
      const bh = Math.round(h * (.05 + lookHash(tick * 5 + i * 11 + 1) * .12));
      const bx = Math.round(lookHash(tick * 5 + i * 11 + 2) * (w - bw));
      const by = Math.round(lookHash(tick * 5 + i * 11 + 3) * (h - bh));
      const sx = Math.max(0, Math.min(w - bw, bx + Math.round((lookHash(tick * 5 + i * 11 + 4) - .5) * w * .5)));
      const sy = Math.max(0, Math.min(h - bh, by + Math.round((lookHash(tick * 5 + i * 11 + 6) - .5) * h * .3)));
      tiny.clearRect(0, 0, 24, 24);
      tiny.drawImage(mosh.canvas, sx, sy, bw, bh, 0, 0, 24, 24 * bh / bw > 24 ? 24 : Math.max(2, Math.round(24 * bh / bw)));
      mosh.imageSmoothingEnabled = false;
      mosh.drawImage(tiny.canvas, 0, 0, 24, Math.max(2, Math.round(24 * bh / bw)), bx, by, bw, bh);
      mosh.imageSmoothingEnabled = true;
      const tint = lookHash(tick * 5 + i * 11 + 7);
      if (tint > .5) {
        mosh.globalCompositeOperation = 'source-atop';
        mosh.fillStyle = tint > .78 ? 'rgba(255,40,200,.38)' : 'rgba(40,255,160,.34)';
        mosh.fillRect(bx, by, bw, bh);
        mosh.globalCompositeOperation = 'source-over';
      }
    }
  }
  // Scanlines, plus bright tear bars in a pulse.
  mosh.globalCompositeOperation = 'source-atop';
  mosh.globalAlpha = .38 + .5 * pulse;
  mosh.fillStyle = mosh.createPattern(warpScanlines(), 'repeat');
  mosh.fillRect(0, 0, w, h);
  mosh.globalAlpha = 1;
  if (pulse > .15) {
    for (let i = 0; i < 2; i++) {
      const by = lookHash(tick * 3 + i * 17 + 4) * h;
      mosh.fillStyle = i ? 'rgba(255,60,220,.3)' : 'rgba(60,240,255,.3)';
      mosh.fillRect(0, by, w, Math.max(1, h * .012 * (1 + i)));
    }
  }
  mosh.globalCompositeOperation = 'source-over';
  const { centre, roll } = head;
  target.save();
  target.globalAlpha = amount;
  target.translate(centre[0], centre[1]);
  target.rotate(roll);
  target.drawImage(mosh.canvas, -crop.hw, -crop.up);
  target.restore();
}

// ------------------------------------------------------------------ Neon Mask

const neonLines = {
  oval: [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
    172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109, 10],
  eyes: [[33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246, 33],
    [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466, 263]],
  brows: [[70, 63, 105, 66, 107], [336, 296, 334, 293, 300]],
  nose: [[168, 6, 197, 195, 5, 4], [98, 97, 2, 326, 327]],
  lips: [[61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185, 61],
    [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191, 78]]
};

function warpNeonMask(target, elapsed, amount, surface, anchors, geometry, options) {
  const mesh = anchors.meshPoint;
  if (!mesh) return;
  const point = i => offsetBodyAnchor(mesh(i), geometry);
  const oval = neonLines.oval.map(point);
  if (oval.some(p => !p)) return;
  const xs = oval.map(p => p[0]), ys = oval.map(p => p[1]);
  const faceW = Math.max(...xs) - Math.min(...xs);
  const faceH = Math.max(...ys) - Math.min(...ys);
  if (faceW < 8) return;
  const margin = Math.max(faceW, faceH) * .5;
  const rect = { x: Math.min(...xs) - margin, y: Math.min(...ys) - margin, w: faceW + margin * 2, h: faceH + margin * 2 };
  const s = Math.min(1, 520 / Math.max(rect.w, rect.h));
  const cw = Math.ceil(rect.w * s), ch = Math.ceil(rect.h * s);
  const hue = presetValue(options, 'neonHue');
  const colour = (l, a = 1) => 'hsla(' + hue + ',100%,' + l + '%,' + a + ')';
  const accent = (l, a = 1) => 'hsla(' + (hue + 150) % 360 + ',100%,' + l + '%,' + a + ')';
  const flicker = 1 - .1 * (lookHash(Math.floor(elapsed * 9)) > .85 ? 1 : 0);
  const lines = warpSurface(surface, 'neonLines', cw, ch);
  lines.setTransform(s, 0, 0, s, -rect.x * s, -rect.y * s);
  lines.lineCap = lines.lineJoin = 'round';
  lines.globalCompositeOperation = 'lighter';
  const groups = [
    [[neonLines.oval], colour], [neonLines.eyes, accent], [neonLines.brows, colour], [neonLines.nose, colour], [neonLines.lips, accent]];
  const paths = groups.map(([list, paint]) => [list.map(path => path.map(point)), paint]);
  const passes = [[faceW * .05, .22, 52, 0], [faceW * .026, .8, 58, 0], [Math.max(1.4, faceW * .009), 1, 94, 1]];
  for (const [width, alpha, light] of passes) {
    lines.lineWidth = width;
    lines.globalAlpha = alpha * flicker;
    for (const [list, paint] of paths) {
      lines.strokeStyle = width === passes[2][0] ? paint(Math.min(96, light)) : paint(light);
      for (const path of list) {
        if (path.some(p => !p)) continue;
        lines.beginPath();
        path.forEach(([x, y], i) => lines[i ? 'lineTo' : 'moveTo'](x, y));
        lines.stroke();
      }
    }
  }
  lines.setTransform(1, 0, 0, 1, 0, 0);
  lines.globalAlpha = 1;
  // Bloom: the tubes downscaled and drawn back over themselves, twice at two widths.
  for (const [div, alpha] of [[4, .9], [10, .8]]) {
    const small = warpSurface(surface, 'neonBloom' + div, Math.max(2, Math.round(cw / div)), Math.max(2, Math.round(ch / div)));
    small.drawImage(lines.canvas, 0, 0, small.canvas.width, small.canvas.height);
    lines.globalAlpha = alpha;
    lines.drawImage(small.canvas, 0, 0, cw, ch);
  }
  lines.globalAlpha = 1;
  target.save();
  // A dim face lets the tubes glow.
  target.globalAlpha = amount * .42;
  target.fillStyle = '#05030f';
  target.beginPath();
  oval.forEach(([x, y], i) => target[i ? 'lineTo' : 'moveTo'](x, y));
  target.closePath();
  target.fill();
  target.globalAlpha = amount;
  target.imageSmoothingEnabled = true;
  target.imageSmoothingQuality = 'high';
  target.drawImage(lines.canvas, rect.x, rect.y, rect.w, rect.h);
  target.restore();
}

// ------------------------------------------------------------------ Anime Eyes

const animeEyeWindows = [
  { corners: [33, 133], upper: [246, 161, 160, 159, 158, 157, 173] },
  { corners: [362, 263], upper: [398, 384, 385, 386, 387, 388, 466] }
];

function warpAnimeEyes(target, elapsed, amount, surface, source, anchors, geometry, options) {
  const { eyes, pupils } = anchors;
  if (!eyes?.length) return;
  const mesh = anchors.meshPoint;
  const off = p => offsetBodyAnchor(p, geometry);
  const gap = eyes.length === 2 ? warpDistance(eyes[0], eyes[1]) : anchors.size * .13;
  const hue = presetValue(options, 'irisHue');
  const magnify = 1.55 + .65 * geometry.size * amount;
  for (const [index, rawCentre] of eyes.entries()) {
    const centre = off(rawCentre);
    const pupil = off(pupils[index] ?? rawCentre);
    let width = gap * .4;
    let upper = null;
    if (mesh) {
      let best = null;
      for (const win of animeEyeWindows) {
        const a = mesh(win.corners[0]), b = mesh(win.corners[1]);
        if (!a || !b) continue;
        const d = warpDistance(rawCentre, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
        if (!best || d < best.d) best = { d, width: warpDistance(a, b), win };
      }
      if (best) {
        width = best.width;
        upper = best.win.upper.map(i => mesh(i)).filter(Boolean).map(off);
      }
    }
    const radius = width * .92;
    const local = p => [centre[0] + (p[0] - centre[0]) * magnify, centre[1] + (p[1] - centre[1]) * magnify];
    // Local magnification of the real eye, feathered into the face.
    const size = Math.max(4, Math.ceil(radius * 2));
    const patch = warpSurface(surface, 'animePatch' + index, size, size);
    const from = radius / magnify;
    patch.drawImage(source, centre[0] - from, centre[1] - from, from * 2, from * 2, 0, 0, size, size);
    patch.globalCompositeOperation = 'destination-in';
    const feather = patch.createRadialGradient(size / 2, size / 2, size * .26, size / 2, size / 2, size / 2);
    feather.addColorStop(0, 'rgba(0,0,0,1)');
    feather.addColorStop(1, 'rgba(0,0,0,0)');
    patch.fillStyle = feather;
    patch.fillRect(0, 0, size, size);
    patch.globalCompositeOperation = 'source-over';
    target.save();
    target.imageSmoothingQuality = 'high';
    target.globalAlpha = amount;
    target.drawImage(patch.canvas, centre[0] - radius, centre[1] - radius, radius * 2, radius * 2);
    target.restore();
    // Soft iris colour boost and glossy highlights on the enlarged iris.
    const [px, py] = local(pupil);
    const iris = width * magnify * .27;
    target.save();
    target.globalAlpha = amount;
    const glow = target.createRadialGradient(px, py, iris * .25, px, py, iris);
    glow.addColorStop(0, 'hsla(' + hue + ',95%,58%,.1)');
    glow.addColorStop(.65, 'hsla(' + hue + ',95%,60%,.5)');
    glow.addColorStop(1, 'hsla(' + hue + ',90%,35%,.55)');
    target.fillStyle = glow;
    target.beginPath();
    target.arc(px, py, iris, 0, Math.PI * 2);
    target.fill();
    target.fillStyle = 'rgba(8,6,20,.82)';
    target.beginPath();
    target.arc(px, py, iris * .38, 0, Math.PI * 2);
    target.fill();
    const twinkle = 1 + .05 * Math.sin(elapsed * 2.6 + index);
    target.fillStyle = 'rgba(255,255,255,.96)';
    target.beginPath();
    target.ellipse(px - iris * .34, py - iris * .36, iris * .3 * twinkle, iris * .34 * twinkle, -.3, 0, Math.PI * 2);
    target.fill();
    target.fillStyle = 'rgba(255,255,255,.75)';
    target.beginPath();
    target.arc(px + iris * .38, py + iris * .4, iris * .13, 0, Math.PI * 2);
    target.fill();
    target.fillStyle = 'rgba(255,255,255,.5)';
    target.beginPath();
    target.arc(px + iris * .05, py + iris * .6, iris * .07, 0, Math.PI * 2);
    target.fill();
    // A bold upper lid line, as drawn in anime.
    if (upper?.length > 3) {
      target.strokeStyle = 'rgba(14,8,18,.88)';
      target.lineCap = target.lineJoin = 'round';
      target.lineWidth = Math.max(1.5, width * magnify * .07);
      target.beginPath();
      upper.map(local).forEach(([x, y], i) => target[i ? 'lineTo' : 'moveTo'](x, y));
      target.stroke();
    }
    target.restore();
  }
}

// ------------------------------------------------------------------ 3D Sunglasses

function warpSunglasses(target, elapsed, amount, anchors, geometry, options) {
  const off = p => offsetBodyAnchor(p, geometry);
  let eyes = anchors.eyes.map(off).filter(Boolean);
  if (!eyes.length) return;
  const sorted = [...eyes].sort((a, b) => a[0] - b[0]);
  let roll = anchors.angle ?? 0;
  const mesh = anchors.meshPoint;
  if (mesh && mesh(33) && mesh(263)) roll = Math.atan2(mesh(263)[1] - mesh(33)[1], mesh(263)[0] - mesh(33)[0]);
  else if (sorted.length === 2) roll = Math.atan2(sorted[1][1] - sorted[0][1], sorted[1][0] - sorted[0][0]);
  const gap = sorted.length === 2 ? warpDistance(sorted[0], sorted[1]) : anchors.size * .12;
  const centre = sorted.length === 2 ? [(sorted[0][0] + sorted[1][0]) / 2, (sorted[0][1] + sorted[1][1]) / 2] : sorted[0];
  const unit = gap * geometry.size;
  const lensW = unit * .82, lensH = unit * .6;
  const dual = sorted.length === 2;
  const style = options?.style === 'Red / Cyan 3D' ? 'anaglyph' : 'dark';
  const frame = style === 'dark' ? '#0b0b10' : '#16121c';
  target.save();
  target.globalAlpha = amount;
  target.translate(...centre);
  target.rotate(roll);
  const centres = dual ? [-gap / 2, gap / 2] : [0];
  const lensY = unit * .03;
  // Temple arms and bridge first, so the lenses sit on top.
  target.strokeStyle = frame;
  target.lineCap = target.lineJoin = 'round';
  target.lineWidth = unit * .07;
  const outer = gap / 2 + lensW / 2;
  for (const side of [-1, 1]) {
    const base = (dual ? side * outer : side * lensW / 2);
    target.beginPath();
    target.moveTo(base, lensY - lensH * .3);
    target.lineTo(base + side * unit * .5, lensY - lensH * .22);
    target.stroke();
  }
  if (dual) {
    target.beginPath();
    target.moveTo(-gap / 2 + lensW / 2, lensY - lensH * .28);
    target.quadraticCurveTo(0, lensY - lensH * .52, gap / 2 - lensW / 2, lensY - lensH * .28);
    target.stroke();
  }
  for (const [index, x] of centres.entries()) {
    const shape = new Path2D();
    shape.roundRect(x - lensW / 2, lensY - lensH / 2, lensW, lensH, [lensH * .18, lensH * .18, lensH * .5, lensH * .5]);
    const tint = target.createLinearGradient(0, lensY - lensH / 2, 0, lensY + lensH / 2);
    if (style === 'dark') {
      tint.addColorStop(0, 'rgba(26,30,44,.96)');
      tint.addColorStop(.55, 'rgba(8,10,18,.93)');
      tint.addColorStop(1, 'rgba(2,3,8,.9)');
    } else {
      const red = index === 0 && dual || !dual;
      tint.addColorStop(0, red ? 'rgba(245,70,70,.82)' : 'rgba(70,225,245,.82)');
      tint.addColorStop(1, red ? 'rgba(160,18,40,.8)' : 'rgba(18,120,170,.8)');
    }
    target.fillStyle = tint;
    target.fill(shape);
    target.save();
    target.clip(shape);
    // Sky reflection on the upper part, two diagonal streaks and a specular dot (fixed on the lens, drifting a little).
    const sky = target.createLinearGradient(0, lensY - lensH / 2, 0, lensY);
    sky.addColorStop(0, 'rgba(150,195,255,.34)');
    sky.addColorStop(1, 'rgba(150,195,255,0)');
    target.fillStyle = sky;
    target.fillRect(x - lensW / 2, lensY - lensH / 2, lensW, lensH * .6);
    const drift = Math.sin(elapsed * .9 + index) * lensW * .03;
    for (const [at, width, alpha] of [[-.16, .12, .26], [.04, .05, .18]]) {
      target.fillStyle = 'rgba(255,255,255,' + alpha + ')';
      const cx = x + lensW * at + drift;
      target.beginPath();
      target.moveTo(cx - lensW * width, lensY + lensH * .6);
      target.lineTo(cx + lensW * width * .4, lensY + lensH * .6);
      target.lineTo(cx + lensW * (width + .26), lensY - lensH * .6);
      target.lineTo(cx + lensW * .26 - lensW * width * .6, lensY - lensH * .6);
      target.closePath();
      target.fill();
    }
    target.fillStyle = 'rgba(255,255,255,.6)';
    target.beginPath();
    target.arc(x - lensW * .27, lensY - lensH * .27, lensW * .035, 0, Math.PI * 2);
    target.fill();
    target.restore();
    target.lineWidth = unit * .075;
    target.strokeStyle = frame;
    target.stroke(shape);
    target.lineWidth = unit * .012;
    target.strokeStyle = 'rgba(255,255,255,.22)';
    target.stroke(shape);
  }
  target.restore();
}

// ------------------------------------------------------------------ Emoji Face and Pixel Face

function warpFaceBox(anchors, geometry) {
  const mesh = anchors.meshPoint;
  const off = p => offsetBodyAnchor(p, geometry);
  const head = warpHeadInfo(anchors, geometry);
  if (!head) return null;
  let width = head.half * 1.45;
  if (mesh && mesh(234) && mesh(454)) width = warpDistance(mesh(234), mesh(454));
  return { ...head, width: width * geometry.size, off };
}

function warpEmojiFace(target, amount, anchors, geometry) {
  const face = warpFaceBox(anchors, geometry);
  if (!face) return;
  const { centre, roll, width, half } = face;
  const rx = width * .58, ry = Math.max(half * 1.1, width * .62);
  target.save();
  target.globalAlpha = amount;
  target.translate(...centre);
  target.rotate(roll);
  const skin = target.createRadialGradient(-rx * .2, -ry * .35, rx * .1, 0, 0, ry * 1.05);
  skin.addColorStop(0, '#ffe27a');
  skin.addColorStop(.7, '#ffc83d');
  skin.addColorStop(1, '#e8a321');
  target.fillStyle = skin;
  target.beginPath();
  target.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  target.fill();
  target.lineWidth = rx * .05;
  target.strokeStyle = '#b97a12';
  target.stroke();
  target.fillStyle = '#4a2f1a';
  for (const x of [-.34, .34]) {
    target.beginPath();
    target.ellipse(rx * x, -ry * .14, rx * .1, ry * .19, 0, 0, Math.PI * 2);
    target.fill();
  }
  target.strokeStyle = '#4a2f1a';
  target.lineCap = 'round';
  target.lineWidth = rx * .09;
  target.beginPath();
  target.arc(0, ry * .12, rx * .52, .22, Math.PI - .22);
  target.stroke();
  target.restore();
}

function warpPixelFace(target, amount, surface, source, anchors, geometry) {
  const face = warpFaceBox(anchors, geometry);
  if (!face) return;
  const { centre, roll, half, width } = face;
  const rx = Math.max(width * .62, half * .85) , ry = half * 1.3;
  const cells = Math.round(19 - amount * 12);
  const pixel = warpSurface(surface, 'warpPixelFace', cells, cells);
  pixel.drawImage(source, centre[0] - rx, centre[1] - ry, rx * 2, ry * 2, 0, 0, cells, cells);
  target.save();
  target.translate(...centre);
  target.rotate(roll);
  target.beginPath();
  target.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  target.clip();
  target.globalAlpha = amount;
  target.imageSmoothingEnabled = false;
  // The crop is axis-aligned in the frame: undo the roll so the cells line up with the picture.
  target.rotate(-roll);
  target.drawImage(pixel.canvas, -rx, -ry, rx * 2, ry * 2);
  target.restore();
}

// ------------------------------------------------------------------ Entry point for the distortion effects

function drawBodyWarp(target, effect, elapsed, strength, surface, subject, options) {
  const body = subject.bodySource;
  if (!body) return;
  const anchors = effectBodyAnchors(body, effect);
  const geometry = subject.geometry ?? bodyEffectDefaults;
  const amount = strength * (body.pose?.opacity ?? 1);
  if (!amount) return;
  const { width: w, height: h } = target.canvas;
  // Every effect reads what it needs from the picture before it paints, so the frame itself can serve as the source.
  const source = subject.distortionSource ?? target.canvas;
  const paintSource = ctx => ctx.drawImage(source, 0, 0);
  const shape = effect === 'Slim Body' || effect === 'Stretch Body' || effect === 'Long Legs';
  if (shape) {
    if (anchors.shoulder) warpBodyShape(target, effect, strength, surface, subject, paintSource, anchors, geometry);
    return;
  }
  if (effect === 'Neon Mask') return warpNeonMask(target, elapsed, amount, surface, anchors, geometry, options);
  if (effect === '3D Sunglasses') return warpSunglasses(target, elapsed, amount, anchors, geometry, options);
  if (effect === 'Anime Eyes') return warpAnimeEyes(target, elapsed, amount, surface, source, anchors, geometry, options);
  if (effect === 'Emoji Face') return warpEmojiFace(target, amount, anchors, geometry);
  if (effect === 'Pixel Face') return warpPixelFace(target, amount, surface, source, anchors, geometry);
  const head = warpHeadInfo(anchors, geometry);
  const edge = head && refinedBodyMask(body);
  if (!edge) return;
  if (effect === 'Glitch Head') warpGlitchHead(target, elapsed, amount, surface, body, edge, paintSource, head);
  else warpBigHead(target, effect, elapsed, amount, surface, body, edge, paintSource, head, geometry);
}

// ------------------------------------------------------------------ Smoke Body

function drawSmokeBody(target, body, surface, edge, elapsed, opacity, geometry) {
  const { width: w, height: h } = target.canvas;
  const k = .25;
  const qw = Math.max(2, Math.round(w * k));
  const qh = Math.max(2, Math.round(h * k));
  const unit = Math.min(w, h);
  const range = geometry.range;
  const mask = warpSurface(surface, 'lookSmokeMask', qw, qh);
  mask.save();
  mask.scale(k, k);
  drawBodyMaskImage(mask, body, edge.canvas);
  mask.restore();
  const bounds = bodyBoundsPx(body, edge);
  // The plume: the silhouette dragged up and out in many soft copies, so wisps leave the head, shoulders and arms alike.
  const plume = warpSurface(surface, 'lookSmokePlume', qw, qh);
  plume.filter = 'blur(' + Math.max(1, unit * .03 * k * range) + 'px)';
  const centreX = (bounds.x + bounds.w / 2) * k;
  for (let i = 0; i < 14; i++) {
    const rise = i / 13;
    const sway = Math.sin(elapsed * .8 + i * .9) * unit * .018 * k * range * (.3 + rise);
    const grow = 1 + rise * .22;
    plume.globalAlpha = (1 - rise * .6) * .7;
    plume.drawImage(mask.canvas, centreX * (1 - grow) + sway, -rise * unit * .5 * k * range - rise * qh * .03, qw * grow, qh * (1 + rise * .06));
  }
  plume.filter = 'none';
  plume.globalAlpha = 1;
  // Billowing texture scrolling upwards: three scales of the particle smoke texture.
  const cloud = warpSurface(surface, 'lookSmokeCloud', qw, qh);
  const layers = [[1, .32, .16, .014, 1], [2, .45, .22, -.018, 1], [1, .66, .3, .024, .9], [2, .95, .38, -.03, .8]];
  layers.forEach(([texture, scale, rise, drift, alpha], index) => {
    const tileW = qw * scale;
    const tileH = qw * scale * .5;
    const sx = tileW / 256;
    const sy = tileH / 128;
    const tx = elapsed * drift * tileW + Math.sin(elapsed * .37 + index * 1.9) * tileW * .06 - index * tileW * .31;
    const ty = -elapsed * rise * tileH - index * tileH * .27;
    cloud.fillStyle = cloud.createPattern(smokeTexture(texture), 'repeat');
    cloud.globalAlpha = alpha;
    cloud.setTransform(sx, 0, 0, sy, tx, ty);
    cloud.fillRect(-tx / sx, -ty / sy, qw / sx + 1, qh / sy + 1);
  });
  cloud.setTransform(1, 0, 0, 1, 0, 0);
  cloud.globalAlpha = 1;
  cloud.globalCompositeOperation = 'destination-in';
  cloud.drawImage(plume.canvas, 0, 0);
  cloud.drawImage(plume.canvas, 0, 0);
  // Thin smoke over the person so they stay visible.
  cloud.globalCompositeOperation = 'destination-out';
  cloud.globalAlpha = .8;
  cloud.drawImage(mask.canvas, 0, 0);
  cloud.globalAlpha = 1;
  cloud.globalCompositeOperation = 'source-over';
  // Shaded underside for volume: the same wisps, darker and shifted down, under the lit wisps.
  const shade = warpSurface(surface, 'lookSmokeShade', qw, qh);
  shade.drawImage(cloud.canvas, 0, qh * .012);
  shade.globalCompositeOperation = 'source-in';
  shade.fillStyle = 'rgb(38,34,58)';
  shade.fillRect(0, 0, qw, qh);
  shade.globalCompositeOperation = 'source-over';
  target.save();
  target.imageSmoothingEnabled = true;
  target.imageSmoothingQuality = 'high';
  target.globalAlpha = opacity * .75;
  target.drawImage(shade.canvas, 0, 0, w, h);
  target.globalAlpha = opacity;
  target.drawImage(cloud.canvas, 0, 0, w, h);
  target.restore();
}

// ------------------------------------------------------------------ Shatter Body

// Voronoi shards in the unit square (jittered grid sites, each cell clipped by the bisector with every other site).
let warpShardCache;
function warpShards() {
  if (warpShardCache) return warpShardCache;
  const cols = 5, rows = 7;
  const sites = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const k = r * cols + c;
      sites.push([(c + .5 + (lookHash(k * 3 + 101) - .5) * .85) / cols, (r + .5 + (lookHash(k * 3 + 102) - .5) * .85) / rows]);
    }
  }
  warpShardCache = sites.map((site, i) => {
    let polygon = [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (const [j, other] of sites.entries()) {
      if (j === i || !polygon.length) continue;
      const nx = other[0] - site[0];
      const ny = other[1] - site[1];
      const limit = (nx * (other[0] + site[0]) + ny * (other[1] + site[1])) / 2;
      const next = [];
      polygon.forEach((p, k) => {
        const q = polygon[(k + 1) % polygon.length];
        const dp = nx * p[0] + ny * p[1] - limit;
        const dq = nx * q[0] + ny * q[1] - limit;
        if (dp <= 0) next.push(p);
        if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) {
          const t = dp / (dp - dq);
          next.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
        }
      });
      polygon = next;
    }
    const cx = polygon.reduce((sum, p) => sum + p[0], 0) / polygon.length;
    const cy = polygon.reduce((sum, p) => sum + p[1], 0) / polygon.length;
    return { polygon, cx, cy, power: .5 + lookHash(i * 5 + 103) * 1, spin: (lookHash(i * 5 + 104) - .5) * .7,
      tilt: lookHash(i * 5 + 105) * 6.28, jitter: (lookHash(i * 5 + 106) - .5) * .9, lens: (lookHash(i * 5 + 107) - .5) };
  }).filter(shard => shard.polygon.length >= 3);
  return warpShardCache;
}

function drawShatterBody(target, body, surface, edge, elapsed, opacity, geometry) {
  const { width: w, height: h } = target.canvas;
  const unit = Math.min(w, h);
  const dbg = (n, c) => { if (!window.WD) return; c.getImageData(0,0,1,1); const t = performance.now(); (window.WT ??= {})[n] = (window.WT[n] ?? 0) + t - (window.WL ?? t); window.WL = t; };
  window.WL = performance.now();
  const paintSource = ctx => drawBodyMedia(ctx, body);
  const { rect, bounds, s } = bodyCropRect(body, edge, w, h);
  const cw = Math.ceil(rect.w * s), ch = Math.ceil(rect.h * s);
  const cut = warpCutout(surface, 'warpCut', paintSource, body, edge, rect, s);
  const backdrop = bodyBackdrop(paintSource, body, edge, bounds);
  dbg('cut', cut);
  const phase = (elapsed / 4.6) % 1;
  const apart = Math.sin(Math.PI * (phase < 0 ? phase + 1 : phase)) ** 1.2 * Math.min(1, opacity);
  const centre = [bounds.x + bounds.w * .5, bounds.y + bounds.h * .42];
  // Where the person was: the surroundings, a little darker towards the middle, so the gaps read as depth behind the glass.
  const fill = warpSurface(surface, 'warpFill', cw * .5, ch * .5);
  backdropFill(fill, rect, s * .5, body, edge, backdrop, 3);
  fill.scale(.5, .5);
  fill.globalCompositeOperation = 'source-atop';
  const depth = fill.createRadialGradient(cw / 2, ch * .45, 0, cw / 2, ch * .45, Math.max(cw, ch) * .6);
  void 0;
  depth.addColorStop(0, 'rgba(10,12,24,' + (.28 * apart) + ')');
  depth.addColorStop(1, 'rgba(10,12,24,' + (.06 * apart) + ')');
  fill.fillStyle = depth;
  fill.fillRect(0, 0, cw, ch);
  // Never a pure black void: the gaps keep a cool, lifted glass tint.
  fill.fillStyle = 'rgba(88,100,132,' + (.42 * apart) + ')';
  fill.fillRect(0, 0, cw, ch);
  fill.globalCompositeOperation = 'source-over';
  dbg('fill', fill);
  target.save();
  target.imageSmoothingEnabled = true;
  target.imageSmoothingQuality = 'high';
  target.globalAlpha = opacity;
  target.drawImage(fill.canvas, rect.x, rect.y, rect.w, rect.h);
  // Which shards actually hold person pixels (sampled on the matte), so empty ones are skipped.
  dbg('fillplace', target);
  const q = edge.q;
  const coverage = shard => {
    if (!q) return 1;
    const xs = shard.polygon.map(p => p[0]), ys = shard.polygon.map(p => p[1]);
    const toQ = (px, py) => {
      const [bx0, by0, bx1, by1] = edge.box;
      return [(bx0 + (px) * (bx1 - bx0)) * edge.w, (by0 + (py) * (by1 - by0)) * edge.h];
    };
    let hit = 0, total = 0;
    for (let a = 0; a <= 4; a++) {
      for (let b = 0; b <= 4; b++) {
        const px = Math.min(...xs) + (Math.max(...xs) - Math.min(...xs)) * a / 4;
        const py = Math.min(...ys) + (Math.max(...ys) - Math.min(...ys)) * b / 4;
        const [qx, qy] = toQ(px, py);
        const ix = Math.min(edge.w - 1, Math.max(0, Math.round(qx))), iy = Math.min(edge.h - 1, Math.max(0, Math.round(qy)));
        total++;
        if (q[iy * edge.w + ix] >= .5) hit++;
      }
    }
    return hit / total;
  };
  const lineWidth = Math.max(1, unit * .0022);
  let pieceW = 2, pieceH = 2;
  for (const shard of warpShards()) {
    pieceW = Math.max(pieceW, Math.ceil(Math.max(...shard.polygon.map(p => p[0])) * bounds.w - Math.min(...shard.polygon.map(p => p[0])) * bounds.w) + 4);
    pieceH = Math.max(pieceH, Math.ceil(Math.max(...shard.polygon.map(p => p[1])) * bounds.h - Math.min(...shard.polygon.map(p => p[1])) * bounds.h) + 4);
  }
  dbg('pre', target);
  for (const shard of warpShards()) {
    if (coverage(shard) < .1) continue;
    const px = shard.polygon.map(([u, v]) => [bounds.x + u * bounds.w, bounds.y + v * bounds.h]);
    const cx = bounds.x + shard.cx * bounds.w;
    const cy = bounds.y + shard.cy * bounds.h;
    let ax = cx - centre[0], ay = cy - centre[1];
    const length = Math.hypot(ax, ay) || 1;
    ax /= length;
    ay /= length;
    const turn = shard.jitter;
    const dx = ax * Math.cos(turn) - ay * Math.sin(turn);
    const dy = ax * Math.sin(turn) + ay * Math.cos(turn);
    const move = apart * unit * .085 * shard.power * geometry.range * (.5 + length / Math.max(bounds.w, bounds.h));
    const minX = Math.min(...px.map(p => p[0])), minY = Math.min(...px.map(p => p[1]));
    const maxX = Math.max(...px.map(p => p[0])), maxY = Math.max(...px.map(p => p[1]));
    const sw = Math.max(2, Math.ceil(maxX - minX + 4)), sh = Math.max(2, Math.ceil(maxY - minY + 4));
    const piece = warpSurface(surface, 'warpShard', pieceW, pieceH);
    piece.imageSmoothingQuality = 'low';
    piece.save();
    piece.translate(2 - minX, 2 - minY);
    piece.beginPath();
    px.forEach(([x, y], i) => piece[i ? 'lineTo' : 'moveTo'](x, y));
    piece.closePath();
    piece.clip();
    // The person's own pixels, refracted: each shard shows its piece slightly magnified and shifted, as through thick glass.
    const zoom = 1 + (.02 + apart * .05) * (1 + shard.lens);
    piece.translate(cx, cy);
    piece.scale(zoom, zoom);
    piece.translate(-cx - dx * apart * unit * .004, -cy - dy * apart * unit * .004);
    const pad = Math.max(maxX - minX, maxY - minY) * .12 + 4;
    const sx0 = Math.max(0, Math.floor((minX - pad - rect.x) * s)), sy0 = Math.max(0, Math.floor((minY - pad - rect.y) * s));
    const sx1 = Math.min(cw, Math.ceil((maxX + pad - rect.x) * s)), sy1 = Math.min(ch, Math.ceil((maxY + pad - rect.y) * s));
    if (sx1 > sx0 && sy1 > sy0) piece.drawImage(cut.canvas, sx0, sy0, sx1 - sx0, sy1 - sy0, rect.x + sx0 / s, rect.y + sy0 / s, (sx1 - sx0) / s, (sy1 - sy0) / s);
    piece.restore();
    // Edges only over the person: thin bright rims (light on one side, a cool refraction fringe on the other).
    piece.save();
    piece.globalCompositeOperation = 'source-atop';
    piece.translate(2 - minX, 2 - minY);
    piece.lineJoin = 'round';
    const dir = shard.tilt + apart * shard.spin * 2;
    const gx = Math.cos(dir) * (maxX - minX) * .6, gy = Math.sin(dir) * (maxY - minY) * .6;
    const sheen = piece.createLinearGradient(cx - gx, cy - gy, cx + gx, cy + gy);
    sheen.addColorStop(0, 'rgba(255,255,255,' + (.1 + apart * .3) + ')');
    sheen.addColorStop(.45, 'rgba(210,235,255,0)');
    sheen.addColorStop(1, 'rgba(160,205,255,' + (.06 + apart * .18) + ')');
    piece.fillStyle = sheen;
    piece.fillRect(minX, minY, maxX - minX, maxY - minY);
    piece.beginPath();
    px.forEach(([x, y], i) => piece[i ? 'lineTo' : 'moveTo'](x, y));
    piece.closePath();
    piece.lineWidth = lineWidth * 2.6;
    piece.strokeStyle = 'rgba(120,190,255,' + (.18 + apart * .22) + ')';
    piece.translate(lineWidth * .9, lineWidth * .9);
    piece.stroke();
    piece.translate(-lineWidth * .9, -lineWidth * .9);
    piece.lineWidth = lineWidth * 1.1;
    piece.strokeStyle = 'rgba(244,250,255,' + (.5 + apart * .45) + ')';
    piece.stroke();
    piece.restore();
    target.save();
    target.imageSmoothingQuality = 'low';
    target.translate(cx + dx * move, cy + dy * move + apart * apart * unit * .03 * shard.power);
    target.rotate(shard.spin * apart * geometry.range);
    target.translate(-cx, -cy);
    // A soft shadow under each lifted shard separates it from the gap.
    target.globalAlpha = opacity;
    target.drawImage(piece.canvas, minX - 2, minY - 2, sw, sh);
    target.restore();
  }
  dbg('shards', target);
  target.restore();
}

// The picture the clip shows for this body, drawn into a context whose transform is the frame's pixel space.
function drawBodyMedia(ctx, body) {
  const { x, y, width, height, pose } = body;
  ctx.save();
  if (pose) {
    ctx.translate(pose.x, pose.y);
    ctx.rotate(pose.angle);
    ctx.scale(pose.scale, pose.scale);
    ctx.drawImage(body.media, -width / 2, -height / 2, width, height);
  } else {
    ctx.drawImage(body.media, x, y, width, height);
  }
  ctx.restore();
}

// ------------------------------------------------------------------ Inspector settings

Object.assign(bodyPresetFields, { 'Neon Mask': ['neonHue'], 'Anime Eyes': ['irisHue'] });
Object.assign(bodyStyleChoices, { '3D Sunglasses': ['Dark', 'Red / Cyan 3D'] });
