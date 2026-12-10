'use strict';

const textTypingPresets = ['Typewriter', 'Typewriter Vintage', 'Word by Word', 'Letter by Letter',
  'Bounce Character', 'Wave In', 'Random Fade', 'Decoder/Matrix'];
const textKineticPresets = ['Pop Up', 'Spring', 'Bounce Text', 'Elastic', 'Drop In', 'Stamp', 'Smash', 'Thump', 'Jelly', 'Rubber Band'];
const textRevealPresets = ['Slide Text Up', 'Slide Text Down', 'Slide Text Left', 'Slide Text Right',
  'Circle Reveal', 'Line Reveal', 'Split Reveal', 'Curtain Open', 'Box Reveal'];
const textGlowPresets = ['Evaporate', 'Smoke Text', 'Ink Bleed', 'Flash Glow', 'Neon Flicker', 'Flame'];
const textPerspectivePresets = ['Flip Up', 'Flip Down', '3D Rotate', 'Tumble', 'Swing Down', 'Hinged Drop'];
const textGlitchPresets = ['RGB Split Text', 'Pixel Text', 'Scanline Text', 'Static'];
const textPixelLayers = new WeakMap();
const textLoopPresets = ['Wave', 'Float', 'Hover', 'Breathe', 'Pulse', 'Heartbeat', 'Letter Ripple'];
const textJitterLoops = ['Shake', 'Jitter', 'Tremble', 'Vibrate', 'Glitch Loop', 'Flicker Loop', 'Strobe Loop'];
const textSpinLoops = ['Spin', 'Swing', 'Pendulum Loop', 'See Saw', 'Wobble Loop', 'Rock', 'Orbit'];
const textWordColorLoops = ['Karaoke Fill', 'Word Highlight', 'Pop Highlight'];
const textColorLoops = ['Glow Pulse', 'Neon Pulse', 'Neon Glow', 'Shimmer', 'Light Sweep', 'Color Cycle',
  ...textWordColorLoops, 'Rainbow Cycle'];
const textSegments = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const textLayouts = new WeakMap();
const bundledTitleFonts = [/* BUNDLED_TITLE_FONTS */];
const titleFonts = {
  System: 'system-ui, sans-serif',
  Arial: 'Arial, sans-serif',
  'Segoe UI': '"Segoe UI", sans-serif',
  Verdana: 'Verdana, sans-serif',
  'Trebuchet MS': '"Trebuchet MS", sans-serif',
  Georgia: 'Georgia, serif',
  'Times New Roman': '"Times New Roman", serif',
  'Courier New': '"Courier New", monospace',
  Impact: 'Impact, fantasy',
  Serif: 'serif',
  Monospace: 'monospace',
  ...Object.fromEntries(bundledTitleFonts.map(name => [name, JSON.stringify(name) + ', system-ui']))
};

function titleCanvasFont(clip) {
  const family = titleFonts[clip.fontFamily] ?? titleFonts.System;
  const style = clip.textItalic ? 'italic ' : '';
  const weight = clip.textBold === false ? 400 : 750;
  return style + weight + ' ' + clip.size + 'px ' + family;
}

async function loadTitleClipFont(clip) {
  if (bundledTitleFonts.includes(clip.fontFamily)) await document.fonts.load(titleCanvasFont(clip), clip.text);
}

const titleAppearanceDefaults = {
  outline: { enabled: false, color: '#000000', opacity: 100, thickness: 4 },
  shadow: { enabled: true, color: '#000000', opacity: 73, blur: 14 },
  background: { enabled: false, color: '#111827', opacity: 75 }
};

function titleAppearance(clip, effect) {
  return { ...titleAppearanceDefaults[effect], ...clip.textAppearance?.[effect] };
}

function paintTitleBackground(layer, clip, style, left, right, alpha = 1) {
  if (right <= left || !alpha) return;
  layer.save();
  layer.shadowColor = 'transparent';
  layer.globalAlpha *= style.opacity / 100 * alpha;
  layer.fillStyle = style.color;
  const padding = clip.size * .16;
  layer.fillRect(left - padding, -clip.size * .51, right - left + padding * 2, clip.size * 1.02);
  layer.restore();
}

function paintTitleText(layer, clip, outline, text, maxWidth, advance, blur = 0) {
  const args = maxWidth === undefined ? [text, 0, 0] : [text, 0, 0, maxWidth];
  if (blur > .6) {
    // Blur without ctx.filter: only the shadow of an off-canvas copy lands in view.
    const shift = blurShift(layer);
    layer.save();
    layer.shadowColor = typeof layer.fillStyle === 'string' ? layer.fillStyle : (clip.textColor ?? '#ffffff');
    layer.shadowBlur = blur;
    layer.shadowOffsetX = shift.x;
    layer.shadowOffsetY = shift.y;
    layer.translate(-blurFar, 0);
    layer.fillText(...args);
    layer.restore();
    return;
  }
  if (outline.enabled && outline.opacity && outline.thickness) {
    layer.save();
    layer.globalAlpha *= outline.opacity / 100;
    layer.lineWidth = outline.thickness;
    layer.lineJoin = 'round';
    layer.strokeStyle = outline.color;
    layer.strokeText(...args);
    layer.restore();
  }
  layer.fillText(...args);
  if ((!clip.textUnderline && !clip.textStrike) || !text.trim()) return;
  const metrics = layer.measureText(text);
  const width = Math.min(maxWidth ?? Infinity, advance ?? metrics.width);
  const thickness = Math.max(1, clip.size * .055);
  const descent = metrics.fontBoundingBoxDescent ?? clip.size * .29;
  if (clip.textUnderline) layer.fillRect(-width / 2, descent * .85, width, thickness);
  if (clip.textStrike) layer.fillRect(-width / 2, -clip.size * .035, width, thickness);
}

function textLayout(clip) {
  const cached = textLayouts.get(clip);
  if (cached?.text === clip.text) return cached;
  let character = 0;
  let word = 0;
  const lines = clip.text.split('\n').map(line => {
    let wordIndex = -1;
    let inWord = false;
    return Array.from(textSegments.segment(line), ({ segment }) => {
      if (/^\s+$/u.test(segment)) {
        inWord = false;
        return { text: segment, space: true };
      }
      if (!inWord) {
        wordIndex = word++;
        inWord = true;
      }
      return { text: segment, index: character++, word: wordIndex, space: false };
    });
  });
  const layout = { text: clip.text, lines, characters: character, words: word };
  textLayouts.set(clip, layout);
  return layout;
}

function textEdgeDurations(clip) {
  const span = length(clip);
  const enter = clip.textIn ? Math.min(span, clip.textInDuration ?? defaultFadeDuration) : 0;
  const leave = clip.textOut ? Math.min(span, clip.textOutDuration ?? defaultFadeDuration) : 0;
  const scale = enter + leave > span ? span / (enter + leave) : 1;
  return { textIn: enter * scale, textOut: leave * scale };
}

function textStyleAt(clip, elapsed) {
  const spans = textEdgeDurations(clip);
  const remaining = length(clip) - elapsed;
  const leaving = elapsed >= spans.textIn && remaining < spans.textOut;
  if (!leaving && elapsed >= spans.textIn) return null;
  const slot = leaving ? 'textOut' : 'textIn';
  const type = clip[slot];
  const options = presetOptions(clip, slot, type);
  const progress = presetProgress(clamp((leaving ? remaining : elapsed) / spans[slot], 0, 1), options, leaving);
  return { type, progress, leaving, options };
}

function stableTextRandom(index) {
  let value = Math.imul(index + 1, 0x9e3779b1);
  value ^= value >>> 16;
  value = Math.imul(value, 0x85ebca6b);
  return ((value ^ (value >>> 13)) >>> 0) / 4294967296;
}


function textHash(a, b = 0) {
  return stableTextRandom(Math.imul(a | 0, 0x2545f491) ^ Math.imul((b | 0) + 7, 0x9e3779b1));
}

// Smooth seeded noise (0..1) that repeats exactly every `period` seconds.
function periodicNoise(time, period, cells, seed = 0) {
  const x = (((time / period) % 1) + 1) % 1 * cells;
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const a = textHash(i % cells, seed);
  const b = textHash((i + 1) % cells, seed);
  return a + (b - a) * u;
}

function textSmooth(value) {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

// Seconds (before the Speed option) after which a text loop repeats exactly.
function textLoopPeriod(clip) {
  const tau = Math.PI * 2;
  const words = Math.max(1, textLayout(clip).words);
  const chars = textLayout(clip).characters;
  const table = {
    Wave: tau / 5, Float: tau / 2.7, Hover: tau / 5, Breathe: tau / 2.3, Pulse: Math.PI / 5.3, Heartbeat: 1,
    'Letter Ripple': tau / 6, Shake: 1, Jitter: 1, Tremble: 1, Vibrate: 2 / 15, 'Glitch Loop': 1.25,
    'Flicker Loop': 1, 'Strobe Loop': 1 / 3, Spin: 2.5, Swing: 1.65, 'Pendulum Loop': 2.65, 'See Saw': 1.75,
    'Wobble Loop': 1.35, Rock: 1.9, Orbit: 2.35, 'Glow Pulse': tau / 4.2, 'Neon Pulse': tau / 4.2, 'Neon Glow': 2,
    Shimmer: 1.8, 'Light Sweep': 2.1, 'Color Cycle': 3, 'Rainbow Cycle': 4,
    'Karaoke Fill': clamp(chars * .14, 1.45, 5) + .7, 'Word Highlight': words * .62, 'Pop Highlight': words * .52
  };
  return table[clip.textLoop] ?? 0;
}

function typedProgress(progress) {
  return clamp((progress - .04) / .9, 0, 1);
}

const decoderSymbols = '01#%+-=/<>$&*?ABCDEFGHJKLMNPQRSTUVWXYZ';
const decoderFont = size => '700 ' + Math.round(size * .9) + 'px "Courier New", monospace';

function glyphAnimation(glyph, layout, animation, elapsed, size, color) {
  const state = { alpha: 1, x: 0, y: 0, scale: 1, rotate: 0, blur: 0, text: glyph.text, tint: '#fff', symbol: false };
  if (!animation) return state;
  const { type, progress } = animation;
  const stagger = presetRatio(animation.options, 'stagger');
  const count = Math.max(1, layout.characters);
  const order = glyph.index / count;
  const random = stableTextRandom(glyph.index);
  if (type === 'Evaporate') {
    const lift = (1 - progress) ** 1.6;
    state.alpha = clamp(progress * (1.02 + random * .95), 0, 1);
    state.y = -size * lift * (.36 + random * .83);
    state.scale = 1 + lift * (.10 + random * .28);
    state.blur = size * .1 * lift;
    return state;
  }
  const typed = typedProgress(progress);
  if (type === 'Word by Word') {
    const words = Math.max(1, layout.words);
    const k = clamp((typed - glyph.word / words * stagger) / .07, 0, 1);
    state.alpha = k;
    state.scale = 1 + .16 * (1 - k);
    state.y = size * .1 * (1 - k);
  } else if (type === 'Typewriter' || type === 'Typewriter Vintage') {
    const vintage = type === 'Typewriter Vintage';
    // Vintage types with an uneven rhythm: some keys land early, some late.
    const slot = vintage ? clamp(order + (textHash(glyph.index, 5) - .5) * 1.5 / count + (glyph.index % 4 === 3 ? .5 / count : 0), 0, .93) : order;
    const threshold = slot * stagger;
    const visible = typed > threshold;
    const fresh = visible ? clamp(1 - (typed - threshold) * count / 2.4, 0, 1) : 0;
    state.alpha = Number(visible);
    if (vintage) {
      state.alpha *= 1 - .4 * fresh * (.4 + textHash(glyph.index, 2) * .6);
      state.x = (textHash(glyph.index, 3) - .5) * size * .07 * fresh;
      state.y = (textHash(glyph.index, 4) - .5) * size * .09 * fresh;
      state.rotate = (textHash(glyph.index, 6) - .5) * .16 * fresh;
      state.scale = 1 + .1 * fresh;
    } else {
      state.scale = 1 + .4 * fresh * fresh;
      state.y = -size * .07 * fresh;
    }
  } else if (type === 'Decoder/Matrix') {
    const lock = .1 + .76 * order;
    if (progress > lock) {
      const glow = clamp(1 - (progress - lock) / .14, 0, 1);
      if (glow > 0) state.tint = mixTitleTint(color, '#8cf8bb', glow);
      state.alpha = clamp(progress * 6, 0, 1);
    } else {
      const pick = Math.floor(textHash(glyph.index, Math.floor(elapsed * 10)) * decoderSymbols.length);
      state.text = decoderSymbols[pick];
      state.symbol = true;
      state.alpha = clamp(progress * 6, 0, 1) * .8;
      state.tint = '#8cf8bb';
    }
  } else {
    const spread = (type === 'Letter by Letter' ? .7 : .6) * stagger;
    const start = (type === 'Random Fade' ? random : order) * spread;
    const step = clamp((progress - start) / (1 - spread), 0, 1);
    state.alpha = step * step * (3 - 2 * step);
    if (type === 'Letter by Letter') {
      state.y = size * .3 * (1 - step) ** 2;
    } else if (type === 'Bounce Character') {
      state.y = -size * .8 * Math.abs(Math.cos(step * Math.PI * 2.4)) * (1 - step) ** 2;
      state.scale = 1 - .25 * Math.sin(Math.PI * step);
    } else if (type === 'Wave In') {
      state.y = size * .50 * Math.sin(step * Math.PI * 2 + glyph.index * .6) * (1 - step);
    }
  }
  return state;
}

// Keeps a transformed text box inside the frame: shrinks it if it cannot fit, then nudges it back.
function fitTextBounds(box, px, py, angle, zoom, dx, dy, width, height, margin) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const bounds = z => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [cx, cy] of [[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]]) {
      const rx = (cx - px) * z;
      const ry = (cy - py) * z;
      const x = px + dx + rx * cos - ry * sin;
      const y = py + dy + rx * sin + ry * cos;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    return [x0, y0, x1, y1];
  };
  let b = bounds(zoom);
  const fit = Math.min(1, (width - 2 * margin) / (b[2] - b[0] || 1), (height - 2 * margin) / (b[3] - b[1] || 1));
  if (fit < 1) {
    zoom *= fit;
    b = bounds(zoom);
  }
  if (b[0] < margin) dx += margin - b[0];
  else if (b[2] > width - margin) dx -= b[2] - (width - margin);
  if (b[1] < margin) dy += margin - b[1];
  else if (b[3] > height - margin) dy -= b[3] - (height - margin);
  return { zoom, dx, dy };
}

function applyTextSpinLoop(layer, type, elapsed, size, centerY, motion, box) {
  const tau = Math.PI * 2;
  const centerX = layer.canvas.width / 2;
  let pivotY = centerY;
  let angle = 0;
  let x = 0;
  let y = 0;
  let scale = 1;
  if (type === 'Spin') {
    angle = elapsed * tau / 2.5;
    y = -size * .53 * Math.abs(Math.sin(angle));
  } else if (type === 'Swing') {
    // Hangs from the top edge of the text and sways in place.
    pivotY = centerY - size * .6;
    angle = .2 * Math.sin(elapsed * tau / 1.65);
  } else if (type === 'Pendulum Loop') {
    // Long arm: the whole line travels along a wide arc.
    pivotY = centerY - size * 3.4;
    angle = .34 * Math.sin(elapsed * tau / 2.65);
  } else if (type === 'See Saw') {
    // Tips about its middle and lingers at each end.
    angle = .14 * Math.tanh(2.6 * Math.sin(elapsed * tau / 1.75)) / Math.tanh(2.6);
  } else if (type === 'Wobble Loop') {
    const phase = elapsed * tau / 1.35;
    angle = .085 * Math.sin(phase) + .045 * Math.sin(2 * phase);
    x = size * .30 * Math.sin(phase - .6);
    scale += .055 * Math.cos(2 * phase);
  } else if (type === 'Rock') {
    // Rocks on a curved base below the line.
    pivotY = centerY + size * 1.2;
    angle = .16 * Math.sin(elapsed * tau / 1.9);
  } else {
    const phase = elapsed * tau / 2.35;
    x = size * .82 * Math.sin(phase);
    y = size * .47 * Math.cos(phase);
    angle = .07 * Math.cos(phase);
    scale += .09 * Math.sin(phase);
  }
  let dx = x * motion;
  let dy = y * motion;
  angle *= motion;
  let zoom = 1 + (scale - 1) * motion;
  if (box) ({ zoom, dx, dy } = fitTextBounds(box, centerX, pivotY, angle, zoom, dx, dy,
    layer.canvas.width, layer.canvas.height, size * .1));
  layer.translate(centerX + dx, pivotY + dy);
  layer.rotate(angle);
  layer.scale(zoom, zoom);
  layer.translate(-centerX, -pivotY);
}

function applyTextLoop(layer, type, elapsed, size, motion = 1) {
  let scale = 1;
  let offset = 0;
  let x = 0;
  let angle = 0;
  const tau = Math.PI * 2;
  const signed = (cells, seed) => (periodicNoise(elapsed, 1, cells, seed) - .5) * 2;
  if (type === 'Shake') {
    x = size * .16 * signed(9, 1);
    offset = size * .09 * signed(10, 2);
    angle = .04 * signed(8, 3);
  } else if (type === 'Jitter') {
    const frame = Math.floor(elapsed * 15) % 15;
    x = size * .33 * (textHash(frame * 2, 1) - .5);
    offset = size * .22 * (textHash(frame * 2 + 1, 1) - .5);
  } else if (type === 'Tremble') {
    angle = .035 * signed(5, 4);
    offset = size * .03 * signed(6, 5);
    scale += .025 * signed(4, 6);
  } else if (type === 'Vibrate') {
    x = size * .05 * Math.sin(elapsed * tau * 7.5);
  } else if (type === 'Flicker Loop') {
    layer.globalAlpha *= clamp(.3 + .95 * periodicNoise(elapsed, 1, 11, 5), .3, 1);
  } else if (type === 'Strobe Loop') {
    layer.globalAlpha *= ((elapsed * 3) % 1) < .5 ? 1 : .12;
  } else if (type === 'Float') offset = -size * (.16 + .15 * Math.sin(elapsed * 2.7));
  else if (type === 'Hover') offset = size * (.11 * Math.sin(elapsed * 5) + .05 * Math.sin(elapsed * 10));
  else if (type === 'Breathe') scale += .067 * Math.sin(elapsed * 2.3);
  else if (type === 'Pulse') scale += .16 * Math.max(0, Math.sin(elapsed * 5.3)) ** 2;
  else if (type === 'Heartbeat') {
    const beat = (elapsed % 1) * 10;
    scale += .26 * Math.exp(-((beat - 1.3) ** 2) / .22) + .15 * Math.exp(-((beat - 3.15) ** 2) / .35);
  }
  layer.translate(x * motion, offset * motion);
  if (angle) layer.rotate(angle * motion);
  const zoom = 1 + (scale - 1) * motion;
  layer.scale(zoom, zoom);
}

function applyKineticText(layer, { type, progress, leaving, options }, size, pivotY, extent) {
  const t = clamp(progress, 0, 1);
  const remaining = 1 - t;
  const smooth = presetMotionAlpha(t, options);
  let sx = 1;
  let sy = 1;
  let y = 0;
  let angle = 0;
  if (type === 'Pop Up') {
    const back = t - 1;
    sx = sy = 1 + 1.89 * back ** 3 + 1.08 * back ** 2;
    y = size * .75 * (1 - smooth);
  } else if (type === 'Spring') {
    const spring = (1 - t) ** 2 * Math.cos(t * Math.PI * 4.2);
    sx = .8 + .2 * smooth;
    sy = 1 - .64 * spring;
    y = size * .65 * spring;
  } else if (type === 'Bounce Text') {
    const bounce = Math.abs(Math.cos(t * Math.PI * 2.75)) * remaining ** 2;
    y = -size * 1.65 * bounce;
    sx = 1 + .15 * Math.sin(t * Math.PI * 2.75) ** 2 * remaining;
    sy = 1 / sx;
  } else if (type === 'Elastic') {
    const spring = Math.cos(t * Math.PI * 5.25) * remaining ** 2.3;
    sx = 1 - .54 * spring;
    sy = 1 - .82 * spring;
  } else if (type === 'Drop In') {
    const drop = remaining ** 2.6 + .09 * Math.sin(t * Math.PI * 4) * remaining;
    y = drop * (leaving ? 1 : -1) * layer.canvas.height * .24;
  } else if (type === 'Stamp') {
    const strike = remaining ** 3;
    sx = sy = 1 + .8 * strike;
    angle = -.14 * strike;
  } else if (type === 'Smash') {
    const strike = remaining ** 2.5;
    sx = 1 + .9 * strike;
    sy = 1 + 1.3 * strike;
    angle = .26 * strike - .10 * Math.sin(t * Math.PI * 7) * remaining;
    y = -size * .70 * strike;
  } else if (type === 'Thump') {
    const impact = Math.sin(Math.PI * clamp(t / .68, 0, 1)) * remaining;
    sx = 1 + .25 * impact;
    sy = 1 - .54 * impact + .16 * remaining ** 2;
    y = size * .22 * impact;
  } else if (type === 'Jelly') {
    const jiggle = Math.cos(t * Math.PI * 5) * remaining ** 1.5;
    sx = 1 + .24 * jiggle;
    sy = 1 - .33 * jiggle;
    angle = Math.sin(t * Math.PI * 5) * remaining * .11;
  } else {
    // Elastic stretch to about 2x wide and squashed, then decaying wobbles that swing past 1.0 each way.
    const snap = Math.cos(t * Math.PI * 6) * Math.exp(-3 * t) * (1 - t ** 3);
    sx = Math.max(.25, 1 + snap);
    sy = Math.max(.3, 1 - .5 * snap);
  }
  layer.globalAlpha *= type === 'Stamp' || type === 'Smash' ? clamp(t * 6, 0, 1) ** 2 : clamp(t * 4, 0, 1);
  const motion = presetRatio(options, 'movement');
  // Never let the line grow past the frame edges.
  const capX = Math.max(1, layer.canvas.width * .96 / (extent.w || 1));
  const capY = Math.max(1, layer.canvas.height * .96 / (extent.h || 1));
  layer.translate(layer.canvas.width / 2, pivotY + y * motion);
  layer.rotate(angle * motion);
  layer.scale(Math.min(capX, Math.max(.01, 1 + (sx - 1) * motion)), Math.min(capY, Math.max(.01, 1 + (sy - 1) * motion)));
  layer.translate(-layer.canvas.width / 2, -pivotY);
}

function textRevealStyle(type) {
  return type === 'Wipe In' || type === 'Wipe Out' || textRevealPresets.includes(type);
}

function applyTextReveal(layer, style, width, height, centerY, size) {
  const { type, leaving } = style;
  const t = clamp(style.progress, 0, 1);
  const p = presetMotionAlpha(t, style.options);
  const q = clamp((p - .03) / .94, 0, 1);
  const cx = layer.canvas.width / 2;
  if (type.startsWith('Slide Text ')) {
    const [x, y] = motionDirections[type.slice(11)];
    // Short, eased slide with a fade: no dead time and nothing is cut off by the frame edge.
    const amount = (1 - t) ** 2.4 * presetRatio(style.options, 'travel');
    const reach = x ? Math.min(size * 2.4, Math.max(size, (layer.canvas.width - width) / 2 + size * .5)) : size * 1.1;
    const direction = leaving ? 1 : -1;
    layer.translate(direction * x * amount * reach, direction * y * amount * reach);
    layer.globalAlpha *= textSmooth(t / .55);
    return;
  }
  if (type === 'Line Reveal') return;

  const left = cx - width / 2;
  const top = centerY - height / 2;
  layer.beginPath();
  if (type === 'Wipe In' || type === 'Wipe Out') {
    layer.rect(left + (type === 'Wipe Out' ? width * (1 - q) : 0), top, width * q, height);
  } else if (type === 'Circle Reveal') {
    // Iris: a true circle that opens from the middle of the line.
    layer.arc(cx, centerY, Math.hypot(width / 2, height / 2) * q, 0, Math.PI * 2);
  } else if (type === 'Split Reveal') {
    layer.rect(left, top, width * q, height / 2);
    layer.rect(left + width * (1 - q), centerY, width * q, height / 2);
  } else if (type === 'Curtain Open') {
    // Two pleated curtain edges part from the centre.
    const amplitude = size * .1 * Math.min(1, q * 6);
    const half = q * (width / 2 + amplitude);
    const fold = y => Math.sin((y - top) / (size * .22)) * amplitude;
    const bottom = top + height;
    layer.moveTo(cx - half + fold(top), top);
    for (let y = top; y <= bottom; y += 4) layer.lineTo(cx - half + fold(y), y);
    for (let y = bottom; y >= top; y -= 4) layer.lineTo(cx + half - fold(y), y);
    layer.closePath();
  } else {
    // Box: a rectangle grows out of the top-left corner, with a thin frame on its edge.
    const w = width * q;
    const h = height * q;
    layer.rect(left, top, w, h);
    if (q > 0 && q < .98) {
      layer.save();
      layer.shadowColor = 'transparent';
      layer.strokeStyle = layer.fillStyle;
      layer.lineWidth = Math.max(2, size * .025);
      layer.globalAlpha *= .8 * (1 - q);
      layer.strokeRect(left, top, w, h);
      layer.restore();
    }
  }
  layer.clip();
}

function textGlowStyle(type) {
  return type === 'Blur Text In' || type === 'Blur Text Out' || type === 'Glow In' || textGlowPresets.includes(type);
}

function mixTitleTint(base, tint, weight) {
  return weight > 0 ? 'color-mix(in srgb, ' + base + ' ' + (100 * (1 - weight)) + '%, ' + tint + ')' : base;
}

function addTitleGlow(layer, style, color, tint, blur, weight) {
  const mix = weight * presetRatio(style.options, 'tint');
  layer.shadowColor = mixTitleTint(layer.shadowColor, color, mix);
  layer.fillStyle = mixTitleTint(layer.fillStyle, tint, mix);
  layer.shadowBlur += blur * presetRatio(style.options, 'glow');
}

// A blur without ctx.filter: the shape is painted far off-canvas and only its blurred shadow lands in view.
const blurFar = 20000;
function blurShift(layer) {
  const m = layer.getTransform();
  return { x: blurFar * m.a, y: blurFar * m.b };
}

// Returns the text blur (px) the paint calls should use.
function applyTextGlow(layer, style, elapsed, size, centerY) {
  const t = clamp(style.progress, 0, 1);
  const opacity = presetMotionAlpha(t, style.options);
  const amount = 1 - opacity;
  const type = style.type;
  if (type === 'Blur Text In' || type === 'Blur Text Out') {
    layer.globalAlpha *= clamp(t / .5, 0, 1);
    return size * amount * .5 * presetRatio(style.options, 'radius');
  }
  if (type === 'Glow In') {
    layer.globalAlpha *= textSmooth(t / .7);
    const glow = Math.sin(Math.PI * t ** .6) ** 2;
    addTitleGlow(layer, style, '#ffcf6b', '#fff1cc', size * .95 * glow, glow);
  } else if (type === 'Ink Bleed') {
    layer.globalAlpha *= textSmooth(t / .6);
  } else if (type === 'Flash Glow') {
    const burst = Math.exp(-((t - .3) ** 2) / .006);
    layer.globalAlpha *= textSmooth(t / .2);
    const pop = 1 + .09 * burst;
    layer.translate(layer.canvas.width / 2, centerY);
    layer.scale(pop, pop);
    layer.translate(-layer.canvas.width / 2, -centerY);
    addTitleGlow(layer, style, '#ffffff', '#ffffff', size * 1.15 * burst, Math.min(1, burst * 1.1));
  } else if (type === 'Neon Flicker') {
    const bucket = Math.floor(t * 22);
    const on = t > .82 || textHash(bucket, 11) < .2 + .6 * t / .82 ? 1 : .07;
    const live = 1 - textSmooth((t - .5) / .5);
    layer.globalAlpha *= on * clamp(t / .08, 0, 1);
    addTitleGlow(layer, style, '#ff2bd6', '#ff8de6', size * .6 * (on > .5 ? 1 : 0), live);
  }
  return 0;
}

function drawTextGlowEchoes(layer, text, style, size, maxWidth) {
  if (style.type !== 'Ink Bleed') return;
  const amount = (1 - clamp(style.progress, 0, 1)) ** 1.1;
  if (amount < .01) return;
  const glow = presetRatio(style.options, 'glow');
  const tint = presetRatio(style.options, 'tint');
  const color = typeof layer.fillStyle === 'string' ? layer.fillStyle : '#ffffff';
  const ink = mixTitleTint(color, '#0b0d18', .3 * tint);
  const shift = blurShift(layer);
  // Soft ink running out of the strokes, then drawing back into them.
  for (const [spread, soften, drip, weight] of [[.3, .13, .06, .6], [.12, .05, .02, .85]]) {
    layer.save();
    layer.globalAlpha *= amount * weight;
    layer.lineJoin = 'round';
    layer.lineWidth = size * amount * spread * glow;
    layer.strokeStyle = ink;
    layer.shadowColor = ink;
    layer.shadowBlur = size * soften * (.4 + amount) * glow;
    layer.shadowOffsetX = shift.x;
    layer.shadowOffsetY = shift.y;
    layer.translate(-blurFar, size * drip * amount);
    layer.strokeText(text, 0, 0, maxWidth);
    layer.restore();
  }
}

function tiltPerspective(layer, image, extent, vertical, angle, shiftY, size) {
  // A flat card tilted about its middle with a real perspective divide, drawn one destination
  // row (or column) at a time so there are no seams and no double-covered pixels.
  const pad = size * .35;
  const bx = Math.max(0, extent.x - pad);
  const by = Math.max(0, extent.y - pad);
  const bw = Math.min(image.width - bx, extent.w + pad * 2);
  const bh = Math.min(image.height - by, extent.h + pad * 2);
  const cx = extent.x + extent.w / 2;
  const cy = extent.y + extent.h / 2;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const camera = vertical ? Math.max(extent.w * 2, size * 8) : Math.max(size * 12, extent.h * 4);
  // Destination offset from the card middle for a source offset, and its inverse.
  const forward = v => v * cos * camera / (camera + v * sin);
  const inverse = d => d * camera / (cos * camera - d * sin);
  const lo = vertical ? bx - cx : by - cy;
  const hi = lo + (vertical ? bw : bh);
  const d0 = Math.min(forward(lo), forward(hi));
  const d1 = Math.max(forward(lo), forward(hi));
  const mid = vertical ? cx : cy + shiftY;
  for (let d = Math.floor(d0); d <= Math.ceil(d1); d++) {
    const v = inverse(d + .5);
    if (v < lo || v >= hi) continue;
    const s = camera / (camera + v * sin);
    if (vertical) {
      layer.drawImage(image, Math.floor(cx + v), by, 1, bh, Math.round(mid) + d, cy + (by - cy) * s, 1, bh * s);
    } else {
      layer.drawImage(image, bx, Math.floor(cy + v), bw, 1, cx + (bx - cx) * s, Math.round(mid) + d, bw * s, 1);
    }
  }
}

function drawPerspectiveText(layer, image, style, centerY, size, extent) {
  const t = clamp(style.progress, 0, 1);
  // In settles fast and exactly; Out starts gently (the same curve read backwards).
  const amount = (1 - t) ** 2.2;
  const { type, leaving } = style;
  const width = image.width;
  const height = image.height;
  layer.save();
  layer.globalAlpha *= textSmooth(t / .55);
  if (type === 'Flip Up' || type === 'Flip Down' || type === '3D Rotate') {
    if (type === '3D Rotate') {
      tiltPerspective(layer, image, extent, true, 1.12 * amount * (leaving ? -1 : 1), 0, size);
    } else {
      const up = type === 'Flip Up';
      const sign = up ? 1 : -1;
      const move = (leaving ? -1 : 1) * sign * size * .9 * amount;
      tiltPerspective(layer, image, extent, false, sign * 1.3 * amount * (leaving ? -1 : 1), move, size);
    }
  } else {
    const direction = leaving ? 1 : -1;
    const cx = width / 2;
    let px = cx;
    let py = extent.y + extent.h / 2;
    let angle;
    let zoom = 1;
    let dy = 0;
    if (type === 'Tumble') {
      angle = direction * amount * Math.PI * 1.5;
      zoom = 1 - .4 * amount;
      dy = direction * amount * height * .14;
    } else if (type === 'Swing Down') {
      py = centerY - size * 1.7;
      angle = leaving ? .75 * amount : -.75 * amount ** .9 * Math.cos(t * Math.PI * 3.4);
    } else {
      px = extent.x;
      py = centerY - size * .1;
      angle = leaving ? -1.05 * amount : -1.05 * amount * Math.cos(t * Math.PI * 1.5);
    }
    const fit = fitTextBounds(extent, px, py, angle, zoom, 0, dy, width, height, size * .1);
    layer.translate(px + fit.dx, py + fit.dy);
    layer.rotate(angle);
    layer.scale(fit.zoom, fit.zoom);
    layer.drawImage(image, -px, -py);
  }
  layer.restore();
}

function textGlitchStyle(type) {
  return type === 'Glitch Text In' || type === 'Glitch Text Out' || textGlitchPresets.includes(type);
}

let textNoiseTile = null;
function textNoise() {
  if (textNoiseTile) return textNoiseTile;
  const canvas = Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
  const context = canvas.getContext('2d');
  const data = context.createImageData(256, 256);
  for (let i = 0; i < 256 * 256; i++) {
    const r = textHash(i, 77);
    const light = textHash(i, 78) < .5;
    data.data.set([light ? 235 : 12, light ? 245 : 16, light ? 250 : 24, r < .7 ? 255 : 0], i * 4);
  }
  context.putImageData(data, 0, 0);
  return textNoiseTile = canvas;
}

// Red and blue copies of the text pulled apart (used by RGB Split Text).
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

function drawTextGlitch(target, image, style, elapsed, extent) {
  const { width: w, height: h } = image;
  const t = clamp(style.progress, 0, 1);
  const amount = 1 - t;
  const frame = Math.floor(elapsed * 16);
  const { type } = style;
  const displacement = presetRatio(style.options, 'shift');
  const size = extent.size;
  const pad = size * .3;
  const bx = Math.max(0, Math.floor(extent.x - pad));
  const by = Math.max(0, Math.floor(extent.y - pad));
  const bw = Math.min(w - bx, Math.ceil(extent.w + pad * 2));
  const bh = Math.min(h - by, Math.ceil(extent.h + pad * 2));
  target.save();
  const opacity = clamp(t * 2.5, 0, 1);
  target.globalAlpha *= opacity;

  if (type === 'RGB Split Text') {
    drawColorSeparation(target, image, amount, false, displacement);
  } else if (type === 'Pixel Text') {
    // Mosaic that resolves in clear steps: big blocks halve until the text is sharp.
    const level = Math.floor(t * 6);
    const block = Math.round(size * .34 * presetRatio(style.options, 'pixel') / 2 ** level);
    target.globalAlpha = clamp(t * 5, 0, 1);
    if (level >= 5 || block <= 1) {
      target.drawImage(image, 0, 0);
    } else {
      let pixels = textPixelLayers.get(target.canvas);
      if (!pixels) {
        pixels = document.createElement('canvas').getContext('2d');
        textPixelLayers.set(target.canvas, pixels);
      }
      const cw = Math.max(1, Math.ceil(bw / block));
      const ch = Math.max(1, Math.ceil(bh / block));
      pixels.canvas.width = cw;
      pixels.canvas.height = ch;
      pixels.imageSmoothingQuality = 'high';
      pixels.drawImage(image, bx, by, bw, bh, 0, 0, cw, ch);
      target.imageSmoothingEnabled = false;
      target.drawImage(pixels.canvas, 0, 0, cw, ch, bx, by, cw * block, ch * block);
    }
  } else if (type === 'Static') {
    // Television noise: a seeded snow tile slid around inside the letters, with tearing ghosts.
    const noise = cutoutLayer(target.canvas);
    noise.drawImage(image, bx, by, bw, bh, bx, by, bw, bh);
    noise.save();
    noise.globalCompositeOperation = 'source-atop';
    noise.globalAlpha = clamp(.95 * amount ** .6 * presetRatio(style.options, 'density'), 0, 1);
    const tile = textNoise();
    const ox = Math.floor(textHash(frame, 1) * 256);
    const oy = Math.floor(textHash(frame, 2) * 256);
    for (let x = bx - ox; x < bx + bw; x += 256) for (let y = by - oy; y < by + bh; y += 256) noise.drawImage(tile, x, y);
    noise.restore();
    target.globalAlpha *= .75 + .25 * textHash(frame, 3);
    target.drawImage(noise.canvas, bx, by, bw, bh, bx, by, bw, bh);
    for (let k = 0; k < 4; k++) {
      const y = by + textHash(frame, 10 + k) * bh;
      const rows = Math.max(2, size * .07);
      const shift = (textHash(frame, 20 + k) - .5) * size * .6 * amount;
      target.drawImage(noise.canvas, bx, y, bw, rows, bx + shift, y, bw, rows);
    }
  } else if (type === 'Scanline Text') {
    // Interleaved lines sweep in top to bottom, each flashing bright as it lands.
    const pitch = Math.max(3, Math.round(size / 14));
    const rows = Math.ceil(bh / pitch);
    target.globalAlpha = 1;
    for (let j = 0; j < rows; j++) {
      const y = by + j * pitch;
      const start = (j % 2) * .35 + j / rows * .5;
      const k = clamp((t - start) / .08, 0, 1);
      if (!k) continue;
      const fresh = 1 - clamp((t - start) / .16, 0, 1);
      const lateral = (textHash(j, frame) - .5) * size * .25 * fresh;
      target.globalAlpha = k;
      target.drawImage(image, bx, y, bw, pitch, bx + lateral, y, bw, pitch);
      if (fresh > 0) {
        target.save();
        target.globalCompositeOperation = 'lighter';
        target.globalAlpha = k * fresh * .7;
        target.drawImage(image, bx, y, bw, pitch, bx + lateral, y, bw, pitch);
        target.restore();
      }
    }
  } else {
    const rows = Math.max(1, Math.floor(h / 42 * presetRatio(style.options, 'pitch')));
    for (let y = 0, i = 0; y < h; y += rows, i++) {
      const count = Math.min(rows, h - y);
      const dim = (i + frame) % 7 === 0;
      const random = stableTextRandom(i + frame * 117);
      const direction = type === 'Glitch Text Out' ? -1 : 1;
      const offset = direction * w * amount * displacement * (.10 * (random - .38) + (dim ? .065 : 0));
      target.globalAlpha = opacity * (1 - .58 * amount * Number(dim));
      target.drawImage(image, 0, y, w, count, Math.round(offset), y, w, count);
    }
  }
  target.restore();
}

function applyTextColorLoop(layer, type, elapsed, size, span) {
  const pulse = .5 + .5 * Math.sin(elapsed * 4.2);
  if (type === 'Glow Pulse') {
    layer.fillStyle = '#fff1da';
    layer.shadowColor = '#ffb65c';
    layer.shadowBlur = size * (.09 + .64 * pulse ** 2);
  } else if (type === 'Neon Pulse') {
    const beat = pulse ** 3;
    layer.fillStyle = 'hsl(300,100%,' + (67 + 26 * beat) + '%)';
    layer.shadowColor = '#ff34de';
    layer.shadowBlur = size * (.18 + .61 * beat);
  } else if (type === 'Neon Glow' || type === 'Color Cycle') {
    const neon = type === 'Neon Glow';
    // Neon Glow turns through every hue every 2 s; Color Cycle takes 3 s and has no glow.
    const hue = elapsed * (neon ? 180 : 120) + (neon ? 166 : 32);
    layer.fillStyle = 'hsl(' + hue + ',96%,' + (neon ? 80 : 67) + '%)';
    if (neon) {
      layer.shadowColor = 'hsl(' + (hue + 36) + ',100%,54%)';
      layer.shadowBlur = size * .57;
    }
  } else if (type === 'Shimmer' || type === 'Light Sweep') {
    const shimmer = type === 'Shimmer';
    const base = shimmer ? '#8fa6bf' : '#7d90a6';
    const halfBand = shimmer ? .07 : .3;
    // Shimmer: a narrow white glint crosses quickly, then the text rests. Light Sweep: a wide gold band, always moving.
    const cycle = (elapsed / (shimmer ? 1.8 : 2.1)) % 1;
    const center = shimmer ? -.1 + 1.2 * clamp(cycle / .45, 0, 1) : cycle * 1.6 - .3;
    const gradient = shimmer
      ? layer.createLinearGradient(-span / 2, 0, span / 2, 0)
      : layer.createLinearGradient(-span / 2, -size * .45, span / 2, size * .45);
    gradient.addColorStop(0, base);
    gradient.addColorStop(clamp(center - halfBand, 0, 1), base);
    gradient.addColorStop(clamp(center, 0, 1), shimmer ? '#ffffff' : '#ffd98a');
    gradient.addColorStop(clamp(center + halfBand, 0, 1), base);
    gradient.addColorStop(1, base);
    layer.fillStyle = gradient;
  } else if (type === 'Rainbow Cycle') {
    const gradient = layer.createLinearGradient(-span / 2, 0, span / 2, 0);
    for (let i = 0; i <= 7; i++) gradient.addColorStop(i / 7, 'hsl(' + (elapsed * 90 + i * 52) + ',92%,68%)');
    layer.fillStyle = gradient;
  }
}

function applyTextWordColor(layer, loop, elapsed, glyph, layout, advance, fit) {
  if (loop === 'Karaoke Fill') {
    const duration = clamp(layout.characters * .14, 1.45, 5);
    const phase = elapsed % (duration + .7);
    const progress = clamp(phase / duration, 0, 1) * layout.characters;
    const fade = clamp((phase - duration - .2) / .5, 0, 1);
    const filled = clamp(progress - glyph.index, 0, 1);
    if (!filled || filled >= 1) layer.fillStyle = filled ? mixTitleTint('#ffe36c', '#c1ccd9', fade) : '#c1ccd9';
    else {
      const half = Math.max(.5, advance / (2 * fit));
      const gradient = layer.createLinearGradient(-half, 0, half, 0);
      gradient.addColorStop(0, '#ffe36c');
      gradient.addColorStop(filled, '#ffe36c');
      gradient.addColorStop(filled, '#c1ccd9');
      gradient.addColorStop(1, '#c1ccd9');
      layer.fillStyle = gradient;
    }
    return;
  }
  const pop = loop === 'Pop Highlight';
  const words = Math.max(1, layout.words);
  const phase = (elapsed / (pop ? .52 : .62)) % words;
  // Each word eases into and out of the highlight instead of switching.
  const distance = Math.abs(phase - (glyph.word + .5));
  const weight = textSmooth((.75 - Math.min(distance, words - distance)) / .35);
  layer.fillStyle = mixTitleTint('#c1ccd9', pop ? '#a9ff9b' : '#70dcff', weight);
  if (weight > 0) {
    layer.shadowColor = pop ? '#51d67d' : '#408bf2';
    layer.shadowBlur = (pop ? 15 : 11) * weight;
    if (pop) {
      const scale = 1 + .26 * weight;
      layer.scale(scale, scale);
    }
  }
}

function textExtent(layer, clip, layout, centerY, size) {
  layer.save();
  layer.font = titleCanvasFont(clip);
  const widths = layout.lines.map(glyphs => layer.measureText(glyphs.map(glyph => glyph.text).join('')).width);
  layer.restore();
  const width = layer.canvas.width;
  const w = Math.min(width * .88, Math.max(1, ...widths));
  const h = layout.lines.length * size * 1.12;
  return { x: width / 2 - w / 2, y: centerY - h / 2, w, h, size };
}

function drawTextContent(layer, clip, elapsed, index, anchor = .78, plainRaster = false, skipGlitchLoop = false) {
  const loop = clip.textLoop;
  const loopOptions = presetOptions(clip, 'textLoop', loop);
  const loopElapsed = elapsed * presetRatio(loopOptions, 'speed');
  const loopMotion = presetRatio(loopOptions, 'movement');
  const { width, height } = layer.canvas;
  const layout = textLayout(clip);
  const size = clip.size;
  const centerY = height * anchor + index * size * 1.12;
  const extent = textExtent(layer, clip, layout, centerY, size);
  if (clip.textLoop === 'Glitch Loop' && !skipGlitchLoop) {
    const raster = animatedLayer(layer.canvas);
    drawTextContent(raster, clip, elapsed, index, anchor, plainRaster, true);
    const pulse = Math.sin(Math.PI * ((loopElapsed / .625) % 1)) ** 4;
    drawTextGlitch(layer, raster.canvas, { type: 'Glitch Text In', progress: .92 - .56 * pulse }, loopElapsed % 1.25, extent);
    return;
  }
  const style = textStyleAt(clip, elapsed);
  const atmosphere = style?.type === 'Smoke Text' || style?.type === 'Flame';
  const kinetic = style && textKineticPresets.includes(style.type);
  const reveal = style && textRevealStyle(style.type);
  const glow = style && !atmosphere && textGlowStyle(style.type);
  const perspective = style && textPerspectivePresets.includes(style.type);
  const glitch = style && textGlitchStyle(style.type);
  const animation = atmosphere || kinetic || reveal || perspective || glitch || (glow && style.type !== 'Evaporate') ? null : style;
  const wordColor = textWordColorLoops.includes(loop);
  const characterLoop = loop === 'Wave' || loop === 'Letter Ripple' || wordColor;
  if ((atmosphere || perspective || glitch) && !plainRaster) {
    const raster = animatedLayer(layer.canvas);
    drawTextContent(raster, clip, elapsed, index, anchor, true, skipGlitchLoop);
    if (atmosphere) drawTextAtmosphere(layer, raster.canvas, clip, style, index, anchor, elapsed);
    else if (glitch) drawTextGlitch(layer, raster.canvas, style, elapsed, extent);
    else drawPerspectiveText(layer, raster.canvas, style, centerY, size, extent);
    return;
  }
  layer.save();
  layer.font = titleCanvasFont(clip);
  layer.textAlign = 'center';
  layer.textBaseline = 'middle';
  const outline = titleAppearance(clip, 'outline');
  const shadow = titleAppearance(clip, 'shadow');
  const background = titleAppearance(clip, 'background');
  const hasBackground = background.enabled && background.opacity > 0;
  const shadowAlpha = Math.round(shadow.opacity * 2.55).toString(16).padStart(2, '0');
  layer.shadowColor = clip.textAppearance?.shadow ? (shadow.enabled ? shadow.color + shadowAlpha : 'transparent') : '#000b';
  layer.shadowBlur = shadow.enabled ? shadow.blur : 0;
  layer.shadowOffsetY = shadow.enabled && clip.textAppearance?.shadow ? size * .065 : 0;
  const textColor = clip.textColor ?? '#ffffff';
  layer.fillStyle = textColor;
  if (kinetic) applyKineticText(layer, style, size, centerY, extent);
  if (textSpinLoops.includes(loop)) applyTextSpinLoop(layer, loop, loopElapsed, size, centerY, loopMotion, extent);
  const blur = glow ? applyTextGlow(layer, style, elapsed, size, centerY) : 0;
  let revealWidth;
  if (reveal) {
    revealWidth = extent.w + size * .58;
    applyTextReveal(layer, style, revealWidth, layout.lines.length * size * 1.12 + size * .36, centerY, size);
  }
  for (const [row, glyphs] of layout.lines.entries()) {
    layer.save();
    layer.translate(width / 2, centerY + (row - (layout.lines.length - 1) / 2) * size * 1.12);
    if (reveal && style.type === 'Line Reveal') {
      const order = style.leaving ? layout.lines.length - 1 - row : row;
      const delay = layout.lines.length > 1 ? .52 * order / (layout.lines.length - 1) : 0;
      const extentRows = clamp((style.progress - delay) / (layout.lines.length > 1 ? .48 : 1), 0, 1);
      const lineHeight = size * 1.12;
      layer.beginPath();
      layer.rect(-revealWidth / 2, -lineHeight / 2, revealWidth, lineHeight * extentRows);
      layer.clip();
    }
    if (loop) applyTextLoop(layer, loop, loopElapsed, size, loopMotion);
    const lineText = glyphs.map(glyph => glyph.text).join('');
    if (textColorLoops.includes(loop) && !wordColor) {
      applyTextColorLoop(layer, loop, loopElapsed, size, Math.max(1, Math.min(width * .88, layer.measureText(lineText).width)));
    }
    if (!animation && !characterLoop) {
      if (hasBackground && lineText.trim()) {
        const half = Math.min(width * .88, layer.measureText(lineText).width) / 2;
        paintTitleBackground(layer, clip, background, -half, half);
      }
      if (glow) drawTextGlowEchoes(layer, lineText, style, size, width * .88);
      paintTitleText(layer, clip, outline, lineText, width * .88, undefined, blur);
      layer.restore();
      continue;
    }

    const advances = glyphs.map(glyph => layer.measureText(glyph.text).width);
    const total = advances.reduce((sum, width) => sum + width, 0);
    const fit = Math.min(1, width * .88 / (total || 1));
    let x = -total * fit / 2;
    let caret = x;
    const states = glyphs.map(glyph => glyph.space ? null : glyphAnimation(glyph, layout, animation, elapsed, size, textColor));
    if (hasBackground) {
      let cursor = x;
      let first = Infinity;
      let last = -Infinity;
      let alpha = 0;
      for (const [i, state] of states.entries()) {
        const advance = advances[i] * fit;
        if (state?.alpha > 0) {
          first = Math.min(first, cursor);
          last = cursor + advance;
          alpha = Math.max(alpha, state.alpha);
        }
        cursor += advance;
      }
      paintTitleBackground(layer, clip, background, first, last, alpha);
    }
    if (glow) drawTextGlowEchoes(layer, lineText, style, size, width * .88);
    for (const [i, state] of states.entries()) {
      const glyph = glyphs[i];
      const advance = advances[i] * fit;
      if (state) {
        if (state.alpha > 0) {
          if (loop === 'Wave') {
            state.y += Math.sin(loopElapsed * 5 - glyph.index * .44) * size * .24 * loopMotion;
          } else if (loop === 'Letter Ripple') {
            const distance = Math.abs(glyph.index - (layout.characters - 1) / 2);
            const wave = Math.sin(loopElapsed * 6 - distance * .63) * loopMotion;
            state.y += wave * size * .15;
            state.scale *= 1 + .10 * wave;
          }
          layer.save();
          layer.globalAlpha *= state.alpha;
          if (state.tint !== '#fff') layer.fillStyle = state.tint;
          layer.translate(x + advance / 2 + state.x, state.y);
          if (state.rotate) layer.rotate(state.rotate);
          if (state.symbol) {
            // Decoder cells keep their own width: a fixed-pitch symbol is shrunk evenly, never squeezed.
            layer.font = decoderFont(size);
            const k = Math.min(1, advance * .96 / (layer.measureText(state.text).width || 1));
            layer.scale(state.scale * k, state.scale * k);
          } else {
            layer.scale(state.scale * fit, state.scale);
          }
          if (wordColor) applyTextWordColor(layer, loop, loopElapsed, glyph, layout, advance, fit);
          paintTitleText(layer, clip, outline, state.text, undefined, advances[i], state.blur);
          layer.restore();
          caret = x + advance;
        }
      }
      x += advance;
    }
    const typing = animation && (animation.type === 'Typewriter' || animation.type === 'Typewriter Vintage');
    if (typing && animation.progress > .03 && animation.progress < .97 && Math.floor(elapsed * 7.5) % 2 === 0) {
      layer.fillStyle = textColor;
      layer.shadowColor = 'transparent';
      if (animation.type === 'Typewriter') {
        layer.fillRect(caret + size * .04, -size * .4, Math.max(2, size * .055), size * .8);
      } else {
        layer.globalAlpha *= .55;
        layer.fillRect(caret + size * .03, -size * .38, size * .4, size * .78);
      }
    }
    layer.restore();
  }
  layer.restore();
}
