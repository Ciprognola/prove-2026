import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { QUERY_TELEFONO, canvasRect, ledgeFrontRect, photoLayout, scalePerCm, validateStudioScena, zoomFine } from './studio.mjs';
import { computeCoverPlacement } from './draw-cover.mjs';

const read = (name) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf-8'));
const scena = read('studio-scena.json');
const { tele } = read('prova/dimmi-configuratore.json');
const ORIENTATIONS = ['orizzontale', 'verticale'];
const clone = () => structuredClone(scena);

test('the shipped config is valid', () => {
  assert.deepEqual(validateStudioScena(scena, tele), []);
});

test('canvasRect: bottom on the ledge, centred on the mast, real scale, all 9 canvases × 2 orientations', () => {
  for (const name of ORIENTATIONS) {
    const o = scena.orientations[name];
    const k = scalePerCm(scena, name);
    const aspect = o.image.width / o.image.height;
    for (const t of tele) {
      const r = canvasRect(scena, name, t);
      assert.ok(Math.abs(r.top + r.height - o.ledge.top) < 1e-12, `${name} ${t.forma} ${t.misura}: bottom on the ledge`);
      assert.ok(Math.abs(r.left + r.width / 2 - o.mastX) < 1e-12, 'centred on the mast');
      assert.ok(Math.abs(r.height - t.altezzaCm * k) < 1e-12, 'height is cm × scale');
      assert.ok(Math.abs(r.width * aspect - t.larghezzaCm * k) < 1e-12, 'width is cm × scale');
      assert.ok(r.top > o.beamBottom, 'clear of the beams');
      assert.ok(r.left > 0 && r.left + r.width < 1, 'inside the image');
      if (t.forma === 'tondo') assert.ok(Math.abs(r.width * o.image.width - r.height * o.image.height) < 1e-6, 'a tondo is a circle in pixels');
    }
  }
});

test('canvases keep their real proportions to each other', () => {
  const small = canvasRect(scena, 'orizzontale', { larghezzaCm: 40, altezzaCm: 30 });
  const big = canvasRect(scena, 'orizzontale', { larghezzaCm: 100, altezzaCm: 80 });
  assert.ok(Math.abs(big.height / small.height - 80 / 30) < 1e-9);
});

test('the ledge front lies on the ledge, inside its width', () => {
  for (const name of ORIENTATIONS) {
    const f = ledgeFrontRect(scena, name);
    const o = scena.orientations[name];
    assert.equal(f.top, o.ledge.top);
    assert.ok(f.height > 0 && f.left >= o.ledge.left && f.left + f.width <= o.ledge.right + 1e-12);
  }
});

test('the scale is capped when the easel scale would put the largest canvas into the beams', () => {
  const c = clone();
  c.easelHeightCm = 100; // an easel that would scale canvases up
  const k = scalePerCm(c, 'orizzontale');
  const o = c.orientations.orizzontale;
  const tall = canvasRect(c, 'orizzontale', { larghezzaCm: 80, altezzaCm: 100 });
  assert.ok(Math.abs(k - (c.maxCanvasShare * (o.ledge.top - o.beamBottom)) / c.maxCanvasCm) < 1e-12);
  assert.ok(tall.top > o.beamBottom);
  assert.deepEqual(validateStudioScena(c, tele), []);
});

test('validation: a canvas larger than maxCanvasCm, a bad ledge, a missing orientation, a wrong rule', () => {
  let c = clone();
  c.maxCanvasCm = 90;
  assert.ok(validateStudioScena(c, tele).some((m) => /larger than maxCanvasCm/.test(m)));

  c = clone();
  c.orientations.verticale.ledge.top = 0.1;
  assert.ok(validateStudioScena(c).some((m) => /ledge\.top must lie between/.test(m)));

  c = clone();
  delete c.orientations.verticale;
  assert.ok(validateStudioScena(c).some((m) => /verticale missing/.test(m)));

  c = clone();
  c.orientations.orizzontale.diario.left = 0.95;
  assert.ok(validateStudioScena(c).some((m) => /orizzontale\.diario/.test(m)));

  c = clone();
  c.photo.pegOverlap = 0.3;
  assert.ok(validateStudioScena(c).some((m) => /pegOverlap/.test(m)));

  c = clone();
  c.maxCanvasShare = 1.2;
  assert.ok(validateStudioScena(c).some((m) => /maxCanvasShare/.test(m)));

  assert.deepEqual(validateStudioScena(null), ['config missing']);
});

// The photo's print, on the scene boxes the page really has: phones (390 wide)
// and a desktop, between the header and the footer.
const SCENES = [
  { W: 390, H: 700 },
  { W: 390, H: 790 },
  { W: 360, H: 640 },
  { W: 1440, H: 780 },
  { W: 1440, H: 900 },
];
const PHOTO_ASPECTS = [4 / 3, 3 / 4, 1, 16 / 9];

test('the pegged photo stays on screen, below the beams, overlapping its canvas by ≤ 10 % of its width', () => {
  for (const { W, H } of SCENES) {
    const name = W > H ? 'orizzontale' : 'verticale';
    const o = scena.orientations[name];
    const place = computeCoverPlacement(o.image.width, o.image.height, W, H, o.focus[0], o.focus[1]);
    const margin = 8;
    const bounds = { left: margin, top: place.y + o.beamBottom * place.height + margin, right: W - margin, bottom: H - margin };
    for (const t of tele) {
      const r = canvasRect(scena, name, t);
      const canvas = { x: place.x + r.left * place.width, y: place.y + r.top * place.height, w: r.width * place.width, h: r.height * place.height };
      for (const aspect of PHOTO_ASPECTS) {
        const ph = photoLayout(scena, { canvas, bounds, aspect });
        const label = `${W}×${H} ${t.forma} ${t.misura} aspect ${aspect.toFixed(2)} (${ph.mode})`;
        assert.ok(ph.x >= bounds.left - 1e-6 && ph.x + ph.w <= bounds.right + 1e-6, `${label}: inside horizontally`);
        assert.ok(ph.y >= bounds.top - 1e-6 && ph.y + ph.h <= bounds.bottom + 1e-6, `${label}: inside vertically`);
        const overlapX = Math.max(0, Math.min(ph.x + ph.w, canvas.x + canvas.w) - Math.max(ph.x, canvas.x));
        const overlapY = Math.max(0, Math.min(ph.y + ph.h, canvas.y + canvas.h) - Math.max(ph.y, canvas.y));
        const overlap = ph.mode === 'destra' ? overlapX : overlapY;
        assert.ok(overlap <= 0.1 * ph.w + 1e-6, `${label}: overlap ${overlap.toFixed(1)} ≤ ${(0.1 * ph.w).toFixed(1)}`);
        assert.ok(ph.scale >= 0.4, `${label}: not shrunk below 40 % (${ph.scale.toFixed(2)})`);
      }
    }
  }
});

test('the photo keeps its nominal size and hangs at the right when there is room', () => {
  const o = scena.orientations.orizzontale;
  const place = computeCoverPlacement(o.image.width, o.image.height, 1440, 900, 50, 50);
  const r = canvasRect(scena, 'orizzontale', tele[1]);
  const canvas = { x: place.x + r.left * place.width, y: place.y + r.top * place.height, w: r.width * place.width, h: r.height * place.height };
  const ph = photoLayout(scena, { canvas, bounds: { left: 8, top: 100, right: 1432, bottom: 892 }, aspect: 4 / 3 });
  assert.equal(ph.mode, 'destra');
  assert.equal(ph.scale, 1);
  assert.ok(ph.x < canvas.x + canvas.w && ph.y === canvas.y);
});

// --- The end zoom (D160) --------------------------------------------------------

const rect = (left, top, right, bottom) => ({ left, top, right, bottom });
// A 1000 × 600 scene whose room picture is 1200 × 600 (covers it, overflowing 100 px each side); a 100 × 80 canvas.
const scenaZoom = rect(0, 0, 1000, 600);
const stanza = rect(-100, 0, 1100, 600);
const zf = { quota: 0.55, max: 1.8 };
const bordi = (k, canvas, dx, dy, room) => {
  const cx = (canvas.left + canvas.right) / 2;
  const cy = (canvas.top + canvas.bottom) / 2;
  const at = (v, o, d) => o + k * (v - o) + d;
  return rect(at(room.left, cx, dx), at(room.top, cy, dy), at(room.right, cx, dx), at(room.bottom, cy, dy));
};
const copre = (r, scene) => r.left <= scene.left + 1e-6 && r.top <= scene.top + 1e-6 && r.right >= scene.right - 1e-6 && r.bottom >= scene.bottom - 1e-6;

test('the zoom is the quota of what fits the free area, never below 1 and never above max', () => {
  const canvas = rect(450, 250, 550, 330);
  const free = rect(8, 48, 992, 520);
  const { k } = zoomFine(zf, { canvas, free, scene: scenaZoom, room: stanza });
  assert.equal(k, 1.8, 'a small canvas wants more than max: capped');
  const grande = rect(350, 150, 650, 350);
  const { k: k2 } = zoomFine(zf, { canvas: grande, free, scene: scenaZoom, room: stanza });
  assert.ok(Math.abs(k2 - 0.55 * Math.min(984 / 300, 472 / 200)) < 1e-9);
  const enorme = rect(0, 0, 1000, 600);
  assert.equal(zoomFine(zf, { canvas: enorme, free, scene: scenaZoom, room: stanza }).k, 1, 'never zooms out');
});

test('the canvas is centred in the free area when the picture allows it', () => {
  const canvas = rect(450, 250, 550, 330);
  const free = rect(8, 48, 992, 520);
  const z = zoomFine(zf, { canvas, free, scene: scenaZoom, room: stanza });
  assert.ok(Math.abs(z.dx - (500 - 500)) < 1e-9);
  assert.ok(Math.abs(z.dy - (284 - 290)) < 1e-9);
});

test('the move is limited so the picture still covers the scene, wherever the canvas is', () => {
  // A canvas near the left edge, a free area at the right: the wanted move would pull the picture's left edge inside the scene.
  const casi = [
    { canvas: rect(20, 250, 120, 330), free: rect(500, 48, 992, 520) },
    { canvas: rect(880, 20, 980, 100), free: rect(8, 300, 400, 590) },
    { canvas: rect(450, 500, 550, 580), free: rect(8, 8, 992, 100) },
  ];
  for (const { canvas, free } of casi) {
    const { k, dx, dy } = zoomFine(zf, { canvas, free, scene: scenaZoom, room: stanza });
    assert.ok(k >= 1 && k <= 1.8);
    assert.ok(copre(bordi(k, canvas, dx, dy, stanza), scenaZoom), `the room covers the scene: ${JSON.stringify(bordi(k, canvas, dx, dy, stanza))}`);
  }
});

test('with k = 1 and a room that covers the scene the picture never moves off it', () => {
  const canvas = rect(0, 0, 1000, 600);
  const { k, dx, dy } = zoomFine(zf, { canvas, free: rect(8, 48, 992, 520), scene: scenaZoom, room: stanza });
  assert.equal(k, 1);
  assert.ok(copre(bordi(k, canvas, dx, dy, stanza), scenaZoom));
});

test('an empty free area or canvas does not zoom', () => {
  assert.deepEqual(zoomFine(zf, { canvas: rect(0, 0, 0, 0), free: rect(0, 0, 10, 10), scene: scenaZoom, room: stanza }), { k: 1, dx: 0, dy: 0 });
  assert.deepEqual(zoomFine(zf, { canvas: rect(0, 0, 10, 10), free: rect(10, 10, 5, 5), scene: scenaZoom, room: stanza }), { k: 1, dx: 0, dy: 0 });
});

test('zoomFine in the shipped config is valid; a missing block, a quota out of (0, 1] or a max below 1 fail', () => {
  assert.deepEqual(scena.zoomFine, { quota: 0.55, max: 1.8 });
  assert.deepEqual(validateStudioScena(scena, tele), []);
  const senza = clone();
  delete senza.zoomFine;
  assert.ok(validateStudioScena(senza, tele).some((m) => /zoomFine\.quota/.test(m)));
  assert.ok(validateStudioScena(senza, tele).some((m) => /zoomFine\.max/.test(m)));
  for (const quota of [0, 1.2, -1, '0.5']) {
    const c = clone();
    c.zoomFine.quota = quota;
    assert.ok(validateStudioScena(c, tele).some((m) => /zoomFine\.quota/.test(m)), String(quota));
  }
  const c = clone();
  c.zoomFine.max = 0.9;
  assert.ok(validateStudioScena(c, tele).some((m) => /zoomFine\.max/.test(m)));
});

test('the phone layout query (D169) is the one the two media queries of the page spell', () => {
  const pagina = readFileSync(new URL('../pages/dimmi-il-tuo-quadro.astro', import.meta.url), 'utf-8');
  assert.equal(pagina.split(`@media ${QUERY_TELEFONO} {`).length - 1, 2);
  assert.match(QUERY_TELEFONO, /max-height: 500px/);
});
