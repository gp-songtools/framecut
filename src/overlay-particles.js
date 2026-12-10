'use strict';

// Animated overlays (Sparkles, Confetti, Floating Hearts): seeded, stratified particle fields drawn into a
// frame-shaped area (width = canvas width / box size, height = canvas height / box size, so Size 100% covers the
// frame). Every frame is a pure function of clip time. The cycle counts are rounded so each particle completes a
// whole number of cycles over the clip: the field wraps seamlessly at the clip's end.

const overlayAnimationPresets = ['Sparkles', 'Confetti', 'Floating Hearts'];
const confettiColors = ['#ff3b5c', '#ffd23f', '#2ee6a6', '#3aa0ff', '#b86bff', '#ff8a1f', '#ff6fb5', '#f4f7ff'];
const heartColors = [['#ff8fb0', '#ff2d6b'], ['#ff6f91', '#e0184f'], ['#ffb3c9', '#ff5a8a'], ['#ff7aa8', '#d1245f'], ['#ffc2a8', '#ff6b6b']];
const overlaySpriteCache = new Map();

function ovHash(i, salt) {
  let h = Math.imul(i + 1, 374761393) + Math.imul(salt + 1, 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Whole cycles of a movement over the loop (never zero, so every particle moves).
const ovCycles = (rate, loop) => Math.max(1, Math.round(rate * loop));
const ovFract = value => value - Math.floor(value);

// Jittered grid: about `target` cells, shaped like the area, one particle per cell.
function overlayGrid(target, width, height) {
  const cols = Math.max(1, Math.round(Math.sqrt(target * width / height)));
  const rows = Math.max(1, Math.round(target / cols));
  return { cols, rows, count: cols * rows };
}

function overlaySprite(key, size, paint) {
  let sprite = overlaySpriteCache.get(key);
  if (!sprite) {
    sprite = document.createElement('canvas');
    sprite.width = sprite.height = size;
    paint(sprite.getContext('2d'), size);
    overlaySpriteCache.set(key, sprite);
  }
  return sprite;
}

function glintSprite(tint) {
  return overlaySprite('glint' + tint, 96, (c, size) => {
    const mid = size / 2;
    const glow = c.createRadialGradient(mid, mid, 0, mid, mid, mid);
    glow.addColorStop(0, 'rgba(255,255,255,.95)');
    glow.addColorStop(.12, tint + 'cc');
    glow.addColorStop(.45, tint + '33');
    glow.addColorStop(1, tint + '00');
    c.fillStyle = glow;
    c.fillRect(0, 0, size, size);
    c.fillStyle = '#fff';
    for (const [rotation, reach] of [[0, 1], [Math.PI / 4, .5]]) {
      c.save();
      c.translate(mid, mid);
      c.rotate(rotation);
      c.beginPath();
      c.moveTo(0, -mid * .96 * reach);
      c.quadraticCurveTo(size * .03, -size * .03, mid * .96 * reach, 0);
      c.quadraticCurveTo(size * .03, size * .03, 0, mid * .96 * reach);
      c.quadraticCurveTo(-size * .03, size * .03, -mid * .96 * reach, 0);
      c.quadraticCurveTo(-size * .03, -size * .03, 0, -mid * .96 * reach);
      c.fill();
      c.restore();
    }
  });
}

function heartSprite(index, soft) {
  return overlaySprite('heart' + index + soft, 128, (c, size) => {
    const [light, dark] = heartColors[index];
    if (soft) c.filter = 'blur(' + soft + 'px)';
    c.translate(size / 2, size / 2 + 3);
    c.scale(size / 120, size / 120);
    const heart = new Path2D('M0 44 C-58 6 -52 -38 -25 -39 C-11 -39 -4 -31 0 -22 C4 -31 11 -39 25 -39 C52 -38 58 6 0 44 Z');
    const fill = c.createLinearGradient(0, -40, 0, 44);
    fill.addColorStop(0, light);
    fill.addColorStop(1, dark);
    c.fillStyle = fill;
    c.fill(heart);
    if (!soft) {
      c.save();
      c.clip(heart);
      c.fillStyle = 'rgba(255,255,255,.4)';
      c.beginPath();
      c.ellipse(-20, -24, 22, 11, -.55, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }
  });
}

function overlayCell(grid, i, saltX, saltY) {
  const col = i % grid.cols;
  const row = Math.floor(i / grid.cols);
  return [(col + .12 + .76 * ovHash(i, saltX)) / grid.cols, (row + .12 + .76 * ovHash(i, saltY)) / grid.rows];
}

// area: { width, height } in box units; loop: clip length in seconds; elapsed: seconds into the clip.
function drawOverlayParticles(target, preset, elapsed, options, area = { width: 1, height: 1 }, loop = 3) {
  loop = Math.max(.25, loop);
  const speed = presetRatio(options, 'speed');
  const density = presetRatio(options, 'density');
  const size = presetRatio(options, 'particle');
  const phase = elapsed / loop;
  const draw = { Confetti: drawConfettiField, Sparkles: drawSparkleField, 'Floating Hearts': drawHeartField }[preset];
  if (!draw) return;
  target.save();
  draw(target, { phase, loop, speed, density, size, ...area });
  target.restore();
}

function drawConfettiField(c, { phase, loop, speed, density, size, width, height }) {
  const grid = overlayGrid(55 * density, width, height);
  const margin = .07;
  const span = height + margin * 2;
  for (let i = 0; i < grid.count; i++) {
    const [gx, gy] = overlayCell(grid, i, 1, 2);
    const depth = ovHash(i, 3);
    const fall = ovCycles((.3 + .35 * depth) * speed, loop);
    const y = -height / 2 - margin + ovFract(gy + fall * phase) * span;
    const edge = Math.min(1, (y + height / 2 + margin) / margin, (height / 2 + margin - y) / margin);
    const sway = ovCycles((.35 + .5 * ovHash(i, 4)) * speed, loop);
    const x = (gx - .5) * width + Math.sin(Math.PI * 2 * (sway * phase + ovHash(i, 5))) * (.012 + .03 * ovHash(i, 6));
    const spin = ovCycles((.5 + 1.2 * ovHash(i, 7)) * speed, loop) * (ovHash(i, 8) < .5 ? -1 : 1);
    const flip = ovCycles((.8 + 1.6 * ovHash(i, 9)) * speed, loop);
    const flipAngle = Math.PI * 2 * (flip * phase + ovHash(i, 10));
    const squash = Math.cos(flipAngle);
    const strip = ovHash(i, 11) < .4;
    const scale = (.7 + .5 * depth) * size;
    const w = (strip ? .11 : .055) * scale;
    const h = (strip ? .02 : .034) * scale;
    const color = confettiColors[Math.floor(ovHash(i, 12) * confettiColors.length)];
    c.save();
    c.translate(x, y);
    c.rotate(Math.PI * 2 * (spin * phase + ovHash(i, 13)));
    c.scale(1, Math.max(.1, Math.abs(squash)));
    c.globalAlpha *= edge;
    c.fillStyle = color;
    c.fillRect(-w / 2, -h / 2, w, h);
    c.fillStyle = squash < 0 ? 'rgba(20,10,40,.28)' : 'rgba(255,255,255,.22)';
    c.fillRect(-w / 2, -h / 2, w, h);
    c.restore();
  }
}

function drawSparkleField(c, { phase, loop, speed, density, size, width, height }) {
  const grid = overlayGrid(46 * density, width, height);
  const tints = ['#ffe9a3', '#bfe3ff', '#ffc9f0', '#ffffff'];
  for (let i = 0; i < grid.count; i++) {
    const [gx, gy] = overlayCell(grid, i, 21, 22);
    const depth = ovHash(i, 23);
    const rate = ovCycles((.35 + .8 * (1 - depth * .6) * ovHash(i, 24)) * speed, loop);
    const cycle = ovFract(rate * phase + ovHash(i, 25));
    const pulse = Math.sin(Math.PI * cycle) ** 4;
    if (pulse < .02) continue;
    const drift = ovCycles(.25 * speed, loop);
    const x = (gx - .5) * width + Math.sin(Math.PI * 2 * (drift * phase + ovHash(i, 26))) * .008 * (1 + depth);
    const y = (gy - .5) * height + Math.cos(Math.PI * 2 * (drift * phase + ovHash(i, 27))) * .008 * (1 + depth);
    const reach = (.018 + .075 * depth * depth) * size;
    const sprite = glintSprite(tints[Math.floor(ovHash(i, 28) * tints.length)]);
    c.save();
    c.translate(x, y);
    c.rotate((ovHash(i, 29) - .5) * .5 + Math.sin(Math.PI * 2 * cycle) * .12);
    c.globalAlpha *= (.35 + .65 * depth) * pulse;
    const d = reach * (.55 + .45 * pulse) * 2;
    c.drawImage(sprite, -d / 2, -d / 2, d, d);
    c.restore();
  }
}

function drawHeartField(c, { phase, loop, speed, density, size, width, height }) {
  const grid = overlayGrid(22 * density, width, height);
  const margin = .12;
  const span = height + margin * 2;
  const order = [];
  for (let i = 0; i < grid.count; i++) order.push([ovHash(i, 31), i]);
  order.sort((a, b) => a[0] - b[0]);
  for (const [depth, i] of order) {
    const [gx, gy] = overlayCell(grid, i, 32, 33);
    const rise = ovCycles((.07 + .13 * depth) * speed, loop);
    const y = height / 2 + margin - ovFract(gy + rise * phase) * span;
    const edge = Math.min(1, (y + height / 2 + margin) / margin, (height / 2 + margin - y) / margin);
    const sway = ovCycles((.22 + .2 * ovHash(i, 34)) * speed, loop);
    const swing = Math.sin(Math.PI * 2 * (sway * phase + ovHash(i, 35)));
    const x = (gx - .5) * width + swing * (.015 + .03 * ovHash(i, 36));
    const reach = (.04 + .09 * depth) * size;
    const soft = depth < .3 ? 5 : depth < .55 ? 2 : 0;
    const sprite = heartSprite(Math.floor(ovHash(i, 37) * heartColors.length), soft);
    c.save();
    c.translate(x, y);
    c.rotate(swing * .22);
    c.globalAlpha *= edge * (.55 + .45 * depth);
    c.drawImage(sprite, -reach / 2, -reach / 2, reach, reach);
    c.restore();
  }
}
