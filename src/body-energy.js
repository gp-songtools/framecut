'use strict';

// The Auras and energy group (Electric Aura, Lightning Hands, Electric Shock, Fire Aura, Ice Breath, Spirit Glow,
// Energy Aura, Wings, Angel Halo, Laser Eyes), drawn realistically on top of the refined person matte and traced contour
// from body-looks.js. Like the video particles in particle-effects.js, every frame is a pure function of time (seeded
// hashes via pn, sums of sines, never Math.random or Date.now), so preview, scrubbing and export match. Soft light is
// painted on quarter-size surfaces and upscaled (no full-frame CSS filters), flames are computed per pixel on a
// quarter-size grid from scrolling baked noise, and bolts use the midpoint displacement of jaggedLine().
// Colours come from the effect's own hue setting; exported video never uses the UI accent.
const energyScratch = new Map();
const energyBakeKey = (...parts) => 'energy:' + parts.join(':');
const energyHsl = (hue, s, l, a = 1) => 'hsla(' + Math.round(hue) + ',' + s + '%,' + l + '%,' + a + ')';
const energySeeded = seed => {
  let i = 0;
  return () => pn(seed, ++i, 91);
};

const energyPresetFields = {
  'Electric Aura': ['electricHue', 'energyPower'],
  'Lightning Hands': ['lightningHue', 'energyPower'],
  'Electric Shock': ['shockHue', 'energyPower'],
  'Fire Aura': ['flameHeight', 'energyPower'],
  'Ice Breath': ['iceHue', 'energyPower'],
  'Spirit Glow': ['spiritHue', 'energyPower'],
  'Energy Aura': ['energyHue', 'energyPower'],
  Wings: ['wingHue', 'energyPower'],
  'Angel Halo': ['haloHue', 'energyPower'],
  'Laser Eyes': ['laserHue', 'energyPower']
};

// ------------------------------------------------------------------ Surfaces and shared light

function energyCtx(name, width, height, read = false) {
  const key = name + ':' + width + 'x' + height;
  let ctx = energyScratch.get(key);
  if (!ctx) {
    if (energyScratch.size > 90) energyScratch.clear();
    ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: read });
    ctx.canvas.width = width;
    ctx.canvas.height = height;
    energyScratch.set(key, ctx);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  ctx.shadowBlur = 0;
  ctx.setLineDash([]);
  ctx.clearRect(0, 0, width, height);
  return ctx;
}

// A reduced surface drawn in frame coordinates (scale k).
function energyLayer(name, w, h, k, read = false) {
  const cw = Math.max(2, Math.round(w * k));
  const ch = Math.max(2, Math.round(h * k));
  const ctx = energyCtx(name, cw, ch, read);
  ctx.setTransform(cw / w, 0, 0, ch / h, 0, 0);
  return ctx;
}

function energyIdentity(ctx) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return ctx;
}

function energyPlace(target, ctx, alpha, mode = 'lighter') {
  if (alpha <= .004) return;
  target.save();
  target.globalCompositeOperation = mode;
  target.globalAlpha = clamp(alpha, 0, 1);
  target.imageSmoothingEnabled = true;
  target.imageSmoothingQuality = 'low';
  target.setTransform(1, 0, 0, 1, 0, 0);
  target.drawImage(ctx.canvas, 0, 0, target.canvas.width, target.canvas.height);
  target.restore();
}

function energyScene(target, subject, effect, options) {
  const body = subject.bodySource;
  if (!body) return null;
  const { edge } = subjectLookBody(subject);
  const anchors = effectBodyAnchors(body, effect);
  const geometry = subject.geometry ?? bodyEffectDefaults;
  const { width: w, height: h } = target.canvas;
  return { target, body, edge, anchors, geometry, w, h, unit: Math.min(w, h), size: anchors.size * geometry.size,
    reach: anchors.size * geometry.range, offset: point => offsetBodyAnchor(point, geometry),
    power: presetRatio(options, 'energyPower'), occlusion: subject.handOcclusion, contours: null };
}

// The person matte (optionally blurred by `blur` frame pixels) on a reduced surface.
function energyMatte(sc, name, k, blur = 0, read = false) {
  const ctx = energyLayer(name, sc.w, sc.h, k, read);
  if (blur) ctx.filter = 'blur(' + Math.max(.4, blur * k) + 'px)';
  drawBodyMaskImage(ctx, sc.body, sc.edge.canvas);
  ctx.filter = 'none';
  return ctx;
}

// A coloured rim light: a soft halo outside the silhouette and a thin lit band along its inside edge.
function energyRim(sc, color, outerBlur, innerBlur, innerGain = .8) {
  const k = .25;
  const matte = energyMatte(sc, 'enMatte', k);
  const out = energyLayer('enRim', sc.w, sc.h, k);
  const soft = energyMatte(sc, 'enSoft', k, outerBlur);
  energyIdentity(soft);
  soft.globalCompositeOperation = 'source-in';
  soft.fillStyle = color;
  soft.fillRect(0, 0, soft.canvas.width, soft.canvas.height);
  soft.globalCompositeOperation = 'destination-out';
  soft.globalAlpha = .9;
  soft.drawImage(matte.canvas, 0, 0);
  energyIdentity(out).drawImage(soft.canvas, 0, 0);
  const inner = energyMatte(sc, 'enSoft', k, innerBlur);
  energyIdentity(inner);
  const band = energyCtx('enBand', inner.canvas.width, inner.canvas.height);
  band.drawImage(matte.canvas, 0, 0);
  band.globalCompositeOperation = 'destination-out';
  band.drawImage(inner.canvas, 0, 0);
  band.globalCompositeOperation = 'source-in';
  band.fillStyle = color;
  band.fillRect(0, 0, band.canvas.width, band.canvas.height);
  out.globalCompositeOperation = 'lighter';
  out.globalAlpha = innerGain;
  out.drawImage(band.canvas, 0, 0);
  out.globalAlpha = 1;
  out.globalCompositeOperation = 'source-over';
  return out;
}

// Pools of light [x, y, radius, alpha, hue, lightness] in the air (halo) and on the person (clipped to the matte).
function energyLights(sc, lights, air = .5, onBody = 1) {
  if (!lights.length) return;
  const k = .25;
  const layer = energyLayer('enLight', sc.w, sc.h, k);
  layer.globalCompositeOperation = 'lighter';
  for (const [x, y, r, a, hue, light = 60] of lights) {
    const g = layer.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, energyHsl(hue, 100, Math.min(96, light + 22), a));
    g.addColorStop(.35, energyHsl(hue, 100, light, a * .45));
    g.addColorStop(1, energyHsl(hue, 100, light, 0));
    layer.fillStyle = g;
    layer.fillRect(x - r, y - r, r * 2, r * 2);
  }
  energyPlace(sc.target, layer, air);
  if (!onBody) return;
  const matte = energyMatte(sc, 'enMatte', k);
  energyIdentity(layer);
  layer.globalCompositeOperation = 'destination-in';
  layer.drawImage(matte.canvas, 0, 0);
  layer.globalCompositeOperation = 'source-over';
  energyPlace(sc.target, layer, onBody);
}

function energyContours(sc) {
  if (!sc.contours) {
    sc.contours = projectedBodyContours(sc.body, sc.body, sc.edge, sc.geometry.dx, sc.geometry.dy)
      .filter(contour => contour.length > sc.unit * .35)
      .map(contour => {
        const cum = [0];
        const { points } = contour;
        for (let i = 1; i <= points.length; i++) {
          const a = points[i - 1];
          const b = points[i % points.length];
          cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
        }
        return { ...contour, cum };
      });
    sc.perimeter = sc.contours.reduce((sum, contour) => sum + contour.length, 0);
  }
  return sc.contours;
}

// Point and outward normal at arc length s (wrapping) along a traced contour.
function energyAlong(contour, s) {
  const total = contour.cum[contour.cum.length - 1] || 1;
  const at = ((s % total) + total) % total;
  let lo = 0;
  let hi = contour.cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (contour.cum[mid] <= at) lo = mid;
    else hi = mid;
  }
  const n = contour.points.length;
  const span = contour.cum[hi] - contour.cum[lo] || 1;
  const t = (at - contour.cum[lo]) / span;
  const a = contour.points[lo % n];
  const b = contour.points[hi % n];
  const na = contour.normals[lo % n];
  const nb = contour.normals[hi % n];
  const nx = na[0] + (nb[0] - na[0]) * t;
  const ny = na[1] + (nb[1] - na[1]) * t;
  const nl = Math.hypot(nx, ny) || 1;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, nx / nl, ny / nl];
}

// A position along the whole silhouette perimeter from a 0..1 fraction.
function energyPerimeterPoint(sc, fraction, extra = 0) {
  const contours = energyContours(sc);
  let s = (((fraction % 1) + 1) % 1) * sc.perimeter;
  for (const contour of contours) {
    if (s < contour.length) return energyAlong(contour, s + extra);
    s -= contour.length;
  }
  const last = contours[contours.length - 1];
  return last ? energyAlong(last, extra) : null;
}

// ------------------------------------------------------------------ Bolts

// A midpoint-displacement bolt with branches and twigs: [{ points: [x, y, ...], width }].
function energyBoltTree(ax, ay, bx, by, rnd, spread, branches, branchSize) {
  const length = Math.hypot(bx - ax, by - ay);
  const main = [ax, ay];
  jaggedLine(ax, ay, bx, by, length * spread, 6, rnd, main);
  const lines = [{ points: main, width: 1 }];
  const total = main.length / 2;
  for (let b = 0; b < branches; b++) {
    const at = Math.floor((.12 + .7 * rnd()) * total);
    const px = main[at * 2];
    const py = main[at * 2 + 1];
    const before = Math.max(0, at - 3);
    const after = Math.min(total - 1, at + 3);
    const heading = Math.atan2(main[after * 2 + 1] - main[before * 2 + 1], main[after * 2] - main[before * 2]) +
      (rnd() < .5 ? -1 : 1) * (.35 + .75 * rnd());
    const size = length * branchSize * (.45 + .85 * rnd());
    const line = [px, py];
    jaggedLine(px, py, px + Math.cos(heading) * size, py + Math.sin(heading) * size, size * .24, 5, rnd, line);
    lines.push({ points: line, width: .55 });
    if (rnd() < .65) {
      const t = Math.floor((.3 + .5 * rnd()) * (line.length / 2));
      const twig = [line[t * 2], line[t * 2 + 1]];
      const turn = heading + (rnd() < .5 ? -1 : 1) * (.5 + .6 * rnd());
      jaggedLine(twig[0], twig[1], twig[0] + Math.cos(turn) * size * .5, twig[1] + Math.sin(turn) * size * .5, size * .13, 4, rnd, twig);
      lines.push({ points: twig, width: .34 });
    }
  }
  return lines;
}

// An arc crawling along the silhouette: a jagged path that follows the contour a little outside it, with branches off it.
function energyArc(sc, fraction, crawl, lengthPx, rnd, branchChance = .8) {
  const spacing = Math.max(8, sc.unit * .032);
  const steps = Math.max(3, Math.round(lengthPx / spacing));
  const points = [];
  const here = energyPerimeterPoint(sc, fraction, crawl);
  if (!here) return null;
  for (let i = 0; i <= steps; i++) {
    const [x, y, nx, ny] = energyPerimeterPoint(sc, fraction, crawl + i * spacing);
    const out = sc.unit * (.004 + .02 * rnd());
    points.push([x + nx * out, y + ny * out, nx, ny]);
  }
  const main = [points[0][0], points[0][1]];
  for (let i = 1; i < points.length; i++) {
    jaggedLine(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1], spacing * .5, 3, rnd, main);
  }
  const lines = [{ points: main, width: 1 }];
  const count = rnd() < branchChance ? 1 + Math.floor(rnd() * 2.4) : 0;
  for (let b = 0; b < count; b++) {
    const p = points[1 + Math.floor(rnd() * (points.length - 1))];
    const heading = Math.atan2(p[3], p[2]) + (rnd() - .5) * 1.5;
    const size = sc.unit * (.05 + .09 * rnd());
    const line = [p[0], p[1]];
    jaggedLine(p[0], p[1], p[0] + Math.cos(heading) * size, p[1] + Math.sin(heading) * size, size * .26, 5, rnd, line);
    lines.push({ points: line, width: .55 });
    if (rnd() < .5) {
      const t = Math.floor((.3 + .5 * rnd()) * (line.length / 2));
      const twig = [line[t * 2], line[t * 2 + 1]];
      const turn = heading + (rnd() < .5 ? -1 : 1) * (.6 + .5 * rnd());
      jaggedLine(twig[0], twig[1], twig[0] + Math.cos(turn) * size * .5, twig[1] + Math.sin(turn) * size * .5, size * .13, 4, rnd, twig);
      lines.push({ points: twig, width: .34 });
    }
  }
  return { lines, mid: points[Math.floor(points.length / 2)] };
}

// Strokes bolt lines: a wide coloured glow, the coloured body and a white-hot core (additive).
function energyPaintBolts(sc, glow, lines, hue, level, scale = 1) {
  const { target } = sc;
  const core = Math.max(1.3, sc.unit * .0042) * scale;
  target.save();
  target.globalCompositeOperation = 'lighter';
  target.lineJoin = 'round';
  target.lineCap = 'round';
  for (const [mult, color, weight] of [[6.5, energyHsl(hue, 100, 55), .2], [2.8, energyHsl(hue, 100, 68), .55], [1, '#ffffff', 1]]) {
    target.strokeStyle = color;
    for (const { points, width } of lines) {
      target.globalAlpha = clamp(level * weight * (width < 1 ? .85 : 1), 0, 1);
      target.lineWidth = core * mult * width;
      target.beginPath();
      target.moveTo(points[0], points[1]);
      for (let p = 2; p < points.length; p += 2) target.lineTo(points[p], points[p + 1]);
      target.stroke();
    }
  }
  target.restore();
  glow.save();
  glow.lineJoin = 'round';
  glow.lineCap = 'round';
  glow.globalCompositeOperation = 'lighter';
  glow.strokeStyle = energyHsl(hue, 100, 52);
  for (const { points, width } of lines) {
    glow.globalAlpha = clamp(level * .16 * width, 0, 1);
    glow.lineWidth = core * 15 * width;
    glow.beginPath();
    glow.moveTo(points[0], points[1]);
    for (let p = 2; p < points.length; p += 2) glow.lineTo(points[p], points[p + 1]);
    glow.stroke();
  }
  glow.restore();
}

// Arcs for the silhouette, with their flicker. Returns { lines: [[lines, level]], flicker, lights }.
function energySilhouetteArcs(sc, elapsed, count, hue) {
  const result = { arcs: [], flicker: 0, lights: [] };
  if (!energyContours(sc).length) return result;
  const frame = Math.floor(elapsed * 30);
  for (let k = 0; k < count; k++) {
    const cycle = .15 + .13 * pn(k, 3, 5);
    const t = elapsed / cycle + k * .37;
    const slot = Math.floor(t);
    const age = t - slot;
    const seed = k * 7919 + slot * 31 + 11;
    if (pn(seed, 1, 2) < .15) continue;
    const level = (1 - age) ** 1.3 * (.62 + .38 * pn(frame, k, 9));
    const rnd = energySeeded(seed * 13 + frame);
    const direction = pn(seed, 4, 2) < .5 ? -1 : 1;
    const arc = energyArc(sc, pn(seed, 2, 3), direction * age * sc.unit * .3, sc.unit * (.2 + .38 * pn(seed, 3, 3)), rnd);
    if (!arc) continue;
    result.arcs.push({ lines: arc.lines, level });
    result.flicker += level;
    result.lights.push([arc.mid[0], arc.mid[1], sc.unit * (.1 + .08 * level), .5 * level, hue, 62]);
  }
  result.flicker = clamp(result.flicker / Math.max(2, count * .5), 0, 1);
  return result;
}

// ------------------------------------------------------------------ Electric Aura

function drawElectricAura(sc, elapsed, strength, options) {
  const hue = presetValue(options, 'electricHue');
  const glow = energyLayer('enGlow', sc.w, sc.h, .25);
  const arcs = energySilhouetteArcs(sc, elapsed, 8, hue);
  const alpha = strength * sc.power;
  const pulse = clamp(.28 + .72 * arcs.flicker, 0, 1);
  energyPlace(sc.target, energyRim(sc, energyHsl(hue, 100, 58), sc.unit * .045, sc.unit * .016), alpha * pulse * .8);
  energyLights(sc, arcs.lights, alpha * .5, alpha * .8);
  for (const arc of arcs.arcs) energyPaintBolts(sc, glow, arc.lines, hue, alpha * arc.level, sc.size / sc.unit * 1.4 > 1 ? 1 : 1);
  energyPlace(sc.target, glow, alpha * .9);
}

// ------------------------------------------------------------------ Lightning Hands

function drawLightningHands(sc, elapsed, strength, options) {
  const hue = presetValue(options, 'lightningHue');
  const { wrists } = sc.anchors;
  if (!wrists.length) return;
  const glow = energyLayer('enGlow', sc.w, sc.h, .25);
  const alpha = strength * sc.power;
  const lights = [];
  const frame = Math.floor(elapsed * 30);
  for (const [index, hand] of wrists.entries()) {
    const base = hand.detailed ? hand.wrist : hand.elbow ?? sc.anchors.torso;
    const palm = sc.offset(hand.palm);
    let dx = hand.palm[0] - base[0];
    let dy = hand.palm[1] - base[1];
    const length = Math.hypot(dx, dy) || 1;
    dx /= length;
    dy /= length;
    const aim = Math.atan2(dy, dx);
    const tips = hand.tips?.every(Boolean) ? hand.tips.map(sc.offset) : [-2, -1, 0, 1, 2].map(i => [
      palm[0] + dx * sc.size * .07 - dy * i * sc.size * .035, palm[1] + dy * sc.size * .07 + dx * i * sc.size * .035]);
    const flick = .6 + .4 * pn(frame, index, 21);
    // Arcs jumping between neighbouring fingertips, and from the palm to the tips.
    for (let i = 0; i < tips.length - 1; i++) {
      const cycle = .08 + .07 * pn(index, i, 4);
      const slot = Math.floor(elapsed / cycle + i * .31);
      if (pn(slot, i * 5 + index, 6) < .4) continue;
      const rnd = energySeeded(slot * 97 + i * 13 + index * 7 + frame);
      energyPaintBolts(sc, glow, energyBoltTree(tips[i][0], tips[i][1], tips[i + 1][0], tips[i + 1][1], rnd, .35, 1, .6),
        hue, alpha * flick, .8);
    }
    // Bolts leaving the hand in a fan.
    for (let j = 0; j < 4; j++) {
      const cycle = .1 + .09 * pn(index, j, 8);
      const t = elapsed / cycle + j * .43;
      const slot = Math.floor(t);
      const age = t - slot;
      if (pn(slot, j * 3 + index, 2) < .2) continue;
      const rnd = energySeeded(slot * 53 + j * 17 + index * 5 + frame);
      const from = tips[Math.min(tips.length - 1, 1 + Math.floor(rnd() * (tips.length - 1)))];
      const heading = aim + ((j - 1.5) * .5 + (rnd() - .5) * .5);
      const reach = sc.reach * (.5 + .6 * pn(slot, j, 9));
      const level = (1 - age) ** 1.2 * (.65 + .35 * flick);
      energyPaintBolts(sc, glow, energyBoltTree(from[0], from[1], from[0] + Math.cos(heading) * reach, from[1] + Math.sin(heading) * reach,
        rnd, .17, 3, .32), hue, alpha * level);
      lights.push([from[0] + Math.cos(heading) * reach * .35, from[1] + Math.sin(heading) * reach * .35, sc.size * .22, .3 * level, hue, 62]);
    }
    lights.push([palm[0], palm[1], sc.size * .42, .75 * flick, hue, 64]);
    for (const tip of tips) lights.push([tip[0], tip[1], sc.size * .1, .45 * flick, hue, 70]);
  }
  energyLights(sc, lights, alpha * .85, alpha * .9);
  energyPlace(sc.target, glow, alpha);
}

// ------------------------------------------------------------------ Electric Shock

function drawElectricShock(sc, elapsed, strength, options) {
  const hue = presetValue(options, 'shockHue');
  const { anchors } = sc;
  const alpha = strength * sc.power;
  const nodes = [anchors.torso, anchors.top, anchors.left, anchors.right, anchors.hips,
    ...anchors.wrists.map(w => w.palm), ...anchors.legs.flatMap(leg => [leg.knee, leg.ankle])].filter(Boolean).map(sc.offset);
  const glow = energyLayer('enGlow', sc.w, sc.h, .25);
  const frame = Math.floor(elapsed * 30);
  // Whole-figure flash on a strike, like a camera flash.
  const period = 1.15;
  const strike = Math.floor(elapsed / period);
  const flash = lightningFlash(strike + 500, elapsed - strike * period - .05);
  const arcs = energySilhouetteArcs(sc, elapsed, 6, hue);
  const torso = sc.offset(anchors.torso);
  const lights = [[torso[0], torso[1], sc.size * .7, .35 + .4 * flash, hue, 60]];
  for (let k = 0; k < 6 && nodes.length > 1; k++) {
    const cycle = .09 + .08 * pn(k, 5, 5);
    const t = elapsed / cycle + k * .29;
    const slot = Math.floor(t);
    const age = t - slot;
    if (pn(slot, k, 3) < .18) continue;
    const rnd = energySeeded(slot * 61 + k * 19 + frame);
    const a = nodes[Math.floor(pn(slot, k, 4) * nodes.length)];
    let b = nodes[Math.floor(pn(slot, k, 5) * nodes.length)];
    if (b === a) b = nodes[(nodes.indexOf(a) + 1) % nodes.length];
    const level = (1 - age) ** 1.2 * (.65 + .35 * pn(frame, k, 3));
    // Bolts mostly run from the torso outward and between joints, a little outside the body line.
    const lines = energyBoltTree(a[0], a[1], b[0], b[1], rnd, .13, 2, .22);
    energyPaintBolts(sc, glow, lines, hue, alpha * level);
    lights.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, sc.size * .3, .4 * level, hue, 64]);
  }
  for (const arc of arcs.arcs) energyPaintBolts(sc, glow, arc.lines, hue, alpha * arc.level);
  energyPlace(sc.target, energyRim(sc, energyHsl(hue, 100, 62), sc.unit * .05, sc.unit * .018), alpha * (.25 + .5 * arcs.flicker + .4 * flash));
  energyLights(sc, [...lights, ...arcs.lights], alpha * .7, alpha * .85);
  energyPlace(sc.target, glow, alpha);
  if (flash > .04 && sc.edge.canvas) {
    const crop = bodyCropLayer((name, width, height) => energyCtx(name, width, height), 'enFigure', sc.body, sc.edge);
    const ctx = crop.ctx;
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = energyHsl(hue, 90, 80, .4);
    ctx.fillRect(0, 0, crop.w, crop.h);
    ctx.globalCompositeOperation = 'source-over';
    sc.target.save();
    sc.target.globalCompositeOperation = 'lighter';
    // A short jitter: the figure is drawn at two offsets while the strike lasts.
    for (const side of [-1, 1]) {
      const jitter = sc.unit * .006 * flash * (pn(frame, side, 8) - .2);
      sc.target.globalAlpha = clamp(flash * .38, 0, .6);
      sc.target.drawImage(ctx.canvas, crop.rect.x + side * jitter, crop.rect.y + jitter * .6, crop.rect.w, crop.rect.h);
    }
    sc.target.restore();
  }
}

// ------------------------------------------------------------------ Fire Aura

const fireRamp = (() => {
  // Colour only (alpha is set per pixel): deep red, orange, yellow, with a small pale core at the very top of the scale.
  const stops = [[0, 60, 4, 2], [.2, 140, 14, 4], [.42, 210, 48, 8], [.62, 244, 96, 14], [.8, 255, 156, 36], [.93, 255, 206, 96],
    [1, 255, 236, 170]];
  const table = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    let j = 1;
    while (j < stops.length - 1 && stops[j][0] < v) j++;
    const a = stops[j - 1];
    const b = stops[j];
    const t = (v - a[0]) / (b[0] - a[0]);
    for (let c = 0; c < 3; c++) table[i * 4 + c] = a[c + 1] + (b[c + 1] - a[c + 1]) * t;
    table[i * 4 + 3] = 255;
  }
  return table;
})();

function fireNoise() {
  const key = energyBakeKey('fire');
  const cached = energyScratch.get(key);
  if (cached) return cached;
  const noise = bodyTileNoise(256, 256, 4, 5, 311);
  energyScratch.set(key, noise);
  return noise;
}

const fireHeatBuffers = new Map();
function drawFireAura(sc, elapsed, strength, options) {
  const k = .25;
  const alpha = strength * sc.power;
  const qw = Math.max(2, Math.round(sc.w * k));
  const qh = Math.max(2, Math.round(sc.h * k));
  const matte = energyMatte(sc, 'enFireMatte', k, 0, true);
  const fringe = energyMatte(sc, 'enFireFringe', k, sc.unit * .007, true);
  const solid = matte.getImageData(0, 0, qw, qh).data;
  const near = fringe.getImageData(0, 0, qw, qh).data;
  const key = qw + 'x' + qh;
  let heat = fireHeatBuffers.get(key);
  if (!heat) {
    heat = new Float32Array(qw * qh);
    fireHeatBuffers.set(key, heat);
  }
  const heightRatio = presetRatio(options, 'flameHeight');
  const [bx0, by0, bx1, by1] = sc.edge.box;
  const personRows = Math.max(20, (by1 - by0) * sc.body.height * (sc.body.pose?.scale ?? 1) * k);
  const rows = personRows * .27 * heightRatio * Math.max(.5, sc.geometry.range);
  const decay = 1 - 1 / Math.max(6, rows * .62);
  for (let y = qh - 1; y >= 0; y--) {
    const row = y * qw;
    const below = row + qw;
    for (let x = 0; x < qw; x++) {
      const m = Math.max(0, Math.min(1, (near[(row + x) * 4 + 3] / 255 - .22) * 1.5));
      let up = 0;
      if (y < qh - 1) {
        const left = heat[below + Math.max(0, x - 1)];
        const right = heat[below + Math.min(qw - 1, x + 1)];
        up = decay * (.8 * heat[below + x] + .1 * (left + right));
      }
      heat[row + x] = m > up ? m : up;
    }
  }
  const noise = fireNoise();
  const sample = (u, v) => {
    const fx = Math.floor(u);
    const fy = Math.floor(v);
    const tx = u - fx;
    const ty = v - fy;
    const x0 = ((fx % 256) + 256) % 256;
    const y0 = ((fy % 256) + 256) % 256;
    const x1 = (x0 + 1) & 255;
    const y1 = (y0 + 1) & 255;
    const a = noise[y0 * 256 + x0] * (1 - tx) + noise[y0 * 256 + x1] * tx;
    const b = noise[y1 * 256 + x0] * (1 - tx) + noise[y1 * 256 + x1] * tx;
    return a * (1 - ty) + b * ty;
  };
  const out = energyCtx('enFire', qw, qh, true);
  const image = out.createImageData(qw, qh);
  const px = image.data;
  const flare = .93 + .07 * Math.sin(elapsed * 9.1) + .04 * Math.sin(elapsed * 23.7);
  const speed = qh * .55;
  for (let y = 0; y < qh; y++) {
    const sway = Math.sin(y * .05 + elapsed * 2.1) * 3 + Math.sin(y * .13 - elapsed * 3.7) * 1.4;
    for (let x = 0; x < qw; x++) {
      const i = y * qw + x;
      const hh = heat[i];
      if (hh < .03) continue;
      const solidA = solid[i * 4 + 3];
      if (solidA > 240) continue;
      // Tall thin tongues: noise stretched along the flame direction, scrolling upwards, domain-warped by a slower field.
      const v0 = y * 1.1 + elapsed * 78;
      const wu = sample(x * 1.3 + 17, v0 * .45 + 5) - .5;
      const wv = sample(x * 1.3 + 90, v0 * .45 + 61) - .5;
      const u = x * 4.2 + sway * 4 + wu * 70;
      const v = v0 + wv * 40;
      const n1 = sample(u, v);
      const n2 = sample(u * 2.1 + 40, v * 1.7 + elapsed * 40);
      const n3 = sample(u * 4.3 + 11, v * 3 + elapsed * 90);
      const n = clamp(((n1 * .5 + n2 * .32 + n3 * .18) - .5) * 3 + .5, 0, 1);
      // Each column gets its own reach; the threshold rises as the heat decays so the tips break into wisps.
      let f = (hh * flare * (.3 + 1.2 * n) - .36) * 4;
      f = f < 0 ? 0 : f > 1 ? 1 : f;
      f *= f * (3 - 2 * f);
      f *= 1 - solidA / 255;
      if (f < .012) continue;
      const hot = Math.min(1, hh * hh * (.4 + .8 * n) * 1.05);
      const c = Math.min(255, Math.round((.1 + .62 * f * (.5 + .5 * hot) + .28 * hot * f) * 255)) * 4;
      px[i * 4] = fireRamp[c];
      px[i * 4 + 1] = fireRamp[c + 1];
      px[i * 4 + 2] = fireRamp[c + 2];
      px[i * 4 + 3] = Math.round(255 * f * (.5 + .22 * n));
    }
  }
  out.putImageData(image, 0, 0);
  const { target } = sc;
  // Warm flickering light on the figure's edge and the air around it.
  const flicker = .7 + .3 * Math.sin(elapsed * 11) * Math.sin(elapsed * 7.3 + 1) + .08 * Math.sin(elapsed * 29);
  energyPlace(target, energyRim(sc, 'hsla(20,100%,46%,1)', sc.unit * .05, sc.unit * .016), alpha * flicker * .5);
  energyPlace(target, out, alpha * .85, 'lighter');
  energyPlace(target, out, alpha * .45, 'source-over');
  const bloom = energyCtx('enFireBloom', Math.max(2, qw >> 2), Math.max(2, qh >> 2));
  bloom.drawImage(out.canvas, 0, 0, bloom.canvas.width, bloom.canvas.height);
  energyPlace(target, bloom, alpha * .2);
  // A faint pale heat shimmer above the flames.
  const haze = energyCtx('enFireHaze', Math.max(2, qw >> 3), Math.max(2, qh >> 3));
  haze.drawImage(out.canvas, 0, 0, haze.canvas.width, haze.canvas.height);
  haze.globalCompositeOperation = 'source-atop';
  haze.fillStyle = 'rgba(255,170,90,.5)';
  haze.fillRect(0, 0, haze.canvas.width, haze.canvas.height);
  energyPlace(target, haze, alpha * .3);
  // Embers lifting off the silhouette.
  const dot = particleSprite('ember-hot');
  target.save();
  target.globalCompositeOperation = 'lighter';
  for (let e = 0; e < 26; e++) {
    const life = 1.6 + 1.8 * pn(e, 1, 3);
    const t = elapsed / life + pn(e, 2, 3);
    const slot = Math.floor(t);
    const age = t - slot;
    const origin = energyPerimeterPoint(sc, pn(e, slot, 7));
    if (!origin) break;
    const sx = sc.unit * (.1 + .2 * pn(e, 3, 3)) * (age ** .8);
    const x = origin[0] + Math.sin(age * 6 + e * 2.3) * sc.unit * .02 * age + (pn(e, 4, 3) - .5) * sx * .6;
    const y = origin[1] - sx * (.7 + 1.4 * age) * 1.2;
    const fade = Math.min(1, age * 7) * (1 - age) ** 1.4 * (.6 + .4 * Math.sin(elapsed * 17 + e * 5.1) ** 2);
    drawSprite(target, dot, x, y, sc.unit * (.0035 + .006 * pn(e, 5, 3)) * (1 - age * .5), alpha * fade);
  }
  target.restore();
}

// ------------------------------------------------------------------ Ice Breath

// A wispy vapour puff: ridged, domain-warped noise under a very soft falloff, so it reads as a thin veil and never a disc.
function breathSprite(variant, hue) {
  const tone = Math.round(hue / 12);
  return particleCanvas(energyBakeKey('vapour2', variant, tone), 128, 128, (ctx, w) => {
    const noise = bodyTileNoise(w, w, 3, 4, 97 + variant * 13);
    const warp = bodyTileNoise(w, w, 2, 3, 41 + variant * 7);
    const image = ctx.createImageData(w, w);
    const s = .55;
    const l = .9;
    const q = s * Math.min(l, 1 - l);
    const channel = n => {
      const kk = (n + (tone * 12) / 30) % 12;
      return Math.round(255 * (l - q * Math.max(-1, Math.min(kk - 3, 9 - kk, 1))));
    };
    for (let y = 0; y < w; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const d = Math.hypot(x - w / 2 + .5, y - w / 2 + .5) / (w / 2);
        const falloff = d >= 1 ? 0 : (1 - d * d) ** 2.2;
        const xw = Math.min(w - 1, Math.max(0, Math.round(x + (warp[i] - .5) * 30)));
        const yw = Math.min(w - 1, Math.max(0, Math.round(y + (warp[(w - 1 - y) * w + x] - .5) * 30)));
        const n = noise[yw * w + xw];
        const wisp = clamp((n - .36) * 3.2, 0, 1);
        image.data[i * 4] = channel(0);
        image.data[i * 4 + 1] = channel(8);
        image.data[i * 4 + 2] = channel(4);
        image.data[i * 4 + 3] = Math.round(clamp(falloff * wisp, 0, 1) * 255);
      }
    }
    ctx.putImageData(image, 0, 0);
  });
}

function crystalSprite() {
  return particleCanvas(energyBakeKey('crystal'), 48, 48, (ctx, w) => {
    ctx.translate(w / 2, w / 2);
    ctx.lineCap = 'round';
    for (let a = 0; a < 3; a++) {
      ctx.save();
      ctx.rotate(a * Math.PI / 3 + .2);
      const g = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);
      g.addColorStop(0, 'rgba(210,240,255,0)');
      g.addColorStop(.5, 'rgba(255,255,255,1)');
      g.addColorStop(1, 'rgba(210,240,255,0)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-w / 2, 0);
      ctx.lineTo(w / 2, 0);
      ctx.stroke();
      ctx.restore();
    }
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, w * .3);
    glow.addColorStop(0, 'rgba(255,255,255,.9)');
    glow.addColorStop(1, 'rgba(200,235,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-w / 2, -w / 2, w, w);
  });
}

function drawIceBreath(sc, elapsed, strength, options) {
  const { anchors, target } = sc;
  const nose = anchors.nose;
  if (!nose) return;
  const hue = presetValue(options, 'iceHue');
  const alpha = strength * sc.power;
  const [mx, my] = rotateOverlayPoint(0, anchors.size * .095, anchors.angle);
  const mouth = sc.offset(anchors.mouth ?? [nose[0] + mx, nose[1] + my]);
  if (sc.occlusion && target.isPointInPath(sc.occlusion, ...mouth)) return;
  const eyeMid = anchors.eyeMid ?? nose;
  const turn = clamp((nose[0] - eyeMid[0]) / Math.max(1, anchors.size * .09), -1, 1);
  const period = 2.3;
  const base = Math.floor(elapsed / period);
  const unit = sc.unit * Math.max(.5, sc.geometry.size);
  const range = Math.max(.3, sc.geometry.range);
  const cloud = [0, 1, 2].map(v => breathSprite(v, hue));
  const star = crystalSprite();
  target.save();
  target.globalCompositeOperation = 'source-over';
  const stars = [];
  for (let k = base - 1; k <= base; k++) {
    const start = k * period;
    // Outward (the way the face is turned, else a side picked per breath) and slightly upward.
    const sideways = Math.abs(turn) > .2 ? Math.sign(turn) : (pn(k, 3, 77) < .5 ? -1 : 1);
    const [dirX, dirY] = rotateOverlayPoint(sideways * (.75 + .25 * Math.abs(turn)), -.3 - .12 * pn(k, 4, 77), anchors.angle);
    const dl = Math.hypot(dirX, dirY) || 1;
    const dir = [dirX / dl, dirY / dl];
    const side = [-dir[1], dir[0]];
    for (let i = 0; i < 40; i++) {
      const delay = .5 * (i / 40) ** 1.1 + .04 * pn(k, i, 11);
      const age = elapsed - start - delay;
      const life = 1.35 + .5 * pn(k, i, 12);
      if (age < 0 || age > life) continue;
      const u = age / life;
      const speed = unit * (.36 + .36 * pn(k, i, 13)) * range * (1 - delay * .6);
      const drag = (1 - Math.exp(-age * 2.4)) / 2.4;
      const spread = (pn(k, i, 14) - .5) * (.25 + age * .55);
      const lift = unit * .028 * age ** 1.5;
      const meander = Math.sin(age * 2.1 + pn(k, i, 15) * 6.28) * unit * .016 * age;
      const x = mouth[0] + (dir[0] + side[0] * spread) * speed * drag + side[0] * meander;
      const y = mouth[1] + (dir[1] + side[1] * spread) * speed * drag - lift + side[1] * meander;
      const radius = unit * (.03 + .13 * (1 - Math.exp(-age * 1.8))) * (.75 + .6 * pn(k, i, 16));
      const rise = Math.min(1, age / .14);
      const fall = (1 - u) ** 1.7;
      const a = alpha * rise * fall * (.27 + .15 * pn(k, i, 17));
      target.save();
      target.translate(x, y);
      target.rotate(pn(k, i, 18) * 6.28 + age * .4 * (pn(k, i, 19) - .5));
      target.globalAlpha = clamp(a, 0, 1);
      target.drawImage(cloud[i % 3], -radius, -radius * (.8 + .3 * pn(k, i, 24)), radius * 2, radius * 1.8);
      target.restore();
      if (i % 7 === 0 && age < .7 && fall > .3) stars.push([x, y, age, i, k, fall]);
    }
  }
  // Tiny frost sparkles glinting near the mouth.
  target.globalCompositeOperation = 'lighter';
  for (const [x, y, age, i, k, fall] of stars) {
    const twinkle = Math.max(0, Math.sin(age * 14 + pn(k, i, 22) * 9)) ** 4;
    if (twinkle < .05) continue;
    drawSprite(target, star, x, y, unit * (.005 + .005 * pn(k, i, 23)), alpha * twinkle * fall * .8);
  }
  target.restore();
}

// ------------------------------------------------------------------ Spirit Glow and Energy Aura

function drawSpiritGlow(sc, elapsed, strength, options) {
  const hue = presetValue(options, 'spiritHue');
  const alpha = strength * sc.power;
  const { target } = sc;
  const breathe = 1 + .1 * Math.sin(elapsed * 1.5);
  // Soft bloom: the person (and the light around them) blurred, lifted and tinted.
  const k = .25;
  const bloom = energyLayer('enBloom', sc.w, sc.h, k);
  bloom.filter = 'blur(' + Math.max(1.5, sc.unit * .03 * k) + 'px)';
  drawBodyMaskImage(bloom, sc.body, sc.body.media);
  bloom.filter = 'none';
  const reachMatte = energyMatte(sc, 'enMatte', k, sc.unit * .07 * sc.geometry.range * breathe);
  energyIdentity(bloom);
  bloom.globalCompositeOperation = 'destination-in';
  bloom.drawImage(reachMatte.canvas, 0, 0);
  bloom.globalCompositeOperation = 'source-atop';
  bloom.fillStyle = energyHsl(hue, 90, 70, .38);
  bloom.fillRect(0, 0, bloom.canvas.width, bloom.canvas.height);
  energyPlace(target, bloom, alpha * .8, 'screen');
  energyPlace(target, energyRim(sc, energyHsl(hue, 100, 74), sc.unit * .1 * sc.geometry.range * breathe, sc.unit * .03, 1), alpha * (.85 + .15 * Math.sin(elapsed * 2.2)));
  energyPlace(target, energyRim(sc, energyHsl(hue, 80, 88), sc.unit * .03, sc.unit * .012, .8), alpha * .55);
  // Slow drifting light motes.
  const mote = radialSprite(energyBakeKey('mote', Math.round(hue)), 32, [[0, energyHsl(hue, 100, 96, 1)], [.3, energyHsl(hue, 100, 84, .75)],
    [1, energyHsl(hue, 100, 70, 0)]]);
  target.save();
  target.globalCompositeOperation = 'lighter';
  for (let m = 0; m < 56; m++) {
    const life = 4 + 4 * pn(m, 1, 5);
    const t = elapsed / life + pn(m, 2, 5);
    const slot = Math.floor(t);
    const age = t - slot;
    const origin = energyPerimeterPoint(sc, pn(m, slot, 8));
    if (!origin) break;
    const out = sc.unit * (.02 + .12 * pn(m, slot, 9)) * (.3 + age);
    const x = origin[0] + origin[2] * out + Math.sin(elapsed * .9 + m * 1.7) * sc.unit * .018;
    const y = origin[1] + origin[3] * out - age * sc.unit * (.06 + .1 * pn(m, 3, 5)) + Math.sin(elapsed * .7 + m) * sc.unit * .012;
    const twinkle = .55 + .45 * Math.sin(elapsed * (1.5 + pn(m, 4, 5) * 2.5) + m * 3.1);
    const envelope = Math.min(1, age * 5) * (1 - age) ** 1.2;
    drawSprite(target, mote, x, y, sc.unit * (.005 + .012 * pn(m, 5, 5)) * (.7 + .5 * twinkle), alpha * envelope * twinkle);
  }
  target.restore();
}

function drawEnergyField(sc, elapsed, strength, options) {
  const hue = presetValue(options, 'energyHue');
  const alpha = strength * sc.power;
  const { target } = sc;
  const contours = energyContours(sc);
  const k = .25;
  const rings = energyLayer('enRings', sc.w, sc.h, k);
  rings.lineJoin = 'round';
  rings.globalCompositeOperation = 'lighter';
  const ringCount = 5;
  const reach = sc.unit * .06 * sc.geometry.range;
  for (let r = 0; r < ringCount; r++) {
    const phase = (elapsed * .38 + r / ringCount) % 1;
    const distance = reach * phase ** .75;
    const fade = Math.sin(Math.PI * Math.min(1, phase * 1.12)) ** .9 * (1 - phase) ** .5;
    rings.lineWidth = sc.unit * (.004 + .009 * phase);
    for (const contour of contours) {
      const { points, normals } = contour;
      const chunk = 12;
      for (let from = 0; from < points.length; from += chunk) {
        const shimmer = .5 + .5 * Math.sin(from * .37 + elapsed * 4.4 + r * 1.9) * Math.sin(from * .11 - elapsed * 2.3);
        rings.strokeStyle = energyHsl(hue + 18 * shimmer, 100, 58 + 14 * shimmer);
        rings.globalAlpha = clamp(fade * (.25 + .75 * shimmer) * .85, 0, 1);
        rings.beginPath();
        for (let i = 0; i <= chunk; i++) {
          const index = (from + i) % points.length;
          const wob = Math.sin(index * .6 + elapsed * 3 + r * 2) * sc.unit * .0035 * phase;
          rings.lineTo(points[index][0] + normals[index][0] * (distance + wob), points[index][1] + normals[index][1] * (distance + wob));
        }
        rings.stroke();
      }
    }
  }
  const soft = energyCtx('enRingsSoft', rings.canvas.width, rings.canvas.height);
  soft.filter = 'blur(1.6px)';
  soft.drawImage(rings.canvas, 0, 0);
  soft.filter = 'none';
  const pulse = .8 + .2 * Math.sin(elapsed * 3.1);
  energyPlace(target, energyRim(sc, energyHsl(hue, 100, 56), sc.unit * .05, sc.unit * .017, .9), alpha * pulse * .9);
  energyPlace(target, soft, alpha * 1.1);
  energyPlace(target, rings, alpha * .8);
}

// ------------------------------------------------------------------ Angel Halo

function headFrame(sc) {
  const { anchors } = sc;
  const eyes = [...anchors.pupils].sort((a, b) => a[0] - b[0]);
  const gap = eyes.length === 2 ? Math.hypot(eyes[1][0] - eyes[0][0], eyes[1][1] - eyes[0][1]) : 0;
  const roll = gap ? Math.atan2(eyes[1][1] - eyes[0][1], eyes[1][0] - eyes[0][0]) : anchors.angle;
  const headWidth = Math.max(anchors.size * .2, gap * 2.5);
  return { roll, gap, headWidth };
}

function drawAngelHalo(sc, elapsed, strength, options) {
  const { anchors, target } = sc;
  const hue = presetValue(options, 'haloHue');
  const alpha = strength * sc.power;
  const { roll, headWidth } = headFrame(sc);
  const bob = Math.sin(elapsed * 1.9) * .05;
  const rx = headWidth * .7 * sc.geometry.size;
  const ry = rx * (.27 + .02 * Math.sin(elapsed * 1.3));
  const [ux, uy] = rotateOverlayPoint(0, -1, roll);
  const top = sc.offset(anchors.top);
  const lift = rx * (.82 + bob);
  const cx = top[0] + ux * lift;
  const cy = top[1] + uy * lift;
  const shimmer = .93 + .07 * Math.sin(elapsed * 7.3) * Math.sin(elapsed * 3.1);
  // Light from the ring falling on the hair and forehead.
  energyLights(sc, [[cx, cy + ry * .5, rx * 1.9, .5 * shimmer, hue, 66]], 0, alpha * .75);
  const glow = energyLayer('enGlow', sc.w, sc.h, .25);
  glow.save();
  glow.translate(cx, cy);
  glow.rotate(roll);
  glow.scale(1, ry / rx);
  glow.globalCompositeOperation = 'lighter';
  glow.strokeStyle = energyHsl(hue, 100, 62, .55);
  glow.lineWidth = rx * .36;
  glow.beginPath();
  glow.arc(0, 0, rx, 0, Math.PI * 2);
  glow.stroke();
  glow.restore();
  const halo = energyCtx('enHaloSoft', glow.canvas.width, glow.canvas.height);
  halo.filter = 'blur(' + Math.max(2, rx * .2 * .25) + 'px)';
  halo.drawImage(glow.canvas, 0, 0);
  halo.filter = 'none';
  energyPlace(target, halo, alpha * 1.4 * shimmer);
  target.save();
  target.translate(cx, cy);
  target.rotate(roll);
  target.globalCompositeOperation = 'lighter';
  const bloom = radialSprite(energyBakeKey('halo-bloom', Math.round(hue)), 128, [[0, energyHsl(hue, 100, 80, .0)], [.55, energyHsl(hue, 100, 70, .14)],
    [.8, energyHsl(hue, 100, 62, .12)], [1, energyHsl(hue, 100, 60, 0)]]);
  target.globalAlpha = clamp(alpha * shimmer, 0, 1);
  target.drawImage(bloom, -rx * 1.9, -rx * 1.9 * ry / rx * 1.9, rx * 3.8, rx * 3.8 * ry / rx * 1.9);
  target.scale(1, ry / rx);
  target.lineCap = 'round';
  // The far half of the ring sits behind the head (dimmer), the near half in front.
  for (const [from, to, dim] of [[Math.PI, Math.PI * 2, .6], [0, Math.PI, 1]]) {
    for (const [width, color, weight] of [[.3, energyHsl(hue, 100, 58), .5], [.17, energyHsl(hue, 100, 72), .85],
      [.09, energyHsl(hue, 90, 90), 1], [.04, '#ffffff', 1]]) {
      target.strokeStyle = color;
      target.lineWidth = rx * width;
      target.globalAlpha = clamp(alpha * weight * dim * shimmer, 0, 1);
      target.beginPath();
      target.arc(0, 0, rx, from, to);
      target.stroke();
    }
  }
  // A highlight travelling round the ring, and a few glints.
  const sweep = elapsed * 1.25;
  for (const [offset, power, wide] of [[0, 1, .6], [Math.PI, .55, .5]]) {
    const angle = sweep + offset;
    const near = Math.sin(angle) > 0 ? 1 : .6;
    const gradient = target.createRadialGradient(Math.cos(angle) * rx, Math.sin(angle) * rx, 0, Math.cos(angle) * rx, Math.sin(angle) * rx, rx * wide);
    gradient.addColorStop(0, 'rgba(255,255,255,' + clamp(alpha * power * near, 0, 1) + ')');
    gradient.addColorStop(1, energyHsl(hue, 100, 80, 0));
    target.globalAlpha = 1;
    target.fillStyle = gradient;
    target.fillRect(-rx * 1.5, -rx * 1.5, rx * 3, rx * 3);
  }
  target.restore();
  target.save();
  target.globalCompositeOperation = 'lighter';
  const glint = particleSprite('spark');
  for (let g = 0; g < 7; g++) {
    const angle = pn(g, 1, 4) * 6.283 + elapsed * (.2 + .2 * pn(g, 2, 4));
    const twinkle = Math.max(0, Math.sin(elapsed * (2.2 + 2.5 * pn(g, 3, 4)) + g * 2)) ** 4;
    const [gx, gy] = rotateOverlayPoint(Math.cos(angle) * rx * 1.05, Math.sin(angle) * ry * 1.05 - ry * .2 * pn(g, 5, 4), roll);
    drawSprite(target, glint, cx + gx, cy + gy, rx * (.05 + .06 * pn(g, 6, 4)), alpha * twinkle * .9);
  }
  target.restore();
}

// ------------------------------------------------------------------ Laser Eyes

function drawLaserEyes(sc, elapsed, strength, options) {
  const { anchors, target } = sc;
  const hue = presetValue(options, 'laserHue');
  const alpha = strength * sc.power;
  const rays = laserEyeRays(anchors, sc.w);
  const frame = Math.floor(elapsed * 30);
  const flick = .86 + .14 * pn(frame, 7, 3);
  const glow = energyLayer('enGlow', sc.w, sc.h, .25);
  const lights = [];
  const size = sc.size;
  const flare = particleSprite('ember-hot');
  const heads = anchors.pupils.length ? anchors.pupils : [];
  const eyeStarts = heads.map(sc.offset).filter(p => !(sc.occlusion && target.isPointInPath(sc.occlusion, ...p)));
  for (const start of eyeStarts) lights.push([start[0], start[1], size * .22, .4 * flick, hue, 56]);
  energyLights(sc, lights, 0, alpha * .8);
  target.save();
  target.globalCompositeOperation = 'lighter';
  for (const ray of rays) {
    const start = sc.offset(ray.start);
    if (sc.occlusion && target.isPointInPath(sc.occlusion, ...start)) continue;
    const end = ray.end.map((value, axis) => start[axis] + (value - ray.start[axis]) * sc.geometry.range);
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const length = Math.hypot(dx, dy);
    if (length < 2) continue;
    const nx = -dy / length;
    const ny = dx / length;
    const core = Math.max(1.2, sc.unit * .0028) * flick;
    const wave = Math.sin(elapsed * 40) * core * .25;
    const passes = [[7, energyHsl(hue, 100, 50), .2], [3.4, energyHsl(hue, 100, 58), .5], [1.8, energyHsl(hue, 100, 68), .85], [.8, '#ffffff', 1]];
    for (const [mult, color, weight] of passes) {
      const g = target.createLinearGradient(start[0], start[1], end[0], end[1]);
      g.addColorStop(0, color.replace(/[\d.]+\)$/, '1)').replace('hsla', 'hsla'));
      g.addColorStop(1, color.startsWith('#') ? 'rgba(255,255,255,.35)' : color.replace(/[\d.]+\)$/, '.35)'));
      target.strokeStyle = g;
      target.globalAlpha = clamp(alpha * weight * flick, 0, 1);
      target.lineCap = 'round';
      target.lineWidth = core * mult;
      target.beginPath();
      target.moveTo(start[0], start[1]);
      target.lineTo(end[0] + nx * wave * mult, end[1] + ny * wave * mult);
      target.stroke();
    }
    glow.save();
    glow.lineCap = 'round';
    glow.globalCompositeOperation = 'lighter';
    glow.strokeStyle = energyHsl(hue, 100, 52);
    glow.globalAlpha = clamp(.3 * flick, 0, 1);
    glow.lineWidth = core * 12;
    glow.beginPath();
    glow.moveTo(start[0], start[1]);
    glow.lineTo(end[0], end[1]);
    glow.stroke();
    glow.restore();
    // The beam lights a small pool where it ends.
    drawSprite(target, flare, end[0], end[1], sc.unit * .06, alpha * .5 * flick);
  }
  target.restore();
  energyPlace(target, glow, alpha);
  // Flares at the eyes: a hot core and a horizontal anamorphic streak.
  target.save();
  target.globalCompositeOperation = 'lighter';
  const streak = particleSprite('streak-light');
  for (const start of eyeStarts) {
    drawSprite(target, flare, start[0], start[1], size * .05 * sc.geometry.range, alpha * flick * .8);
    target.globalAlpha = clamp(alpha * .6 * flick, 0, 1);
    target.drawImage(streak, start[0] - size * .22, start[1] - size * .008, size * .44, size * .016);
    drawSprite(target, flare, start[0], start[1], size * .022, alpha);
  }
  target.restore();
}

// ------------------------------------------------------------------ Wings

function lightWingFeathers(ctx, elapsed, hue, opacity) {
  const arm = [[0, .02], [.27, -.34], [.58, -.62], [.98, -.5]];
  const armAt = s => {
    const f = s * 3;
    const i = Math.min(2, Math.floor(f));
    const t = f - i;
    return [arm[i][0] + (arm[i + 1][0] - arm[i][0]) * t, arm[i][1] + (arm[i + 1][1] - arm[i][1]) * t];
  };
  const feather = (s, row, index) => {
    const [bx, by] = armAt(s);
    const wave = Math.sin(elapsed * 1.9 - s * 1.6 + row) * .05;
    const jitter = (pn(row * 97 + index, 3, 7) - .5) * .07;
    const spread = row === 0 ? 1 : row === 1 ? .94 : .88;
    const angle = (-.12 + (1 - s) * 2.1) * spread + wave + jitter;
    const long = row === 0 ? .5 + .52 * s ** .7 : row === 1 ? .22 + .26 * s ** .6 : .1 + .12 * s ** .5;
    const length = long * (1 + (pn(row * 53 + index, 5, 7) - .5) * .12);
    const width = (row === 0 ? .125 : row === 1 ? .105 : .08) * (1 + s * .25);
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(angle);
    const shape = (l, w, skew = 0) => {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(l * .3, -w * 1.1, l * .82 + skew, -w * .8, l, 0);
      ctx.bezierCurveTo(l * .82 + skew, w * .75, l * .3, w * 1.1, 0, 0);
      ctx.closePath();
    };
    // Soft fringe, then the vane lit from the quill (cool shadow) to a bright, warm-white tip.
    ctx.globalAlpha = opacity * .22;
    ctx.fillStyle = energyHsl(hue, 60, 94);
    shape(length * 1.07, width * 1.6);
    ctx.fill();
    const vane = ctx.createLinearGradient(0, 0, length, 0);
    vane.addColorStop(0, energyHsl(hue + 170, 22, 70));
    vane.addColorStop(.28, energyHsl(hue + 180, 20, 90));
    vane.addColorStop(.7, '#ffffff');
    vane.addColorStop(1, energyHsl(hue, 70, 93));
    ctx.globalAlpha = opacity * .97;
    ctx.fillStyle = vane;
    shape(length, width);
    ctx.fill();
    // Shadow under the quill and a highlight on the upper vane for volume.
    const shade = ctx.createLinearGradient(0, -width, 0, width);
    shade.addColorStop(0, 'rgba(255,255,255,.35)');
    shade.addColorStop(.45, 'rgba(255,255,255,0)');
    shade.addColorStop(1, energyHsl(hue + 180, 25, 45, .3));
    ctx.globalAlpha = opacity;
    ctx.fillStyle = shade;
    shape(length, width);
    ctx.fill();
    // Barbs: fine strokes from the quill to the vane edge.
    ctx.lineWidth = .0022;
    ctx.strokeStyle = energyHsl(hue + 180, 25, 60, .3);
    ctx.globalAlpha = opacity * .6;
    ctx.beginPath();
    for (let b = 1; b < 12; b++) {
      const at = length * (.08 + b * .075);
      const edge = width * .85 * Math.sin(Math.PI * Math.min(1, at / length)) ** .7;
      ctx.moveTo(at, 0);
      ctx.lineTo(at + length * .09, -edge);
      ctx.moveTo(at, 0);
      ctx.lineTo(at + length * .09, edge);
    }
    ctx.stroke();
    ctx.strokeStyle = energyHsl(hue + 180, 30, 55, .55);
    ctx.lineWidth = .0045;
    ctx.beginPath();
    ctx.moveTo(length * .03, 0);
    ctx.lineTo(length * .97, 0);
    ctx.stroke();
    ctx.restore();
  };
  const row = (r, count, from, to) => {
    for (let i = 0; i < count; i++) feather(from + (to - from) * i / (count - 1), r, i);
  };
  row(0, 12, 1, .06);
  row(1, 10, .92, .08);
  row(2, 9, .94, .1);
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = energyHsl(hue, 40, 94);
  ctx.lineWidth = .05;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  arm.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, y - .015));
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,.8)';
  ctx.lineWidth = .014;
  ctx.beginPath();
  arm.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, y - .03));
  ctx.stroke();
}

function drawWings(sc, elapsed, strength, options) {
  const { anchors, target } = sc;
  const hue = presetValue(options, 'wingHue');
  const alpha = strength * sc.power;
  const { shoulder, left, right, angle } = anchors;
  const flap = Math.sin(elapsed * 2.1) * .1 + Math.sin(elapsed * 4.3) * .015;
  const paint = layer => {
    for (const [direction, anchor] of [[-1, left ?? shoulder], [1, right ?? shoulder]]) {
      layer.save();
      layer.translate(...sc.offset(anchor));
      layer.rotate(angle + direction * (flap - .03));
      const span = anchors.size * .98 * sc.geometry.size * sc.geometry.range;
      layer.scale(direction * span, span);
      // Light spilling from behind the wing.
      layer.globalCompositeOperation = 'source-over';
      const aura = layer.createRadialGradient(.45, -.25, 0, .45, -.25, .75);
      aura.addColorStop(0, energyHsl(hue, 100, 95, .45 * alpha));
      aura.addColorStop(1, energyHsl(hue, 100, 90, 0));
      layer.fillStyle = aura;
      layer.fillRect(-.5, -1.2, 2, 2);
      lightWingFeathers(layer, elapsed, hue, alpha);
      layer.restore();
    }
  };
  paintBehindBodyHalf(target, sc.body.media ? { bodySource: sc.body } : sc, paint, sc.edge.canvas, (name, w, h) => energyCtx(name, w, h));
}

// ------------------------------------------------------------------ Dispatch

function drawEnergyLook(target, effect, elapsed, strength, subject, options) {
  const sc = energyScene(target, subject, effect, options);
  if (!sc) return;
  strength *= sc.body.pose?.opacity ?? 1;
  target.globalAlpha = 1;
  target.globalCompositeOperation = 'source-over';
  const draw = {
    'Electric Aura': drawElectricAura, 'Lightning Hands': drawLightningHands, 'Electric Shock': drawElectricShock,
    'Fire Aura': drawFireAura, 'Ice Breath': drawIceBreath, 'Spirit Glow': drawSpiritGlow, 'Energy Aura': drawEnergyField,
    Wings: drawWings, 'Angel Halo': drawAngelHalo, 'Laser Eyes': drawLaserEyes
  }[effect];
  draw?.(sc, elapsed, strength, options);
}
