'use strict';

// Clip animations (video / image clips): In, Out and Combo drawing. Shared by renderFrame (preview + export) and the
// animation panel tiles. Everything here is a pure function of the progress it is given (no Math.random / Date.now),
// so preview, scrubbing and export match.
//
// Conventions. clipAnimationAt() returns `progress` (0 start state -> 1 at rest for an In; 1 at rest -> 0 gone for an
// Out), `alpha` (smoothstep of progress, used by fades) and `settle` (the motion curve: an In decelerates into rest
// with (1-p)^3 so it is visually at rest by p = .95, an Out accelerates out of rest with (1-p)^2). `travel` = 1 - settle
// is the "how far from rest" amount every motion preset uses. A Combo is a repeating cycle: drawComboAnimation()
// gets the cycle phase 0..1 and every combo is the identity at phase 0 and periodic, so it loops without a jump.

const TAU = Math.PI * 2;
const fades = { Black: '#000', White: '#fff' };
const pixelateBuffer = document.createElement('canvas').getContext('2d');
const animationLayers = new WeakMap();
const scratchLayers = new WeakMap();
const dissolveNoises = new Map();
const defaultComboCycle = 2;

const caSmooth = t => (t = clamp(t, 0, 1)) * t * (3 - 2 * t);
const caSmoother = t => (t = clamp(t, 0, 1)) * t * t * (t * (t * 6 - 15) + 10);
// Seeded hash (no Math.random): the same input always gives the same 0..1 value.
function caHash(n) {
  n = Math.imul((n | 0) ^ (n >>> 15), 0x2c1b3c6d);
  n = Math.imul(n ^ (n >>> 12), 0x297a2d39);
  return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
}

// A cleared scratch canvas the size of `like` (times `scale`), reused per source canvas and name.
function scratchLayer(like, name, scale = 1) {
  let named = scratchLayers.get(like);
  if (!named) scratchLayers.set(like, named = {});
  const width = Math.max(1, Math.ceil(like.width * scale));
  const height = Math.max(1, Math.ceil(like.height * scale));
  let layer = named[name];
  if (!layer) layer = named[name] = document.createElement('canvas').getContext('2d');
  if (layer.canvas.width !== width || layer.canvas.height !== height) {
    layer.canvas.width = width;
    layer.canvas.height = height;
  } else {
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.globalAlpha = 1;
    layer.globalCompositeOperation = 'source-over';
    layer.clearRect(0, 0, width, height);
  }
  return layer;
}

function animatedLayer(frame) {
  let layer = animationLayers.get(frame);
  if (!layer) {
    layer = document.createElement('canvas').getContext('2d');
    animationLayers.set(frame, layer);
  }
  if (layer.canvas.width !== frame.width || layer.canvas.height !== frame.height) {
    layer.canvas.width = frame.width;
    layer.canvas.height = frame.height;
  }
  layer.clearRect(0, 0, frame.width, frame.height);
  return layer;
}

function scratchSized(like, name, width, height) {
  let named = scratchLayers.get(like);
  if (!named) scratchLayers.set(like, named = {});
  let layer = named[name];
  if (!layer) layer = named[name] = document.createElement('canvas').getContext('2d');
  if (layer.canvas.width !== width || layer.canvas.height !== height) {
    layer.canvas.width = width;
    layer.canvas.height = height;
  } else {
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.globalAlpha = 1;
    layer.globalCompositeOperation = 'source-over';
    layer.clearRect(0, 0, width, height);
  }
  return layer;
}

function animationType(clip, edge) {
  return clip[edge] ?? clip[edge === 'entrance' ? 'fadeIn' : 'fadeOut'] ?? '';
}

function animationDuration(clip, edge) {
  return clip[edge + 'Duration'] ?? (clip[edge] === undefined ? clip.fadeDuration : undefined) ?? defaultFadeDuration;
}

function animationLengths(clip) {
  const total = length(clip);
  const entrance = animationType(clip, 'entrance') ? Math.min(total, animationDuration(clip, 'entrance')) : 0;
  const exit = animationType(clip, 'exit') ? Math.min(total, animationDuration(clip, 'exit')) : 0;
  const ratio = entrance + exit > total ? total / (entrance + exit) : 1;
  return { entrance: entrance * ratio, exit: exit * ratio };
}

function clipAnimationAt(clip, elapsed) {
  const durations = animationLengths(clip);
  const remaining = length(clip) - elapsed;
  const edge = elapsed < durations.entrance ? 'entrance' : remaining < durations.exit ? 'exit' : null;
  if (!edge) return null;
  const type = animationType(clip, edge);
  const slot = clip.track === 'title' ? (edge === 'entrance' ? 'textIn' : 'textOut') : edge;
  const options = presetOptions(clip, slot, type);
  const span = durations[edge];
  const raw = clamp((edge === 'entrance' ? elapsed : remaining) / span, 0, 1);
  const progress = presetProgress(raw, options, edge === 'exit');
  const alpha = presetMotionAlpha(progress, options);
  const customEasing = Boolean(keyframeEasings[options?.easing]);
  const settle = customEasing ? progress : edge === 'exit' ? 1 - (1 - progress) ** 2 : 1 - (1 - progress) ** 3;
  const direction = clip[edge + 'Direction'] ?? (edge === 'entrance' ? 'Left' : 'Right');
  return { type, edge, alpha, settle, travel: 1 - settle, progress, span, seconds: progress * span,
    time: (edge === 'exit' ? 1 - raw : raw) * span, direction, options };
}

// Fades out the last fifth of an Out whose motion does not end on an empty frame.
function exitTail(target, { edge, progress }, share = .2) {
  if (edge === 'exit') target.globalAlpha *= clamp(progress / share, 0, 1);
}

function applyZoomAnimation(target, a) {
  const { type, edge, progress: t, settle: s, travel: m, options } = a;
  const { width, height } = target.canvas;
  const leaving = edge === 'exit';
  let x = 1;
  let y = 1;
  const magnify = leaving ? type === 'Zoom In' : type === 'Zoom Out';
  if (type === 'Zoom In' || type === 'Zoom Out') {
    x = y = magnify ? 1 + .75 * m : .45 + .55 * s;
  } else if (type === 'Mini Zoom') {
    x = y = .87 + .13 * s;
    target.globalAlpha *= 1 - presetRatio(options, 'fade') * m;
  } else if (type === 'Bounce In' || type === 'Bounce Out') {
    const bounce = 1 - Math.abs(Math.cos(t * Math.PI * 2.7)) * (1 - t) ** 2;
    x = y = type === 'Bounce Out' ? bounce : .18 + .82 * bounce;
  } else if (type === 'Elastic In') {
    x = y = 1 - (1 - t) ** 3 * Math.cos(t * Math.PI * 3.4);
  } else if (type === 'Elastic Out') {
    // Leaves at rest, wobbles a little larger, then snaps down to nothing.
    const e = 1 - t;
    x = y = Math.max(0, (1 - e * e) * (1 + .5 * e * (1 - e) * Math.sin(e * Math.PI * 3)));
  } else if (type === 'Pop In' || type === 'Pop Out') {
    const back = t - 1;
    x = y = 1 + 2.3 * back ** 3 + 1.3 * back ** 2;
  } else if (type === 'Expand') {
    x = Math.min(1, .08 + 1.2 * s);
    y = .08 + .92 * s ** 1.55;
  } else if (type === 'Shrink') {
    x = y = s ** .68;
  } else if (type === 'Collapse') {
    // Squashes to a line, then the line closes.
    y = 1 - .994 * caSmooth(m / .62);
    x = 1 - caSmooth((m - .5) / .5);
  }
  const zoom = presetRatio(options, 'zoom');
  if (zoom !== 1) {
    x = Math.max(0, 1 + (x - 1) * zoom);
    y = Math.max(0, 1 + (y - 1) * zoom);
  }
  exitTail(target, a);
  target.translate(width / 2, height / 2);
  target.scale(Math.max(x, 0), Math.max(y, 0));
  target.translate(-width / 2, -height / 2);
}

function clipDirectionalReveal(target, x, y, visible) {
  const { width: w, height: h } = target.canvas;
  const v = Math.max(0, visible);
  target.beginPath();
  if (x) target.rect(x < 0 ? 0 : w * (1 - v), 0, w * v, h);
  else target.rect(0, y < 0 ? 0 : h * (1 - v), w, h * v);
  target.clip();
}

function applySlideAnimation(target, a) {
  const { type, edge, progress, settle: s, travel: m, options } = a;
  const { width, height } = target.canvas;
  const leaving = edge === 'exit';
  const remaining = 1 - progress;
  const distance = presetRatio(options, 'travel');
  if (type === 'Drop Out') {
    target.translate(width / 2, height / 2 + height * 1.15 * remaining ** 2 * distance);
    target.rotate(.19 * remaining ** 2);
    target.translate(-width / 2, -height / 2);
    return;
  }
  if (type === 'Fly Out') {
    target.translate(width * (.5 + m * .86 * distance), height * (.5 - m * .93 * distance));
    target.rotate(-.24 * m);
    target.scale(1 - .26 * m, 1 - .26 * m);
    target.translate(-width / 2, -height / 2);
    return;
  }
  const words = type.split(' ');
  const direction = words[words.length - 1];
  const family = words[0];
  const [x, y] = motionDirections[direction];
  if (family === 'Wipe') {
    // Static content, hard edge. A touch of overshoot so no 1 px sliver is left at the end.
    clipDirectionalReveal(target, x, y, s * 1.01 - .004);
    return;
  }
  if (family === 'Slide') {
    const travel = leaving ? m : -m;
    target.translate(x * width * travel * distance, y * height * travel * distance);
    return;
  }
  // Push: one even glide with a little stretch along the motion; overshoots the edge by 2% so no strip stays on screen.
  const q = (1 - caSmoother(progress * 1.12)) * 1.02;
  const offset = (leaving ? 1 : -1) * q;
  const stretch = .1 * Math.sin(progress * Math.PI);
  target.translate(width * (.5 + x * offset * distance), height * (.5 + y * offset * distance));
  target.scale(1 + Math.abs(x) * stretch, 1 + Math.abs(y) * stretch);
  target.translate(-width / 2, -height / 2);
}

function applyRotationEntrance(target, { type, progress, settle: s, travel: m, options }) {
  const { width: w, height: h } = target.canvas;
  const hinged = type === 'Swing In' || type === 'Pendulum Swing';
  const pivotY = hinged ? h * .11 : h / 2;
  let angle;
  let scale = 1;
  let rise = 0;
  if (type === 'Rotate') {
    angle = -m * Math.PI / 2;
  } else if (type === 'Spin In') {
    angle = -m * Math.PI * 2;
    scale = .18 + .82 * s;
  } else if (type === 'Spin Up') {
    angle = m * Math.PI * 1.5;
    scale = .7 + .3 * s;
    rise = h * .85 * m;
  } else {
    const swings = type === 'Swing In' ? 1.4 : 3.6;
    angle = -Math.cos(progress * Math.PI * swings) * (1 - progress) ** 2 * (type === 'Swing In' ? .92 : .66);
  }
  target.translate(w / 2, pivotY + rise);
  target.rotate(angle * presetRatio(options, 'turn'));
  target.scale(scale, scale);
  target.translate(-w / 2, -pivotY);
}

function applyRotationExit(target, a) {
  const { type, settle: s, travel: m, options } = a;
  const { width: w, height: h } = target.canvas;
  let angle = 0;
  let scale = 1;
  let drop = 0;
  let pivot = h / 2;
  target.globalAlpha *= clamp(a.progress * 7, 0, 1);
  switch (type) {
    case 'Rotate Out':
      angle = m * Math.PI / 2;
      scale = 1 - .35 * m;
      break;
    case 'Spin Out':
      angle = m * Math.PI * 2;
      scale = s;
      break;
    case 'Spin Down':
      angle = m * Math.PI * 1.5;
      drop = h * m;
      scale = 1 - .45 * m;
      break;
    case 'Fall Down':
      drop = h * 1.15 * m ** 2;
      angle = .28 * m;
      break;
    case 'Swing Out':
      pivot = h * .08;
      angle = -m * Math.PI * .68;
      break;
    case 'Pendulum Swing':
      pivot = h * .08;
      angle = Math.sin(m * Math.PI * 3) * m * 1.15;
      scale = 1 - .7 * m;
      break;
  }
  target.translate(w / 2, pivot + drop);
  target.rotate(angle * presetRatio(options, 'turn'));
  target.scale(scale, scale);
  target.translate(-w / 2, -pivot);
}

function applyClipAnimation(target, animation) {
  if (animation.type === 'Lens Open' || animation.type === 'Lens Close') {
    clipLensIris(target, animation.alpha, presetValue(animation.options, 'blades'));
    return;
  }
  if ((animation.edge === 'exit' ? zoomExitAnimations : zoomAnimations).includes(animation.type)) {
    applyZoomAnimation(target, animation);
    return;
  }
  if ((animation.edge === 'exit' ? slideExitAnimations : slideAnimations).includes(animation.type)) {
    applySlideAnimation(target, animation);
    return;
  }
  if ((animation.edge === 'exit' ? rotationExitAnimations : rotationAnimations).includes(animation.type)) {
    if (animation.edge === 'exit') applyRotationExit(target, animation);
    else applyRotationEntrance(target, animation);
    return;
  }
  const { width, height } = target.canvas;
  const amount = 1 - animation.alpha;
  if (animation.type !== 'Focus' && animation.type !== 'Dissolve') target.globalAlpha *= animation.alpha;
  if (animation.type === 'Slide + Fade') {
    const [x, y] = motionDirections[animation.direction];
    const distance = animation.travel * presetRatio(animation.options, 'travel');
    target.translate(x * width * .32 * distance, y * height * .32 * distance);
  } else if (animation.type === 'Blur' || animation.type === 'Focus') {
    const focus = animation.type === 'Focus';
    const radius = Math.min(width, height) * amount * (focus ? .032 : .056) * presetRatio(animation.options, 'radius');
    target.filter = 'blur(' + radius + 'px)';
    if (focus) {
      const bump = amount * .07;
      target.translate(-width * bump / 2, -height * bump / 2);
      target.scale(1 + bump, 1 + bump);
      exitTail(target, animation);
    }
  }
}


function clipLensIris(target, alpha, blades) {
  const { width, height } = target.canvas;
  const radius = Math.hypot(width, height) * alpha / (2 * Math.cos(Math.PI / blades));
  target.beginPath();
  for (let blade = 0; blade < blades; blade++) {
    const angle = (blade / blades + (1 - alpha) * .14) * Math.PI * 2;
    const x = width / 2 + Math.cos(angle) * radius;
    const y = height / 2 + Math.sin(angle) * radius;
    if (blade === 0) target.moveTo(x, y);
    else target.lineTo(x, y);
  }
  target.closePath();
  target.clip();
}

function drawPageTurn(target, image, alpha) {
  const { width: w, height: h } = image;
  const angle = (1 - alpha) * Math.PI / 2;
  const depth = Math.sin(angle);
  const projection = u => {
    const depthScale = 1 / (1 + .7 * u * depth);
    return { x: w * u * Math.cos(angle) * depthScale, depthScale };
  };
  const strips = Math.min(120, Math.max(32, Math.ceil(w / 12)));
  let left = projection(0);
  target.filter = 'brightness(' + (.62 + .38 * alpha) + ')';
  for (let i = 0; i < strips; i++) {
    const right = projection((i + 1) / strips);
    const start = Math.round(left.x);
    const width = Math.round(right.x) - start;
    if (width > 0) {
      const height = h * (left.depthScale + right.depthScale) / 2;
      target.drawImage(image, w * i / strips, 0, w / strips, h, start, (h - height) / 2, width, height);
    }
    left = right;
  }
}

function drawFoldEntrance(target, image, alpha, depth = 1) {
  const { width: w, height: h } = image;
  const hinge = w / 2;
  const fold = (1 - alpha) * depth;
  const open = Math.max(.035, 1 - .965 * fold);
  for (const side of [-1, 1]) {
    target.save();
    target.translate(hinge, h / 2);
    target.transform(open, side * .26 * fold, 0, 1 - .16 * fold, 0, 0);
    target.filter = 'brightness(' + (1 - fold * (side < 0 ? .36 : .16)) + ')';
    const left = side < 0 ? 0 : hinge;
    target.drawImage(image, left, 0, hinge, h, left - hinge, -h / 2, hinge, h);
    target.restore();
  }
}

function drawShatterExit(target, image, amount) {
  const { width: w, height: h } = image;
  const columns = 5;
  const rows = 4;
  const vertex = (column, row) => [
    w * (column + (column > 0 && column < columns ? .28 * Math.sin(column * 7 + row * 3) : 0)) / columns,
    h * (row + (row > 0 && row < rows ? .28 * Math.cos(row * 7 + column * 3) : 0)) / rows
  ];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const a = vertex(column, row);
      const b = vertex(column + 1, row);
      const c = vertex(column + 1, row + 1);
      const d = vertex(column, row + 1);
      for (const points of [[a, b, c], [a, c, d]]) {
        const x = (points[0][0] + points[1][0] + points[2][0]) / 3;
        const y = (points[0][1] + points[1][1] + points[2][1]) / 3;
        target.save();
        target.translate(x + (x - w / 2) * amount * 1.55,
          y + (y - h / 2) * amount + h * .46 * amount ** 2);
        target.rotate(amount * Math.sin(column * 5 + row * 3 + x / w * 7));
        target.translate(-x, -y);
        target.beginPath();
        target.moveTo(...points[0]);
        target.lineTo(...points[1]);
        target.lineTo(...points[2]);
        target.closePath();
        target.clip();
        target.drawImage(image, 0, 0);
        target.restore();
      }
    }
  }
}

function drawProjectedStrips(target, image, project, vertical = false, count) {
  const { width: w, height: h } = image;
  const axis = vertical ? h : w;
  const cross = vertical ? w : h;
  const strips = count ?? Math.min(140, Math.max(32, Math.ceil(axis / 10)));
  let previous = project(0);
  for (let i = 0; i < strips; i++) {
    const next = project((i + 1) / strips);
    const position = Math.round(previous.position);
    const span = Math.round(next.position) - position;
    if (span > 0) {
      const size = cross * (previous.scale + next.scale) / 2;
      const inset = (cross - size + (previous.offset ?? 0) + (next.offset ?? 0)) / 2;
      if (vertical) {
        target.drawImage(image, 0, axis * i / strips, w, axis / strips, inset, position, size, span);
      } else {
        target.drawImage(image, axis * i / strips, 0, axis / strips, h, position, inset, span, size);
      }
    }
    previous = next;
  }
}

// Fine-grained dissolve: a fixed seeded noise field (soft clumps plus per-grain noise) thresholded by the progress,
// at a quarter of the frame size and upscaled with smoothing, so the grain reads as dust rather than blocks.
function dissolveNoise(width, height) {
  const w = Math.max(2, Math.ceil(width / 4));
  const h = Math.max(2, Math.ceil(height / 4));
  const key = w + 'x' + h;
  let entry = dissolveNoises.get(key);
  if (entry) return entry;
  const noise = new Float32Array(w * h);
  const cell = 7;
  const gw = Math.ceil(w / cell) + 2;
  const coarse = (i, j) => caHash(i * 7919 + j * 104729 + 17);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = x / cell;
      const gy = y / cell;
      const i = Math.floor(gx);
      const j = Math.floor(gy);
      const fx = caSmooth(gx - i);
      const fy = caSmooth(gy - j);
      const soft = (coarse(i, j) * (1 - fx) + coarse(i + 1, j) * fx) * (1 - fy) + (coarse(i, j + 1) * (1 - fx) + coarse(i + 1, j + 1) * fx) * fy;
      noise[y * w + x] = .62 * caHash(y * gw * cell + x * 31 + 5) + .38 * soft;
    }
  }
  const canvas = document.createElement('canvas').getContext('2d');
  canvas.canvas.width = w;
  canvas.canvas.height = h;
  entry = { w, h, noise, canvas, pixels: canvas.createImageData(w, h) };
  dissolveNoises.set(key, entry);
  return entry;
}

function dissolveClipLayer(layer, alpha) {
  const { w, h, noise, canvas, pixels } = dissolveNoise(layer.canvas.width, layer.canvas.height);
  const { data } = pixels;
  const edge = .1;
  const at = alpha * (1 + edge);
  for (let i = 0; i < noise.length; i++) data[i * 4 + 3] = 255 * clamp((at - noise[i]) / edge, 0, 1);
  canvas.putImageData(pixels, 0, 0);
  layer.save();
  layer.imageSmoothingEnabled = true;
  layer.imageSmoothingQuality = 'medium';
  layer.globalCompositeOperation = 'destination-in';
  layer.drawImage(canvas.canvas, 0, 0, layer.canvas.width, layer.canvas.height);
  layer.restore();
}

// One textured triangle: maps image pixels (u, v) to the canvas through an affine fit, with the clip grown by
// `grow` px so neighbouring triangles overlap and leave no hairline seams.
function drawTexTriangle(ctx, image, p, q, r, grow = .8) {
  const det = (q[2] - p[2]) * (r[3] - p[3]) - (r[2] - p[2]) * (q[3] - p[3]);
  if (Math.abs(det) < 1e-6) return;
  const dx1 = q[0] - p[0];
  const dy1 = q[1] - p[1];
  const dx2 = r[0] - p[0];
  const dy2 = r[1] - p[1];
  const su1 = q[2] - p[2];
  const sv1 = q[3] - p[3];
  const su2 = r[2] - p[2];
  const sv2 = r[3] - p[3];
  const a = (dx1 * sv2 - dx2 * sv1) / det;
  const c = (dx2 * su1 - dx1 * su2) / det;
  const b = (dy1 * sv2 - dy2 * sv1) / det;
  const d = (dy2 * su1 - dy1 * su2) / det;
  const cx = (p[0] + q[0] + r[0]) / 3;
  const cy = (p[1] + q[1] + r[1]) / 3;
  ctx.save();
  ctx.beginPath();
  [p, q, r].forEach((v, i) => {
    const length = Math.hypot(v[0] - cx, v[1] - cy) || 1;
    const x = v[0] + (v[0] - cx) / length * grow;
    const y = v[1] + (v[1] - cy) / length * grow;
    if (i) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  });
  ctx.closePath();
  ctx.clip();
  ctx.transform(a, b, c, d, p[0] - a * p[2] - c * p[3], p[1] - b * p[2] - d * p[3]);
  // Only the part of the picture this triangle can show (its source bounding box, grown for the clip margin).
  const pad = 3 + grow * 2;
  const sx = Math.max(0, Math.floor(Math.min(p[2], q[2], r[2]) - pad));
  const sy = Math.max(0, Math.floor(Math.min(p[3], q[3], r[3]) - pad));
  const ex = Math.min(image.width, Math.ceil(Math.max(p[2], q[2], r[2]) + pad));
  const ey = Math.min(image.height, Math.ceil(Math.max(p[3], q[3], r[3]) + pad));
  if (ex > sx && ey > sy) ctx.drawImage(image, sx, sy, ex - sx, ey - sy, sx, sy, ex - sx, ey - sy);
  ctx.restore();
}

// A smooth polar swirl: dest rings are rotated by twist(r) and sampled from the picture through textured triangles
// (half-size working surface, then upscaled). `zoom` > 1 samples a smaller part of the picture, `limit` shrinks the
// meshed disc (used by Whirlwind, where the page collapses into the vortex).
function drawSwirl(target, image, { twist, falloff = 1, zoom = 1, limit = 1 }) {
  const { width: w, height: h } = image;
  if (Math.abs(twist) < .003 && zoom === 1 && limit >= 1) {
    target.drawImage(image, 0, 0);
    return;
  }
  const scale = w > 700 ? .4 : 1;
  const out = scratchLayer(image, 'swirl', scale);
  out.scale(scale, scale);
  const cx = w / 2;
  const cy = h / 2;
  const radius = Math.hypot(cx, cy);
  const rings = 8;
  const sectors = 26;
  const reach = radius * Math.max(.02, limit);
  const vertex = (ring, sector) => {
    const rho = reach * (ring / rings);
    const angle = sector / sectors * TAU;
    const x = cx + Math.cos(angle) * rho;
    const y = cy + Math.sin(angle) * rho;
    const turn = twist * Math.max(0, 1 - rho / radius) ** falloff;
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const rx = (x - cx) / zoom;
    const ry = (y - cy) / zoom;
    return [x, y, cx + rx * c - ry * s, cy + rx * s + ry * c];
  };
  const grid = [];
  for (let ring = 0; ring <= rings; ring++) {
    const row = [];
    for (let sector = 0; sector <= sectors; sector++) row.push(vertex(ring, sector % sectors));
    grid.push(row);
  }
  for (let ring = 1; ring <= rings; ring++) {
    for (let sector = 0; sector < sectors; sector++) {
      const a = grid[ring - 1][sector];
      const b = grid[ring - 1][sector + 1];
      const c = grid[ring][sector + 1];
      const d = grid[ring][sector];
      const left = Math.min(a[0], b[0], c[0], d[0]);
      const right = Math.max(a[0], b[0], c[0], d[0]);
      const top = Math.min(a[1], b[1], c[1], d[1]);
      const bottom = Math.max(a[1], b[1], c[1], d[1]);
      if (right < -2 || left > w + 2 || bottom < -2 || top > h + 2) continue;
      drawTexTriangle(out, image, a, b, c, 1.2);
      drawTexTriangle(out, image, a, c, d, 1.2);
    }
  }
  target.drawImage(out.canvas, 0, 0, w, h);
}

function drawWhirlwindExit(target, image, a) {
  const s = a.settle;
  target.globalAlpha *= clamp(a.progress * 7, 0, 1);
  drawSwirl(target, image, { twist: a.travel * 7, falloff: .7, zoom: 1 / Math.max(.04, s), limit: Math.min(1, s * 1.08) });
}

// Horizontal wave warp: each 6 px row of the picture is shifted by a travelling sine (sub-pixel offsets, so the edges
// are smooth); the picture is overscaled by exactly the largest shift so no edge or black gap shows.
function drawWarp(target, image, a) {
  const { width: w, height: h } = image;
  const amplitude = w * .075 * a.travel * presetRatio(a.options, 'shift');
  if (a.edge === 'exit') target.globalAlpha *= clamp(a.progress * 2.5, 0, 1);
  if (amplitude < .4) {
    target.drawImage(image, 0, 0);
    return;
  }
  const rows = 120;
  const zoom = 1 + 2 * amplitude / w;
  const phase = a.time * 11;
  const shift = row => amplitude * (Math.sin(row / rows * TAU * 1.5 + phase) * .7 + Math.sin(row / rows * TAU * 3.2 - phase * 1.7) * .3);
  for (let row = 0; row < rows; row++) {
    const y = Math.round(h * row / rows);
    const height = Math.round(h * (row + 1) / rows) - y;
    if (height > 0) target.drawImage(image, 0, y, w, height, w / 2 * (1 - zoom) + shift(row + .5), y, w * zoom, height);
  }
}

function drawCrystalZoom(target, image, a) {
  const { width: w, height: h } = image;
  const m = a.travel;
  const zoom = 1 + .55 * m * presetRatio(a.options, 'zoom');
  exitTail(target, a);
  const place = (extra, ox, oy) => {
    target.translate(w / 2 + ox, h / 2 + oy);
    target.scale(zoom * extra, zoom * extra);
    target.translate(-w / 2, -h / 2);
  };
  target.save();
  place(1, 0, 0);
  target.drawImage(image, 0, 0);
  target.restore();
  if (m < .004) return;
  const cols = 4;
  const rows = 3;
  const point = (i, j) => [
    w * (i / cols + (i > 0 && i < cols ? (caHash(i * 31 + j * 7 + 1) - .5) * .13 : 0)),
    h * (j / rows + (j > 0 && j < rows ? (caHash(i * 17 + j * 43 + 9) - .5) * .2 : 0))
  ];
  const facets = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const p = [point(i, j), point(i + 1, j), point(i + 1, j + 1), point(i, j + 1)];
      facets.push((i + j) % 2 ? [p[0], p[1], p[3]] : [p[0], p[1], p[2]], (i + j) % 2 ? [p[1], p[2], p[3]] : [p[0], p[2], p[3]]);
    }
  }
  const edges = new Path2D();
  facets.forEach((points, index) => {
    const tilt = caHash(index * 13 + 5) - .5;
    const shiftX = (caHash(index * 29 + 2) - .5) * w * .015 * m;
    const shiftY = (caHash(index * 7 + 9) - .5) * h * .015 * m;
    const path = new Path2D();
    path.moveTo(...points[0]);
    path.lineTo(...points[1]);
    path.lineTo(...points[2]);
    path.closePath();
    target.save();
    target.clip(path);
    place(1 + tilt * .08 * m, shiftX, shiftY);
    const xs = points.map(v => v[0]);
    const ys = points.map(v => v[1]);
    const k = zoom * (1 + tilt * .08 * m);
    const sx = Math.max(0, Math.floor((Math.min(...xs) - w / 2 - shiftX) / k + w / 2 - 4));
    const sy = Math.max(0, Math.floor((Math.min(...ys) - h / 2 - shiftY) / k + h / 2 - 4));
    const ex = Math.min(w, Math.ceil((Math.max(...xs) - w / 2 - shiftX) / k + w / 2 + 4));
    const ey = Math.min(h, Math.ceil((Math.max(...ys) - h / 2 - shiftY) / k + h / 2 + 4));
    if (ex > sx && ey > sy) target.drawImage(image, sx, sy, ex - sx, ey - sy, sx, sy, ex - sx, ey - sy);
    target.restore();
    target.save();
    target.fillStyle = tilt > 0 ? '#fff' : '#000';
    target.globalAlpha *= Math.min(.16, Math.abs(tilt) * .4 * m);
    target.fill(path);
    target.restore();
    edges.addPath(path);
  });
  target.save();
  target.strokeStyle = '#fff';
  target.lineWidth = Math.max(1, w / 900);
  target.globalAlpha *= .3 * Math.sin(Math.PI * clamp(m, 0, 1)) ** .5;
  target.stroke(edges);
  target.restore();
}

// Turntable flip about a vertical axis through the centre: angle 0 = flat front, PI/2 = edge-on (invisible).
function drawFlip(target, image, angle) {
  const { width: w } = image;
  if (angle < .003) {
    target.drawImage(image, 0, 0);
    return;
  }
  const camera = w * 2.2;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  drawProjectedStrips(target, image, u => {
    const x = w * (u - .5);
    const scale = camera / (camera - x * sin);
    return { position: w / 2 + x * cos * scale, scale };
  }, false, 96);
}

// Unfolds from a horizontal crease at the centre: both halves are tilted away from the viewer (far edges narrower and
// shorter) and open to the flat picture. open 0 = shut, 1 = flat.
function drawVerticalUnfold(target, image, open, depth = 1) {
  const { width: w, height: h } = image;
  const fold = clamp((1 - open) * depth, 0, 1.2);
  if (fold < .004) {
    target.drawImage(image, 0, 0);
    return;
  }
  const angle = Math.min(1.5, fold * 1.5);
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const camera = h * 2.6;
  const project = u => {
    const d = h * (u - .5);
    const scale = camera / (camera + Math.abs(d) * sin);
    return { position: h / 2 + d * cos * scale, scale };
  };
  drawProjectedStrips(target, image, project, true, 96);
  const far = [project(0), project(1)];
  const gradient = target.createLinearGradient(0, far[0].position, 0, far[1].position);
  const shade = Math.min(.55, fold * .6);
  gradient.addColorStop(0, 'rgba(0,0,0,' + shade + ')');
  gradient.addColorStop(.5, 'rgba(0,0,0,0)');
  gradient.addColorStop(1, 'rgba(0,0,0,' + shade + ')');
  target.save();
  target.globalCompositeOperation = 'source-atop';
  target.fillStyle = gradient;
  target.fillRect(0, 0, w, h);
  target.restore();
}

// Page curl / peel on a cylinder. The picture is first rotated into a local frame where the fold line is vertical, so
// every strip below is a plain axis-aligned slice (cheap, no seams): flat page behind the fold, the curled part wrapped
// around a cylinder of the given radius (thin slices overlapped by 1 px, shaded through a darkened copy), then the back
// of the page lying flat on top. The finished local page is rotated back onto the frame, so the fold edge is a smooth
// antialiased line at any angle.
function drawPageCurl(target, image, travel, { radius, angle }) {
  const { width: w, height: h } = image;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  // Works at 3/4 size on a big frame (the curl is in motion) and is scaled back up when composited.
  const k = w > 900 ? .75 : 1;
  const LW = Math.ceil((w * Math.abs(cos) + h * Math.abs(sin)) * k) + 2;
  const LH = Math.ceil((w * Math.abs(sin) + h * Math.abs(cos)) * k) + 2;
  const U = LW / 2;
  const r = Math.max(4, Math.min(w, h) * radius * k);
  const arc = Math.PI * r;
  const fold = U - travel * (2 * U + arc);
  const local = scratchSized(image, 'curlLocal', LW, LH);
  const page = scratchSized(image, 'curl', LW, LH);
  local.translate(LW / 2, LH / 2);
  local.rotate(-angle);
  local.drawImage(image, -w * k / 2, -h * k / 2, w * k, h * k);
  // x in the local canvas = u + U.
  const slice = (u0, u1, a, b, source, shade = 0) => {
    // source slice [u0, u1] (local u) lands at a * u + b.
    const x0 = Math.max(0, Math.floor(u0 + U));
    const x1 = Math.min(LW, Math.ceil(u1 + U));
    if (x1 <= x0) return;
    const d0 = a * (x0 - U) + b + U;
    const d1 = a * (x1 - U) + b + U;
    page.save();
    if (d1 >= d0) page.drawImage(source, x0, 0, x1 - x0, LH, d0 - .5, 0, d1 - d0 + 1, LH);
    else page.drawImage(source, x0, 0, x1 - x0, LH, d1 - .5, 0, d0 - d1 + 1, LH);
    page.restore();
  };
  const flipSlice = (u0, u1, a, b, source) => {
    const x0 = Math.max(0, Math.floor(u0 + U));
    const x1 = Math.min(LW, Math.ceil(u1 + U));
    if (x1 <= x0) return;
    const e0 = a * (x0 - U) + b + U;
    const e1 = a * (x1 - U) + b + U;
    page.save();
    page.translate(Math.max(e0, e1) + .5, 0);
    page.scale(-1, 1);
    page.drawImage(source, x0, 0, x1 - x0, LH, 0, 0, Math.abs(e1 - e0) + 1, LH);
    page.restore();
  };
  const shadow = (x0, x1, strength) => {
    const gradient = page.createLinearGradient(x0 + U, 0, x1 + U, 0);
    gradient.addColorStop(0, 'rgba(8,10,20,0)');
    gradient.addColorStop(1, 'rgba(8,10,20,' + strength + ')');
    page.save();
    page.globalCompositeOperation = 'source-atop';
    page.fillStyle = gradient;
    page.fillRect(Math.min(x0, x1) + U, 0, Math.abs(x1 - x0), LH);
    page.restore();
  };
  const flatEnd = Math.min(fold, U);
  if (flatEnd > -U) page.drawImage(local.canvas, 0, 0, flatEnd + U, LH, 0, 0, flatEnd + U, LH);
  const strength = Math.sqrt(Math.min(1, travel * 4));
  const dStart = Math.max(0, -U - fold);
  const dEnd = Math.min(arc, U - fold);
  const backLength = U - (fold + arc);
  if (dEnd > dStart) shadow(fold - r * 1.6, fold, .3 * strength);
  if (backLength > 0) shadow(fold - backLength - r * 1.1, fold - backLength, .42 * strength);
  if (dEnd > dStart) {
    const steps = Math.max(1, Math.ceil((dEnd - dStart) / 4));
    for (let i = 0; i < steps; i++) {
      const d0 = dStart + (dEnd - dStart) * i / steps;
      const d1 = dStart + (dEnd - dStart) * (i + 1) / steps;
      const x0 = fold + r * Math.sin(d0 / r);
      const x1 = fold + r * Math.sin(d1 / r);
      const a = (x1 - x0) / (d1 - d0);
      const b = x0 - a * (fold + d0);
      const mid = (d0 + d1) / 2 / r;
      slice(fold + d0, fold + d1, a, b, local.canvas);
      if (i === Math.floor(steps * .5) - 1 || i === steps - 1) {
        // Shade what has been drawn so far across the cylinder: the front half darkens towards the crest, then the
        // back half is lightened as paper (source-atop, so only the page itself is touched).
        const front = i !== steps - 1;
        const gradient = page.createLinearGradient(fold + U, 0, fold + r + U, 0);
        gradient.addColorStop(0, front ? 'rgba(10,12,24,0)' : 'rgba(232,234,246,.25)');
        gradient.addColorStop(1, front ? 'rgba(10,12,24,.55)' : 'rgba(10,12,24,.35)');
        page.save();
        page.globalCompositeOperation = 'source-atop';
        page.fillStyle = gradient;
        page.fillRect(fold + U, 0, r + 1, LH);
        page.restore();
      }
    }
  }
  if (backLength > 0) {
    flipSlice(fold + arc, U, -1, 2 * fold + arc, local.canvas);
    page.save();
    page.globalCompositeOperation = 'source-atop';
    page.fillStyle = 'rgba(228,230,244,.5)';
    page.fillRect(fold - backLength + U, 0, backLength, LH);
    page.restore();
  }
  target.save();
  target.translate(w / 2, h / 2);
  target.rotate(angle);
  target.drawImage(page.canvas, -LW / 2 / k, -LH / 2 / k, LW / k, LH / k);
  target.restore();
}

// Splits the picture into red, green and blue at a third of the size (the fringes are soft anyway).
function splitChannels(image) {
  const base = scratchLayer(image, 'splitBase', .25);
  base.drawImage(image, 0, 0, base.canvas.width, base.canvas.height);
  return ['#ff0000', '#00ff00', '#0000ff'].map((color, index) => {
    const channel = scratchLayer(image, 'split' + index, .25);
    channel.drawImage(base.canvas, 0, 0);
    channel.globalCompositeOperation = 'multiply';
    channel.fillStyle = color;
    channel.fillRect(0, 0, channel.canvas.width, channel.canvas.height);
    channel.globalCompositeOperation = 'destination-in';
    channel.drawImage(base.canvas, 0, 0);
    return channel.canvas;
  });
}

// RGB Shift: whole channel copies that jump sideways (seeded jitter, 24 steps a second) and double the picture.
// Chromatic Aberration: lens fringing, the red and blue channels scaled about the centre so it grows towards the edges.
function drawChannelSplit(target, image, a, displacement) {
  const { width: w, height: h } = image;
  const m = a.travel;
  const radial = a.type === 'Chromatic Aberration';
  const opacity = target.globalAlpha;
  target.drawImage(image, 0, 0);
  const blend = clamp(m * 8, 0, 1);
  if (blend <= 0) return;
  const [red, green, blue] = splitChannels(image);
  const out = scratchLayer(image, 'splitOut');
  out.drawImage(green, 0, 0, w, h);
  out.globalCompositeOperation = 'lighter';
  if (radial) {
    for (const [channel, sign] of [[red, 1], [blue, -1]]) {
      const scale = 1 + sign * m * .1 * displacement;
      out.drawImage(channel, w * (1 - scale) / 2, h * (1 - scale) / 2, w * scale, h * scale);
    }
  } else {
    const step = Math.floor(a.time * 24 + 1e-6);
    const jitter = salt => (caHash(step * 5 + salt) * 2 - 1);
    const reach = w * .07 * m * displacement;
    out.drawImage(red, reach * (.45 + .55 * Math.abs(jitter(1))) * -1, h * .012 * jitter(2) * m * displacement, w, h);
    out.drawImage(blue, reach * (.45 + .55 * Math.abs(jitter(3))), h * .012 * jitter(4) * m * displacement, w, h);
  }
  target.globalAlpha = opacity * blend;
  target.drawImage(out.canvas, 0, 0);
  target.globalAlpha = opacity;
}

function drawGlitchAnimation(target, image, a) {
  const { type, edge, progress, options, time } = a;
  const { width: w, height: h } = image;
  const m = a.travel;
  if (edge === 'exit') target.globalAlpha *= clamp(progress * 2.5, 0, 1);
  const opacity = target.globalAlpha;
  const displacement = presetRatio(options, 'shift');
  if (type === 'RGB Shift' || type === 'Chromatic Aberration') {
    drawChannelSplit(target, image, a, displacement);
    return;
  }
  if (type === 'Glitch In' || type === 'Glitch Out') {
    const strips = 15;
    const phase = Math.floor(time * 18);
    for (let i = 0; i < strips; i++) {
      const y = Math.round(i * h / strips);
      const rows = Math.round((i + 1) * h / strips) - y;
      if (!rows) continue;
      const shift = Math.sin(i * 3.28 + phase * 1.67) * w * m * .095 * displacement;
      target.globalAlpha = opacity * ((i + phase) % 5 === 0 ? 1 - .66 * m : 1);
      target.drawImage(image, 0, y, w, rows, shift, y, w, rows);
    }
    return;
  }
  if (type === 'Vertical Shake' || type === 'Horizontal Shake') {
    const wave = Math.cos(time * 48) * m * displacement;
    target.translate(type === 'Horizontal Shake' ? w * .095 * wave : 0, type === 'Vertical Shake' ? h * .12 * wave : 0);
  } else if (type === 'Stretch Out') {
    target.translate(-w * m * .55, h * m * .5);
    target.scale(1 + m * 1.1, 1 - m);
  } else if (type === 'Stretch In') {
    const x = .33 + .67 * a.settle;
    const y = 1 + .38 * m;
    target.translate(w * (1 - x) / 2, h * (1 - y) / 2);
    target.scale(x, y);
  } else if (type === 'Strobe Blink') {
    // Hard, regular blinks (10 a second): on / off / on... with a steady picture at rest and a dark end for an Out.
    const blink = Math.floor(time * 10 * presetRatio(options, 'speed') + 1e-6);
    const off = edge === 'exit' ? progress < .08 || blink % 2 === 1 : progress < .92 && blink % 2 === 0;
    target.globalAlpha = opacity * (off ? .04 : 1);
  } else if (type === 'Flicker') {
    // Irregular seeded brightness flicker (a new random level every frame at 30 a second) that dies away at rest.
    const frame = Math.floor(time * 30 * presetRatio(options, 'speed') + 1e-6);
    const envelope = 1 - progress;
    const level = caHash(frame * 7 + 3) ** 1.5;
    const dip = caHash(frame * 13 + 1) > .3 ? 1 : .25;
    target.globalAlpha = opacity * (1 - Math.min(.9, envelope * level * dip * 1.35));
    if (edge === 'exit') target.globalAlpha *= clamp(progress / .12, 0, 1);
  }
  target.drawImage(image, 0, 0);
}

function drawSignalExit(target, image, animation) {
  const { width: w, height: h } = image;
  const { type, progress, travel: m } = animation;
  target.globalAlpha *= clamp(progress * 2.5, 0, 1);
  if (type === 'TV Off') {
    const height = h * (1 - .994 * caSmooth(m / .62));
    const width = w * (1 - caSmooth((m - .6) / .4));
    const flash = Math.sin(Math.PI * clamp(m / .85, 0, 1)) * 2.4;
    target.filter = flash > .02 ? 'brightness(' + (1 + flash) + ')' : 'none';
    target.drawImage(image, (w - width) / 2, (h - height) / 2, width, height);
  } else if (type === 'Shatter') {
    if (m < .005) target.drawImage(image, 0, 0);
    else drawShatterExit(target, image, m * presetRatio(animation.options, 'shift'));
  } else if (type === 'Pixelate Out') {
    const block = 1 + 54 * m ** 2 * presetRatio(animation.options, 'pixel');
    const width = Math.max(1, Math.round(w / block));
    const height = Math.max(1, Math.round(h / block));
    if (pixelateBuffer.canvas.width !== width) pixelateBuffer.canvas.width = width;
    if (pixelateBuffer.canvas.height !== height) pixelateBuffer.canvas.height = height;
    pixelateBuffer.clearRect(0, 0, width, height);
    pixelateBuffer.drawImage(image, 0, 0, width, height);
    target.imageSmoothingEnabled = false;
    target.drawImage(pixelateBuffer.canvas, 0, 0, w, h);
  } else {
    const flash = Math.sin(Math.PI * m) ** 6;
    target.filter = 'brightness(' + (1 + flash * 6) + ') contrast(' + (1 - flash * .5) + ')';
    target.drawImage(image, 0, 0);
  }
}

function drawPerspectiveEntrance(target, image, { type, settle: s, travel: remaining, progress }) {
  const { width: w, height: h } = image;
  const cx = w / 2;
  const cy = h / 2;
  if (type === '3D Zoom' || type === 'Tilt In') {
    const vertical = type === 'Tilt In';
    const axis = vertical ? h : w;
    const angle = remaining * (vertical ? 1.16 : -.55);
    const camera = axis * 1.8;
    const distance = camera * (vertical ? 1 : 1 + .84 * remaining);
    const project = u => {
      const delta = axis * (u - .5);
      const scale = camera / (distance - delta * Math.sin(angle));
      return { position: axis / 2 + delta * Math.cos(angle) * scale, scale };
    };
    drawProjectedStrips(target, image, project, vertical);
  } else if (type === 'Cube Flip') {
    const angle = remaining * Math.PI / 2;
    const c = Math.cos(angle);
    const sn = Math.sin(angle);
    const camera = w * 2.8;
    const project = (x, z) => {
      const scale = (camera - cx) / (camera + x * sn - z * c) * (.65 + .35 * s);
      return { position: cx + (x * c + z * sn) * scale, scale };
    };
    target.globalAlpha = remaining * .58;
    target.filter = 'brightness(.63)';
    drawProjectedStrips(target, image, u => project(-cx, w * (u - .5)));
    target.globalAlpha = 1;
    target.filter = 'brightness(' + (1 - .2 * sn) + ')';
    drawProjectedStrips(target, image, u => project(w * (u - .5), cx));
  } else if (type === 'Slant In') {
    // Slides in from the lower left along a 20 degree path, overshoots the final spot and settles flat.
    const p = progress;
    const ease = 1 + 2.9 * (p - 1) ** 3 + 1.9 * (p - 1) ** 2;
    const left = 1 - ease;
    const angle = 20 * Math.PI / 180;
    const reach = w * .6;
    target.translate(cx - Math.cos(angle) * reach * left, cy + Math.sin(angle) * reach * left);
    target.transform(1 - .16 * left, -.12 * left, -.36 * left, 1 - .08 * left, 0, 0);
    target.translate(-cx, -cy);
    target.drawImage(image, 0, 0);
  } else {
    target.translate(cx - (type === 'Roll In' ? w * .72 * remaining : w * .14 * remaining), cy);
    if (type === 'Roll In') {
      target.rotate(-remaining * 1.65 * Math.PI);
      target.scale(1 - .18 * remaining, 1 - .18 * remaining);
    } else {
      target.transform(1 - .2 * remaining, .24 * remaining, -.42 * remaining, 1 - .13 * remaining, 0, 0);
    }
    target.translate(-cx, -cy);
    target.drawImage(image, 0, 0);
  }
}

// Swipe: the picture moves along with the sweep, the leading edge is feathered (soft mask) and a short motion-blur
// trail follows it. (Wipe Out is the opposite: static picture, hard edge.)
function drawSwipe(target, image, a) {
  const { width: w, height: h } = image;
  const [dx, dy] = motionDirections[a.type.split(' ').pop()];
  const leaving = a.edge === 'exit';
  const m = a.travel;
  const swept = leaving ? m : 1 - m;
  const horizontal = dx !== 0;
  const size = horizontal ? w : h;
  const feather = size * .24;
  const sign = horizontal ? dx : dy;
  const start = sign < 0 ? size : 0;
  const edge = start + sign * swept * (size + feather);
  const out = scratchLayer(image, 'swipe');
  const speed = leaving ? Math.sqrt(m) : m ** (2 / 3);
  const shift = (leaving ? 1 : -1) * m * size * .3 * sign;
  const trail = size * .03 * speed * sign;
  const draw = (offset, alpha) => {
    out.globalAlpha = alpha;
    out.drawImage(image, horizontal ? offset : 0, horizontal ? 0 : offset);
  };
  draw(shift - trail * 2, .3);
  draw(shift, 1);
  out.globalAlpha = 1;
  const g = horizontal ? out.createLinearGradient(edge - sign * feather, 0, edge, 0) : out.createLinearGradient(0, edge - sign * feather, 0, edge);
  const behind = leaving ? 0 : 1;
  g.addColorStop(0, 'rgba(0,0,0,' + behind + ')');
  g.addColorStop(1, 'rgba(0,0,0,' + (1 - behind) + ')');
  out.globalCompositeOperation = 'destination-in';
  out.fillStyle = g;
  out.fillRect(0, 0, w, h);
  out.globalCompositeOperation = 'source-over';
  target.drawImage(out.canvas, 0, 0);
}

function drawAnimationLayer(target, layer, animation) {
  if (animation.type === 'Dissolve') dissolveClipLayer(layer, animation.alpha);
  target.save();
  const image = layer.canvas;
  const { type, edge } = animation;
  const leaving = edge === 'exit';
  if (perspectiveAnimations.includes(type)) {
    drawPerspectiveEntrance(target, image, animation);
  } else if (leaving && ['TV Off', 'Shatter', 'Pixelate Out', 'Flash Out'].includes(type)) {
    drawSignalExit(target, image, animation);
  } else if (type === 'Warp In' || type === 'Warp Out') {
    drawWarp(target, image, animation);
  } else if ((leaving ? glitchExitAnimations : glitchAnimations).includes(type)) {
    drawGlitchAnimation(target, image, animation);
  } else if (type === 'Page Turn') {
    if (leaving) target.globalAlpha *= clamp(animation.progress * 5, 0, 1);
    drawPageTurn(target, image, animation.settle);
  } else if (leaving && (type === 'Curl Away' || type === 'Peel Off')) {
    const peel = type === 'Peel Off';
    target.globalAlpha *= clamp(animation.progress * 6, 0, 1);
    drawPageCurl(target, image, animation.travel, {
      radius: (peel ? .045 : .1) * presetRatio(animation.options, 'curl'), angle: peel ? .62 : .07 });
  } else if (leaving && type === 'Whirlwind') {
    drawWhirlwindExit(target, image, animation);
  } else if (type === 'Fold In' || type === 'Fold Out') {
    if (type === 'Fold Out') target.globalAlpha *= clamp(animation.progress * 4, 0, 1);
    drawFoldEntrance(target, image, animation.settle, presetRatio(animation.options, 'fold'));
  } else if (type === 'Crystal Zoom') {
    drawCrystalZoom(target, image, animation);
  } else if (type === 'Flip') {
    if (leaving) target.globalAlpha *= clamp(animation.progress * 6, 0, 1);
    drawFlip(target, image, animation.travel * Math.PI / 2);
  } else if (type === 'Vertical Unfold') {
    const out = scratchLayer(image, 'unfold');
    drawVerticalUnfold(out, image, animation.settle);
    target.drawImage(out.canvas, 0, 0);
  } else if (type.startsWith('Swipe ')) {
    drawSwipe(target, image, animation);
  } else {
    applyClipAnimation(target, animation);
    target.drawImage(image, 0, 0);
  }
  target.restore();
}

// ---- Combos -------------------------------------------------------------------------------------------------------
// A combo is a repeating cycle. drawComboAnimation() receives the cycle phase (0..1, elapsed / cycle length, see
// comboCycle()). Every combo is the identity at phase 0 and built from whole harmonics of the phase (or smoothstep
// pulses with zero slope at both ends), so the picture is back at rest at the wrap with the same velocity: a clip
// loops seamlessly at any length.

function comboCycle(clip) {
  const seconds = clip?.comboDuration;
  return Number.isFinite(seconds) ? clamp(seconds, .5, 20) : defaultComboCycle;
}

function comboPhase(clip, elapsed) {
  const cycles = elapsed / comboCycle(clip);
  return cycles - Math.floor(cycles);
}

function drawCameraCombo(target, image, type, phase, options) {
  const { width: w, height: h } = image;
  const x = phase * TAU;
  const bump = .5 - .5 * Math.cos(x);
  const travel = presetRatio(options, 'travel');
  const zoomAmount = presetRatio(options, 'zoom');
  if (type === '3D Zoom Pulse' || type === '3D Zoom Pro') {
    const pro = type === '3D Zoom Pro';
    // Pulse: a gentle left-right tilt with a modest push in. Pro: a deep tilt that sweeps both ways with a keystone roll.
    const angle = pro ? .55 * Math.sin(x) + .14 * Math.sin(2 * x) : .24 * Math.sin(x);
    const camera = w * 2.4;
    const zoom = 1 + (pro ? .4 : .2) * bump * zoomAmount;
    const project = u => {
      const px = w * (u - .5);
      const scale = zoom * camera / (camera - px * Math.sin(angle));
      const offset = pro ? h * (.14 * Math.sin(x) * (u - .5) - .05 * bump) : 0;
      return { position: w / 2 + px * Math.cos(angle) * scale, scale, offset };
    };
    drawProjectedStrips(target, image, project);
    return;
  }
  if (type === 'Distort Left' || type === 'Distort Right') {
    const direction = type.endsWith('Left') ? -1 : 1;
    const project = u => ({
      position: w * (u + direction * bump * (.53 * u * (1 - u) + .046)),
      scale: 1 + direction * (u - .5) * bump * .52,
      offset: h * direction * (u - .5) * bump * .12
    });
    drawProjectedStrips(target, image, project);
    return;
  }
  target.translate(w / 2, h / 2);
  if (type === 'Stretch and Distort') {
    target.transform(1 + .22 * bump, -.16 * Math.sin(x), .24 * Math.sin(x), 1 - .21 * bump, 0, 0);
  } else if (type === 'Train') {
    const bob = Math.sin(x * 4) * .017 + Math.sin(x * 2) * .012;
    target.translate(w * (.03 * Math.sin(x) + .008 * Math.sin(x * 3)) * travel, h * bob);
    target.rotate(.05 * Math.sin(x * 2));
    const zoom = 1 + .1 * bump;
    target.scale(zoom, zoom);
  } else {
    // Pan: glides sideways and back; the picture is enlarged just enough that the frame stays covered.
    const direction = type === 'Pan Left' ? -1 : 1;
    const reach = .07 * travel;
    target.translate(w * reach * direction * bump, 0);
    target.scale(1 + 2 * reach * bump, 1 + 2 * reach * bump);
  }
  target.drawImage(image, -w / 2, -h / 2);
}

function drawRotationCombo(target, image, type, phase, options) {
  const { width: w, height: h } = image;
  const x = phase * TAU;
  const bump = .5 - .5 * Math.cos(x);
  const turn = presetRatio(options, 'turn');
  if (type === 'Twirl' || type === 'Whirl') {
    const twirl = type === 'Twirl';
    const twist = (twirl ? Math.sin(x) * 2.4 : bump * 1.7) * turn;
    drawSwirl(target, image, { twist, falloff: twirl ? 2.2 : .8, zoom: 1 + .3 * Math.min(1, Math.abs(twist) / 1.7) });
    return;
  }
  // Whole turns only (the picture must come back upright at the wrap).
  const spins = base => Math.round(base * turn) * x;
  let px = 0;
  let py = 0;
  let rotation = 0;
  let sx = 1;
  let sy = 1;
  const pivot = type === 'Pirate Ship' ? h * .16 : h / 2;
  if (type === 'Spinning Top') {
    rotation = spins(2);
    sx = 1 - .12 * Math.sin(x) ** 2;
    sy = 1 - .14 * Math.sin(x) ** 2;
    py = h * .028 * Math.sin(x * 3);
  } else if (type === 'Spin and Zoom') {
    rotation = -spins(1);
    sx = sy = 1 - .3 * bump;
  } else if (type === 'Spin Rise') {
    // Spins one way while it floats up and settles back.
    rotation = -spins(1);
    py = -h * .22 * bump;
    sx = sy = 1 - .1 * bump;
  } else if (type === 'Spin Fall') {
    // The mirror of Spin Rise: spins the other way while it sinks and comes back.
    rotation = spins(1);
    py = h * .22 * bump;
    sx = sy = 1 - .1 * bump;
  } else if (type === 'Flip Over') {
    sx = Math.cos(x);
    sy = .89 + .11 * Math.abs(sx);
    target.filter = 'brightness(' + (.69 + .31 * Math.max(0, sx)) + ')';
  } else if (type === 'Roll') {
    px = w * .28 * Math.sin(x);
    py = h * .06 * bump;
    rotation = 1.8 * Math.sin(x) * turn;
    sx = sy = 1 - .2 * bump;
  } else if (type === 'Ferris Wheel') {
    px = w * .17 * Math.sin(x);
    py = h * .2 * (Math.cos(x) - 1);
    rotation = .12 * Math.sin(x) * turn;
    sx = sy = 1 - .16 * bump;
  } else if (type === 'Pirate Ship') {
    rotation = .55 * Math.sin(x) * turn;
    sx = sy = 1 - .12 * bump;
  } else {
    px = w * .22 * Math.sin(x);
    py = h * .17 * Math.sin(x * 2);
    rotation = .45 * Math.sin(x * 2) * turn;
    sx = sy = 1 - .22 * bump;
  }
  target.translate(w / 2 + px, pivot + py);
  target.rotate(rotation);
  target.scale(sx, sy);
  target.drawImage(image, -w / 2, -pivot);
}

function drawSplitCombo(target, image, type, phase, options) {
  const { width: w, height: h } = image;
  const x = phase * TAU;
  const bump = .5 - .5 * Math.cos(x);
  const gap = bump * presetRatio(options, 'split');
  if (type === 'Unfold') {
    drawFoldEntrance(target, image, 1 - .88 * bump, presetRatio(options, 'fold'));
    return;
  }
  if (type === 'Enlarge') {
    // Swells up, holds, and eases back (the hold makes it read differently from Zoom's even pulse).
    const hold = caSmooth(phase / .35) - caSmooth((phase - .6) / .35);
    const scale = 1 + .5 * hold * presetRatio(options, 'zoom');
    target.translate(w / 2, h / 2 - h * .02 * hold);
    target.scale(scale, scale);
    target.drawImage(image, -w / 2, -h / 2);
    return;
  }
  if (type === 'Bisect') {
    // A diagonal cut; the halves slide past each other along the cut, so the cut stays flush with no gap to show.
    const top = w * .3;
    const bottom = w * .68;
    const length = Math.hypot(bottom - top, h);
    const slide = h * .26 * gap;
    for (const side of [-1, 1]) {
      target.save();
      target.translate(side * (bottom - top) / length * slide, side * h / length * slide);
      target.beginPath();
      const cut = (side < 0 ? 1 : -1) * 1.5;
      const slope = bottom - top;
      target.moveTo(side < 0 ? -w : w * 2, -h);
      target.lineTo(top - slope + cut, -h);
      target.lineTo(bottom + slope + cut, h * 2);
      target.lineTo(side < 0 ? -w : w * 2, h * 2);
      target.closePath();
      target.clip();
      target.drawImage(image, 0, 0);
      target.restore();
    }
    return;
  }
  const vertical = type === 'Split Vertical';
  const split = Math.floor((vertical ? w : h) / 2);
  const separation = Math.round((vertical ? w * .14 : h * .18) * gap);
  if (separation < 3) {
    target.drawImage(image, 0, 0);
    return;
  }
  if (vertical) {
    target.drawImage(image, 0, 0, split, h, -separation, 0, split, h);
    target.drawImage(image, split, 0, w - split, h, split + separation, 0, w - split, h);
  } else {
    target.drawImage(image, 0, 0, w, split, 0, -separation, w, split);
    target.drawImage(image, 0, split, w, h - split, 0, split + separation, w, h - split);
  }
}

function drawChainedCombo(target, image, type, phase) {
  const { width: w, height: h } = image;
  const first = phase < .5;
  const q = first ? phase * 2 : phase * 2 - 1;
  const bump = .5 - .5 * Math.cos(q * TAU);
  let scale = 1;
  let angle = 0;
  let x = 0;
  let y = 0;
  let stretch = 1;
  if (type === 'Fade In + Zoom Out') {
    if (first) target.globalAlpha *= 1 - .7 * bump;
    else scale = 1 - .35 * bump;
  } else if (type === 'Zoom In + Fade Out') {
    if (first) scale = 1 + .3 * bump;
    else target.globalAlpha *= 1 - .7 * bump;
  } else if (type === 'Slide Left + Slide Right') {
    x = w * .5 * bump * (first ? -1 : 1);
  } else if (type === 'Bounce In + Bounce Out') {
    const hop = Math.abs(Math.sin(q * TAU)) * (1 - .45 * q);
    y = first ? -h * .2 * hop : h * .14 * hop;
    stretch = 1 - .1 * hop;
  } else {
    angle = (first ? -1 : 1) * TAU * caSmooth(q);
    scale = 1 - .22 * bump;
  }
  target.translate(w / 2 + x, h / 2 + y);
  target.rotate(angle);
  target.scale(scale, scale * stretch);
  target.drawImage(image, -w / 2, -h / 2);
}

function drawComboAnimation(target, image, type, phase, options) {
  phase -= Math.floor(phase);
  const { width: w, height: h } = image;
  const x = phase * TAU;
  const pivotY = type === 'Pendulum' ? h * .16 : h / 2;
  target.save();
  if (cameraCombos.includes(type)) {
    drawCameraCombo(target, image, type, phase, options);
    target.restore();
    return;
  }
  if (rotationCombos.includes(type)) {
    drawRotationCombo(target, image, type, phase, options);
    target.restore();
    return;
  }
  if (splitCombos.includes(type)) {
    drawSplitCombo(target, image, type, phase, options);
    target.restore();
    return;
  }
  if (chainedCombos.includes(type)) {
    drawChainedCombo(target, image, type, phase);
    target.restore();
    return;
  }
  target.translate(w / 2, pivotY);
  const motion = presetRatio(options, 'movement');
  if (type === 'Zoom') {
    const scale = 1 + .2 * (.5 - .5 * Math.cos(x)) * presetRatio(options, 'zoom');
    target.scale(scale, scale);
  } else if (type === 'Bounce') {
    const jump = Math.abs(Math.sin(x)) * motion;
    target.translate(0, -h * .15 * jump);
    target.scale(1 + .09 * jump, 1 - .13 * jump);
  } else if (type === 'Pendulum') {
    target.rotate(Math.sin(x) * .34 * motion);
  } else if (type === 'Wobble') {
    target.translate(w * .046 * Math.sin(x * 2) * motion, h * .028 * Math.sin(x * 3) * motion);
    target.rotate(.09 * Math.sin(x) * motion);
    target.transform(1, .12 * Math.sin(x * 2) * motion, .11 * Math.sin(x * 3) * motion, 1, 0, 0);
  } else {
    const rock = Math.sin(x) * motion;
    const tilt = rock * rock * .29;
    if (type === 'Rock Vertically') {
      target.translate(0, h * .1 * rock);
      target.transform(1, 0, .18 * rock, 1 - tilt, 0, 0);
    } else {
      target.translate(w * .1 * rock, 0);
      target.transform(1 - tilt, .18 * rock, 0, 1, 0, 0);
    }
  }
  target.drawImage(image, -w / 2, -pivotY);
  target.restore();
}
