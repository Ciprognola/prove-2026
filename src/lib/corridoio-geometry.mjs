// Corridor scene geometry (0.3-T4, D45, ADR-010). Pure functions: every
// number about the background image comes from the scene config
// (src/data/corridoio-scena.json), never from this file, so a new background
// made to the same geometry swaps in by changing the config alone.
//
// Model. One pinhole camera looking down the corridor (+Z), eye at the
// origin, X to the right, Y up. The left wall is the plane X = -d, the floor
// Y = -eye, the ceiling Y = wallHeight - eye, the far wall Z = zFar. Image
// coordinates are normalised 0–1 (x right, y down) on the background frame;
// internally horizontal offsets are measured in image-height units (x · A,
// with A = width / height) so that one focal length f serves both axes:
//   u = vx + (f · X / Z) / A,   v = vy − f · Y / Z
// The config gives the left wall as the two image lines along its top and
// bottom edges (four visible corners), the vanishing point, the wall's real
// height in cm and the horizontal field of view. From those: the eye height,
// the wall's distance d and the far wall's depth.

import { validateAnimali } from './animali.mjs';
import { validateFarfalle } from './farfalle.mjs';
import { validateGechi } from './gechi.mjs';
import { validateSaltaA } from './salta-a.mjs';
import { validateCentro } from './centro.mjs';
import { validatePennello } from './pennello.mjs';

export const ORIENTATIONS = ['orizzontale', 'verticale'];
export const EASINGS = {
  linear: (t) => t,
  easeInOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  easeInOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2),
  easeInOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
};

/** The four sides of a stretched canvas: the end nearer the visitor, the farther one, the top and the bottom. */
export const LATI = ['vicino', 'lontano', 'sopra', 'sotto'];

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isPoint = (p) => Array.isArray(p) && p.length === 2 && p.every(isNum);

/** y of the image line through `a` and `b` at x. */
function lineYAt(a, b, x) {
  return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
}

/** Intersection of line a1–a2 with line b1–b2, or null when parallel. */
export function intersect(a1, a2, b1, b2) {
  const d = (a1[0] - a2[0]) * (b1[1] - b2[1]) - (a1[1] - a2[1]) * (b1[0] - b2[0]);
  if (Math.abs(d) < 1e-12) return null;
  const s = a1[0] * a2[1] - a1[1] * a2[0];
  const t = b1[0] * b2[1] - b1[1] * b2[0];
  return [(s * (b1[0] - b2[0]) - (a1[0] - a2[0]) * t) / d, (s * (b1[1] - b2[1]) - (a1[1] - a2[1]) * t) / d];
}

/** Errors in one orientation of the scene config; [] when valid. */
export function validateOrientation(name, o) {
  const errors = [];
  const e = (msg) => errors.push(`${name}: ${msg}`);
  if (!o || typeof o !== 'object') return [`${name}: missing`];
  if (!o.image || typeof o.image.file !== 'string' || !isNum(o.image.width) || !isNum(o.image.height)) {
    e('image needs file, width and height');
  }
  if (!isNum(o.horizontalFovDeg) || o.horizontalFovDeg <= 10 || o.horizontalFovDeg >= 150) e('horizontalFovDeg out of range');
  if (!isPoint(o.vanishingPoint)) e('vanishingPoint must be [x, y]');
  const w = o.leftWall ?? {};
  for (const k of ['nearTop', 'nearBottom', 'farTop', 'farBottom']) {
    if (!isPoint(w[k]) || w[k].some((c) => c < 0 || c > 1)) e(`leftWall.${k} must be [x, y] in 0–1`);
  }
  if (errors.length === 0) {
    if (!(w.farTop[0] < o.vanishingPoint[0] && w.nearTop[0] < w.farTop[0] && w.nearBottom[0] < w.farBottom[0])) {
      e('leftWall corners must run from near (left) to far (towards the vanishing point)');
    }
    if (!(w.farTop[1] < w.farBottom[1])) e('leftWall far top must be above far bottom');
    const vp = intersect(w.nearTop, w.farTop, w.nearBottom, w.farBottom);
    if (!vp || Math.hypot(vp[0] - o.vanishingPoint[0], vp[1] - o.vanishingPoint[1]) > 0.02) {
      e(`leftWall top and bottom lines must meet at the vanishing point (they meet at ${vp?.map((c) => c.toFixed(3)).join(', ')})`);
    }
  }
  if (!isNum(o.wallHeightCm) || o.wallHeightCm <= 0) e('wallHeightCm must be positive');
  const v = o.view ?? {};
  if (!['contain', 'cover'].includes(v.fit)) e('view.fit must be contain or cover');
  if (!isNum(v.zoom) || v.zoom < 1) e('view.zoom must be ≥ 1');
  if (!isPoint(v.centre)) e('view.centre must be [x, y]');
  if (typeof o.gapColor !== 'string') e('gapColor must be a colour');
  const h = o.hang ?? {};
  for (const k of ['heightCm', 'spacingCm', 'focusDistanceCm', 'defaultLongSideCm', 'clearanceTopCm', 'clearanceBottomCm', 'frameCm']) {
    if (!isNum(h[k]) || h[k] < 0) e(`hang.${k} must be a number ≥ 0`);
  }
  if (!Number.isInteger(h.visibleAhead) || h.visibleAhead < 0) e('hang.visibleAhead must be an integer ≥ 0');
  const s = h.shadow ?? {};
  for (const k of ['towardViewerCm', 'downCm', 'blurCm', 'opacity']) if (!isNum(s[k])) e(`hang.shadow.${k} must be a number`);
  const l = h.lighting ?? {};
  if (!isNum(l.referenceLuminance) || !isNum(l.min) || !isNum(l.max) || l.referenceLuminance <= 0 || l.min > l.max) {
    e('hang.lighting needs referenceLuminance > 0 and min ≤ max');
  }
  const wk = o.walk ?? {};
  for (const k of ['durationMs', 'reducedMotionMs', 'nearClipCm']) if (!isNum(wk[k]) || wk[k] <= 0) e(`walk.${k} must be positive`);
  if (!EASINGS[wk.easing]) e(`walk.easing must be one of ${Object.keys(EASINGS).join(', ')}`);
  if (!isNum(wk.crossfadeStart) || !isNum(wk.crossfadeEnd) || !(wk.crossfadeStart >= 0 && wk.crossfadeStart < wk.crossfadeEnd && wk.crossfadeEnd <= 1)) {
    e('walk.crossfadeStart/End must satisfy 0 ≤ start < end ≤ 1');
  }
  const z = o.zoom ?? {};
  for (const k of ['durationMs', 'reducedMotionMs', 'panelFadeMs', 'controlsFadeMs']) if (!isNum(z[k]) || z[k] < 0) e(`zoom.${k} must be a number ≥ 0`);
  if (!EASINGS[z.easing]) e(`zoom.easing must be one of ${Object.keys(EASINGS).join(', ')}`);
  if (!isNum(z.wallMargin) || z.wallMargin < 0 || z.wallMargin >= 0.5) e('zoom.wallMargin must be in [0, 0.5)');
  if (!isNum(z.stackBelowAspect) || z.stackBelowAspect <= 0) e('zoom.stackBelowAspect must be positive');
  const isRect = (r) => Array.isArray(r) && r.length === 4 && r.every(isNum) && r[0] >= 0 && r[1] >= 0 && r[2] <= 1 && r[3] <= 1 && r[0] < r[2] && r[1] < r[3];
  for (const name of ['side', 'stacked']) {
    const l = z.layouts?.[name];
    if (!l || !isRect(l.painting) || !isRect(l.panel)) e(`zoom.layouts.${name} needs painting and panel as [x0, y0, x1, y1] in 0–1`);
  }
  return errors;
}

/** Errors in the `tela` block (the depth of a painting on a stretched canvas, D60, D69); [] when valid. */
export function validateTela(t) {
  const errors = [];
  if (!isNum(t?.profonditaCm) || t.profonditaCm <= 0) errors.push('tela.profonditaCm must be positive');
  if (typeof t?.colore !== 'string' || !/^#[0-9a-f]{6}$/i.test(t.colore)) errors.push('tela.colore must be a #rrggbb colour');
  for (const lato of LATI) if (!isNum(t?.luce?.[lato]) || t.luce[lato] <= 0) errors.push(`tela.luce.${lato} must be positive`);
  return errors;
}

export function validateScena(config) {
  if (!config || typeof config !== 'object' || !config.orientations) return ['orientations missing'];
  const errors = ORIENTATIONS.flatMap((n) => validateOrientation(n, config.orientations[n]));
  const r = config.reveal ?? {};
  for (const k of ['fadeMs', 'reducedMotionFadeMs']) if (!isNum(r[k]) || r[k] < 0) errors.push(`reveal.${k} must be a number ≥ 0`);
  if (!isNum(r.fallbackMs) || r.fallbackMs <= 0) errors.push('reveal.fallbackMs must be positive');
  if (!isNum(config.indietro?.fadeMs) || config.indietro.fadeMs < 0) errors.push('indietro.fadeMs must be a number ≥ 0');
  const salta = validateSaltaA(config.saltaA);
  errors.push(...salta);
  errors.push(...validateAnimali(config.animali));
  errors.push(...validateFarfalle(config.farfalle));
  errors.push(...validateGechi(config.gechi, ORIENTATIONS.map((n) => config.orientations[n]?.wallHeightCm).filter(isNum)));
  errors.push(...validateCentro(config.centro));
  errors.push(...validateTela(config.tela));
  errors.push(...validatePennello(config.pennello, config.orientations));
  if (salta.length === 0 && config.saltaA.maxWalkSteps >= 2) {
    for (const n of ORIENTATIONS) {
      const step = config.orientations[n]?.walk?.durationMs;
      if (isNum(step) && config.saltaA.twoStepWalkMs <= step) errors.push(`saltaA.twoStepWalkMs must be longer than ${n}.walk.durationMs`);
    }
  }
  return errors;
}

/** The 3D camera/corridor model derived from one orientation's config. */
export function wallModel(o) {
  const A = o.image.width / o.image.height;
  const [vx, vy] = o.vanishingPoint;
  const { nearTop, nearBottom, farTop, farBottom } = o.leftWall;
  // Slopes of the wall's top and bottom edges per unit of horizontal offset
  // from the vanishing point (image-height units): ceilingAboveEye / d and eye / d.
  const kt = (vy - lineYAt(nearTop, farTop, 0.5 * (nearTop[0] + farTop[0]))) / ((vx - 0.5 * (nearTop[0] + farTop[0])) * A);
  const kb = (lineYAt(nearBottom, farBottom, 0.5 * (nearBottom[0] + farBottom[0])) - vy) / ((vx - 0.5 * (nearBottom[0] + farBottom[0])) * A);
  const eye = (o.wallHeightCm * kb) / (kb + kt);
  const d = eye / kb;
  const f = A / 2 / Math.tan((o.horizontalFovDeg * Math.PI) / 360);
  const farOffset = (vx - 0.5 * (farTop[0] + farBottom[0])) * A;
  const zFar = (f * d) / farOffset;
  return { A, vx, vy, f, d, eye, ceiling: o.wallHeightCm - eye, wallHeight: o.wallHeightCm, zFar };
}

/** Projects a camera-space point (cm) to normalised image coordinates. */
export function project(model, X, Y, Z) {
  return [model.vx + (model.f * X) / Z / model.A, model.vy - (model.f * Y) / Z];
}

/**
 * A camera pose (0.3-T7): position in cm (x across the corridor, y height
 * relative to the eye, z along the corridor, as camera positions elsewhere)
 * and a yaw in radians (+ = turned left, π/2 = facing the left wall).
 */
export function restPose(camZ) {
  return { x: 0, y: 0, z: camZ, yaw: 0 };
}

export function lerpPose(a, b, t) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, yaw: a.yaw + (b.yaw - a.yaw) * t };
}

/**
 * Projects a world point (X across, Y relative to the eye, Z along the
 * corridor; cm) seen from `pose`. Returns [u, v, depth] in normalised image
 * coordinates, or null behind the camera. With restPose(camZ) this is
 * project(model, X, Y, Z − camZ).
 */
export function projectWorld(model, X, Y, Z, pose) {
  const vx = X - pose.x;
  const vy = Y - pose.y;
  const vz = Z - pose.z;
  const c = Math.cos(pose.yaw);
  const s = Math.sin(pose.yaw);
  const xc = vx * c + vz * s;
  const zc = -vx * s + vz * c;
  if (zc <= 1e-6) return null;
  return [model.vx + (model.f * xc) / zc / model.A, model.vy - (model.f * vy) / zc, zc];
}

/**
 * Hang layout: one entry per painting, in the given (numero) order. Each
 * painting's centre is `spacingCm` further down the wall than the previous
 * one, at `heightCm`; its size is its real size in cm (or the default long
 * side with the image's aspect ratio), scaled down if needed so that it
 * clears the beams and the skirting. Depends only on the paintings and `hang`.
 * A painting on a stretched canvas (`profondita` in cm, D60) hangs without the
 * wooden frame and stands `depthCm` out from the wall.
 */
export function layoutPaintings(paintings, o) {
  const h = o.hang;
  const band = o.wallHeightCm - h.clearanceTopCm - h.clearanceBottomCm;
  return paintings.map((p, index) => {
    let w;
    let ht;
    if (p.larghezza > 0 && p.altezza > 0) {
      w = p.larghezza;
      ht = p.altezza;
    } else {
      const aspect = p.aspect > 0 ? p.aspect : 1;
      w = aspect >= 1 ? h.defaultLongSideCm : h.defaultLongSideCm * aspect;
      ht = aspect >= 1 ? h.defaultLongSideCm / aspect : h.defaultLongSideCm;
    }
    const depthCm = p.profondita > 0 ? p.profondita : 0;
    const frameCm = depthCm > 0 ? 0 : h.frameCm;
    // Frame included when checking the clearance.
    const outer = ht + 2 * frameCm;
    if (outer > band) {
      const k = (band - 2 * frameCm) / ht;
      w *= k;
      ht *= k;
    }
    const half = ht / 2 + frameCm;
    const centreY = Math.min(Math.max(h.heightCm, h.clearanceBottomCm + half), o.wallHeightCm - h.clearanceTopCm - half);
    return { index, numero: p.numero, forma: p.forma === 'tondo' ? 'tondo' : 'rettangolare', z: index * h.spacingCm, widthCm: w, heightCm: ht, centreYCm: centreY, frameCm, depthCm };
  });
}

/** Camera position along the corridor when painting `index` is in the focus slot. */
export function cameraZFor(index, o) {
  return index * o.hang.spacingCm - o.hang.focusDistanceCm;
}

/**
 * The painting's four corners (outer frame edge) in normalised image
 * coordinates, as seen from camera position `camZ`, ordered top-left,
 * top-right, bottom-right, bottom-left as the visitor faces the painting
 * (its left side is the end nearer the camera). Null when any corner is
 * closer than the near clip (it has walked out of view). `outCm`: how far from
 * the wall; a canvas shows its front (D60).
 */
export function paintingQuad(model, item, camZ, o, pose = restPose(camZ), outCm = item.depthCm) {
  const fr = item.frameCm;
  const halfW = item.widthCm / 2 + fr;
  const halfH = item.heightCm / 2 + fr;
  const X = -model.d + outCm;
  const top = item.centreYCm + halfH - model.eye;
  const bottom = item.centreYCm - halfH - model.eye;
  const corners = [
    [top, item.z - halfW],
    [top, item.z + halfW],
    [bottom, item.z + halfW],
    [bottom, item.z - halfW],
  ].map(([Y, Z]) => projectWorld(model, X, Y, Z, pose));
  if (corners.some((c) => c === null || c[2] < o.walk.nearClipCm)) return null;
  return corners.map(([u, v]) => [u, v]);
}

/**
 * The sides of a canvas that `pose` sees (D60), as { lato, quad }: each quad in
 * normalised image coordinates, from the front edge to the wall. A side seen
 * edge-on, or from behind, is left out. Not for a tondo, whose edge is round:
 * the client stacks thin discs.
 */
export function canvasSides(model, item, pose) {
  if (!(item.depthCm > 0) || item.forma === 'tondo') return [];
  const wall = -model.d;
  const front = wall + item.depthCm;
  const near = item.z - item.widthCm / 2;
  const far = item.z + item.widthCm / 2;
  const top = item.centreYCm + item.heightCm / 2 - model.eye;
  const bottom = item.centreYCm - item.heightCm / 2 - model.eye;
  const EDGE_ON = 0.5; // cm
  const faces = [
    ['vicino', near - pose.z, [[front, top, near], [wall, top, near], [wall, bottom, near], [front, bottom, near]]],
    ['lontano', pose.z - far, [[front, top, far], [wall, top, far], [wall, bottom, far], [front, bottom, far]]],
    ['sopra', pose.y - top, [[front, top, near], [front, top, far], [wall, top, far], [wall, top, near]]],
    ['sotto', bottom - pose.y, [[front, bottom, near], [front, bottom, far], [wall, bottom, far], [wall, bottom, near]]],
  ];
  const out = [];
  for (const [lato, seen, points] of faces) {
    if (seen <= EDGE_ON) continue;
    const quad = points.map(([X, Y, Z]) => projectWorld(model, X, Y, Z, pose));
    if (quad.every(Boolean)) out.push({ lato, quad: quad.map(([u, v]) => [u, v]) });
  }
  return out;
}

/**
 * Opacity of a painting for the "next few are visible" rule: 1 up to
 * `visibleAhead` slots beyond the focus slot, fading to 0 over the next slot.
 * Continuous in camZ, so nothing pops during a walk.
 */
export function aheadOpacity(item, camZ, o) {
  const slots = (item.z - camZ - o.hang.focusDistanceCm) / o.hang.spacingCm;
  return Math.min(1, Math.max(0, o.hang.visibleAhead + 1 - slots));
}

/** Image box (px) inside a frame box, for the view's fit, zoom and centre. */
export function viewBox(o, frameWidth, frameHeight) {
  const A = o.image.width / o.image.height;
  const { fit, zoom, centre } = o.view;
  const base = fit === 'cover' ? Math.max(frameWidth / A, frameHeight) : Math.min(frameWidth / A, frameHeight);
  const height = base * zoom;
  const width = height * A;
  let left = frameWidth / 2 - centre[0] * width;
  let top = frameHeight / 2 - centre[1] * height;
  // Never show past the image's edges when it is larger than the frame.
  if (width >= frameWidth) left = Math.min(0, Math.max(frameWidth - width, left));
  else left = (frameWidth - width) / 2;
  if (height >= frameHeight) top = Math.min(0, Math.max(frameHeight - height, top));
  else top = (frameHeight - height) / 2;
  return { left, top, width, height };
}

/**
 * The view as CSS custom properties (0.3-T5), so the page's CSS can place
 * the background on exactly viewBox()'s box before any script runs: the
 * formula in i-miei-quadri.astro, with the scene as the size container
 * (100cqw × 100cqh = frameWidth × frameHeight), is viewBox() term for term.
 * `prefix` keeps the two orientations apart on one element.
 */
export function viewCssVars(o, prefix) {
  return {
    [`--${prefix}-aspect`]: String(o.image.width / o.image.height),
    [`--${prefix}-cover`]: o.view.fit === 'cover' ? '1' : '0',
    [`--${prefix}-zoom`]: String(o.view.zoom),
    [`--${prefix}-cx`]: String(o.view.centre[0]),
    [`--${prefix}-cy`]: String(o.view.centre[1]),
  };
}

/**
 * viewBox() written the way the CSS computes it (min/max/clamp only), used by
 * the tests to prove the CSS formula and viewBox() agree.
 */
export function viewBoxCssFormula(vars, prefix, frameWidth, frameHeight) {
  const n = (k) => Number(vars[`--${prefix}-${k}`]);
  const A = n('aspect');
  const cover = n('cover');
  const base = cover * Math.max(frameWidth / A, frameHeight) + (1 - cover) * Math.min(frameWidth / A, frameHeight);
  const height = n('zoom') * base;
  const width = height * A;
  const clamp = (min, v, max) => Math.max(min, Math.min(v, max));
  const left = clamp(Math.min(0, frameWidth - width), frameWidth / 2 - n('cx') * width, 0) + Math.max(0, (frameWidth - width) / 2);
  const top = clamp(Math.min(0, frameHeight - height), frameHeight / 2 - n('cy') * height, 0) + Math.max(0, (frameHeight - height) / 2);
  return { left, top, width, height };
}

/**
 * The zoomed view's layout (0.3-T7) for a scene of `width`×`height` CSS px:
 * side by side (painting left, panel right) or stacked (painting on top,
 * panel below) when the scene is narrower than `stackBelowAspect`. Rects
 * in scene px.
 */
export function zoomLayout(o, width, height) {
  const z = o.zoom;
  const mode = width / height < z.stackBelowAspect ? 'stacked' : 'side';
  const rect = ([x0, y0, x1, y1]) => ({ left: x0 * width, top: y0 * height, width: (x1 - x0) * width, height: (y1 - y0) * height });
  return { mode, painting: rect(z.layouts[mode].painting), panel: rect(z.layouts[mode].panel) };
}

/**
 * The camera pose that shows painting `item` front-on (facing the left
 * wall), as large as fits in `area` (scene px) with `wallMargin` of wall
 * around it, centred in the area. `box` is the frame's view box in the
 * scene (viewBox()). Returns { pose, rect, pxPerCm }: `rect` is where the
 * painting's outer frame lands (scene px), pxPerCm its scale there.
 */
export function zoomPose(model, item, o, box, area) {
  const fr = item.frameCm;
  const outerW = item.widthCm + 2 * fr;
  const outerH = item.heightCm + 2 * fr;
  const fPx = model.f * box.height; // focal length in scene px
  const p0 = [box.left + model.vx * box.width, box.top + model.vy * box.height];
  const usable = 1 - 2 * o.zoom.wallMargin;
  const pxPerCm = Math.min((area.width * usable) / outerW, (area.height * usable) / outerH);
  const D = fPx / pxPerCm; // distance from the painting's front
  const ax = area.left + area.width / 2;
  const ay = area.top + area.height / 2;
  const Yc = item.centreYCm - model.eye;
  const pose = {
    x: -model.d + item.depthCm + D,
    y: Yc - ((p0[1] - ay) * D) / fPx,
    z: item.z - ((ax - p0[0]) * D) / fPx,
    yaw: Math.PI / 2,
  };
  const w = outerW * pxPerCm;
  const h = outerH * pxPerCm;
  return { pose, rect: { left: ax - w / 2, top: ay - h / 2, width: w, height: h }, pxPerCm };
}

/** Index of the painting shown as number n (its position in the room, D99; from `?n=`), or 0 when invalid. */
export function indexFromQuery(value, posizioni) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return 0;
  const i = posizioni.indexOf(Number(value));
  return i === -1 ? 0 : i;
}
