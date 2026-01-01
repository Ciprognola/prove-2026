// The studio of "Dimmi il tuo quadro" (0.5-T2): the pure geometry of the
// scene. The client (studio-client.mjs) holds the DOM; the numbers live in
// src/data/studio-scena.json (ADR-010) and are measured from the approved
// frames by scripts/studio-capture/measure.py. Everything here is in
// fractions of the image (0-1) unless it says px.

/** @typedef {{ left: number, top: number, right: number, bottom: number }} Rect */

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isFrac = (v) => isNum(v) && v >= 0 && v <= 1;
/**
 * The phone layout (D131, D169): a scrolling page, the scene first and the question card below it. A narrow screen,
 * a portrait one, or a landscape phone (at most 500 px tall). The page's two CSS media queries (dimmi-il-tuo-quadro.astro)
 * spell the same string; studio.test.mjs checks they still do.
 */
export const QUERY_TELEFONO = '(max-width: 760px), (orientation: portrait), (max-height: 500px)';

const ORIENTATIONS = ['orizzontale', 'verticale'];

/** Image height (fraction) per cm of canvas, capped so the tallest canvas keeps clear of the beams. */
export function scalePerCm(scena, orientation) {
  const o = scena.orientations[orientation];
  const easel = (o.easel.bottom - o.easel.top) / scena.easelHeightCm;
  const cap = (scena.maxCanvasShare * (o.ledge.top - o.beamBottom)) / scena.maxCanvasCm;
  return Math.min(easel, cap);
}

/**
 * The canvas box in image fractions: `{ left, top, width, height }`, `left`
 * and `width` of the image's width, `top` and `height` of its height. Its
 * bottom edge sits on the ledge, it is centred on the mast, and its size is
 * its cm times the easel scale (a circle for a tondo: equal in cm).
 * @param {{ larghezzaCm: number, altezzaCm: number }} tela
 */
export function canvasRect(scena, orientation, tela) {
  const o = scena.orientations[orientation];
  const k = scalePerCm(scena, orientation);
  const aspect = o.image.width / o.image.height; // image width / height
  const height = tela.altezzaCm * k;
  const width = (tela.larghezzaCm * k) / aspect;
  return { left: o.mastX - width / 2, top: o.ledge.top - height, width, height };
}

/** The ledge's front lip, redrawn over the canvas (image fractions). */
export function ledgeFrontRect(scena, orientation) {
  const { top, bottom, left, right } = scena.orientations[orientation].ledgeFront;
  return { left, top, width: right - left, height: bottom - top };
}

/**
 * Where the photo's print goes, in px of the scene: the box that holds it
 * once tilted. It hangs at the canvas's top-right corner, over the wall to
 * its right, overlapping the canvas by at most `pegOverlap` of its width. When
 * there is no room at the right (a wide canvas on a phone) it hangs above the
 * corner instead, and when neither takes at least `minShare` of its nominal
 * size it is shrunk to fit the better of the two.
 * @param {object} scena studio-scena.json
 * @param {{ canvas: { x: number, y: number, w: number, h: number }, bounds: { left: number, top: number, right: number, bottom: number }, aspect: number }} o
 *   `bounds`: the screen's free area, below the beams; `aspect`: the photo's width / height
 * @returns {{ x: number, y: number, w: number, h: number, scale: number, mode: 'destra' | 'sopra', peg: { x: number, y: number }, stampa: { w: number, h: number } }}
 *   `stampa`: the print's own size, before the tilt
 */
export function photoLayout(scena, { canvas, bounds, aspect }) {
  const p = scena.photo;
  const t = (p.tiltDeg * Math.PI) / 180;
  const cos = Math.cos(t);
  const sin = Math.sin(Math.abs(t));
  const long = p.widthShare * Math.max(canvas.w, canvas.h);
  const a = aspect > 0 ? aspect : 1;
  const pw = a >= 1 ? long : long * a;
  const ph = a >= 1 ? long / a : long;
  // The box of the tilted print.
  const w0 = pw * cos + ph * sin;
  const h0 = ph * cos + pw * sin;
  const o = p.pegOverlap;
  const right = canvas.x + canvas.w;

  // At the right: left edge `o` of its width inside the canvas, top at the canvas's top.
  const fitRight = Math.min(1, (bounds.right - right) / ((1 - o) * w0), (bounds.bottom - canvas.y) / h0, (bounds.bottom - bounds.top) / h0);
  // Above: bottom edge `o` of its width over the canvas's top edge, near the right corner.
  const room = canvas.y - bounds.top;
  const grow = h0 - o * w0;
  const fitAbove = Math.min(1, grow > 0 ? room / grow : 1, (bounds.right - bounds.left) / w0);

  let mode = 'destra';
  let f = fitRight;
  if (fitRight < p.minShare && fitAbove > fitRight) {
    mode = 'sopra';
    f = fitAbove;
  }
  f = Math.max(0, f);
  const w = w0 * f;
  const h = h0 * f;
  let x;
  let y;
  if (mode === 'destra') {
    x = right - o * w;
    y = canvas.y;
  } else {
    y = canvas.y + o * w - h;
    x = Math.min(right - 0.5 * w, bounds.right - w);
    x = Math.max(bounds.left, x);
  }
  // The peg sits where the print meets the canvas: its top-left corner when
  // the print hangs at the right, its bottom edge when it hangs above.
  const peg = mode === 'destra' ? { x: x + p.pegOffset.x * w, y: y + p.pegOffset.y * h } : { x: x + 0.5 * w, y: y + h };
  return { x, y, w, h, scale: f, mode, peg, stampa: { w: pw * f, h: ph * f } };
}

/**
 * The end zoom (0.5.5-T1, D160): how far the room is scaled about the canvas's centre, and how far it is moved
 * so the canvas stands in the middle of the free area, without ever showing anything outside the room's picture.
 * The scale is the config's `quota` of what would fit the free area, at least 1 and at most `max`; the move is
 * then limited so the scaled picture still covers the whole scene (an edge of the picture never comes inside the
 * scene), which can leave the canvas off the centre of the free area near the picture's edges.
 * All rects are in the same px, measured with no zoom applied.
 * @param {{ quota: number, max: number }} zoomFine `zoomFine` of studio-scena.json
 * @param {{ canvas: Rect, free: Rect, scene: Rect, room: Rect }} r `canvas`: the canvas; `free`: the free area (clear of the card and the title); `scene`: the visible scene; `room`: the room's picture, which covers the scene
 * @returns {{ k: number, dx: number, dy: number }} `dx`, `dy` in px, applied after the scale
 */
export function zoomFine(zoomFine, { canvas, free, scene, room }) {
  const w = canvas.right - canvas.left;
  const h = canvas.bottom - canvas.top;
  const fw = free.right - free.left;
  const fh = free.bottom - free.top;
  if (!(w > 0 && h > 0 && fw > 0 && fh > 0)) return { k: 1, dx: 0, dy: 0 };
  const k = Math.min(zoomFine.max, Math.max(1, zoomFine.quota * Math.min(fw / w, fh / h)));
  const cx = (canvas.left + canvas.right) / 2;
  const cy = (canvas.top + canvas.bottom) / 2;
  // Where each edge of the picture lands after the scale about (cx, cy): the move must keep it outside the scene.
  const limita = (voluto, o, sceneMin, sceneMax, roomMin, roomMax) => {
    const max = sceneMin - o - k * (roomMin - o);
    const min = sceneMax - o - k * (roomMax - o);
    return min > max ? (min + max) / 2 : Math.min(max, Math.max(min, voluto));
  };
  const dx = limita((free.left + free.right) / 2 - cx, cx, scene.left, scene.right, room.left, room.right);
  const dy = limita((free.top + free.bottom) / 2 - cy, cy, scene.top, scene.bottom, room.top, room.bottom);
  return { k, dx, dy };
}

/** Errors in studio-scena.json; [] when valid. `tele`: the canvases of dimmi-configuratore.json, to check they fit. */
export function validateStudioScena(c, tele) {
  if (!c || typeof c !== 'object') return ['config missing'];
  const errors = [];
  const e = (m) => errors.push(m);
  if (!isNum(c.easelHeightCm) || c.easelHeightCm <= 0) e('easelHeightCm must be positive');
  if (!isNum(c.maxCanvasCm) || c.maxCanvasCm <= 0) e('maxCanvasCm must be positive');
  if (!isNum(c.maxCanvasShare) || c.maxCanvasShare <= 0 || c.maxCanvasShare > 1) e('maxCanvasShare must be in (0, 1]');
  const s = c.canvasShadow ?? {};
  for (const key of ['dx', 'dy', 'blur']) if (!isNum(s[key]) || s[key] < 0) e(`canvasShadow.${key} must be ≥ 0`);
  if (!isFrac(s.opacity)) e('canvasShadow.opacity must be in [0, 1]');
  const p = c.photo ?? {};
  if (!isNum(p.widthShare) || p.widthShare <= 0 || p.widthShare > 1) e('photo.widthShare must be in (0, 1]');
  if (!isNum(p.tiltDeg) || Math.abs(p.tiltDeg) > 15) e('photo.tiltDeg must be within ±15');
  if (!isNum(p.pegOverlap) || p.pegOverlap < 0 || p.pegOverlap > 0.1) e('photo.pegOverlap must be in [0, 0.1]');
  if (!isFrac(p.minShare) || p.minShare === 0) e('photo.minShare must be in (0, 1]');
  if (!isNum(p.pegWidthShare) || p.pegWidthShare <= 0 || p.pegWidthShare > 1) e('photo.pegWidthShare must be in (0, 1]');
  if (!isNum(p.pegOffset?.x) || !isNum(p.pegOffset?.y)) e('photo.pegOffset needs x and y');
  const z = c.zoomFine ?? {};
  if (!isNum(z.quota) || z.quota <= 0 || z.quota > 1) e('zoomFine.quota must be in (0, 1]');
  if (!isNum(z.max) || z.max < 1) e('zoomFine.max must be at least 1');
  for (const key of ['canvasMs', 'bozzaMs', 'stageMs']) if (!isNum(c[key]) || c[key] < 0) e(`${key} must be ≥ 0`);

  for (const name of ORIENTATIONS) {
    const o = c.orientations?.[name];
    if (!o) {
      e(`orientations.${name} missing`);
      continue;
    }
    const at = (m) => e(`orientations.${name}.${m}`);
    if (typeof o.image?.file !== 'string' || !o.image.file.endsWith('.png')) at('image.file must be a .png file name');
    if (!Number.isInteger(o.image?.width) || o.image.width < 1 || !Number.isInteger(o.image?.height) || o.image.height < 1) at('image.width and height must be positive integers');
    if (!Array.isArray(o.focus) || o.focus.length !== 2 || !o.focus.every((v) => isNum(v) && v >= 0 && v <= 100)) at('focus must be [x, y] in 0–100');
    if (!isFrac(o.beamBottom) || !isFrac(o.mastX)) at('beamBottom and mastX must be in [0, 1]');
    if (!isFrac(o.easel?.top) || !isFrac(o.easel?.bottom) || !(o.easel.top < o.easel.bottom)) at('easel needs 0 ≤ top < bottom ≤ 1');
    const l = o.ledge;
    if (!isFrac(l?.top) || !isFrac(l?.left) || !isFrac(l?.right) || !(l.left < o.mastX && o.mastX < l.right)) at('ledge needs top, left < mastX < right, all in [0, 1]');
    else if (!(o.beamBottom < l.top && l.top < o.easel?.bottom)) at('ledge.top must lie between beamBottom and easel.bottom');
    const f = o.ledgeFront;
    if (!isFrac(f?.top) || !isFrac(f?.bottom) || !isFrac(f?.left) || !isFrac(f?.right) || !(f.top < f.bottom) || !(f.left < f.right)) at('ledgeFront needs top < bottom and left < right, in [0, 1]');
    else if (l && f.top < l.top - 1e-9) at('ledgeFront.top must not be above ledge.top');
    const d = o.diario;
    if (!isFrac(d?.left) || !isFrac(d?.top) || !isNum(d?.width) || d.width <= 0 || d.left + d.width > 1) at('diario needs left, top and width, inside the picture');
  }
  if (errors.length > 0) return errors;

  if (tele) {
    for (const t of tele) {
      if (t.altezzaCm > c.maxCanvasCm || t.larghezzaCm > c.maxCanvasCm) e(`canvas ${t.forma} ${t.misura} is larger than maxCanvasCm (${c.maxCanvasCm})`);
    }
  }
  // The largest canvas, tall and wide, on the ledge: clear of the beams, inside the image.
  for (const name of ORIENTATIONS) {
    const o = c.orientations[name];
    const tall = canvasRect(c, name, { larghezzaCm: c.maxCanvasCm * 0.8, altezzaCm: c.maxCanvasCm });
    const wide = canvasRect(c, name, { larghezzaCm: c.maxCanvasCm, altezzaCm: c.maxCanvasCm * 0.8 });
    const margin = (1 - c.maxCanvasShare) * (o.ledge.top - o.beamBottom);
    if (tall.top < o.beamBottom + margin - 1e-9) e(`${name}: the largest canvas reaches the beams; lower maxCanvasShare`);
    if (wide.left < 0 || wide.left + wide.width > 1) e(`${name}: the largest canvas does not fit the image's width`);
  }
  return errors;
}
