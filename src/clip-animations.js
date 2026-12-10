'use strict';

// Clip animations (video / image clips): In, Out and Combo drawing, moved out of editor.js unchanged.

const fades = { Black: '#000', White: '#fff' };
const pixelateBuffer = document.createElement('canvas').getContext('2d');
const dissolveMask = document.createElement('canvas').getContext('2d');
dissolveMask.canvas.width = 64;
dissolveMask.canvas.height = 36;
const dissolvePixels = dissolveMask.createImageData(64, 36);
const animationLayers = new WeakMap();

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
  const progress = presetProgress(clamp((edge === 'entrance' ? elapsed : remaining) / durations[edge], 0, 1), options, edge === 'exit');
  const alpha = presetMotionAlpha(progress, options);
  const direction = clip[edge + 'Direction'] ?? (edge === 'entrance' ? 'Left' : 'Right');
  return { type, edge, alpha, progress, seconds: progress * durations[edge], direction, options };
}

function applyZoomAnimation(target, { type, edge, progress: t, alpha, options }) {
  const { width, height } = target.canvas;
  let x = 1;
  let y = 1;
  let shear = 0;
  const magnify = edge === 'exit' ? type === 'Zoom In' : type === 'Zoom Out';
  if (type === 'Zoom In' || type === 'Zoom Out') {
    x = y = magnify ? 1 + .75 * (1 - alpha) : .45 + .55 * alpha;
  }
  else if (type === 'Mini Zoom') {
    x = y = .87 + .13 * alpha;
    target.globalAlpha *= 1 - presetRatio(options, 'fade') * (1 - alpha);
  }
  else if (type === 'Crystal Zoom') x = y = 1 + .44 * (1 - alpha);
  else if (type === 'Bounce In' || type === 'Bounce Out') {
    const bounce = 1 - Math.abs(Math.cos(t * Math.PI * 2.7)) * (1 - t) ** 2;
    x = y = type === 'Bounce Out' ? bounce : .18 + .82 * bounce;
  } else if (type === 'Elastic In' || type === 'Elastic Out') {
    x = y = 1 - (1 - t) ** 3 * Math.cos(t * Math.PI * 3.4);
  } else if (type === 'Pop In' || type === 'Pop Out') {
    const back = t - 1;
    x = y = 1 + 2.3 * back ** 3 + 1.3 * back ** 2;
  } else if (type === 'Expand') {
    x = Math.min(1, .08 + 1.2 * alpha);
    y = .08 + .92 * alpha ** 1.55;
  } else if (type === 'Vertical Unfold') {
    y = .035 + .965 * Math.sin(t * Math.PI / 2);
    shear = (1 - alpha) * .12;
  } else if (type === 'Shrink') {
    x = y = alpha ** .68;
  } else if (type === 'Collapse') {
    x = .025 + .975 * t ** .53;
    y = t ** 2.3;
  }
  const zoom = presetRatio(options, 'zoom');
  if (zoom !== 1) {
    x = Math.max(0, 1 + (x - 1) * zoom);
    y = Math.max(0, 1 + (y - 1) * zoom);
    shear *= zoom;
  }
  target.translate(width / 2, height / 2);
  target.transform(x, shear, 0, y, 0, 0);
  target.translate(-width / 2, -height / 2);
}

function clipDirectionalReveal(target, x, y, progress, slope) {
  const { width: w, height: h } = target.canvas;
  target.beginPath();
  if (x) {
    const edge = w * (x < 0 ? progress : 1 - progress);
    const wall = x < 0 ? 0 : w;
    target.moveTo(wall, 0);
    target.lineTo(edge + w * slope, 0);
    target.lineTo(edge - w * slope, h);
    target.lineTo(wall, h);
  } else {
    const edge = h * (y < 0 ? progress : 1 - progress);
    const wall = y < 0 ? 0 : h;
    target.moveTo(0, wall);
    target.lineTo(0, edge + h * slope);
    target.lineTo(w, edge - h * slope);
    target.lineTo(w, wall);
  }
  target.closePath();
  target.clip();
}

function applySlideAnimation(target, { type, edge, progress, alpha, options }) {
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
    const travel = 1 - alpha;
    target.translate(width * (.5 + travel * .86 * distance), height * (.5 - travel * .93 * distance));
    target.rotate(-.24 * travel);
    target.scale(1 - .26 * travel, 1 - .26 * travel);
    target.translate(-width / 2, -height / 2);
    return;
  }
  const words = type.split(' ');
  const direction = words[words.length - 1];
  const family = words[0];
  const [x, y] = motionDirections[direction];
  if (family === 'Wipe' || (leaving && family === 'Swipe')) {
    const slope = family === 'Swipe' ? Math.sin(Math.PI * alpha) * .16 : 0;
    clipDirectionalReveal(target, x, y, alpha, slope);
    return;
  }
  if (family === 'Swipe') {
    const w = x ? width * alpha : width;
    const h = y ? height * alpha : height;
    target.beginPath();
    target.rect(x < 0 ? width - w : 0, y < 0 ? height - h : 0, w, h);
    target.clip();
    return;
  }
  if (family === 'Slide') {
    const travel = leaving ? 1 - alpha : alpha - 1;
    target.translate(x * width * travel * distance, y * height * travel * distance);
    return;
  }
  const offset = (leaving ? 1 : -1) * (2.4 * remaining ** 3 - 1.4 * remaining ** 2);
  const stretch = .16 * Math.sin(progress * Math.PI);
  target.translate(width * (.5 + x * offset * distance), height * (.5 + y * offset * distance));
  target.scale(1 + Math.abs(x) * stretch, 1 + Math.abs(y) * stretch);
  target.translate(-width / 2, -height / 2);
}

function applyRotationEntrance(target, { type, progress, alpha, options }) {
  const { width: w, height: h } = target.canvas;
  const remaining = 1 - alpha;
  if (type === 'Flip') {
    const angle = remaining * Math.PI;
    target.translate(w / 2, h / 2);
    target.transform(Math.cos(angle), .11 * Math.sin(angle), 0, 1, 0, 0);
    target.translate(-w / 2, -h / 2);
    target.filter = 'brightness(' + (.65 + .35 * alpha) + ')';
    return;
  }
  const hinged = type === 'Swing In' || type === 'Pendulum Swing';
  const pivotY = hinged ? h * .11 : h / 2;
  let angle;
  let scale = 1;
  let rise = 0;
  if (type === 'Rotate') {
    angle = -remaining * Math.PI / 2;
  } else if (type === 'Spin In') {
    angle = -remaining * Math.PI * 2;
    scale = .18 + .82 * alpha;
  } else if (type === 'Spin Up') {
    angle = remaining * Math.PI * 1.5;
    scale = .7 + .3 * alpha;
    rise = h * .85 * remaining;
  } else {
    const swings = type === 'Swing In' ? 1.4 : 3.6;
    angle = -Math.cos(progress * Math.PI * swings) * remaining ** 1.45 * (type === 'Swing In' ? .92 : .66);
  }
  target.translate(w / 2, pivotY + rise);
  target.rotate(angle * presetRatio(options, 'turn'));
  target.scale(scale, scale);
  target.translate(-w / 2, -pivotY);
}

function applyRotationExit(target, { type, alpha, progress, options }) {
  const { width: w, height: h } = target.canvas;
  const travel = 1 - alpha;
  let angle = 0;
  let scale = 1;
  let drop = 0;
  let pivot = h / 2;
  target.globalAlpha *= clamp(progress * 4, 0, 1);
  switch (type) {
    case 'Rotate Out':
      angle = travel * Math.PI / 2;
      scale = 1 - .35 * travel;
      break;
    case 'Spin Out':
      angle = travel * Math.PI * 2;
      scale = alpha;
      break;
    case 'Spin Down':
      angle = travel * Math.PI * 1.5;
      drop = h * travel;
      scale = 1 - .45 * travel;
      break;
    case 'Fall Down':
      drop = h * 1.15 * travel ** 2;
      angle = .28 * travel;
      break;
    case 'Flip': {
      const turn = travel * Math.PI / 2;
      target.translate(w / 2, h / 2);
      target.transform(Math.cos(turn), -.18 * Math.sin(turn), 0, 1, 0, 0);
      target.translate(-w / 2, -h / 2);
      target.filter = 'brightness(' + (1 - .35 * travel) + ')';
      return;
    }
    case 'Swing Out':
      pivot = h * .08;
      angle = -travel * Math.PI * .68;
      break;
    case 'Pendulum Swing':
      pivot = h * .08;
      angle = Math.sin(travel * Math.PI * 3) * travel * 1.15;
      scale = 1 - .7 * travel;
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
    const distance = amount * presetRatio(animation.options, 'travel');
    target.translate(x * width * .32 * distance, y * height * .32 * distance);
  } else if (animation.type === 'Blur' || animation.type === 'Focus') {
    const focus = animation.type === 'Focus';
    const radius = Math.min(width, height) * amount * (focus ? .032 : .056) * presetRatio(animation.options, 'radius');
    target.filter = 'blur(' + radius + 'px)';
    if (focus) {
      const bump = amount * .07;
      target.translate(-width * bump / 2, -height * bump / 2);
      target.scale(1 + bump, 1 + bump);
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

function dissolveClipLayer(layer, alpha) {
  const { data } = dissolvePixels;
  for (let i = 0; i < data.length; i += 4) {
    const threshold = ((Math.imul((i / 4 + 1) ^ 0x9e37, 0x45d9f3b) ^ (i << 13)) >>> 0) / 4294967296;
    data[i + 3] = 255 * clamp((alpha - threshold * .9) / .1, 0, 1);
  }
  dissolveMask.putImageData(dissolvePixels, 0, 0);
  layer.save();
  layer.imageSmoothingEnabled = false;
  layer.globalCompositeOperation = 'destination-in';
  layer.drawImage(dissolveMask.canvas, 0, 0, layer.canvas.width, layer.canvas.height);
  layer.restore();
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

function drawCrystalFacets(target, image, progress) {
  const { width: w, height: h } = image;
  const pulse = (1 - progress) * .7;
  const facets = [
    [[0, 0], [.43, 0], [.25, .54], [0, .36]],
    [[.43, 0], [1, 0], [.78, .49], [.25, .54]],
    [[0, .36], [.25, .54], [.56, 1], [0, 1]],
    [[.25, .54], [.78, .49], [1, 1], [.56, 1]],
    [[.78, .49], [1, 0], [1, 1]]
  ];
  for (const [index, points] of facets.entries()) {
    target.save();
    target.beginPath();
    target.moveTo(points[0][0] * w, points[0][1] * h);
    for (const [x, y] of points.slice(1)) target.lineTo(x * w, y * h);
    target.closePath();
    target.clip();
    target.globalAlpha = pulse;
    target.drawImage(image, Math.sin(index * 2.4) * w * pulse * .16, Math.cos(index * 1.8) * h * pulse * .15);
    target.restore();
  }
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

function drawCurlExit(target, image, { type, alpha, options }) {
  const { width: w, height: h } = image;
  const travel = 1 - alpha;
  if (travel < .0001) {
    target.drawImage(image, 0, 0);
    return;
  }
  if (!alpha) return;
  const peeling = type === 'Peel Off';
  const depth = presetRatio(options, 'curl');
  const bands = Math.min(28, Math.ceil(h / 9));
  const strips = 8;
  const turn = Math.PI * (.5 + (peeling ? .37 : .26) * travel);
  const flatPage = new Path2D();
  const softShadow = new Path2D();
  const deepShadow = new Path2D();
  const highlight = new Path2D();
  const back = new Path2D();
  flatPage.moveTo(0, 0);
  const page = cutoutLayer(target.canvas);
  const arc = Array.from({ length: strips }, (_, index) => {
    const position = index / strips;
    const theta = turn * (position + .5 / strips);
    return { position, start: Math.sin(turn * position), end: Math.sin(turn * (index + 1) / strips),
      tone: theta > 1.18 ? softShadow : theta > .47 ? highlight : null };
  });
  for (let i = 0; i < bands; i++) {
    const y = Math.round(h * i / bands);
    const height = Math.round(h * (i + 1) / bands) - y;
    const row = (i + .5) / bands;
    const edge = clamp(alpha + travel * alpha * (peeling ? 2 * (row - .5) : .8 * (1 - row ** 2)), 0, 1);
    const bend = w * Math.min(edge, .55 * Math.sqrt(travel) * alpha * depth);
    const flat = w * edge - bend;
    const shade = Math.min(flat, bend * .18);
    flatPage.lineTo(flat, y);
    flatPage.lineTo(flat, y + height);
    softShadow.rect(flat - shade, y, shade / 2, height);
    deepShadow.rect(flat - shade / 2, y, shade / 2, height);
    if (!bend) continue;
    const backEdge = flat + bend * Math.sin(turn);
    for (const { position, start, end, tone } of arc) {
      const width = bend * Math.abs(end - start);
      if (width < .05) continue;
      const origin = flat + bend * position;
      const x = flat + bend * start;
      if (end >= start) {
        page.drawImage(image, origin, y, bend / strips, height, x, y, width, height);
        tone?.rect(x, y, Math.max(0, Math.min(width, backEdge - x)), height);
      } else {
        page.save();
        page.translate(x, y);
        page.scale(-1, 1);
        page.drawImage(image, origin, y, bend / strips, height, 0, 0, width, height);
        page.restore();
        back.rect(x - width, y, width, height);
      }
    }
  }
  flatPage.lineTo(0, h);
  flatPage.closePath();
  page.save();
  page.clip(flatPage);
  page.drawImage(image, 0, 0);
  page.restore();
  // Paint the projected lighting through the paper's alpha in a few full-path passes.
  page.save();
  page.globalCompositeOperation = 'source-atop';
  for (const [path, color, strength] of [[softShadow, '#151727', .15], [deepShadow, '#151727', .39],
      [highlight, '#ffefd6', .22], [back, '#a8a9bc', .44]]) {
    page.fillStyle = color;
    page.globalAlpha = strength * Math.sqrt(travel);
    page.fill(path);
  }
  page.restore();
  target.drawImage(page.canvas, 0, 0);
}

function drawWhirlwindExit(target, image, { alpha }) {
  const { width: w, height: h } = image;
  const travel = 1 - alpha;
  const bands = 36;
  target.translate(w / 2, h / 2);
  target.scale(alpha, alpha);
  target.globalAlpha *= clamp(alpha * 4, 0, 1);
  for (let i = 0; i < bands; i++) {
    const y = Math.round(h * i / bands);
    const height = Math.round(h * (i + 1) / bands) - y;
    if (!height) continue;
    target.save();
    target.rotate(travel * (Math.PI * 2 + i / bands * 3));
    target.drawImage(image, 0, y, w, height, -w / 2, y - h / 2, w, height);
    target.restore();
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

function drawColorSeparation(target, image, amount, radial, displacement = 1) {
  const { width: w, height: h } = image;
  const channel = cutoutLayer(target.canvas);
  const opacity = target.globalAlpha;
  target.drawImage(image, 0, 0);
  target.globalCompositeOperation = 'screen';
  for (const [color, sign] of [['#ff0000', -1], ['#0000ff', 1]]) {
    channel.clearRect(0, 0, w, h);
    channel.drawImage(image, 0, 0);
    channel.globalCompositeOperation = 'multiply';
    channel.fillStyle = color;
    channel.fillRect(0, 0, w, h);
    channel.globalCompositeOperation = 'destination-in';
    channel.drawImage(image, 0, 0);
    channel.globalCompositeOperation = 'source-over';
    target.globalAlpha = opacity * amount * .8;
    if (radial) {
      const scale = 1 + sign * amount * .13 * displacement;
      target.drawImage(channel.canvas, w * (1 - scale) / 2, h * (1 - scale) / 2, w * scale, h * scale);
    } else {
      target.drawImage(channel.canvas, sign * w * amount * .045 * displacement, -sign * h * amount * .011 * displacement);
    }
  }
}

function drawGlitchAnimation(target, image, { type, edge, alpha, seconds, progress, options }) {
  const { width: w, height: h } = image;
  const amount = 1 - alpha;
  if (edge === 'exit') target.globalAlpha *= clamp(progress * 2.5, 0, 1);
  const opacity = target.globalAlpha;
  const displacement = presetRatio(options, 'shift');
  if (type === 'RGB Shift' || type === 'Chromatic Aberration') {
    drawColorSeparation(target, image, amount, type === 'Chromatic Aberration', displacement);
    return;
  }
  if (type === 'Glitch In' || type === 'Glitch Out' || type === 'Warp In' || type === 'Warp Out') {
    const glitch = type === 'Glitch In' || type === 'Glitch Out';
    const strips = glitch ? 15 : 45;
    const phase = Math.floor(seconds * 18);
    for (let i = 0; i < strips; i++) {
      const y = Math.round(i * h / strips);
      const rows = Math.round((i + 1) * h / strips) - y;
      if (!rows) continue;
      const wave = glitch ? Math.sin(i * 3.28 + phase * 1.67) : Math.sin(i * .29 + progress * 5.2);
      const shift = wave * w * amount * (glitch ? .095 : .13) * displacement;
      target.globalAlpha = opacity * (glitch && (i + phase) % 5 === 0 ? 1 - .66 * amount : 1);
      target.drawImage(image, 0, y, w, rows, shift, y, w, rows);
    }
    return;
  }
  if (type === 'Vertical Shake' || type === 'Horizontal Shake') {
    const wave = Math.cos(seconds * 48) * amount * displacement;
    target.translate(type === 'Horizontal Shake' ? w * .095 * wave : 0, type === 'Vertical Shake' ? h * .12 * wave : 0);
  } else if (type === 'Stretch Out') {
    target.translate(-w * amount * .55, h * amount * .5);
    target.scale(1 + amount * 1.1, alpha);
  } else if (type === 'Stretch In') {
    const x = .33 + .67 * alpha;
    const y = 1 + .38 * amount;
    target.translate(w * (1 - x) / 2, h * (1 - y) / 2);
    target.scale(x, y);
  } else {
    const strobe = type === 'Strobe Blink';
    seconds *= presetRatio(options, 'speed');
    const wave = strobe ? Number((seconds * 2.8) % 1 < .32)
      : (.5 + .5 * Math.cos(seconds * 13 + Math.sin(seconds * 4) * .7)) ** 2;
    target.globalAlpha = opacity * (1 - (strobe ? .54 : .42) * wave * amount);
    target.filter = 'brightness(' + (1 - .18 * wave * amount) + ')';
  }
  target.drawImage(image, 0, 0);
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

function drawSignalExit(target, image, animation) {
  const { width: w, height: h } = image;
  const { type, alpha, progress } = animation;
  const amount = 1 - alpha;
  target.globalAlpha *= clamp(progress * 2.5, 0, 1);
  if (type === 'TV Off') {
    const width = w * clamp(alpha / .4, 0, 1);
    const height = h * Math.max(.006, clamp((alpha - .4) / .6, 0, 1) ** 2);
    target.filter = 'brightness(' + (1 + 3 * Math.sin(Math.PI * amount)) + ')';
    target.drawImage(image, (w - width) / 2, (h - height) / 2, width, height);
  } else if (type === 'Shatter') {
    if (amount < .005) target.drawImage(image, 0, 0);
    else drawShatterExit(target, image, amount * presetRatio(animation.options, 'shift'));
  } else if (type === 'Pixelate Out') {
    const block = 1 + 54 * amount ** 2 * presetRatio(animation.options, 'pixel');
    const width = Math.max(1, Math.round(w / block));
    const height = Math.max(1, Math.round(h / block));
    if (pixelateBuffer.canvas.width !== width) pixelateBuffer.canvas.width = width;
    if (pixelateBuffer.canvas.height !== height) pixelateBuffer.canvas.height = height;
    pixelateBuffer.clearRect(0, 0, width, height);
    pixelateBuffer.drawImage(image, 0, 0, width, height);
    target.imageSmoothingEnabled = false;
    target.drawImage(pixelateBuffer.canvas, 0, 0, w, h);
  } else {
    const flash = Math.sin(Math.PI * amount) ** 6;
    target.filter = 'brightness(' + (1 + flash * 6) + ') contrast(' + (1 - flash * .5) + ')';
    target.drawImage(image, 0, 0);
  }
}

function drawProjectedStrips(target, image, project, vertical = false) {
  const { width: w, height: h } = image;
  const axis = vertical ? h : w;
  const cross = vertical ? w : h;
  const strips = Math.min(140, Math.max(32, Math.ceil(axis / 10)));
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

function drawPerspectiveEntrance(target, image, { type, alpha, progress }) {
  const { width: w, height: h } = image;
  const remaining = 1 - alpha;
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
    const s = Math.sin(angle);
    const camera = w * 2.8;
    const project = (x, z) => {
      const scale = (camera - cx) / (camera + x * s - z * c) * (.65 + .35 * alpha);
      return { position: cx + (x * c + z * s) * scale, scale };
    };
    target.globalAlpha = remaining * .58;
    target.filter = 'brightness(.63)';
    drawProjectedStrips(target, image, u => project(-cx, w * (u - .5)));
    target.globalAlpha = 1;
    target.filter = 'brightness(' + (1 - .2 * s) + ')';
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

function drawAnimationLayer(target, layer, animation) {
  if (animation.type === 'Dissolve') dissolveClipLayer(layer, animation.alpha);
  target.save();
  if (perspectiveAnimations.includes(animation.type)) {
    drawPerspectiveEntrance(target, layer.canvas, animation);
  } else if (animation.edge === 'exit' && ['TV Off', 'Shatter', 'Pixelate Out', 'Flash Out'].includes(animation.type)) {
    drawSignalExit(target, layer.canvas, animation);
  } else if ((animation.edge === 'exit' ? glitchExitAnimations : glitchAnimations).includes(animation.type)) {
    drawGlitchAnimation(target, layer.canvas, animation);
  } else if (animation.type === 'Page Turn') {
    drawPageTurn(target, layer.canvas, animation.alpha);
  } else if (animation.edge === 'exit' && (animation.type === 'Curl Away' || animation.type === 'Peel Off')) {
    drawCurlExit(target, layer.canvas, animation);
  } else if (animation.edge === 'exit' && animation.type === 'Whirlwind') {
    drawWhirlwindExit(target, layer.canvas, animation);
  } else if (animation.type === 'Fold In' || animation.type === 'Fold Out') {
    if (animation.type === 'Fold Out') target.globalAlpha *= clamp(animation.progress * 4, 0, 1);
    drawFoldEntrance(target, layer.canvas, animation.alpha, presetRatio(animation.options, 'fold'));
  } else {
    applyClipAnimation(target, animation);
    target.drawImage(layer.canvas, 0, 0);
    if (animation.type === 'Crystal Zoom') drawCrystalFacets(target, layer.canvas, animation.alpha);
  }
  target.restore();
}

function drawCameraCombo(target, image, type, progress, options) {
  const { width: w, height: h } = image;
  const smooth = progress * progress * (3 - 2 * progress);
  const beat = Math.sin(progress * Math.PI);
  const phase = progress * Math.PI * 2;
  const travel = presetRatio(options, 'travel');
  if (type === '3D Zoom Pulse' || type === '3D Zoom Pro') {
    const pro = type === '3D Zoom Pro';
    const angle = pro ? -.58 + smooth * 1.06 : -.24 * (1 - smooth);
    const camera = w * 2.4;
    const zoom = 1 + ((pro ? .85 : .78) + smooth * (pro ? .48 : .42) - 1) * presetRatio(options, 'zoom');
    const project = u => {
      const x = w * (u - .5);
      const scale = zoom * camera / (camera - x * Math.sin(angle));
      const offset = pro ? h * (.12 * Math.sin(phase) * (u - .5) - .047 * beat) : 0;
      return { position: w / 2 + x * Math.cos(angle) * scale, scale, offset };
    };
    drawProjectedStrips(target, image, project);
    return;
  }
  if (type === 'Distort Left' || type === 'Distort Right') {
    const direction = type.endsWith('Left') ? -1 : 1;
    const project = u => ({
      position: w * (u + direction * beat * (.53 * u * (1 - u) + .046)),
      scale: 1 + direction * (u - .5) * beat * .52,
      offset: h * direction * (u - .5) * beat * .12
    });
    drawProjectedStrips(target, image, project);
    return;
  }
  target.translate(w / 2, h / 2);
  if (type === 'Stretch and Distort') {
    target.transform(1 + .22 * beat, -.16 * Math.sin(phase), .24 * Math.sin(phase), 1 - .21 * beat, 0, 0);
  } else if (type === 'Train') {
    const track = progress ** 1.25 - .5;
    const bob = Math.sin(phase * 4) * .017 + Math.sin(phase * 2) * .012;
    target.translate(w * (.28 * track + .013 * Math.sin(phase * 3)) * travel, h * bob);
    target.rotate(.062 * Math.sin(phase - .8));
    const zoom = 1.055 + .24 * smooth;
    target.scale(zoom, zoom);
  } else {
    const direction = type === 'Pan Left' ? -1 : 1;
    target.translate(w * .24 * (smooth - .5) * direction * travel, 0);
    target.scale(1.18, 1.18);
  }
  target.drawImage(image, -w / 2, -h / 2);
}

function drawSwirl(target, image, twist, falloff = 1) {
  const { width: w, height: h } = image;
  const radius = Math.hypot(w, h) / 2;
  const rings = 12;
  for (let i = 0; i < rings; i++) {
    target.save();
    target.translate(w / 2, h / 2);
    target.beginPath();
    target.arc(0, 0, radius * (i + 1) / rings, 0, Math.PI * 2);
    if (i) target.arc(0, 0, radius * i / rings, 0, Math.PI * 2);
    target.clip('evenodd');
    const angle = (1 - i / rings) ** falloff * twist;
    target.rotate(angle);
    const c = Math.abs(Math.cos(angle));
    const s = Math.abs(Math.sin(angle));
    const scale = Math.max(c + s * h / w, c + s * w / h);
    target.scale(scale, scale);
    target.drawImage(image, -w / 2, -h / 2);
    target.restore();
  }
}

function drawRotationCombo(target, image, type, progress, options) {
  const { width: w, height: h } = image;
  const phase = progress * Math.PI * 2;
  const smooth = progress * progress * (3 - 2 * progress);
  const turn = presetRatio(options, 'turn');
  if (type === 'Twirl' || type === 'Whirl') {
    const twirl = type === 'Twirl';
    const twist = twirl ? Math.sin(phase) * 2.2 : Math.sin(Math.PI * progress) * 3.45;
    drawSwirl(target, image, twist * turn, twirl ? 2.6 : .72);
    return;
  }
  let x = 0;
  let y = 0;
  let rotation = 0;
  let sx = 1;
  let sy = 1;
  const pivot = type === 'Pirate Ship' ? h * .16 : h / 2;
  if (type === 'Spinning Top') {
    rotation = phase * 2;
    sx = .86 + .1 * Math.abs(Math.cos(phase * 2));
    sy = .86 + .12 * Math.abs(Math.sin(phase * 2));
    y = h * .028 * Math.sin(phase * 3);
  } else if (type === 'Spin and Zoom') {
    rotation = -phase;
    sx = sy = .57 + .69 * smooth;
  } else if (type === 'Spin Rise' || type === 'Spin Fall') {
    const sign = type === 'Spin Rise' ? -1 : 1;
    y = sign * h * .49 * (smooth - .5);
    rotation = sign * phase * 1.1;
    sx = sy = .82 + .12 * Math.sin(progress * Math.PI);
  } else if (type === 'Flip Over') {
    sx = Math.cos(phase * 2);
    sy = .89 + .11 * Math.abs(sx);
    target.filter = 'brightness(' + (.69 + .31 * Math.max(0, sx)) + ')';
  } else if (type === 'Roll') {
    x = w * .60 * (progress - .5);
    y = h * .08;
    rotation = phase;
    sx = sy = .79;
  } else if (type === 'Ferris Wheel') {
    x = w * .17 * Math.sin(phase);
    y = -h * .23 * Math.cos(phase);
    rotation = .12 * Math.sin(phase);
    sx = sy = .76 + .1 * Math.cos(phase);
  } else if (type === 'Pirate Ship') {
    rotation = .64 * Math.sin(phase * 1.5 - .8);
    sx = sy = .87;
  } else {
    x = w * .42 * (smooth - .5);
    y = h * (.20 * Math.sin(phase * 1.5) - .08 * Math.cos(phase));
    rotation = .52 * Math.cos(phase * 1.5);
    sx = sy = .66 + .31 * progress;
  }
  target.translate(w / 2 + x, pivot + y);
  target.rotate(rotation * turn);
  target.scale(sx, sy);
  target.drawImage(image, -w / 2, -pivot);
}

function drawSplitCombo(target, image, type, progress, options) {
  const { width: w, height: h } = image;
  const opening = Math.sin(Math.PI * progress);
  const gap = opening * presetRatio(options, 'split');
  if (type === 'Unfold') {
    const unfold = progress * progress * (3 - 2 * progress);
    drawFoldEntrance(target, image, .08 + .92 * unfold, presetRatio(options, 'fold'));
    return;
  }
  if (type === 'Enlarge') {
    const scale = 1 + (.54 * (1 - (1 - progress) ** 2) + .06 * opening) * presetRatio(options, 'zoom');
    target.drawImage(image, w * (1 - scale) / 2, h * (1 - scale) / 2, w * scale, h * scale);
    return;
  }
  if (type === 'Bisect') {
    const top = w * .30;
    const bottom = w * .68;
    for (const side of [-1, 1]) {
      target.save();
      target.translate(side * w * .11 * gap, -side * h * .065 * gap);
      target.beginPath();
      target.moveTo(top, 0);
      target.lineTo(bottom, h);
      target.lineTo(side < 0 ? 0 : w, h);
      target.lineTo(side < 0 ? 0 : w, 0);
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
  if (vertical) {
    target.drawImage(image, 0, 0, split, h, -separation, 0, split, h);
    target.drawImage(image, split, 0, w - split, h, split + separation, 0, w - split, h);
  } else {
    target.drawImage(image, 0, 0, w, split, 0, -separation, w, split);
    target.drawImage(image, 0, split, w, h - split, 0, split + separation, w, h - split);
  }
}

function drawChainedCombo(target, image, type, progress) {
  const { width: w, height: h } = image;
  const entering = progress < .5;
  const phase = entering ? progress * 2 : (progress - .5) * 2;
  const ease = phase * phase * (3 - 2 * phase);
  let scale = 1;
  let angle = 0;
  let x = 0;
  let y = 0;
  let stretch = 1;
  if (type === 'Fade In + Zoom Out') {
    if (entering) target.globalAlpha = ease;
    else scale = 1 - .42 * ease;
  } else if (type === 'Zoom In + Fade Out') {
    if (entering) scale = .55 + .45 * ease;
    else target.globalAlpha = 1 - ease;
  } else if (type === 'Slide Left + Slide Right') {
    x = w * (entering ? 1 - ease : ease);
  } else if (type === 'Bounce In + Bounce Out') {
    const t = entering ? phase : 1 - phase;
    const displacement = Math.abs(Math.cos(t * Math.PI * 2.8)) * (1 - t) ** 2;
    y = h * displacement * (entering ? -1 : 1);
    stretch = 1 - .12 * Math.sin(Math.PI * t) * Math.abs(Math.sin(t * Math.PI * 3));
  } else {
    angle = -Math.PI * 2 * (entering ? ease : 1 - ease);
    scale = 1 - .22 * Math.sin(Math.PI * phase);
    stretch = 1 - .14 * Math.sin(Math.PI * phase) * Math.cos(angle);
  }
  target.translate(w / 2 + x, h / 2 + y);
  target.rotate(angle);
  target.scale(scale, scale * stretch);
  target.drawImage(image, -w / 2, -h / 2);
}

function drawComboAnimation(target, image, type, progress, options) {
  progress = presetProgress(progress, options);
  const { width: w, height: h } = image;
  const phase = progress * Math.PI * 2;
  const pivotY = type === 'Pendulum' ? h * .16 : h / 2;
  target.save();
  if (cameraCombos.includes(type)) {
    drawCameraCombo(target, image, type, progress, options);
    target.restore();
    return;
  }
  if (rotationCombos.includes(type)) {
    drawRotationCombo(target, image, type, progress, options);
    target.restore();
    return;
  }
  if (splitCombos.includes(type)) {
    drawSplitCombo(target, image, type, progress, options);
    target.restore();
    return;
  }
  if (chainedCombos.includes(type)) {
    drawChainedCombo(target, image, type, progress);
    target.restore();
    return;
  }
  target.translate(w / 2, pivotY);
  const motion = presetRatio(options, 'movement');
  if (type === 'Zoom') {
    const smooth = progress * progress * (3 - 2 * progress);
    const scale = 1 + (.84 + .36 * smooth - 1) * presetRatio(options, 'zoom');
    target.scale(scale, scale);
  } else if (type === 'Bounce') {
    const jump = Math.abs(Math.sin(phase)) * (1 - .6 * progress) * motion;
    target.translate(0, -h * .15 * jump);
    target.scale(1 + .09 * jump, 1 - .13 * jump);
  } else if (type === 'Pendulum') {
    target.rotate(Math.sin(phase * 1.5) * .34 * (1 - .45 * progress) * motion);
  } else if (type === 'Wobble') {
    target.translate(w * .046 * Math.sin(phase * 2) * motion, h * .028 * Math.cos(phase * 2) * motion);
    target.rotate(.09 * Math.cos(phase * 2) * motion);
    target.transform(1, .12 * Math.sin(phase * 2) * motion, .11 * Math.cos(phase * 2) * motion, 1, 0, 0);
  } else {
    const rock = Math.sin(phase) * motion;
    const tilt = Math.abs(rock) * .29;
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
