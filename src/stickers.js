'use strict';

// Stickers: crisp vector art drawn with Path2D and gradients, so preview and export look the same on every
// computer (no emoji font). Every sticker is drawn in a 100 x 100 box centred on the origin (-50..50), with a
// white outline and a soft shadow so it reads on any video. Drawing is a pure function of time `t` (seconds).
// Motion (bob, pulse, wiggle ...) is applied by overlayPose() in overlays.js from `stickerMotion()` below.

const stickerHelp = {
  ink: '#241338',
  shadow: 'rgba(8, 4, 24, .42)'
};
const stickerPathCache = new Map();

function stickerCached(key, build) {
  let path = stickerPathCache.get(key);
  if (!path) {
    path = build();
    stickerPathCache.set(key, path);
  }
  return path;
}

function stickerPx(c) {
  const m = c.getTransform();
  return Math.hypot(m.a, m.b) || 1;
}

function stickerGradient(c, x0, y0, x1, y1, stops) {
  const gradient = c.createLinearGradient(x0, y0, x1, y1);
  stops.forEach((color, index) => gradient.addColorStop(index / (stops.length - 1), color));
  return gradient;
}

// Outline (white, with the shadow) first, then the fill and an optional thin darker edge.
function stickerShape(c, path, fill, { outline = '#fff', width = 6.5, edge, edgeWidth = 1.6, shadow = true } = {}) {
  if (outline) {
    c.save();
    if (shadow) {
      const px = stickerPx(c);
      c.shadowColor = stickerHelp.shadow;
      c.shadowBlur = 3.2 * px;
      c.shadowOffsetY = 1.6 * px;
    }
    c.lineJoin = c.lineCap = 'round';
    c.lineWidth = width;
    c.strokeStyle = outline;
    c.stroke(path);
    c.restore();
  }
  if (fill) {
    c.fillStyle = fill;
    c.fill(path);
  }
  if (edge) {
    c.save();
    c.lineJoin = c.lineCap = 'round';
    c.lineWidth = edgeWidth;
    c.strokeStyle = edge;
    c.stroke(path);
    c.restore();
  }
}

// A thick stroked line (for scribbles, arrows, arcs): white outline under the colour.
function stickerStroke(c, path, color, width, outlineWidth = 5) {
  c.save();
  c.lineJoin = c.lineCap = 'round';
  const px = stickerPx(c);
  c.shadowColor = stickerHelp.shadow;
  c.shadowBlur = 3 * px;
  c.shadowOffsetY = 1.4 * px;
  c.lineWidth = width + outlineWidth;
  c.strokeStyle = '#fff';
  c.stroke(path);
  c.restore();
  c.save();
  c.lineJoin = c.lineCap = 'round';
  c.lineWidth = width;
  c.strokeStyle = color;
  c.stroke(path);
  c.restore();
}

function stickerGloss(c, path, alpha = .35) {
  c.save();
  c.clip(path);
  c.fillStyle = 'rgba(255,255,255,' + alpha + ')';
  c.beginPath();
  c.ellipse(-14, -24, 36, 17, -.5, 0, Math.PI * 2);
  c.fill();
  c.restore();
}

function starPoints(path, cx, cy, outer, inner, points, rotation = -Math.PI / 2) {
  for (let i = 0; i < points * 2; i++) {
    const radius = i % 2 ? inner : outer;
    const angle = rotation + i * Math.PI / points;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (i) path.lineTo(x, y);
    else path.moveTo(x, y);
  }
  path.closePath();
  return path;
}

const heartPath = () => stickerCached('heart', () => new Path2D(
  'M0 40 C-52 6 -46 -34 -22 -35 C-10 -35 -3 -28 0 -20 C3 -28 10 -35 22 -35 C46 -34 52 6 0 40 Z'));

function drawStickerStar(c) {
  const path = stickerCached('star', () => {
    const p = new Path2D();
    starPoints(p, 0, 3, 46, 21, 5);
    return p;
  });
  stickerShape(c, path, stickerGradient(c, 0, -44, 0, 44, ['#fff17a', '#ffc21a', '#ff9a00']), { edge: '#e08a00', edgeWidth: 2 });
  stickerGloss(c, path, .28);
}

function drawStickerHeart(c) {
  const path = heartPath();
  stickerShape(c, path, stickerGradient(c, 0, -36, 0, 42, ['#ff7a99', '#ff2d5f', '#c2103f']), { edge: '#a50d36', edgeWidth: 1.8 });
  stickerGloss(c, path, .36);
}

function flamePath(sway, scale = 1, dy = 0) {
  const p = new Path2D();
  const tip = sway * 7;
  const s = value => value * scale;
  p.moveTo(s(tip), s(-46) + dy);
  p.bezierCurveTo(s(8 + tip * .4), s(-30), s(34), s(-14), s(34), s(14) + dy * .3);
  p.bezierCurveTo(s(34), s(34), s(18), s(46), 0, s(46) + dy * .3);
  p.bezierCurveTo(s(-18), s(46), s(-34), s(34), s(-34), s(14) + dy * .3);
  p.bezierCurveTo(s(-34), s(0), s(-26), s(-8), s(-20 + sway * 3), s(-14));
  p.bezierCurveTo(s(-18), s(-4), s(-12), s(0), s(-8), s(-2));
  p.bezierCurveTo(s(-12 - tip * .3), s(-20), s(-6 + tip * .5), s(-36), s(tip), s(-46) + dy);
  p.closePath();
  return p;
}

function drawStickerFire(c, t) {
  const sway = Math.sin(t * Math.PI * 2 * 3 / 1.6) * .7 + Math.sin(t * Math.PI * 2 * 5 / 1.6 + 1.3) * .4;
  stickerShape(c, flamePath(sway), stickerGradient(c, 0, -46, 0, 46, ['#ff9d1c', '#ff4d1a', '#d1180b']), { edge: '#a30f06', edgeWidth: 1.6 });
  c.fillStyle = stickerGradient(c, 0, -20, 0, 44, ['#ffe46b', '#ffb21f', '#ff7a1a']);
  c.fill(flamePath(-sway * .8, .58, 12));
  c.fillStyle = 'rgba(255,255,255,.55)';
  c.beginPath();
  c.ellipse(0, 30, 9, 6, 0, 0, Math.PI * 2);
  c.fill();
}

function drawStickerThumbsUp(c) {
  const hand = stickerCached('thumb', () => new Path2D(
    'M-24 -4 L-9 -4 C2 -12 7 -26 7 -37 C7 -47 20 -47 20 -33 C20 -25 16 -18 14 -12 L34 -12 C45 -12 47 -3 42 3 ' +
    'C47 7 45 15 40 17 C43 22 41 29 37 31 C39 37 35 43 28 43 L-24 43 Z'));
  stickerShape(c, hand, stickerGradient(c, -20, -44, 30, 44, ['#ffe27a', '#ffc13b', '#f5a31a']), { edge: '#c97a00', edgeWidth: 1.8 });
  c.save();
  c.lineCap = 'round';
  c.strokeStyle = 'rgba(176,100,0,.6)';
  c.lineWidth = 1.8;
  for (const y of [3, 17, 31]) {
    c.beginPath();
    c.moveTo(14, y);
    c.lineTo(38, y);
    c.stroke();
  }
  c.restore();
  const cuff = stickerCached('thumbCuff', () => {
    const p = new Path2D();
    p.roundRect(-48, -6, 22, 52, 5);
    return p;
  });
  stickerShape(c, cuff, stickerGradient(c, -48, 0, -26, 0, ['#5aa0ff', '#2f6bff', '#1e47c9']), { edge: '#173a9f', edgeWidth: 1.6 });
}

// Speech Bubble: the text is the clip's own (clip.stickerText), fitted inside the bubble.
const bubbleFitCache = new Map();

function bubbleWrap(c, text, size, width, family) {
  c.font = '800 ' + size + 'px ' + family;
  const lines = [];
  for (const paragraph of String(text).split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? line + ' ' + word : word;
      if (line && c.measureText(next).width > width) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    lines.push(line);
  }
  return lines;
}

function bubbleFit(c, text, family) {
  const key = family + '|' + text;
  const cached = bubbleFitCache.get(key);
  if (cached) return cached;
  const width = 74;
  const height = 44;
  let result;
  for (let size = 38; size >= 7; size -= 1) {
    const lines = bubbleWrap(c, text, size, width, family);
    const widest = Math.max(...lines.map(line => c.measureText(line).width));
    if (lines.length * size * 1.12 <= height && widest <= width) {
      result = { size, lines };
      break;
    }
  }
  result ??= { size: 7, lines: bubbleWrap(c, text, 7, width, family).slice(0, 5) };
  if (bubbleFitCache.size > 60) bubbleFitCache.clear();
  bubbleFitCache.set(key, result);
  return result;
}

function drawStickerSpeechBubble(c, t, clip) {
  const path = stickerCached('bubble', () => new Path2D(
    'M-28 -38 H28 Q47 -38 47 -19 V5 Q47 24 28 24 H-2 L-26 45 L-21 24 H-28 Q-47 24 -47 5 V-19 Q-47 -38 -28 -38 Z'));
  const fill = clip?.stickerColor || '#ffffff';
  stickerShape(c, path, fill, { edge: 'rgba(36,19,56,.55)', edgeWidth: 1.8 });
  const text = clip?.stickerText ?? '';
  if (!String(text).trim()) return;
  const family = titleFonts[clip.stickerFont] ?? titleFonts.System;
  const { size, lines } = bubbleFit(c, text, family);
  c.save();
  c.font = '800 ' + size + 'px ' + family;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = clip.stickerTextColor || '#1a1030';
  const lineHeight = size * 1.12;
  const top = -8 - (lines.length - 1) * lineHeight / 2;
  lines.forEach((line, index) => c.fillText(line, 0, top + index * lineHeight));
  c.restore();
}

function drawStickerRainbow(c) {
  const colors = ['#ff3b4e', '#ff8a1f', '#ffd426', '#3ed16b', '#2f8cff', '#8f55f2'];
  const arc = radius => {
    const p = new Path2D();
    p.arc(0, 20, radius, Math.PI, Math.PI * 2);
    return p;
  };
  c.save();
  c.lineCap = 'round';
  const px = stickerPx(c);
  c.shadowColor = stickerHelp.shadow;
  c.shadowBlur = 3.2 * px;
  c.shadowOffsetY = 1.6 * px;
  c.strokeStyle = '#fff';
  c.lineWidth = colors.length * 6.4 + 6;
  c.stroke(arc(25));
  c.restore();
  c.save();
  c.lineCap = 'butt';
  colors.forEach((color, index) => {
    c.strokeStyle = color;
    c.lineWidth = 6.6;
    c.stroke(arc(41 - index * 6.4));
  });
  c.restore();
  const cloud = x => {
    const p = new Path2D();
    p.arc(x - 6, 24, 9, 0, Math.PI * 2);
    p.arc(x + 4, 20, 11, 0, Math.PI * 2);
    p.arc(x + 12, 26, 8, 0, Math.PI * 2);
    p.rect(x - 14, 26, 34, 8);
    return p;
  };
  for (const x of [-30, 22]) {
    const p = cloud(x);
    c.save();
    c.shadowColor = stickerHelp.shadow;
    c.shadowBlur = 2.6 * px;
    c.shadowOffsetY = 1.2 * px;
    c.fillStyle = '#fff';
    c.fill(p);
    c.restore();
  }
}

function drawStickerLips(c) {
  const upper = stickerCached('lipsUpper', () => new Path2D(
    'M-46 4 C-32 -8 -20 -27 -7 -19 C-3 -16 3 -16 7 -19 C20 -27 32 -8 46 4 C32 9 -32 9 -46 4 Z'));
  const lower = stickerCached('lipsLower', () => new Path2D(
    'M-46 4 C-32 9 32 9 46 4 C38 30 14 38 0 38 C-14 38 -38 30 -46 4 Z'));
  const both = stickerCached('lipsBoth', () => {
    const p = new Path2D();
    p.addPath(upper);
    p.addPath(lower);
    return p;
  });
  c.save();
  c.lineJoin = 'round';
  const px = stickerPx(c);
  c.shadowColor = stickerHelp.shadow;
  c.shadowBlur = 3.2 * px;
  c.shadowOffsetY = 1.6 * px;
  c.lineWidth = 6.5;
  c.strokeStyle = '#fff';
  c.stroke(both);
  c.restore();
  c.fillStyle = stickerGradient(c, 0, -26, 0, 38, ['#ff5f86', '#e0184f', '#a50d3a']);
  c.fill(lower);
  c.fillStyle = stickerGradient(c, 0, -26, 0, 8, ['#ff3d6b', '#d1123f', '#9c0a35']);
  c.fill(upper);
  c.strokeStyle = '#7a0629';
  c.lineWidth = 1.8;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(-46, 4);
  c.bezierCurveTo(-32, 9, 32, 9, 46, 4);
  c.stroke();
  c.fillStyle = 'rgba(255,255,255,.42)';
  c.beginPath();
  c.ellipse(0, 22, 15, 5, 0, 0, Math.PI * 2);
  c.fill();
}

function drawStickerCrown(c) {
  const path = stickerCached('crown', () => new Path2D(
    'M-43 30 L-47 -20 L-22 5 L0 -32 L22 5 L47 -20 L43 30 Z'));
  stickerShape(c, path, stickerGradient(c, 0, -32, 0, 32, ['#fff08a', '#ffc41f', '#e8920a']), { edge: '#b86b00', edgeWidth: 1.8 });
  const band = stickerCached('crownBand', () => {
    const p = new Path2D();
    p.roundRect(-43, 20, 86, 12, 3);
    return p;
  });
  c.fillStyle = stickerGradient(c, 0, 20, 0, 32, ['#e8920a', '#b86b00']);
  c.fill(band);
  const gem = (x, y, r, color) => {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,.6)';
    c.beginPath();
    c.arc(x - r * .3, y - r * .3, r * .32, 0, Math.PI * 2);
    c.fill();
  };
  for (const [x, y] of [[-47, -22], [0, -34], [47, -22]]) gem(x, y, 5.5, '#fff6c9');
  gem(0, 9, 6, '#e0184f');
  gem(-22, 14, 4.6, '#2f8cff');
  gem(22, 14, 4.6, '#2fd16b');
}

function drawStickerSunglasses(c) {
  const frame = stickerCached('glasses', () => {
    const p = new Path2D();
    p.moveTo(-47, -12);
    p.lineTo(-5, -12);
    p.lineTo(-5, 4);
    p.quadraticCurveTo(-5, 27, -26, 27);
    p.quadraticCurveTo(-47, 27, -47, 4);
    p.closePath();
    p.moveTo(47, -12);
    p.lineTo(5, -12);
    p.lineTo(5, 4);
    p.quadraticCurveTo(5, 27, 26, 27);
    p.quadraticCurveTo(47, 27, 47, 4);
    p.closePath();
    p.moveTo(-6, -7);
    p.quadraticCurveTo(0, -14, 6, -7);
    return p;
  });
  stickerShape(c, frame, null, { width: 9 });
  c.fillStyle = '#12101c';
  c.fill(frame);
  c.save();
  c.clip(frame);
  c.fillStyle = stickerGradient(c, 0, -12, 0, 27, ['#3d3a63', '#12101c']);
  c.fillRect(-50, -12, 100, 40);
  c.fillStyle = 'rgba(255,255,255,.3)';
  for (const x of [-34, 16]) {
    c.beginPath();
    c.moveTo(x, -12);
    c.lineTo(x + 11, -12);
    c.lineTo(x - 3, 27);
    c.lineTo(x - 14, 27);
    c.closePath();
    c.fill();
  }
  c.restore();
  c.save();
  c.strokeStyle = '#12101c';
  c.lineWidth = 3.2;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.stroke(frame);
  c.beginPath();
  c.moveTo(-47, -11);
  c.lineTo(-51, -17);
  c.moveTo(47, -11);
  c.lineTo(51, -17);
  c.stroke();
  c.restore();
}

function drawStickerSparkle(c) {
  const spark = stickerCached('sparkle', () => new Path2D(
    'M0 -46 C3 -14 12 -4 46 0 C12 4 3 14 0 46 C-3 14 -12 4 -46 0 C-12 -4 -3 -14 0 -46 Z'));
  stickerShape(c, spark, stickerGradient(c, 0, -46, 0, 46, ['#ffffff', '#fff2a8', '#ffd24a']), { edge: '#e0a21a', edgeWidth: 1.6 });
  for (const [x, y, s] of [[31, -31, .3], [-33, 31, .24]]) {
    c.save();
    c.translate(x, y);
    c.scale(s, s);
    stickerShape(c, spark, '#fff6c0', { width: 9, edge: '#e0a21a', edgeWidth: 4 });
    c.restore();
  }
}

function drawStickerLightning(c) {
  const bolt = stickerCached('bolt', () => new Path2D('M12 -48 L-27 7 L-5 7 L-15 48 L29 -11 L5 -11 Z'));
  stickerShape(c, bolt, stickerGradient(c, 0, -48, 0, 48, ['#fff68a', '#ffd21a', '#ff9d00']), { edge: '#c97a00', edgeWidth: 2 });
}

function drawStickerArrow(c) {
  const arrow = stickerCached('arrow', () => new Path2D('M-46 -13 H6 V-32 L47 0 L6 32 V13 H-46 Z'));
  stickerShape(c, arrow, stickerGradient(c, -46, 0, 47, 0, ['#ff3d71', '#ff7a3d', '#ffb21f']), { edge: '#c1244a', edgeWidth: 1.8 });
  stickerGloss(c, arrow, .25);
}

function drawStickerCircleHighlight(c) {
  const ring = stickerCached('ringHi', () => {
    const p = new Path2D();
    for (let i = 0; i <= 64; i++) {
      const a = -2.4 + i / 64 * (Math.PI * 2 + .55);
      const wobble = 1 + .045 * Math.sin(a * 3 + .6) + .02 * (i / 64);
      const x = Math.cos(a) * 43 * wobble;
      const y = Math.sin(a) * 36 * wobble;
      if (i) p.lineTo(x, y);
      else p.moveTo(x, y);
    }
    return p;
  });
  stickerStroke(c, ring, '#ff3b4e', 7, 5);
}

function drawStickerScribble(c) {
  const lines = stickerCached('scribble', () => {
    const p = new Path2D();
    p.moveTo(-45, 4);
    for (let i = 1; i <= 16; i++) p.lineTo(-45 + i * 5.6, 4 + (i % 2 ? -7 : 7) * (1 - Math.abs(i - 8) / 14));
    p.moveTo(40, 16);
    p.bezierCurveTo(20, 24, -10, 22, -38, 20);
    return p;
  });
  stickerStroke(c, lines, '#ffd21f', 6.5, 5);
}

function drawStickerExclamation(c) {
  const bar = stickerCached('bang', () => new Path2D('M-10 -36 Q-10 -46 0 -46 Q10 -46 10 -36 L6.5 12 H-6.5 Z'));
  const dot = stickerCached('bangDot', () => {
    const p = new Path2D();
    p.arc(0, 33, 9.5, 0, Math.PI * 2);
    return p;
  });
  const fill = stickerGradient(c, 0, -46, 0, 44, ['#ff6a5c', '#ff2d3d', '#c4101f']);
  stickerShape(c, bar, fill, { edge: '#8f0b17', edgeWidth: 1.6 });
  stickerShape(c, dot, fill, { edge: '#8f0b17', edgeWidth: 1.6 });
  c.save();
  c.lineCap = 'round';
  c.strokeStyle = '#ff3d3d';
  c.lineWidth = 3.4;
  for (const [a, b, x, y] of [[-30, -26, -40, -20], [30, -26, 40, -20], [-32, -8, -44, -6]]) {
    c.beginPath();
    c.moveTo(a, b);
    c.lineTo(x, y);
    c.stroke();
  }
  c.restore();
}

function stickerBadgeText(c, text, y, size, color, maxWidth) {
  c.save();
  c.font = '900 ' + size + 'px "Segoe UI", "Arial Black", system-ui, sans-serif';
  const width = c.measureText(text).width;
  if (width > maxWidth) c.font = '900 ' + size * maxWidth / width + 'px "Segoe UI", "Arial Black", system-ui, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = color;
  c.fillText(text, 0, y);
  c.restore();
}

function drawStickerNewBadge(c) {
  const badge = stickerCached('newBadge', () => {
    const p = new Path2D();
    const points = 14;
    for (let i = 0; i < points * 2; i++) {
      const a = i * Math.PI / points - Math.PI / 2;
      const r = i % 2 ? 40 : 47;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i) p.lineTo(x, y);
      else p.moveTo(x, y);
    }
    p.closePath();
    return p;
  });
  stickerShape(c, badge, stickerGradient(c, 0, -46, 0, 46, ['#ff5aa8', '#ec1f78', '#b00b55']), { edge: '#8f0846', edgeWidth: 1.8 });
  stickerBadgeText(c, 'NEW', 1.5, 31, '#fff', 66);
}

function drawStickerLiveBadge(c, t) {
  const pill = stickerCached('livePill', () => {
    const p = new Path2D();
    p.roundRect(-46, -22, 92, 44, 22);
    return p;
  });
  stickerShape(c, pill, stickerGradient(c, 0, -22, 0, 22, ['#ff4a5f', '#e11d48', '#a30f31']), { edge: '#7f0a26', edgeWidth: 1.6 });
  const blink = .55 + .45 * Math.max(0, Math.sin(t * Math.PI * 2 / 1.6)) ** .5;
  c.fillStyle = 'rgba(255,255,255,' + blink.toFixed(3) + ')';
  c.beginPath();
  c.arc(-27, 0, 7.5, 0, Math.PI * 2);
  c.fill();
  c.save();
  c.translate(12, 0);
  stickerBadgeText(c, 'LIVE', 1, 27, '#fff', 54);
  c.restore();
}

function drawStickerHeadphones(c) {
  const band = stickerCached('hpBand', () => {
    const p = new Path2D();
    p.arc(0, 6, 37, Math.PI * 1.04, Math.PI * 1.96);
    return p;
  });
  stickerStroke(c, band, '#2b2145', 9, 5);
  const cup = (x, mirror) => {
    c.save();
    c.translate(x, 6);
    if (mirror) c.scale(-1, 1);
    const path = stickerCached('hpCup', () => {
      const p = new Path2D();
      p.roundRect(-12, -2, 24, 40, 10);
      return p;
    });
    stickerShape(c, path, stickerGradient(c, -12, 0, 12, 0, ['#a066ff', '#7c3aed', '#5b21b6']), { edge: '#3b1480', edgeWidth: 1.6 });
    c.fillStyle = '#ff5fa2';
    c.beginPath();
    c.roundRect(7, 4, 7, 28, 3.5);
    c.fill();
    c.restore();
  };
  cup(-37, false);
  cup(37, true);
}

function drawStickerMicrophone(c) {
  const handle = stickerCached('micHandle', () => new Path2D('M-9 -4 L9 -4 L6.5 40 Q6.5 47 0 47 Q-6.5 47 -6.5 40 Z'));
  stickerShape(c, handle, stickerGradient(c, -9, 0, 9, 0, ['#4b4a63', '#2a2940', '#17162a']), { edge: '#0e0d1c', edgeWidth: 1.4 });
  const head = stickerCached('micHead', () => {
    const p = new Path2D();
    p.roundRect(-19, -47, 38, 46, 19);
    return p;
  });
  stickerShape(c, head, stickerGradient(c, -19, 0, 19, 0, ['#f3f4fb', '#b8bad0', '#8d90ad']), { edge: '#5b5d7a', edgeWidth: 1.6 });
  c.save();
  c.clip(head);
  c.strokeStyle = 'rgba(70,72,100,.55)';
  c.lineWidth = 1.2;
  for (let i = -20; i <= 20; i += 6) {
    c.beginPath();
    c.moveTo(i, -50);
    c.lineTo(i - 10, 4);
    c.moveTo(i - 10, -50);
    c.lineTo(i, 4);
    c.stroke();
  }
  c.restore();
  c.fillStyle = '#ff5fa2';
  c.beginPath();
  c.roundRect(-12, -5, 24, 7, 3);
  c.fill();
}

function drawStickerVinyl(c) {
  const disc = stickerCached('vinyl', () => {
    const p = new Path2D();
    p.arc(0, 0, 46, 0, Math.PI * 2);
    return p;
  });
  stickerShape(c, disc, stickerGradient(c, -30, -40, 30, 40, ['#3a3650', '#16141f', '#0b0a12']));
  c.save();
  c.strokeStyle = 'rgba(255,255,255,.1)';
  c.lineWidth = .9;
  for (let r = 20; r < 45; r += 3.6) {
    c.beginPath();
    c.arc(0, 0, r, 0, Math.PI * 2);
    c.stroke();
  }
  c.fillStyle = 'rgba(255,255,255,.14)';
  for (const start of [-.9, 2.25]) {
    c.beginPath();
    c.moveTo(0, 0);
    c.arc(0, 0, 44, start, start + .55);
    c.closePath();
    c.fill();
  }
  c.restore();
  c.fillStyle = stickerGradient(c, -16, -16, 16, 16, ['#ff7ac0', '#ff9a3d']);
  c.beginPath();
  c.arc(0, 0, 17, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = 'rgba(255,255,255,.7)';
  c.beginPath();
  c.arc(0, -10, 2.4, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#14121d';
  c.beginPath();
  c.arc(0, 0, 3.2, 0, Math.PI * 2);
  c.fill();
}

function drawStickerMusicNote(c) {
  const note = stickerCached('note', () => {
    const p = new Path2D();
    p.ellipse(-8, 30, 17, 12.5, -.4, 0, Math.PI * 2);
    p.moveTo(6, 27);
    p.lineTo(6, -38);
    p.bezierCurveTo(14, -34, 30, -28, 28, -8);
    p.bezierCurveTo(24, -22, 16, -22, 14, -22);
    p.lineTo(14, 27);
    p.closePath();
    return p;
  });
  stickerShape(c, note, stickerGradient(c, -20, -38, 28, 42, ['#ff6fb3', '#c24cf0', '#7c3aed']), { edge: '#4c1d95', edgeWidth: 1.8 });
}

function drawStickerDoubleNote(c) {
  const notes = stickerCached('notes', () => {
    const p = new Path2D();
    p.ellipse(-24, 32, 15, 11, -.4, 0, Math.PI * 2);
    p.ellipse(22, 24, 15, 11, -.4, 0, Math.PI * 2);
    p.moveTo(-11, 29);
    p.lineTo(-11, -28);
    p.lineTo(35, -40);
    p.lineTo(35, 21);
    p.lineTo(27, 21);
    p.lineTo(27, -22);
    p.lineTo(-3, -14);
    p.lineTo(-3, 29);
    p.closePath();
    return p;
  });
  stickerShape(c, notes, stickerGradient(c, -30, -40, 36, 44, ['#ffb21f', '#ff4f8b', '#8f3cf0']));
}

function drawStickerHeartBurst(c) {
  c.save();
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    const ray = new Path2D();
    ray.moveTo(Math.cos(a) * (i % 2 ? 36 : 33), Math.sin(a) * (i % 2 ? 36 : 33));
    ray.lineTo(Math.cos(a) * (i % 2 ? 44 : 48), Math.sin(a) * (i % 2 ? 44 : 48));
    stickerStroke(c, ray, i % 2 ? '#ffb3cf' : '#ff5a86', 4.6, 3.6);
  }
  c.restore();
  c.save();
  c.scale(.66, .66);
  c.translate(0, -2);
  drawStickerHeart(c);
  c.restore();
}

function drawStickerStarBurst(c) {
  const outer = stickerCached('burst', () => {
    const p = new Path2D();
    const points = 16;
    for (let i = 0; i < points * 2; i++) {
      const a = i * Math.PI / points - Math.PI / 2;
      const r = i % 2 ? 31 : 47;
      if (i) p.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      else p.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    p.closePath();
    return p;
  });
  stickerShape(c, outer, stickerGradient(c, 0, -46, 0, 46, ['#fff27a', '#ffd21a', '#ff9d00']), { edge: '#d97b00', edgeWidth: 1.8 });
  const inner = stickerCached('burstInner', () => starPoints(new Path2D(), 0, 2, 22, 9.5, 5));
  c.fillStyle = stickerGradient(c, 0, -20, 0, 24, ['#ff6a3d', '#e11d48']);
  c.fill(inner);
}

function drawStickerFlameRing(c, t) {
  const count = 12;
  for (let i = 0; i < count; i++) {
    const a = i * Math.PI * 2 / count;
    const phase = t * Math.PI * 2 / 1.6;
    const grow = 1 + .16 * Math.sin(phase * 2 + i * 1.7) + .08 * Math.sin(phase * 3 + i * .9);
    c.save();
    c.rotate(a);
    c.translate(0, -35);
    c.scale(.25 * grow, .25 * grow);
    c.fillStyle = stickerGradient(c, 0, -46, 0, 46, ['#ffb21f', '#ff4d1a', '#d1180b']);
    const path = flamePath(Math.sin(phase + i) * .6);
    c.lineJoin = 'round';
    c.lineWidth = 9;
    c.strokeStyle = 'rgba(255,255,255,.9)';
    c.stroke(path);
    c.fill(path);
    c.restore();
  }
  c.save();
  const ring = new Path2D();
  ring.arc(0, 0, 24, 0, Math.PI * 2);
  c.lineWidth = 5;
  c.strokeStyle = stickerGradient(c, 0, -25, 0, 25, ['#ffe46b', '#ff7a1a']);
  c.stroke(ring);
  c.restore();
}

function drawStickerHandArrow(c) {
  const shaft = stickerCached('handArrow', () => {
    const p = new Path2D();
    p.moveTo(-44, 32);
    p.bezierCurveTo(-40, 8, -20, 16, -4, 2);
    p.bezierCurveTo(10, -10, 16, -22, 30, -28);
    p.moveTo(14, -34);
    p.lineTo(34, -30);
    p.lineTo(26, -10);
    return p;
  });
  stickerStroke(c, shaft, '#ff4d8d', 6.5, 5);
}

const stickerArt = {
  Star: { draw: drawStickerStar, motion: ['Pop in', 'Twinkle'], group: 'Emoji' },
  Heart: { draw: drawStickerHeart, motion: ['Pop in', 'Heartbeat'], group: 'Emoji' },
  Fire: { draw: drawStickerFire, motion: ['Pop in', 'Flicker'], group: 'Emoji' },
  'Thumbs Up': { draw: drawStickerThumbsUp, motion: ['Pop in', 'Wiggle'], group: 'Emoji' },
  Rainbow: { draw: drawStickerRainbow, motion: ['Pop in', 'Float'], group: 'Emoji' },
  Lips: { draw: drawStickerLips, motion: ['Pop in', 'Heartbeat'], group: 'Emoji' },
  Crown: { draw: drawStickerCrown, motion: ['Pop in', 'Float'], group: 'Emoji' },
  Sunglasses: { draw: drawStickerSunglasses, motion: ['Pop in', 'Wiggle'], group: 'Emoji' },
  'Music Note': { draw: drawStickerMusicNote, motion: ['Pop in', 'Float'], group: 'Music' },
  'Double Note': { draw: drawStickerDoubleNote, motion: ['Pop in', 'Float'], group: 'Music' },
  Headphones: { draw: drawStickerHeadphones, motion: ['Pop in', 'Heartbeat'], group: 'Music' },
  Microphone: { draw: drawStickerMicrophone, motion: ['Pop in', 'Wiggle'], group: 'Music' },
  Vinyl: { draw: drawStickerVinyl, motion: ['Pop in', 'Spin'], group: 'Music' },
  'Speech Bubble': { draw: drawStickerSpeechBubble, motion: ['Pop in', 'Float'], group: 'Callouts', text: true },
  Arrow: { draw: drawStickerArrow, motion: ['Pop in', 'Float'], group: 'Callouts' },
  'Hand-drawn Arrow': { draw: drawStickerHandArrow, motion: ['Pop in', 'Wiggle'], group: 'Callouts' },
  'Circle Highlight': { draw: drawStickerCircleHighlight, motion: ['Pop in', 'Pulse'], group: 'Callouts' },
  'Underline Scribble': { draw: drawStickerScribble, motion: ['Pop in', 'Wiggle'], group: 'Callouts' },
  Exclamation: { draw: drawStickerExclamation, motion: ['Pop in', 'Wiggle'], group: 'Callouts' },
  'New Badge': { draw: drawStickerNewBadge, motion: ['Pop in', 'Pulse'], group: 'Badges and bursts' },
  'Live Badge': { draw: drawStickerLiveBadge, motion: ['Pop in', 'Pulse'], group: 'Badges and bursts' },
  'Star Burst': { draw: drawStickerStarBurst, motion: ['Pop in', 'Spin'], group: 'Badges and bursts' },
  'Heart Burst': { draw: drawStickerHeartBurst, motion: ['Pop in', 'Heartbeat'], group: 'Badges and bursts' },
  'Flame Ring': { draw: drawStickerFlameRing, motion: ['Pop in', 'Spin'], group: 'Badges and bursts' },
  Sparkle: { draw: drawStickerSparkle, motion: ['Pop in', 'Twinkle'], group: 'Badges and bursts' },
  'Lightning Bolt': { draw: drawStickerLightning, motion: ['Pop in', 'Flicker'], group: 'Badges and bursts' }
};
const stickerGroups = ['Emoji', 'Music', 'Callouts', 'Badges and bursts'];
const stickerNames = Object.keys(stickerArt);

// Draw a sticker into the current unit box (-0.5..0.5 each way). `t` is clip time in seconds.
function drawSticker(target, name, t, clip) {
  const art = stickerArt[name];
  if (!art) return;
  target.save();
  target.scale(.01, .01);
  // Stickers without a Motion setting (every sticker from older projects) stay completely still.
  art.draw(target, clip?.overlayMotion ? t : .4, clip);
  target.restore();
}

// Motion as a pure function of clip time: loops every `period / speed` seconds (Pop in plays once at the start).
const stickerMotionPeriod = 1.6;

function stickerMotionParts(clip) {
  const motion = clip.overlayMotion;
  if (motion === 'Default') return stickerArt[clip.preset]?.motion ?? [];
  return motion ? [motion] : [];
}

function stickerMotion(clip, elapsed) {
  const speed = (clip.overlayMotionSpeed ?? 100) / 100;
  const phase = elapsed * speed * Math.PI * 2 / stickerMotionPeriod;
  const result = { bob: 0, angle: 0, scale: 1, pop: 1, alpha: 1 };
  for (const part of stickerMotionParts(clip)) {
    if (part === 'Float' || part === 'Bob') {
      result.bob += Math.sin(elapsed * Math.PI * 2 / 1.6 * speed);
    } else if (part === 'Pulse') {
      result.scale *= 1 + Math.sin(phase) * .13;
    } else if (part === 'Wiggle') {
      result.angle += Math.sin(phase * 1.33) * 8;
    } else if (part === 'Spin') {
      result.angle += elapsed * 135 * speed;
    } else if (part === 'Pop in') {
      const p = Math.min(1, Math.max(0, (elapsed - (clip.start ?? 0)) * speed / .5));
      const back = 1 + 2.4 * Math.pow(p - 1, 3) + 1.4 * Math.pow(p - 1, 2);
      result.pop *= p >= 1 ? 1 : Math.max(0, back);
      result.alpha *= Math.min(1, p * 4);
    } else if (part === 'Heartbeat') {
      const cycle = (phase / (Math.PI * 2)) % 1;
      const bump = centre => Math.exp(-(((cycle - centre) / .055) ** 2));
      result.scale *= 1 + .1 * bump(.12) + .06 * bump(.3);
    } else if (part === 'Flicker') {
      const f = phase;
      const v = .5 * Math.sin(f * 3 + .7) + .3 * Math.sin(f * 5 + 2.1) + .2 * Math.sin(f * 8 + 4);
      result.scale *= 1 + .05 * v;
      result.alpha *= 1 - .07 * (v * .5 + .5);
    } else if (part === 'Twinkle') {
      const p = Math.max(0, Math.sin(phase));
      result.scale *= 1 + .2 * p * p;
      result.angle += Math.sin(phase) * 12;
    }
  }
  return result;
}

// In / Out animations for stickers and overlays (clip.overlayIn / overlayOut), a pure function of clip time.
// Returns scale and alpha multipliers and dy (fraction of the frame height). Every In is at rest by p = .95
// (settle = (1-p)^3); every Out starts at rest (ease-in q^2) and is invisible at its end.
const overlayInChoices = [['Fade in', 'Fade in'], ['Grow', 'Grow'], ['Slide up', 'Slide up'], ['Zoom in', 'Zoom in']];
const overlayOutChoices = [['Fade out', 'Fade out'], ['Shrink', 'Shrink'], ['Slide down', 'Slide down'], ['Zoom out', 'Zoom out']];

function overlayEdgeDurations(clip) {
  const length = Math.max(0, (clip.end ?? 0) - (clip.start ?? 0));
  let inLength = clip.overlayIn ? Math.max(0, clip.overlayInDuration ?? .5) : 0;
  let outLength = clip.overlayOut ? Math.max(0, clip.overlayOutDuration ?? .5) : 0;
  if (inLength + outLength > length && inLength + outLength > 0) {
    const share = length / (inLength + outLength);
    inLength *= share;
    outLength *= share;
  }
  return { length, inLength, outLength };
}

function overlayEdgeAt(clip, elapsed) {
  const result = { scale: 1, alpha: 1, dy: 0 };
  if (clip.track !== 'overlay' || (!clip.overlayIn && !clip.overlayOut)) return result;
  const { length, inLength, outLength } = overlayEdgeDurations(clip);
  const t = elapsed - (clip.start ?? 0);
  const smooth = v => v * v * (3 - 2 * v);
  if (clip.overlayIn && inLength > 0 && t < inLength) {
    const p = Math.min(1, Math.max(0, t / inLength));
    const settle = p >= 1 ? 0 : Math.pow(1 - p, 3);
    if (clip.overlayIn === 'Fade in') {
      result.alpha *= smooth(p);
    } else if (clip.overlayIn === 'Grow') {
      const back = 1 + 2.4 * Math.pow(p - 1, 3) + 1.4 * Math.pow(p - 1, 2);
      result.scale *= p >= 1 ? 1 : Math.max(0, back);
      result.alpha *= Math.min(1, p * 4);
    } else if (clip.overlayIn === 'Slide up') {
      result.dy += .15 * settle;
      result.alpha *= smooth(p);
    } else if (clip.overlayIn === 'Zoom in') {
      result.scale *= 1 + .6 * settle;
      result.alpha *= smooth(p);
    }
  }
  if (clip.overlayOut && outLength > 0 && t > length - outLength) {
    const q = Math.min(1, Math.max(0, (t - (length - outLength)) / outLength));
    const ease = q * q;
    const fade = 1 - smooth(q);
    if (clip.overlayOut === 'Fade out') {
      result.alpha *= fade;
    } else if (clip.overlayOut === 'Shrink') {
      result.scale *= 1 - ease;
    } else if (clip.overlayOut === 'Slide down') {
      result.dy += .15 * ease;
      result.alpha *= fade;
    } else if (clip.overlayOut === 'Zoom out') {
      result.scale *= 1 + .6 * ease;
      result.alpha *= fade;
    }
  }
  return result;
}
