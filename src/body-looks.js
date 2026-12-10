'use strict';

// Body looks. Part 1 refines the person model's coarse mask against the picture (guided filter, so the edge snaps to hair and
// shoulders) and traces it into smooth contours; Body Outline, Electric Edge, Doodle Outline and Rainbow Aura draw on them.
// Part 2 holds the realistic Moody and dark looks (Dark Angel, Smoke Body, Statue/Stone, Shatter Body) and the Subject looks
// (Body Effects glow, Magic Brush). Every frame is a pure function of time and the picture: seeded hashes, no Math.random or
// Date.now. Soft layers are built on quarter-size surfaces and baked textures are made once (no per-frame full-frame filters).

const bodyEdgeTracks = new WeakMap();
const bodyEdgeLong = 320;
const bodyEdgeThreshold = .52;
const bodyLookEffects = ['Dark Angel', 'Smoke Body', 'Statue/Stone', 'Shatter Body'];
const outlineStyles = ['Neon', 'Double', 'Dashed', 'Saber'];
const trailStyleNames = ['Ghost', 'Step', 'Rainbow'];

function lookHash(n) {
  let x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

const smoothBand = (low, high, value) => {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
};

// ------------------------------------------------------------------ Tight person edge

function boxFilter(src, dst, tmp, w, h, r) {
  const scale = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = src[row] * r;
    for (let x = 0; x <= r; x++) sum += src[row + Math.min(w - 1, x)];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum * scale;
      sum += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = tmp[x] * r;
    for (let y = 0; y <= r; y++) sum += tmp[Math.min(h - 1, y) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum * scale;
      sum += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
}

// Edge-aware refinement (He et al., guided filter): q follows the picture's edges wherever the coarse mask p is uncertain.
function guidedMask(work, w, h, r, eps) {
  const { guide: I, input: p, tmp } = work;
  const n = w * h;
  for (let i = 0; i < n; i++) { work.ip[i] = I[i] * p[i]; work.ii[i] = I[i] * I[i]; }
  boxFilter(I, work.mI, tmp, w, h, r);
  boxFilter(p, work.mp, tmp, w, h, r);
  boxFilter(work.ip, work.mip, tmp, w, h, r);
  boxFilter(work.ii, work.mii, tmp, w, h, r);
  for (let i = 0; i < n; i++) {
    const variance = work.mii[i] - work.mI[i] * work.mI[i];
    const a = (work.mip[i] - work.mI[i] * work.mp[i]) / (variance + eps);
    work.a[i] = a;
    work.b[i] = work.mp[i] - a * work.mI[i];
  }
  boxFilter(work.a, work.ma, tmp, w, h, r);
  boxFilter(work.b, work.mb, tmp, w, h, r);
  for (let i = 0; i < n; i++) work.q[i] = Math.max(0, Math.min(1, work.ma[i] * I[i] + work.mb[i]));
}

function newEdgeWork(n) {
  const work = {};
  for (const name of ['guide', 'input', 'band', 'fg', 'bg', 'sum', 'tmp', 'u1', 'u2', 'ip', 'ii', 'mI', 'mp', 'mip', 'mii', 'a', 'b', 'ma', 'mb', 'q']) {
    work[name] = new Float32Array(n);
  }
  return work;
}

// Colour refinement of the uncertain band around the coarse mask: each band pixel is compared with the local mean colour of
// the confident person and the confident background nearby, so the edge lands on the hair / shoulder / clothing boundary
// even where the model's mask is a few pixels too generous.
function colourRefineMask(work, rgb, w, h, r) {
  const n = w * h;
  const { input: p, fg, bg, band, tmp, u1, u2, sum } = work;
  boxFilter(p, sum, tmp, w, h, Math.max(3, Math.round(r * .8)));
  for (let i = 0; i < n; i++) {
    band[i] = sum[i] > .02 && sum[i] < .98 ? 1 : 0;
    fg[i] = smoothBand(.7, .95, p[i]);
    bg[i] = 1 - smoothBand(.04, .3, p[i]);
  }
  const nearFg = work.mp;
  const nearBg = work.mI;
  boxFilter(fg, nearFg, tmp, w, h, r);
  boxFilter(bg, nearBg, tmp, w, h, r);
  const means = [[], []];
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < n; i++) { u1[i] = rgb[i * 4 + c] * fg[i]; u2[i] = rgb[i * 4 + c] * bg[i]; }
    const a = new Float32Array(n);
    const b = new Float32Array(n);
    boxFilter(u1, a, tmp, w, h, r);
    boxFilter(u2, b, tmp, w, h, r);
    means[0].push(a);
    means[1].push(b);
  }
  for (let i = 0; i < n; i++) {
    if (!band[i] || nearFg[i] < .02 || nearBg[i] < .02) { work.q[i] = p[i]; continue; }
    let df = 0;
    let db = 0;
    let contrast = 0;
    for (let c = 0; c < 3; c++) {
      const mf = means[0][c][i] / nearFg[i];
      const mb = means[1][c][i] / nearBg[i];
      const v = rgb[i * 4 + c];
      df += (v - mf) ** 2;
      db += (v - mb) ** 2;
      contrast += (mf - mb) ** 2;
    }
    const likelihood = db / (df + db + 25);
    const confidence = Math.min(1, contrast / 5000) * .62;
    work.q[i] = p[i] * (1 - confidence) + (likelihood > .5 ? Math.min(1, likelihood * 1.25) : likelihood * .8) * confidence;
  }
  for (let i = 0; i < n; i++) work.input[i] = work.q[i];
}

// Marching squares on a padded alpha field. Returns closed paths of [x, y] in field pixels (interpolated crossings).
function traceFieldContours(field, w, h, threshold) {
  const W = w + 2;
  const H = h + 2;
  const link = new Int32Array(W * H * 4).fill(-1);
  const seen = new Uint8Array(W * H * 2);
  const list = [];
  const add = (e, f) => {
    const at = e * 2;
    if (link[at] < 0) { link[at] = f; list.push(e); } else link[at + 1] = f;
  };
  const seg = (a, b) => { add(a, b); add(b, a); };
  for (let y = 0; y < H - 1; y++) {
    for (let x = 0; x < W - 1; x++) {
      const i = y * W + x;
      const c = (field[i] >= threshold ? 8 : 0) | (field[i + 1] >= threshold ? 4 : 0) |
        (field[i + W + 1] >= threshold ? 2 : 0) | (field[i + W] >= threshold ? 1 : 0);
      if (c === 0 || c === 15) continue;
      const T = 2 * i;
      const R = 2 * (i + 1) + 1;
      const B = 2 * (i + W);
      const L = 2 * i + 1;
      switch (c) {
        case 1: case 14: seg(L, B); break;
        case 2: case 13: seg(B, R); break;
        case 3: case 12: seg(L, R); break;
        case 4: case 11: seg(T, R); break;
        case 5: seg(T, L); seg(B, R); break;
        case 6: case 9: seg(T, B); break;
        case 7: case 8: seg(T, L); break;
        case 10: seg(T, R); seg(L, B); break;
      }
    }
  }
  const crossing = e => {
    const i = e >> 1;
    const vertical = e & 1;
    const px = i % W;
    const py = (i - px) / W;
    const other = vertical ? i + W : i + 1;
    const t = (threshold - field[i]) / ((field[other] - field[i]) || 1);
    return vertical ? [px - 1 + .5, py - 1 + .5 + t] : [px - 1 + .5 + t, py - 1 + .5];
  };
  const paths = [];
  for (const start of list) {
    if (seen[start]) continue;
    const edges = [];
    let cur = start;
    while (cur >= 0 && !seen[cur]) {
      seen[cur] = 1;
      edges.push(cur);
      const a = link[cur * 2];
      const b = link[cur * 2 + 1];
      cur = a >= 0 && !seen[a] ? a : b >= 0 && !seen[b] ? b : -1;
    }
    if (edges.length >= 24) paths.push(edges.map(crossing));
  }
  return paths;
}

// Shape-preserving smoothing of a closed path (1-2-1 passes), then outward orientation: with tangent t the outward normal is
// (ty, -tx). `inside` says whether a field point is part of the person.
function smoothClosedPath(path, passes) {
  let points = path;
  for (let pass = 0; pass < passes; pass++) {
    const n = points.length;
    points = points.map((p, i) => {
      const a = points[(i + n - 1) % n];
      const b = points[(i + 1) % n];
      return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4];
    });
  }
  return points;
}

function orientOutward(path, inside) {
  const n = path.length;
  let votes = 0;
  for (const f of [.15, .4, .65, .9]) {
    const i = Math.floor(n * f);
    const a = path[(i + n - 2) % n];
    const b = path[(i + 2) % n];
    const tx = b[0] - a[0];
    const ty = b[1] - a[1];
    const length = Math.hypot(tx, ty) || 1;
    votes += inside(path[i][0] + ty / length * 2.5, path[i][1] - tx / length * 2.5) ? 1 : -1;
  }
  return votes > 0 ? path.slice().reverse() : path;
}

function bodyEdgeFallback(body) {
  return { canvas: body.mask, box: [0, 0, 1, 1], fallback: true,
    paths: () => subjectContours(body.mask, true), rgb: null, w: 0, h: 0 };
}

// The refined, edge-snapped, temporally damped person matte for a body source. Cached per mask version and frame.
function refinedBodyMask(body) {
  const { media, mask, visual, subjectKey } = body;
  if (!mask || !mask.width || !mask.height || (media.readyState ?? 2) < 2) return body.mask ? bodyEdgeFallback(body) : null;
  const owner = visual ?? media;
  const ratio = bodyEdgeLong / Math.max(mask.width, mask.height);
  const w = Math.max(8, Math.round(mask.width * ratio));
  const h = Math.max(8, Math.round(mask.height * ratio));
  const at = typeof media.currentTime === 'number' ? media.currentTime : null;
  const version = personMaskVersions.get(mask);
  let track = bodyEdgeTracks.get(owner);
  const valid = track?.media === media && track.subjectKey === subjectKey && track.w === w && track.h === h;
  if (valid && track.mask === mask && track.version === version && track.at === at && (version !== undefined || at !== null)) return track.result;
  if (!valid) {
    const sample = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const matte = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    sample.canvas.width = matte.canvas.width = w;
    sample.canvas.height = matte.canvas.height = h;
    track = { media, subjectKey, w, h, sample, matte, work: newEdgeWork(w * h), padded: new Float32Array((w + 2) * (h + 2)),
      previous: new Float32Array(w * h), hasPrevious: false, at: null };
    bodyEdgeTracks.set(owner, track);
  }
  const { sample, matte, work } = track;
  const n = w * h;
  sample.drawImage(media, 0, 0, w, h);
  const rgb = sample.getImageData(0, 0, w, h).data;
  matte.clearRect(0, 0, w, h);
  matte.drawImage(mask, 0, 0, w, h);
  const alpha = matte.getImageData(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    work.guide[i] = (rgb[i * 4] * .299 + rgb[i * 4 + 1] * .587 + rgb[i * 4 + 2] * .114) / 255;
    work.input[i] = alpha.data[i * 4 + 3] / 255;
  }
  colourRefineMask(work, rgb, w, h, Math.max(6, Math.round(w / 24)));
  guidedMask(work, w, h, Math.max(3, Math.round(w / 52)), .0035);
  const { q } = work;
  const delta = at !== null && track.at !== null ? at - track.at : 0;
  if (track.hasPrevious && media.paused === false && delta > 0 && delta <= .16) {
    for (let i = 0; i < n; i++) {
      // Small edge changes are mask noise; large ones follow the new silhouette.
      const weight = .55 * Math.max(0, 1 - Math.abs(q[i] - track.previous[i]) / .6);
      q[i] += (track.previous[i] - q[i]) * weight;
    }
  }
  track.previous.set(q);
  track.hasPrevious = true;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  const W = w + 2;
  const { padded } = track;
  padded.fill(0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const value = q[y * w + x];
      padded[(y + 1) * W + x + 1] = value;
      alpha.data[(y * w + x) * 4 + 3] = Math.round(255 * smoothBand(bodyEdgeThreshold - .07, bodyEdgeThreshold + .07, value));
      if (value >= bodyEdgeThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  for (let i = 0; i < n; i++) alpha.data[i * 4] = alpha.data[i * 4 + 1] = alpha.data[i * 4 + 2] = 255;
  matte.putImageData(alpha, 0, 0);
  personMaskVersions.set(matte.canvas, (personMaskVersions.get(matte.canvas) ?? 0) + 1);
  Object.assign(track, { mask, version, at });
  let cached;
  const result = {
    canvas: matte.canvas, rgb, w, h, q, box: maxX < 0 ? [0, 0, 1, 1] : [minX / w, minY / h, (maxX + 1) / w, (maxY + 1) / h],
    paths() {
      if (cached) return cached;
      const inside = (x, y) => {
        const px = Math.round(x - .5);
        const py = Math.round(y - .5);
        return px >= 0 && py >= 0 && px < w && py < h && q[py * w + px] >= bodyEdgeThreshold;
      };
      cached = traceFieldContours(padded, w, h, bodyEdgeThreshold).map(path =>
        orientOutward(smoothClosedPath(path, 4), inside).map(([x, y]) => [x / w, y / h]));
      return cached;
    }
  };
  track.result = result;
  return result;
}

// Draws a mask canvas (placed like the body: fitted rectangle, or the clip's pose) with an optional pixel offset.
function drawBodyMaskImage(ctx, body, canvas, dx = 0, dy = 0) {
  const { x, y, width, height, pose } = body;
  ctx.save();
  if (pose) {
    ctx.translate(pose.x, pose.y);
    ctx.rotate(pose.angle);
    ctx.scale(pose.scale, pose.scale);
    ctx.drawImage(canvas, -width / 2 + dx, -height / 2 + dy, width, height);
  } else {
    ctx.drawImage(canvas, x + dx, y + dy, width, height);
  }
  ctx.restore();
}

// The body's bounding box in frame pixels (conservative when the clip is rotated).
function bodyBoundsPx(body, edge) {
  const [u0, v0, u1, v1] = edge.box;
  const corners = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => projectBodyPoint(body, u, v));
  const xs = corners.map(c => c[0]);
  const ys = corners.map(c => c[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

// The person cut out of the picture with the refined matte.
function isolateRefinedSubject(output, body, edge, w, h) {
  isolateTrailSubject(output, { ...body, mask: edge.canvas }, w, h);
}

// The person cut out into a layer that covers only their bounding box (at most 720 px on the long side), so full-frame blend
// passes stay cheap. Work in the layer with L.mask(ctx) / L.local; draw it back with L.place(target).
function bodyCropLayer(surface, name, body, edge) {
  const b = bodyBoundsPx(body, edge);
  const pad = Math.max(b.w, b.h) * .04;
  const rect = { x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 };
  const s = Math.min(1, 560 / Math.max(rect.w, rect.h));
  const cw = Math.max(2, Math.ceil(rect.w * s));
  const ch = Math.max(2, Math.ceil(rect.h * s));
  const ctx = surface(name, cw, ch);
  const base = () => ctx.setTransform(s, 0, 0, s, -rect.x * s, -rect.y * s);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  ctx.clearRect(0, 0, cw, ch);
  base();
  const { x, y, width, height, pose } = body;
  ctx.save();
  if (pose) {
    ctx.translate(pose.x, pose.y);
    ctx.rotate(pose.angle);
    ctx.scale(pose.scale, pose.scale);
  }
  const ox = pose ? -width / 2 : x;
  const oy = pose ? -height / 2 : y;
  ctx.drawImage(body.media, ox, oy, width, height);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(edge.canvas, ox, oy, width, height);
  ctx.restore();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const layer = { ctx, rect, s, w: cw, h: ch,
    local: { x: (b.x - rect.x) * s, y: (b.y - rect.y) * s, w: b.w * s, h: b.h * s },
    // Draws the matte (optionally offset in frame pixels) in layer space.
    mask(target, dx = 0, dy = 0) {
      target.save();
      target.setTransform(s, 0, 0, s, -rect.x * s, -rect.y * s);
      drawBodyMaskImage(target, body, edge.canvas, dx, dy);
      target.restore();
    },
    place(target) { target.drawImage(ctx.canvas, rect.x, rect.y, rect.w, rect.h); }
  };
  return layer;
}

// Like paintBehindBody, but composes on a half-size layer (trail copies are soft anyway) and upscales once.
function paintBehindBodyHalf(target, subject, paint, matte, surface) {
  const { width: w, height: h } = target.canvas;
  const hw = Math.max(2, Math.round(w / 2));
  const hh = Math.max(2, Math.round(h / 2));
  const layer = surface('bodyBehindHalf', hw, hh);
  layer.setTransform(.5, 0, 0, .5, 0, 0);
  layer.globalCompositeOperation = 'source-over';
  layer.globalAlpha = 1;
  layer.clearRect(0, 0, w, h);
  layer.save();
  paint(layer);
  layer.restore();
  const body = subject.bodySource ?? subject;
  if (matte) {
    layer.globalCompositeOperation = 'destination-out';
    drawBodyMaskImage(layer, body, matte);
  }
  layer.setTransform(1, 0, 0, 1, 0, 0);
  layer.globalCompositeOperation = 'source-over';
  target.save();
  target.globalAlpha = 1;
  target.imageSmoothingQuality = 'high';
  target.drawImage(layer.canvas, 0, 0, w, h);
  target.restore();
}

// ------------------------------------------------------------------ Outlines

function outlineStyleOf(options) {
  return outlineStyles.includes(options?.style) ? options.style : 'Neon';
}

// Frame-space contour points with outward normals for every path of the body edge.
function projectedBodyContours(body, subject, edge, dx, dy) {
  const paths = edge.paths();
  return paths.filter(path => path.length >= 12).map(path => {
    const points = path.map(([u, v]) => {
      const [px, py] = projectBodyPoint(body, u, v);
      return [px + dx, py + dy];
    });
    const n = points.length;
    const normals = points.map((p, i) => {
      const a = points[(i + n - 2) % n];
      const b = points[(i + 2) % n];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [(b[1] - a[1]) / length, -(b[0] - a[0]) / length];
    });
    return { points, normals, length: points.reduce((sum, p, i) => sum + Math.hypot(p[0] - points[(i + 1) % n][0], p[1] - points[(i + 1) % n][1]), 0) };
  });
}

function drawSubjectOutline(target, name, elapsed, strength, subject, options) {
  const body = subject.bodySource ?? { ...subject, media: null };
  const { dx, dy, thickness } = subject.geometry ?? bodyEffectDefaults;
  const edge = subject.bodySource ? refinedBodyMask(subject.bodySource) : null;
  const contours = projectedBodyContours(body, subject, edge ?? { paths: () => subjectContours(subject.mask, true) }, dx, dy);
  const unit = Math.max(1, Math.min(target.canvas.width, target.canvas.height) / 180);
  const style = name === 'Body Outline' ? outlineStyleOf(options) : null;
  const electric = name === 'Electric Edge';
  const doodle = name === 'Doodle Outline';
  const double = style === 'Double';
  const saber = style === 'Saber';
  const dashed = style === 'Dashed';
  const rainbow = name === 'Rainbow Aura';
  const pulse = .82 + .18 * Math.sin(elapsed * (saber ? 8 : 4)) ** 2;
  const hue = presetValue(options, 'outlineHue');
  let color = electric ? '#8aefff' : doodle ? '#fff5b1' : 'hsl(' + hue + ' 100% 64%)';
  if (rainbow) {
    const { x, y, width, height } = body;
    color = target.createLinearGradient(x + dx, y + dy, x + dx + width, y + dy + height);
    for (let i = 0; i <= 6; i++) color.addColorStop(i / 6, 'hsl(' + (i * 60 + elapsed * 95) % 360 + ',100%,66%)');
  }
  target.globalAlpha *= strength * pulse * (body.pose?.opacity ?? 1);
  target.lineJoin = 'round';
  target.lineCap = 'round';
  const trace = (distance, wobble = 0) => {
    target.beginPath();
    for (const { points, normals } of contours) {
      for (const [index, [px, py]] of points.entries()) {
        const [nx, ny] = normals[index];
        let shake = distance;
        if (wobble) shake += wobble * (electric ? Math.sin(index * .9 + elapsed * 22) : Math.sin(index * .11 + elapsed * 6));
        target[index ? 'lineTo' : 'moveTo'](px + nx * shake, py + ny * shake);
      }
      target.closePath();
    }
  };
  const wobble = electric ? unit * .8 : doodle ? unit * 1.2 : 0;
  const width = unit * thickness;
  const glow = rainbow ? '#a86cfd' : color;
  const stroke = (lineWidth, style, blur, distance = 0, dash = null) => {
    target.setLineDash(dash ?? []);
    target.strokeStyle = style;
    target.shadowColor = glow;
    target.shadowBlur = blur;
    target.lineWidth = lineWidth;
    trace(distance, wobble);
    target.stroke();
  };
  if (electric) {
    target.lineDashOffset = -elapsed * unit * 18;
    stroke(width * 2.2, color, unit * 5 * pulse, 0, [6 * unit, 3 * unit, unit, 2 * unit]);
    stroke(width * .8, '#fff', 0, 0, [6 * unit, 3 * unit, unit, 2 * unit]);
  } else if (doodle) {
    stroke(width * 2.3, color, unit * pulse);
  } else if (rainbow) {
    stroke(width * 2.4, color, unit * 4 * pulse);
  } else if (saber) {
    stroke(width * 3.3, color, unit * 8 * pulse);
    stroke(width * 1.2, 'hsl(' + hue + ' 100% 92%)', 0);
    stroke(width * .55, '#fff', 0);
  } else if (double) {
    stroke(width * 2.4, color, unit * 4 * pulse);
    stroke(width * 1.1, '#fff', unit * 2 * pulse, unit * 3.6 * thickness + unit * .5 * pulse);
  } else if (dashed) {
    target.lineDashOffset = -elapsed * unit * 18;
    stroke(width * 2.6, color, unit * 4 * pulse, 0, [4 * unit, 3 * unit]);
    target.lineDashOffset = -elapsed * unit * 18;
    stroke(width * 1, 'hsl(' + hue + ' 100% 90%)', 0, 0, [4 * unit, 3 * unit]);
  } else {
    // Neon: wide soft bloom, the coloured tube and a hot core.
    stroke(width * 4.6, color, unit * 9 * pulse);
    target.globalAlpha *= .5;
    stroke(width * 2.4, color, 0);
    target.globalAlpha *= 2;
    stroke(width * 1, 'hsl(' + hue + ' 100% 90%)', 0);
  }
  target.setLineDash([]);
  target.shadowBlur = 0;
}

// ------------------------------------------------------------------ Baked textures

const bodyLookBakes = new Map();
function bodyLookBake(key, width, height, paint) {
  let canvas = bodyLookBakes.get(key);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    paint(canvas.getContext('2d'), width, height);
    bodyLookBakes.set(key, canvas);
  }
  return canvas;
}

// Tileable fractal value noise in 0..1.
function bodyTileNoise(width, height, cells, octaves, seed) {
  const out = new Float32Array(width * height);
  const quintic = t => t * t * t * (t * (t * 6 - 15) + 10);
  let amplitude = .5;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const cx = cells << o;
    const cy = cells << o;
    const lattice = (ix, iy) => lookHash(((ix % cx) + cx) % cx * 7919 + (((iy % cy) + cy) % cy) * 104729 + seed * 131 + o * 17);
    for (let y = 0; y < height; y++) {
      const fy = y / height * cy;
      const iy = Math.floor(fy);
      const ty = quintic(fy - iy);
      for (let x = 0; x < width; x++) {
        const fx = x / width * cx;
        const ix = Math.floor(fx);
        const tx = quintic(fx - ix);
        const top = lattice(ix, iy) * (1 - tx) + lattice(ix + 1, iy) * tx;
        const bottom = lattice(ix, iy + 1) * (1 - tx) + lattice(ix + 1, iy + 1) * tx;
        out[y * width + x] += amplitude * (top * (1 - ty) + bottom * ty);
      }
    }
    total += amplitude;
    amplitude *= .5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function stoneTexture() {
  return bodyLookBake('stone', 256, 256, (ctx, w, h) => {
    const coarse = bodyTileNoise(w, h, 3, 5, 1);
    const fine = bodyTileNoise(w, h, 24, 2, 2);
    const image = ctx.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      const grain = (lookHash(i * 3 + 11) - .5) * 26;
      let value = 128 + (coarse[i] - .5) * 150 + (fine[i] - .5) * 60 + grain;
      if (lookHash(i * 7 + 5) > .9985) value -= 70;
      image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = Math.max(0, Math.min(255, value));
      image.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
  });
}

function stoneCracks() {
  return bodyLookBake('cracks', 512, 512, ctx => {
    const crack = (x, y, angle, length, width, depth, seed) => {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const points = [[x, y]];
      for (let step = 0, travelled = 0; travelled < length; step++) {
        const bend = (lookHash(seed + step * 5) - .5) * 1.05;
        angle += bend;
        const run = 9 + lookHash(seed + step * 5 + 1) * 13;
        x += Math.cos(angle) * run;
        y += Math.sin(angle) * run;
        travelled += run;
        points.push([x, y]);
        if (depth < 2 && lookHash(seed + step * 5 + 2) < .13) {
          crack(x, y, angle + (lookHash(seed + step * 5 + 3) < .5 ? -1 : 1) * (.5 + lookHash(seed + step) * .6),
            length * .38, width * .6, depth + 1, seed + step * 31 + 7);
        }
      }
      for (const [offset, style, scale] of [[1.2, 'rgba(255,255,255,.2)', .8], [0, 'rgba(14,12,16,.9)', 1]]) {
        ctx.beginPath();
        points.forEach(([px, py], i) => ctx[i ? 'lineTo' : 'moveTo'](px + offset, py + offset));
        ctx.strokeStyle = style;
        ctx.lineWidth = width * scale;
        ctx.stroke();
      }
    };
    for (let i = 0; i < 7; i++) {
      crack(lookHash(i * 13 + 1) * 512, lookHash(i * 13 + 2) * 512, lookHash(i * 13 + 3) * 6.28, 190 + lookHash(i * 13 + 4) * 160,
        5 - lookHash(i * 13 + 5) * 1.5, 0, 1000 + i * 97);
    }
  });
}

// Voronoi shards in the unit square: sites on a jittered grid, each cell clipped by the bisector with every other site.
let shardCache;
function shardCells() {
  if (shardCache) return shardCache;
  const cols = 6;
  const rows = 6;
  const sites = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const k = r * cols + c;
      sites.push([(c + .5 + (lookHash(k * 3 + 1) - .5) * .8) / cols, (r + .5 + (lookHash(k * 3 + 2) - .5) * .8) / rows]);
    }
  }
  shardCache = sites.map((site, i) => {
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
    return { polygon, cx, cy, power: .55 + lookHash(i * 5 + 3) * .9, spin: (lookHash(i * 5 + 4) - .5) * .5,
      tilt: lookHash(i * 5 + 5) * 6.28, jitter: (lookHash(i * 5 + 6) - .5) * .9 };
  }).filter(shard => shard.polygon.length >= 3);
  return shardCache;
}

// ------------------------------------------------------------------ Dark Angel

// One wing in unit space (x outward from the shoulder, y down, span 1): arm, then three rows of layered feathers.
function darkWingFeathers(ctx, elapsed, opacity) {
  const arm = [[0, .02], [.27, -.34], [.58, -.62], [.98, -.5]];
  const armAt = s => {
    const f = s * 3;
    const i = Math.min(2, Math.floor(f));
    const t = f - i;
    return [arm[i][0] + (arm[i + 1][0] - arm[i][0]) * t, arm[i][1] + (arm[i + 1][1] - arm[i][1]) * t];
  };
  const feather = (s, row, index, count) => {
    const [bx, by] = armAt(s);
    const wave = Math.sin(elapsed * 1.7 - s * 1.5 + row) * .05;
    const jitter = (lookHash(row * 97 + index * 7) - .5) * .06;
    const spread = row === 0 ? 1 : row === 1 ? .94 : .88;
    const angle = (-.12 + (1 - s) * 2.1) * spread + wave + jitter;
    const long = row === 0 ? .5 + .52 * s ** .7 : row === 1 ? .22 + .26 * s ** .6 : .1 + .12 * s ** .5;
    const length = long * (1 + (lookHash(row * 53 + index * 11) - .5) * .12);
    const width = (row === 0 ? .13 : row === 1 ? .11 : .085) * (1 + s * .25);
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(angle);
    const shape = (l, w) => {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(l * .3, -w * 1.1, l * .82, -w * .8, l, 0);
      ctx.bezierCurveTo(l * .82, w * .75, l * .3, w * 1.1, 0, 0);
      ctx.closePath();
    };
    // Soft fringe first, then the vane with a base-to-tip gradient (dark quill, violet sheen at the tip).
    ctx.globalAlpha = opacity * .24;
    ctx.fillStyle = '#17111f';
    shape(length * 1.07, width * 1.65);
    ctx.fill();
    const shade = ctx.createLinearGradient(0, 0, length, 0);
    shade.addColorStop(0, row === 2 ? '#0a0810' : '#050409');
    shade.addColorStop(.5, row === 1 ? '#161120' : '#100c19');
    shade.addColorStop(1, row === 0 ? '#2c2245' : '#241b38');
    ctx.globalAlpha = opacity * .96;
    ctx.fillStyle = shade;
    shape(length, width);
    ctx.fill();
    ctx.globalAlpha = opacity * .55;
    ctx.strokeStyle = 'rgba(150,128,214,.5)';
    ctx.lineWidth = .0045;
    ctx.beginPath();
    ctx.moveTo(length * .05, -width * .12);
    ctx.lineTo(length * .93, -width * .02);
    ctx.stroke();
    ctx.globalAlpha = opacity * .32;
    ctx.strokeStyle = 'rgba(112,92,170,.6)';
    ctx.lineWidth = .0028;
    ctx.beginPath();
    ctx.moveTo(length * .1, width * .5);
    ctx.bezierCurveTo(length * .4, width * .95, length * .8, width * .7, length * .98, 0);
    ctx.stroke();
    ctx.restore();
  };
  const row = (r, count, from, to) => {
    for (let i = 0; i < count; i++) feather(from + (to - from) * i / (count - 1), r, i, count);
  };
  row(0, 11, 1, .06);
  row(1, 9, .92, .08);
  row(2, 8, .94, .1);
  // Leading edge of the wing.
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = '#08060d';
  ctx.lineWidth = .05;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  arm.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, y - .015));
  ctx.stroke();
  ctx.strokeStyle = 'rgba(130,110,200,.3)';
  ctx.lineWidth = .008;
  ctx.beginPath();
  arm.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, y - .04));
  ctx.stroke();
}

function drawDarkWings(layer, anchors, elapsed, opacity, geometry) {
  const { shoulder, left, right, angle, size } = anchors;
  const flex = Math.sin(elapsed * 1.7) * .07;
  for (const [direction, anchor] of [[-1, left ?? shoulder], [1, right ?? shoulder]]) {
    layer.save();
    layer.translate(...offsetBodyAnchor(anchor, geometry));
    layer.rotate(angle + direction * (flex - .03));
    const span = size * 1.12 * geometry.size * geometry.range;
    layer.scale(direction * span, span);
    darkWingFeathers(layer, elapsed, opacity);
    layer.restore();
  }
}

function drawDarkAngel(target, body, surface, subject, anchors, edge, elapsed, opacity, geometry) {
  const { width: w, height: h } = target.canvas;
  paintBehindBodyHalf(target, subject, layer => drawDarkWings(layer, anchors, elapsed, opacity, geometry), edge.canvas, surface);
  const L = bodyCropLayer(surface, 'lookPerson', body, edge);
  const layer = L.ctx;
  layer.save();
  // A dark figure: drained of colour, pushed into deep violet shadow, a trace of the original detail left.
  layer.globalCompositeOperation = 'saturation';
  layer.fillStyle = '#808080';
  layer.fillRect(0, 0, L.w, L.h);
  layer.globalCompositeOperation = 'multiply';
  layer.fillStyle = '#4d4562';
  layer.fillRect(0, 0, L.w, L.h);
  layer.globalCompositeOperation = 'destination-in';
  L.mask(layer);
  layer.globalCompositeOperation = 'source-atop';
  const fade = layer.createLinearGradient(0, L.local.y, 0, L.local.y + L.local.h);
  fade.addColorStop(0, 'rgba(4,3,9,.5)');
  fade.addColorStop(1, 'rgba(2,2,6,.74)');
  layer.fillStyle = fade;
  layer.fillRect(0, 0, L.w, L.h);
  layer.restore();
  target.globalAlpha = opacity;
  L.place(target);
}

// ------------------------------------------------------------------ Smoke Body

function drawSmokeBody(target, body, surface, edge, elapsed, opacity, geometry) {
  const { width: w, height: h } = target.canvas;
  const k = .25;
  const qw = Math.max(2, Math.round(w * k));
  const qh = Math.max(2, Math.round(h * k));
  const unit = Math.min(w, h);
  const range = geometry.range;
  const source = surface('lookSmokeMask', qw, qh);
  source.clearRect(0, 0, qw, qh);
  source.save();
  source.scale(k, k);
  drawBodyMaskImage(source, body, edge.canvas);
  source.restore();
  // The plume: the silhouette dragged upwards and outwards with falling strength, softened.
  const plume = surface('lookSmokePlume', qw, qh);
  plume.clearRect(0, 0, qw, qh);
  plume.filter = 'blur(' + Math.max(1, unit * .035 * k * range) + 'px)';
  for (let i = 0; i < 9; i++) {
    const rise = i / 8;
    plume.globalAlpha = (1 - rise * .7) * .95;
    plume.drawImage(source.canvas, Math.sin(elapsed * .6 + i) * unit * .012 * k * range, -rise * unit * .3 * k * range,
      qw * (1 + rise * .06), qh);
  }
  plume.filter = 'none';
  const cloud = surface('lookSmokeCloud', qw, qh);
  cloud.setTransform(1, 0, 0, 1, 0, 0);
  cloud.globalCompositeOperation = 'source-over';
  cloud.clearRect(0, 0, qw, qh);
  cloud.imageSmoothingQuality = 'high';
  const layers = [[1, .8, .1, .012, 1], [2, 1.1, .15, -.016, 1], [1, 1.6, .2, .02, .9]];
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
  // Wisps only where the plume is; a moody grey-violet; mostly kept off the face and body so the person stays visible.
  cloud.globalCompositeOperation = 'destination-in';
  cloud.globalAlpha = 1;
  cloud.drawImage(plume.canvas, 0, 0);
  cloud.drawImage(plume.canvas, 0, 0);
  cloud.globalCompositeOperation = 'source-atop';
  cloud.fillStyle = 'rgba(46,40,66,.62)';
  cloud.fillRect(0, 0, qw, qh);
  cloud.globalCompositeOperation = 'destination-out';
  cloud.globalAlpha = .8;
  cloud.drawImage(source.canvas, 0, 0);
  cloud.globalAlpha = 1;
  target.save();
  target.imageSmoothingEnabled = true;
  target.imageSmoothingQuality = 'high';
  target.globalAlpha = opacity;
  target.drawImage(cloud.canvas, 0, 0, w, h);
  target.drawImage(cloud.canvas, 0, 0, w, h);
  target.restore();
}

// ------------------------------------------------------------------ Statue / Stone

function drawStatue(target, body, surface, edge, elapsed, opacity, geometry, anchors) {
  const L = bodyCropLayer(surface, 'lookStone', body, edge);
  const layer = L.ctx;
  const { w, h, local: bounds } = L;
  const unit = Math.min(w, h);
  layer.save();
  // Marble-grey material with its own detail left in the shading.
  layer.globalCompositeOperation = 'saturation';
  layer.fillStyle = '#808080';
  layer.fillRect(0, 0, w, h);
  layer.globalCompositeOperation = 'multiply';
  layer.globalAlpha = .55;
  layer.drawImage(layer.canvas, 0, 0);
  layer.globalAlpha = .3;
  layer.fillStyle = '#ece6da';
  layer.fillRect(0, 0, w, h);
  layer.globalAlpha = 1;
  layer.globalCompositeOperation = 'screen';
  layer.fillStyle = 'rgb(112,110,104)';
  layer.fillRect(0, 0, w, h);
  // Baked stone grain, tied to the figure's size.
  const grain = layer.createPattern(stoneTexture(), 'repeat');
  grain.setTransform(new DOMMatrix().translate(bounds.x, bounds.y).scale(Math.max(.6, bounds.h / 420)));
  layer.globalCompositeOperation = 'overlay';
  layer.fillStyle = grain;
  layer.fillRect(0, 0, w, h);
  layer.globalCompositeOperation = 'hard-light';
  layer.globalAlpha = .4;
  layer.fillRect(0, 0, w, h);
  layer.globalAlpha = 1;
  // Directional light that drifts slowly: lit upper left, dark lower right.
  const sweep = Math.sin(elapsed * .35) * .22;
  const cx = bounds.x + bounds.w * (.5 - sweep);
  const light = layer.createLinearGradient(cx - bounds.w * .55, bounds.y, cx + bounds.w * .55, bounds.y + bounds.h);
  light.addColorStop(0, 'rgba(255,250,240,.7)');
  light.addColorStop(.5, 'rgba(128,128,128,0)');
  light.addColorStop(1, 'rgba(0,0,0,.65)');
  layer.globalCompositeOperation = 'soft-light';
  layer.fillStyle = light;
  layer.fillRect(0, 0, w, h);
  layer.globalCompositeOperation = 'multiply';
  layer.globalAlpha = .5;
  const shade = layer.createLinearGradient(cx, bounds.y, cx + bounds.w * .6, bounds.y + bounds.h);
  shade.addColorStop(0, 'rgba(255,255,255,1)');
  shade.addColorStop(1, 'rgba(78,74,84,1)');
  layer.fillStyle = shade;
  layer.fillRect(0, 0, w, h);
  // Cracks, kept off the face.
  layer.globalCompositeOperation = 'source-over';
  layer.globalAlpha = 1;
  layer.beginPath();
  layer.rect(0, 0, w, h);
  if (anchors.head ?? anchors.nose) {
    const [hx, hy] = anchors.head ?? anchors.nose;
    layer.arc((hx - L.rect.x) * L.s, (hy - L.rect.y) * L.s, anchors.size * L.s * .3, 0, Math.PI * 2);
  }
  layer.clip('evenodd');
  const cracks = stoneCracks();
  layer.drawImage(cracks, bounds.x, bounds.y, bounds.w, bounds.h);
  layer.restore();
  // Chiselled edges: a lit rim on the upper left, a shadow rim on the lower right.
  const rim = surface('lookStoneRim', w, h);
  const reach = Math.max(1.2, unit * .0045 * geometry.size) / L.s;
  const rimPass = (sign, color, composite, alpha) => {
    rim.setTransform(1, 0, 0, 1, 0, 0);
    rim.globalCompositeOperation = 'source-over';
    rim.clearRect(0, 0, w, h);
    L.mask(rim);
    rim.globalCompositeOperation = 'destination-out';
    L.mask(rim, sign * reach, sign * reach);
    rim.globalCompositeOperation = 'source-in';
    rim.fillStyle = color;
    rim.fillRect(0, 0, w, h);
    layer.save();
    layer.globalCompositeOperation = composite;
    layer.globalAlpha = alpha;
    layer.drawImage(rim.canvas, 0, 0);
    layer.restore();
  };
  rimPass(1, '#fff', 'screen', .85);
  rimPass(-1, '#1a1820', 'multiply', .9);
  layer.save();
  layer.globalCompositeOperation = 'destination-in';
  L.mask(layer);
  layer.restore();
  target.globalAlpha = opacity;
  L.place(target);
}

// ------------------------------------------------------------------ Shatter Body

function drawShatterBody(target, body, surface, edge, elapsed, opacity, geometry) {
  const { width: w, height: h } = target.canvas;
  const unit = Math.min(w, h);
  const L = bodyCropLayer(surface, 'lookPerson', body, edge);
  const person = L.ctx;
  const bounds = bodyBoundsPx(body, edge);
  const phase = (elapsed / 4.6) % 1;
  const apart = Math.sin(Math.PI * (phase < 0 ? phase + 1 : phase)) ** 1.25 * Math.min(1, opacity);
  const centre = [bounds.x + bounds.w * .5, bounds.y + bounds.h * .42];
  // Where the body was: a dark void the shards drift away from (also hides the whole figure beneath them).
  const hole = surface('lookVoid');
  hole.clearRect(0, 0, w, h);
  drawBodyMaskImage(hole, body, edge.canvas);
  hole.globalCompositeOperation = 'source-in';
  const depth = hole.createLinearGradient(0, bounds.y, 0, bounds.y + bounds.h);
  depth.addColorStop(0, '#0b0a14');
  depth.addColorStop(1, '#020208');
  hole.fillStyle = depth;
  hole.fillRect(0, 0, w, h);
  hole.globalCompositeOperation = 'source-over';
  target.globalAlpha = opacity;
  target.drawImage(hole.canvas, 0, 0);
  const lineWidth = Math.max(1, unit * .0026);
  for (const shard of shardCells()) {
    const px = shard.polygon.map(([u, v]) => [bounds.x + u * bounds.w, bounds.y + v * bounds.h]);
    const cx = bounds.x + shard.cx * bounds.w;
    const cy = bounds.y + shard.cy * bounds.h;
    let ax = cx - centre[0];
    let ay = cy - centre[1];
    const length = Math.hypot(ax, ay) || 1;
    ax /= length;
    ay /= length;
    const turn = shard.jitter;
    const dx = ax * Math.cos(turn) - ay * Math.sin(turn);
    const dy = ax * Math.sin(turn) + ay * Math.cos(turn);
    const move = apart * unit * .075 * shard.power * geometry.range * (.5 + length / Math.max(bounds.w, bounds.h));
    const minX = Math.min(...px.map(p => p[0]));
    const minY = Math.min(...px.map(p => p[1]));
    const maxX = Math.max(...px.map(p => p[0]));
    const maxY = Math.max(...px.map(p => p[1]));
    target.save();
    target.globalAlpha = opacity;
    target.translate(cx + dx * move, cy + dy * move + apart * unit * .012 * shard.power);
    target.rotate(shard.spin * apart * geometry.range);
    target.translate(-cx, -cy);
    target.beginPath();
    px.forEach(([x, y], i) => target[i ? 'lineTo' : 'moveTo'](x, y));
    target.closePath();
    target.save();
    target.clip();
    target.drawImage(person.canvas, (minX - L.rect.x) * L.s, (minY - L.rect.y) * L.s, (maxX - minX) * L.s, (maxY - minY) * L.s,
      minX, minY, maxX - minX, maxY - minY);
    // Glass: a diagonal sheen that differs per shard, brightening as it turns, and a faint blue tint.
    const dir = shard.tilt + apart * shard.spin * 2;
    const gx = Math.cos(dir) * (maxX - minX) * .6;
    const gy = Math.sin(dir) * (maxY - minY) * .6;
    const sheen = target.createLinearGradient(cx - gx, cy - gy, cx + gx, cy + gy);
    sheen.addColorStop(0, 'rgba(255,255,255,' + (.06 + apart * .26) + ')');
    sheen.addColorStop(.5, 'rgba(210,235,255,0)');
    sheen.addColorStop(1, 'rgba(180,215,255,' + (.04 + apart * .14) + ')');
    target.fillStyle = sheen;
    target.fillRect(minX, minY, maxX - minX, maxY - minY);
    target.restore();
    target.lineJoin = 'round';
    target.strokeStyle = 'rgba(0,0,10,.6)';
    target.lineWidth = lineWidth * 2;
    target.stroke();
    target.strokeStyle = 'rgba(235,246,255,' + (.42 + apart * .45) + ')';
    target.lineWidth = lineWidth;
    target.stroke();
    target.restore();
  }
}

// ------------------------------------------------------------------ Entry point for the Moody looks

function drawMoodyLook(target, effect, elapsed, opacity, surface, subject, anchors, geometry) {
  const body = subject.bodySource;
  const edge = refinedBodyMask(body);
  if (!edge) return;
  if (effect === 'Dark Angel') drawDarkAngel(target, body, surface, subject, anchors, edge, elapsed, opacity, geometry);
  else if (effect === 'Smoke Body') drawSmokeBody(target, body, surface, edge, elapsed, opacity, geometry);
  else if (effect === 'Statue/Stone') drawStatue(target, body, surface, edge, elapsed, opacity, geometry, anchors);
  else drawShatterBody(target, body, surface, edge, elapsed, opacity, geometry);
}

// ------------------------------------------------------------------ Subject looks: Body Effects glow, Magic Brush

function subjectLookBody(subject) {
  const body = subject.bodySource ?? { ...subject, media: null };
  const edge = subject.bodySource ? refinedBodyMask(subject.bodySource) : null;
  return { body, edge: edge ?? { canvas: subject.mask, box: [0, 0, 1, 1], paths: () => subjectContours(subject.mask, true), rgb: null } };
}

function drawBodyGlow(target, elapsed, strength, surface, subject, options) {
  const { body, edge } = subjectLookBody(subject);
  const { width: w, height: h } = target.canvas;
  const { range } = subject.geometry ?? bodyEffectDefaults;
  const k = .25;
  const qw = Math.max(2, Math.round(w * k));
  const qh = Math.max(2, Math.round(h * k));
  const unit = Math.min(w, h);
  const size = presetRatio(options, 'glow') * range * (1 + .03 * Math.sin(elapsed * 1.6));
  const hue = presetValue(options, 'glowHue');
  const source = surface('lookGlowMask', qw, qh);
  source.clearRect(0, 0, qw, qh);
  source.save();
  source.scale(k, k);
  drawBodyMaskImage(source, body, edge.canvas);
  source.restore();
  const halo = surface('lookGlow', qw, qh);
  halo.clearRect(0, 0, qw, qh);
  for (const [blur, alpha] of [[.07, .7], [.03, .9], [.01, 1]]) {
    halo.filter = 'blur(' + Math.max(.6, unit * blur * size * k) + 'px)';
    halo.globalAlpha = alpha;
    halo.drawImage(source.canvas, 0, 0);
  }
  halo.filter = 'none';
  halo.globalAlpha = 1;
  halo.globalCompositeOperation = 'source-in';
  halo.fillStyle = 'hsl(' + hue + ' 100% 62%)';
  halo.fillRect(0, 0, qw, qh);
  halo.globalCompositeOperation = 'destination-out';
  halo.globalAlpha = .82;
  halo.drawImage(source.canvas, 0, 0);
  halo.globalCompositeOperation = 'source-over';
  halo.globalAlpha = 1;
  target.save();
  target.imageSmoothingEnabled = true;
  target.imageSmoothingQuality = 'high';
  target.globalCompositeOperation = 'screen';
  target.globalAlpha = strength * (body.pose?.opacity ?? 1);
  target.drawImage(halo.canvas, 0, 0, w, h);
  target.drawImage(halo.canvas, 0, 0, w, h);
  target.restore();
}

function drawMagicBrush(target, elapsed, strength, surface, subject) {
  const { body, edge } = subjectLookBody(subject);
  const { width: w, height: h } = target.canvas;
  const { size } = subject.geometry ?? bodyEffectDefaults;
  const half = .5;
  const hw = Math.max(2, Math.round(w * half));
  const hh = Math.max(2, Math.round(h * half));
  const bounds = bodyBoundsPx(body, edge);
  const layer = surface('lookBrush', hw, hh);
  layer.setTransform(1, 0, 0, 1, 0, 0);
  layer.globalCompositeOperation = 'source-over';
  layer.clearRect(0, 0, hw, hh);
  layer.scale(half, half);
  layer.lineCap = 'round';
  const rgb = edge.rgb;
  const luma = (u, v) => {
    const x = Math.max(0, Math.min(edge.w - 1, Math.round(u * edge.w)));
    const y = Math.max(0, Math.min(edge.h - 1, Math.round(v * edge.h)));
    const i = (y * edge.w + x) * 4;
    return rgb[i] * .299 + rgb[i + 1] * .587 + rgb[i + 2] * .114;
  };
  const pixel = (u, v) => {
    const x = Math.max(0, Math.min(edge.w - 1, Math.round(u * edge.w)));
    const y = Math.max(0, Math.min(edge.h - 1, Math.round(v * edge.h)));
    const i = (y * edge.w + x) * 4;
    return [rgb[i], rgb[i + 1], rgb[i + 2]];
  };
  const unit = Math.max(8, Math.min(bounds.w, bounds.h));
  const spacing = unit / 30 * size;
  const cols = Math.ceil(bounds.w / spacing);
  const rows = Math.ceil(bounds.h / spacing);
  const [u0, v0, u1, v1] = edge.box;
  const palette = (t, shift) => 'hsl(' + (((t * 360 + shift) % 360) + 360) % 360 + ' 85% 58%)';
  const mix = (c, hueColor, amount) => {
    const parse = hueColor.match(/\d+(\.\d+)?/g).map(Number);
    return [c, parse];
  };
  void mix;
  const strokes = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const k = r * cols + c;
      const fx = (c + .5 + (lookHash(k * 3 + 1) - .5) * .9) / cols;
      const fy = (r + .5 + (lookHash(k * 3 + 2) - .5) * .9) / rows;
      const u = u0 + fx * (u1 - u0);
      const v = v0 + fy * (v1 - v0);
      if (!rgb) continue;
      const inside = edge.q ? edge.q[Math.max(0, Math.min(edge.h - 1, Math.round(v * edge.h))) * edge.w + Math.max(0, Math.min(edge.w - 1, Math.round(u * edge.w)))] : 1;
      if (inside < .45) continue;
      // Stroke direction follows the picture's contours (perpendicular to the local gradient).
      const e = 2.5 / edge.w;
      let gx = 0;
      let gy = 0;
      for (const [ox, oy] of [[0, 0], [1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]]) {
        gx += luma(u + e * (1 + ox) + ox * e, v + oy * e) - luma(u - e * (1 - ox) + ox * e, v + oy * e);
        gy += luma(u + ox * e, v + e * (1 + oy) + oy * e) - luma(u + ox * e, v - e * (1 - oy) + oy * e);
      }
      const magnitude = Math.hypot(gx, gy) / 5;
      const flow = Math.sin(fx * 5 + fy * 3 + elapsed * .22) * .9 + lookHash(k) * .4;
      const edgeWeight = Math.min(1, magnitude / 38);
      const angle = edgeWeight > .12 ? Math.atan2(gy, gx) + Math.PI / 2 : flow;
      strokes.push({ k, u, v, angle, magnitude: edgeWeight });
    }
  }
  const px = (u, v) => projectBodyPoint(body, u, v);
  for (const { k, u, v, angle, magnitude } of strokes) {
    const [x, y] = px(u, v);
    const length = spacing * (2.7 - 1.6 * magnitude) * (.85 + lookHash(k * 5 + 4) * .4);
    const width = spacing * (1.05 - .35 * magnitude);
    const [r, g, b] = pixel(u, v);
    const grey = (r + g + b) / 3;
    const boost = 1.55;
        const base = [r, g, b].map(value => Math.max(0, Math.min(255, grey + (value - grey) * boost)));
    const sway = Math.sin(elapsed * 1.3 + k * .7) * length * .1;
    const cos = Math.cos(angle + (body.pose?.angle ?? 0));
    const sin = Math.sin(angle + (body.pose?.angle ?? 0));
    const bend = (lookHash(k * 7 + 2) - .5) * length * .35;
    const ax = x - cos * length / 2 + cos * sway;
    const ay = y - sin * length / 2 + sin * sway;
    const bx = x + cos * length / 2 + cos * sway;
    const by = y + sin * length / 2 + sin * sway;
    const path = () => {
      layer.beginPath();
      layer.moveTo(ax, ay);
      layer.quadraticCurveTo(x - sin * bend, y + cos * bend, bx, by);
    };
    layer.globalAlpha = .8;
    layer.strokeStyle = 'rgb(' + base.map(Math.round).join() + ')';
    layer.globalAlpha = .84;
    layer.lineWidth = width;
    path();
    layer.stroke();
    // One light bristle streak along the stroke.
    layer.globalAlpha = .4;
    layer.lineWidth = width * .22;
    layer.strokeStyle = 'rgba(255,255,255,.7)';
    layer.save();
    layer.translate(-sin * width * .22, cos * width * .22);
    path();
    layer.stroke();
    layer.restore();
  }
  layer.globalAlpha = 1;
  // Keep the painting on the person, then lay a ribbon of colour strokes along the edge itself.
  layer.globalCompositeOperation = 'destination-in';
  drawBodyMaskImage(layer, body, edge.canvas);
  layer.globalCompositeOperation = 'source-over';
  const contours = projectedBodyContours(body, subject, edge, 0, 0);
  const step = Math.max(6, spacing * 1.8);
  for (const { points, normals, length } of contours) {
    const count = Math.max(3, Math.round(length / step));
    for (let s = 0; s < count; s++) {
      const index = Math.floor(s / count * points.length);
      const span = Math.max(2, Math.round(points.length / count * 1.15));
      const a = points[index];
      const b = points[(index + span) % points.length];
      const m = points[(index + (span >> 1)) % points.length];
      const [nx, ny] = normals[(index + (span >> 1)) % points.length];
      const lift = Math.sin(elapsed * 1.6 + s * .9) * spacing * .12 + spacing * .12;
      layer.strokeStyle = palette(s / count + elapsed * .04, 0);
      layer.globalAlpha = .88;
      layer.lineWidth = spacing * .78;
      layer.beginPath();
      layer.moveTo(a[0] + nx * lift, a[1] + ny * lift);
      layer.quadraticCurveTo(m[0] + nx * (lift + spacing * .25), m[1] + ny * (lift + spacing * .25), b[0] + nx * lift, b[1] + ny * lift);
      layer.stroke();
      layer.globalAlpha = .38;
      layer.strokeStyle = 'rgba(255,255,255,.8)';
      layer.lineWidth = spacing * .18;
      layer.beginPath();
      layer.moveTo(a[0] + nx * (lift + spacing * .2), a[1] + ny * (lift + spacing * .2));
      layer.quadraticCurveTo(m[0] + nx * (lift + spacing * .45), m[1] + ny * (lift + spacing * .45), b[0] + nx * (lift + spacing * .2), b[1] + ny * (lift + spacing * .2));
      layer.stroke();
    }
  }
  layer.setTransform(1, 0, 0, 1, 0, 0);
  target.save();
  target.imageSmoothingEnabled = true;
  target.imageSmoothingQuality = 'high';
  target.globalAlpha = strength * (body.pose?.opacity ?? 1);
  target.drawImage(layer.canvas, 0, 0, w, h);
  target.restore();
}

function drawSubjectLook(target, effect, elapsed, strength, surface, subject, options) {
  if (effect === 'Body Effects') drawBodyGlow(target, elapsed, strength, surface, subject, options);
  else drawMagicBrush(target, elapsed, strength, surface, subject);
}

// ------------------------------------------------------------------ Inspector: style choice and per-effect preset settings

const bodyStyleChoices = { 'Body Outline': outlineStyles, 'Body Trail': trailStyleNames };
const bodyPresetFields = {
  'Shadow Silhouette': ['rimHue', 'rimWidth', 'rimPulse', 'dim'],
  'Body Outline': ['outlineHue'],
  'Body Effects': ['glowHue', 'glow']
};

function bodyStyleField(clip) {
  const choices = bodyStyleChoices[clip.effect];
  if (!choices) return null;
  const row = document.createElement('label');
  row.className = 'field visual-choice';
  row.textContent = 'Style';
  const select = document.createElement('select');
  for (const name of choices) select.add(new Option(name));
  const current = presetOptions(clip, 'effect', clip.effect).style;
  select.value = choices.includes(current) ? current : choices[0];
  select.onchange = () => {
    remember();
    writePresetOptions(clip, 'effect', clip.effect, { ...presetOptions(clip, 'effect', clip.effect), style: select.value });
    if (!playback && !layerOnScreen(clip, previewFramePosition())) seek(clip.at);
    refresh();
  };
  row.append(select);
  return row;
}
