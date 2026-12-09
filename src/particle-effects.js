'use strict';

// Realistic particle looks for the Video effects Sparks, Embers, Smoke, Dust, Wind and Lightning. Every frame is a pure
// function of time: positions come from seeded hashes (pn) and sums of sines, never Math.random or Date.now, so preview,
// scrubbing and export match. The particles are painted into a private layer (additive where they glow) and laid over the
// clip with source-atop, so they stay inside the clip's pixels. Soft sprites and the smoke textures are built once.
const particleCache = new Map();
const particleLayers = new Map();
const boltCache = new Map();

const pn = (a, b = 0, c = 0) => glitchNoise(Math.imul(a | 0, 73856093) ^ Math.imul(b | 0, 19349663) ^ Math.imul(c | 0, 83492791));
const particleStep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

function particleCanvas(key, width, height, paint) {
  let canvas = particleCache.get(key);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    paint(canvas.getContext('2d'), width, height);
    particleCache.set(key, canvas);
  }
  return canvas;
}

function radialSprite(key, size, stops) {
  return particleCanvas(key, size, size, (ctx, w) => {
    const gradient = ctx.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    for (const [at, color] of stops) gradient.addColorStop(at, color);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, w);
  });
}

function particleSprite(name) {
  if (name === 'ember-hot') {
    return radialSprite(name, 64, [[0, 'rgba(255,252,232,1)'], [.1, 'rgba(255,226,140,.95)'], [.26, 'rgba(255,150,50,.55)'],
      [.6, 'rgba(230,70,16,.18)'], [1, 'rgba(200,40,10,0)']]);
  }
  if (name === 'ember-cool') {
    return radialSprite(name, 64, [[0, 'rgba(255,190,100,.9)'], [.2, 'rgba(255,100,28,.55)'], [.55, 'rgba(170,30,10,.17)'],
      [1, 'rgba(120,16,6,0)']]);
  }
  if (name === 'spark') {
    return radialSprite(name, 64, [[0, 'rgba(255,255,255,1)'], [.16, 'rgba(255,246,190,.9)'], [.45, 'rgba(255,150,48,.3)'],
      [1, 'rgba(255,100,20,0)']]);
  }
  if (name === 'bokeh') {
    // A defocused light: flat disc with a slightly brighter rim and a soft edge.
    return radialSprite(name, 128, [[0, 'rgba(255,246,226,.5)'], [.6, 'rgba(255,244,222,.58)'], [.84, 'rgba(255,248,232,.85)'],
      [.95, 'rgba(255,248,232,.25)'], [1, 'rgba(255,248,232,0)']]);
  }
  if (name === 'mote') {
    return radialSprite(name, 32, [[0, 'rgba(255,250,236,1)'], [.35, 'rgba(255,244,220,.7)'], [1, 'rgba(255,240,210,0)']]);
  }
  // Streak sprites for Wind: a soft ellipse stretched along x.
  const tint = name === 'streak-dust' ? '218,200,160' : '232,242,255';
  return particleCanvas(name, 256, 16, ctx => {
    ctx.scale(1, 16 / 256);
    const gradient = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    gradient.addColorStop(0, 'rgba(' + tint + ',1)');
    gradient.addColorStop(.5, 'rgba(' + tint + ',.45)');
    gradient.addColorStop(1, 'rgba(' + tint + ',0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 256, 256);
  });
}

// `divisor` makes a reduced layer for soft effects (smoke); finishParticleLayer scales it back up.
function particleLayer(target, key, divisor = 1) {
  const width = Math.max(2, Math.round(target.canvas.width / divisor));
  const height = Math.max(2, Math.round(target.canvas.height / divisor));
  const id = key + width + 'x' + height;
  let ctx = particleLayers.get(id);
  if (!ctx) {
    ctx = document.createElement('canvas').getContext('2d');
    ctx.canvas.width = width;
    ctx.canvas.height = height;
    particleLayers.set(id, ctx);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  ctx.clearRect(0, 0, width, height);
  return ctx;
}

function finishParticleLayer(target, layer, alpha) {
  target.globalCompositeOperation = 'source-atop';
  target.globalAlpha = clamp(alpha, 0, 1);
  target.imageSmoothingEnabled = true;
  target.imageSmoothingQuality = 'low';
  target.drawImage(layer.canvas, 0, 0, target.canvas.width, target.canvas.height);
  target.globalAlpha = 1;
}

function drawSprite(layer, sprite, x, y, radius, alpha) {
  layer.globalAlpha = clamp(alpha, 0, 1);
  layer.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
}

// ---------------------------------------------------------------- Embers

function drawEmbers(target, elapsed, strength, options) {
  const { width: w, height: h } = target.canvas;
  const unit = Math.min(w, h);
  const layer = particleLayer(target, 'embers');
  const size = presetRatio(options, 'particle');
  const count = Math.round(85 * presetRatio(options, 'density'));
  const hot = particleSprite('ember-hot');
  const cool = particleSprite('ember-cool');
  layer.globalCompositeOperation = 'lighter';
  // Heat glow along the bottom edge, flickering.
  const heat = layer.createLinearGradient(0, h, 0, h * .62);
  heat.addColorStop(0, 'rgba(255,92,20,.34)');
  heat.addColorStop(1, 'rgba(255,92,20,0)');
  layer.globalAlpha = .7 + .3 * Math.sin(elapsed * 5.3) * Math.sin(elapsed * 2.1 + 1);
  layer.fillStyle = heat;
  layer.fillRect(0, h * .62, w, h * .38);
  layer.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const rate = .07 + .1 * pn(i, 1);
    const life = pn(i, 2) + elapsed * rate;
    const cycle = Math.floor(life);
    const rise = life - cycle;
    const baseX = w * (-.04 + 1.08 * pn(i, 3, cycle));
    const swayA = unit * (.02 + .03 * pn(i, 4));
    const swayB = unit * (.006 + .012 * pn(i, 5));
    const freqA = .8 + 1.6 * pn(i, 6);
    const freqB = 2.4 + 2.4 * pn(i, 7);
    const phaseA = 6.283 * pn(i, 8);
    const phaseB = 6.283 * pn(i, 9);
    const place = (time, progress) => [
      baseX + (Math.sin(time * freqA + phaseA) * swayA + Math.sin(time * freqB + phaseB) * swayB) * (.3 + progress) + w * .07 * progress,
      h * (1.05 - 1.12 * progress)];
    const [x, y] = place(elapsed, rise);
    const [tx, ty] = place(elapsed - .07, rise - rate * .07);
    const flicker = .62 + .38 * Math.sin(elapsed * (9 + 8 * pn(i, 10)) + pn(i, 11) * 6.283) * Math.sin(elapsed * (3 + 4 * pn(i, 12)) + i);
    const alpha = particleStep(0, .05, rise) * (1 - rise) ** 1.05 * flicker;
    const radius = unit * (.0045 + .0075 * pn(i, 13) ** 1.5) * size;
    const heatMix = particleStep(.12, .7, rise);
    layer.globalAlpha = clamp(alpha * .55, 0, 1);
    layer.strokeStyle = heatMix < .5 ? '#ffb347' : '#ff6a1c';
    layer.lineWidth = Math.max(1, radius * .8);
    layer.beginPath();
    layer.moveTo(tx, ty);
    layer.lineTo(x, y);
    layer.stroke();
    drawSprite(layer, hot, x, y, radius * 3.6, alpha * (1 - heatMix));
    drawSprite(layer, cool, x, y, radius * 3.9, alpha * (.45 + .55 * heatMix));
  }
  finishParticleLayer(target, layer, strength);
}

// ---------------------------------------------------------------- Sparks

function paintSparkShower(layer, age, key, origin, aim, spread, count, power, unit, size, lifeBase, sprite) {
  const gravity = unit * 1.7;
  const drag = 1.3;
  layer.lineCap = 'round';
  for (let s = 0; s < count; s++) {
    const life = lifeBase * (.55 + .45 * pn(key, s, 1));
    if (age < 0 || age > life) continue;
    const angle = aim + (pn(key, s, 2) - .5) * spread;
    const speed = unit * power * (.3 + .7 * pn(key, s, 3) ** .8);
    const place = t => {
      const run = (1 - Math.exp(-drag * t)) / drag * speed;
      return [origin[0] + Math.cos(angle) * run, origin[1] + Math.sin(angle) * run + .5 * gravity * t * t];
    };
    const [x, y] = place(age);
    const [tx, ty] = place(Math.max(0, age - .06));
    const fade = (1 - age / life) ** 1.3;
    const flicker = .78 + .22 * Math.sin(age * 55 + s * 3.7);
    layer.globalAlpha = .4 * fade;
    layer.strokeStyle = '#ff8a2a';
    layer.lineWidth = unit * .0075 * size;
    layer.beginPath();
    layer.moveTo(tx, ty);
    layer.lineTo(x, y);
    layer.stroke();
    layer.globalAlpha = clamp(fade * flicker, 0, 1);
    layer.strokeStyle = '#fff2bd';
    layer.lineWidth = Math.max(1, unit * .0026 * size);
    layer.beginPath();
    layer.moveTo(tx, ty);
    layer.lineTo(x, y);
    layer.stroke();
    drawSprite(layer, sprite, x, y, unit * .014 * size * (.5 + .5 * fade), fade * flicker);
  }
}

// `beat` is (beat number + 1) + seconds since that beat when it comes from flashStrengthAt, otherwise a plain flash value (< 1).
function drawSparks(target, elapsed, strength, options, beat) {
  const { width: w, height: h } = target.canvas;
  const unit = Math.min(w, h);
  const layer = particleLayer(target, 'sparks');
  const size = presetRatio(options, 'particle');
  const density = presetRatio(options, 'density');
  const sprite = particleSprite('spark');
  layer.globalCompositeOperation = 'lighter';
  const fromBeat = beat >= 1;
  const index = fromBeat ? Math.floor(beat) - 1 : Math.floor(elapsed / 1.5);
  const age = fromBeat ? beat % 1 : elapsed % 1.5;
  const origin = [w * (.18 + .64 * pn(index, 11)), h * (.66 + .26 * pn(index, 12))];
  paintSparkShower(layer, age, index * 31 + 5, origin, -Math.PI / 2 + (pn(index, 13) - .5) * .9, 2.3,
    Math.round(54 * density), 1.15, unit, size, 1.05, sprite);
  if (age < .09) {
    drawSprite(layer, sprite, origin[0], origin[1], unit * .26, .55 * (1 - age / .09));
  }
  // A steady trickle between the bursts, so the effect never goes quiet.
  const slotLength = .28;
  const slot = Math.floor(elapsed / slotLength);
  for (let k = slot - 3; k <= slot; k++) {
    const emitter = [w * (.1 + .8 * pn(k >> 2, 21)), h * (.84 + .12 * pn(k >> 2, 22))];
    paintSparkShower(layer, elapsed - k * slotLength, k * 17 + 901, emitter, -Math.PI / 2 + (pn(k >> 2, 23) - .5) * .8, 1.6,
      Math.round(6 * density), .72, unit, size, .8, sprite);
  }
  finishParticleLayer(target, layer, strength);
}

// ---------------------------------------------------------------- Dust

function drawFloatingDust(target, elapsed, strength, options) {
  const { width: w, height: h } = target.canvas;
  const unit = Math.min(w, h);
  const layer = particleLayer(target, 'dust', 2);
  layer.setTransform(.5, 0, 0, .5, 0, 0);
  const size = presetRatio(options, 'particle');
  const count = Math.round(120 * presetRatio(options, 'density'));
  const bokeh = particleSprite('bokeh');
  const mote = particleSprite('mote');
  // A soft shaft of light falls diagonally from the top right; motes inside it glow and sparkle.
  const angle = 2.05;
  const axis = [Math.cos(angle), Math.sin(angle)];
  const anchor = [w * .86, -h * .1];
  const lit = (x, y) => {
    const across = (x - anchor[0]) * -axis[1] + (y - anchor[1]) * axis[0];
    return Math.exp(-(across * across) / (2 * (unit * .26) ** 2));
  };
  layer.globalCompositeOperation = 'lighter';
  layer.save();
  layer.translate(anchor[0], anchor[1]);
  layer.rotate(angle - Math.PI / 2);
  const shaft = layer.createLinearGradient(-unit * .6, 0, unit * .6, 0);
  shaft.addColorStop(0, 'rgba(255,240,205,0)');
  shaft.addColorStop(.5, 'rgba(255,240,205,.24)');
  shaft.addColorStop(1, 'rgba(255,240,205,0)');
  layer.fillStyle = shaft;
  layer.fillRect(-unit * .6, 0, unit * 1.2, Math.hypot(w, h) * 1.2);
  layer.restore();
  const margin = unit * .08;
  for (let i = 0; i < count; i++) {
    const depth = pn(i, 1);
    const radius = unit * (.0035 + .034 * depth ** 2.4) * size;
    const reach = unit * (.025 + .07 * depth);
    let dx = 0;
    let dy = 0;
    for (let k = 0; k < 3; k++) {
      dx += Math.sin(elapsed * (.12 + .5 * pn(i, 20 + k)) + 6.283 * pn(i, 30 + k)) * reach / (k + 1);
      dy += Math.sin(elapsed * (.1 + .45 * pn(i, 40 + k)) + 6.283 * pn(i, 50 + k)) * reach / (k + 1);
    }
    const x = ((w * pn(i, 2) + elapsed * unit * .007 * (.4 + depth) + dx) % (w + margin * 2) + w + margin * 2) % (w + margin * 2) - margin;
    const y = ((h * pn(i, 3) - elapsed * unit * .005 * (.3 + depth) + dy) % (h + margin * 2) + h + margin * 2) % (h + margin * 2) - margin;
    const light = lit(x, y);
    const twinkle = Math.max(0, Math.sin(elapsed * (.7 + 2 * pn(i, 4)) + 6.283 * pn(i, 5))) ** 5;
    const near = depth > .62;
    // Near motes are big, faint, defocused discs; far ones are small and crisper.
    const base = near ? .1 + .12 * (1 - depth) : .3 + .35 * (1 - depth);
    const alpha = base * (.3 + .7 * light) + (near ? 0 : .5 * twinkle * (.25 + light));
    if (near) drawSprite(layer, bokeh, x, y, radius, alpha);
    else drawSprite(layer, mote, x, y, radius * (1.6 + twinkle * .8), alpha);
  }
  finishParticleLayer(target, layer, strength * 1.5);
}

// ---------------------------------------------------------------- Wind

function drawWindGusts(target, source, elapsed, strength, options) {
  const { width: w, height: h } = target.canvas;
  const unit = Math.min(w, h);
  const gust = .45 + .55 * (.5 + .5 * Math.sin(elapsed * .75 + .5) * Math.sin(elapsed * .29 + 1.3));
  const slope = .2;
  // Directional smear: faint ghosts of the picture pushed along the wind.
  target.globalCompositeOperation = 'source-atop';
  target.globalAlpha = strength * .13;
  for (const reach of [1, 2.2, 3.6]) {
    target.drawImage(source, Math.cos(slope) * unit * .011 * gust * reach, Math.sin(slope) * unit * .011 * gust * reach);
  }
  target.globalAlpha = 1;
  const layer = particleLayer(target, 'wind');
  const count = Math.round(46 * presetRatio(options, 'density'));
  const white = particleSprite('streak');
  const dust = particleSprite('streak-dust');
  for (let i = 0; i < count; i++) {
    const phase = (pn(i, 1) + elapsed * (.16 + .42 * pn(i, 2))) % 1;
    const x = w * (phase * 1.5 - .25);
    const y = h * (-.05 + 1.1 * pn(i, 3)) + (x - w / 2) * Math.tan(slope) + Math.sin(elapsed * 1.7 + i) * unit * .012;
    const length = unit * (.22 + .75 * pn(i, 4)) * (.55 + .45 * gust);
    const thickness = Math.max(1.6, unit * (.0026 + .004 * pn(i, 5)));
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.translate(x, y);
    layer.rotate(slope);
    layer.globalAlpha = clamp((.3 + .5 * pn(i, 6)) * Math.sin(phase * Math.PI) ** .7 * gust, 0, 1);
    layer.drawImage(i % 3 ? white : dust, -length / 2, -thickness * 1.5, length, thickness * 3);
  }
  // Flecks and a few tumbling leaves carried along.
  const flecks = Math.round(34 * presetRatio(options, 'density'));
  for (let i = 0; i < flecks; i++) {
    const phase = (pn(i, 61) + elapsed * (.3 + .5 * pn(i, 62))) % 1;
    const x = w * (phase * 1.3 - .15);
    const y = h * pn(i, 63) + (x - w / 2) * Math.tan(slope) * 1.3 + Math.sin(elapsed * 2.4 + i * 2) * unit * .025 * (.4 + pn(i, 64));
    const leaf = i % 5 === 0;
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.translate(x, y);
    layer.rotate(slope + (leaf ? elapsed * (2 + 3 * pn(i, 65)) + i : 0));
    layer.globalAlpha = clamp(Math.sin(phase * Math.PI) * gust * (leaf ? .85 : .6), 0, 1);
    layer.fillStyle = leaf ? ['#8d7a3e', '#b0883c', '#6e6a38'][i % 3] : '#e8dfcc';
    layer.beginPath();
    if (leaf) layer.ellipse(0, 0, unit * .011, unit * .0045 * Math.abs(Math.cos(elapsed * 3 + i)) + 1, 0, 0, 6.283);
    else layer.ellipse(0, 0, unit * (.003 + .006 * pn(i, 66)), Math.max(.8, unit * .0012), 0, 0, 6.283);
    layer.fill();
  }
  layer.setTransform(1, 0, 0, 1, 0, 0);
  finishParticleLayer(target, layer, strength);
}

// ---------------------------------------------------------------- Smoke

// A seamless 256x128 cloud texture: domain-warped fractal noise (five octaves of smooth value noise), light where it is thick.
function smokeTexture(seed) {
  return particleCanvas('smoke' + seed, 256, 128, (ctx, width, height) => {
    const image = ctx.createImageData(width, height);
    const lattice = (ix, iy, octave, cx, cy, salt) => pn(((ix % cx) + cx) % cx, ((iy % cy) + cy) % cy, seed * 131 + octave + salt);
    const quintic = t => t * t * t * (t * (t * 6 - 15) + 10);
    const noise = (u, v, octave, cx, cy, salt) => {
      const x = u * cx;
      const y = v * cy;
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const fx = quintic(x - ix);
      const fy = quintic(y - iy);
      const top = lattice(ix, iy, octave, cx, cy, salt) * (1 - fx) + lattice(ix + 1, iy, octave, cx, cy, salt) * fx;
      const bottom = lattice(ix, iy + 1, octave, cx, cy, salt) * (1 - fx) + lattice(ix + 1, iy + 1, octave, cx, cy, salt) * fx;
      return top * (1 - fy) + bottom * fy;
    };
    const fbm = (u, v, octaves, salt) => {
      let sum = 0;
      let amplitude = .5;
      let total = 0;
      for (let o = 0; o < octaves; o++) {
        sum += amplitude * noise(u, v, o, 4 << o, 2 << o, salt);
        total += amplitude;
        amplitude *= .5;
      }
      return sum / total;
    };
    const wrap = value => value - Math.floor(value);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const u = x / width;
        const v = y / height;
        const warpU = (fbm(u, v, 3, 500) - .5) * .42;
        const warpV = (fbm(u, v, 3, 900) - .5) * .42;
        const density = fbm(wrap(u + warpU), wrap(v + warpV), 5, 0);
        const body = particleStep(.34, .76, density);
        const lightness = 150 + 95 * particleStep(.45, .85, density);
        const offset = (y * width + x) * 4;
        image.data[offset] = lightness - 8;
        image.data[offset + 1] = lightness - 4;
        image.data[offset + 2] = lightness + 6;
        image.data[offset + 3] = Math.round(235 * body ** 1.15);
      }
    }
    ctx.putImageData(image, 0, 0);
  });
}

function drawSmoke(target, elapsed, strength, options) {
  const layer = particleLayer(target, 'smoke', 4);
  const { width: w, height: h } = layer.canvas;
  const density = presetRatio(options, 'density');
  layer.imageSmoothingEnabled = true;
  layer.imageSmoothingQuality = 'high';
  const specs = [
    { texture: 1, scale: 1.35, rise: .045, drift: .01, alpha: .55, warp: 0, strips: 1 },
    { texture: 2, scale: 1.8, rise: .07, drift: -.014, alpha: .5, warp: 0, strips: 1 },
    { texture: 1, scale: 2.6, rise: .1, drift: .02, alpha: .42, warp: 0, strips: 1 },
    { texture: 2, scale: 3.4, rise: .14, drift: -.03, alpha: .34, warp: 0, strips: 1 }];
  specs.forEach((spec, index) => {
    const pattern = layer.createPattern(smokeTexture(spec.texture), 'repeat');
    const tileW = w * spec.scale;
    const tileH = h * spec.scale;
    const sx = tileW / 256;
    const sy = tileH / 128;
    const offsetX = elapsed * spec.drift * tileW + Math.sin(elapsed * .31 + index * 1.7) * tileW * .05 + index * tileW * .37;
    const offsetY = elapsed * spec.rise * tileH + index * tileH * .21;
    const rowHeight = Math.ceil(h / spec.strips);
    layer.fillStyle = pattern;
    layer.globalAlpha = clamp(spec.alpha * (.35 + .65 * Math.min(1.6, density)), 0, 1);
    for (let y = 0; y < h; y += rowHeight) {
      // Smoke rises: the picture moves down the texture; each strip is swung sideways by a swirl that changes with height and time.
      const mid = (y + rowHeight / 2) / h;
      const swirl = spec.warp ? (Math.sin(mid * 6.283 * 1.3 + elapsed * .55 + index * 1.9) +
        .45 * Math.sin(mid * 6.283 * 3.1 - elapsed * .9 + index)) * spec.warp * tileW : 0;
      // Whole-pixel clip per strip: strips never overlap, so no seams show where they meet.
      layer.save();
      layer.beginPath();
      layer.rect(0, y, w, rowHeight);
      layer.clip();
      layer.setTransform(sx, 0, 0, sy, -offsetX + swirl, offsetY);
      layer.fillRect((offsetX - swirl) / sx, (y - offsetY) / sy, w / sx + 1, rowHeight / sy + 1);
      layer.restore();
    }
  });
  layer.setTransform(1, 0, 0, 1, 0, 0);
  // Thicker at the bottom, thinning towards the top.
  layer.globalCompositeOperation = 'destination-in';
  layer.globalAlpha = 1;
  const fall = layer.createLinearGradient(0, 0, 0, h);
  fall.addColorStop(0, 'rgba(0,0,0,.28)');
  fall.addColorStop(.55, 'rgba(0,0,0,.7)');
  fall.addColorStop(1, 'rgba(0,0,0,1)');
  layer.fillStyle = fall;
  layer.fillRect(0, 0, w, h);
  finishParticleLayer(target, layer, strength);
}

// ---------------------------------------------------------------- Lightning

function jaggedLine(ax, ay, bx, by, offset, depth, rnd, out) {
  if (depth === 0) {
    out.push(bx, by);
    return;
  }
  const dx = bx - ax;
  const dy = by - ay;
  const length = Math.hypot(dx, dy) || 1;
  const push = (rnd() - .5) * 2 * offset;
  const cx = (ax + bx) / 2 - dy / length * push;
  const cy = (ay + by) / 2 + dx / length * push;
  jaggedLine(ax, ay, cx, cy, offset * .55, depth - 1, rnd, out);
  jaggedLine(cx, cy, bx, by, offset * .55, depth - 1, rnd, out);
}

// The bolt for one strike: a midpoint-displacement main path with branches (and a few twigs on them).
function lightningBolt(strike, w, h, branches) {
  const key = strike + ':' + w + 'x' + h + ':' + branches;
  let bolt = boltCache.get(key);
  if (bolt) return bolt;
  let counter = 0;
  const rnd = () => pn(strike, ++counter, 77);
  const x0 = w * (.16 + .68 * rnd());
  const x1 = x0 + (rnd() - .5) * w * .3;
  const y1 = h * (.66 + .28 * rnd());
  const main = [x0, -h * .02];
  jaggedLine(x0, -h * .02, x1, y1, Math.hypot(x1 - x0, y1) * .2, 7, rnd, main);
  const lines = [{ points: main, width: 1 }];
  const grow = (points, level, width) => {
    const count = Math.round(branches * (level === 1 ? 1 : .5));
    const total = points.length / 2;
    for (let b = 0; b < count; b++) {
      const at = Math.floor((.1 + .72 * rnd()) * total);
      const px = points[at * 2];
      const py = points[at * 2 + 1];
      const before = Math.max(0, at - 3);
      const after = Math.min(total - 1, at + 3);
      const heading = Math.atan2(points[after * 2 + 1] - points[before * 2 + 1], points[after * 2] - points[before * 2]) +
        (rnd() < .5 ? -1 : 1) * (.35 + .7 * rnd());
      const length = h * (level === 1 ? .12 + .24 * rnd() : .05 + .1 * rnd());
      const line = [px, py];
      jaggedLine(px, py, px + Math.cos(heading) * length, py + Math.abs(Math.sin(heading)) * length * .9 + length * .1,
        length * .22, level === 1 ? 5 : 4, rnd, line);
      lines.push({ points: line, width });
      if (level === 1) grow(line, 2, width * .6);
    }
  };
  grow(main, 1, .5);
  bolt = { lines, top: [x0, 0], bottom: [x1, y1] };
  if (boltCache.size > 40) boltCache.clear();
  boltCache.set(key, bolt);
  return bolt;
}

// Brightness of one strike `age` seconds after it starts: a fast rise, a quick decay and one or two return strokes.
function lightningFlash(strike, age) {
  const strokes = [[0, 1]];
  if (pn(strike, 41) < .62) strokes.push([.12 + .1 * pn(strike, 42), .78]);
  if (pn(strike, 43) < .2) strokes.push([.3 + .1 * pn(strike, 44), .6]);
  let level = 0;
  for (const [delay, amplitude] of strokes) {
    const since = age - delay;
    if (since < 0) continue;
    level += amplitude * (since < .02 ? since / .02 : Math.exp(-(since - .02) / .1));
  }
  return clamp(level + .22 * Math.exp(-age / .45), 0, 1);
}

function drawLightningBolts(target, elapsed, strength, options) {
  const { width: w, height: h } = target.canvas;
  const unit = Math.min(w, h);
  const period = 3.1;
  const base = Math.floor(elapsed / period);
  const branches = Math.round(5 * presetRatio(options, 'density'));
  let flash = 0;
  const layer = particleLayer(target, 'lightning');
  layer.globalCompositeOperation = 'lighter';
  layer.lineJoin = 'round';
  layer.lineCap = 'round';
  for (let k = base - 1; k <= base; k++) {
    const age = elapsed - (k * period + .35 + 1.3 * pn(k, 40));
    if (age < 0 || age > 1.3) continue;
    const level = lightningFlash(k, age);
    flash = Math.max(flash, level);
    if (level < .04) continue;
    const bolt = lightningBolt(k, w, h, branches);
    const core = Math.max(1.6, unit * .0042);
    for (const [scale, color, weight] of [[9, '#5d86ff', .16], [3.4, '#a9c3ff', .4], [1, '#ffffff', 1]]) {
      layer.strokeStyle = color;
      for (const { points, width } of bolt.lines) {
        layer.globalAlpha = clamp(level * 1.25 * weight * (width < 1 ? .85 : 1), 0, 1);
        layer.lineWidth = core * scale * width;
        layer.beginPath();
        layer.moveTo(points[0], points[1]);
        for (let p = 2; p < points.length; p += 2) layer.lineTo(points[p], points[p + 1]);
        layer.stroke();
      }
    }
    // Light pooling where the bolt leaves the sky and where it lands.
    const halo = particleSprite('ember-hot');
    layer.globalAlpha = 1;
    drawSprite(layer, halo, bolt.bottom[0], bolt.bottom[1], unit * .22, level * .5);
    drawSprite(layer, halo, bolt.top[0], unit * .05, unit * .45, level * .25);
  }
  // The sky between strikes is dim; each strike lights the whole scene.
  target.globalCompositeOperation = 'source-atop';
  target.globalAlpha = strength * .24 * (1 - flash);
  target.fillStyle = '#060b1c';
  target.fillRect(0, 0, w, h);
  target.globalAlpha = strength * flash ** 1.3 * .62;
  target.fillStyle = '#dbe6ff';
  target.fillRect(0, 0, w, h);
  finishParticleLayer(target, layer, strength);
}
