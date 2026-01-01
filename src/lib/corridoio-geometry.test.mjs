import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  canvasSides,
  aheadOpacity,
  cameraZFor,
  indexFromQuery,
  layoutPaintings,
  paintingQuad,
  project,
  validateScena,
  viewBox,
  viewBoxCssFormula,
  viewCssVars,
  wallModel,
  lerpPose,
  restPose,
  zoomLayout,
  zoomPose,
} from './corridoio-geometry.mjs';

const scena = JSON.parse(readFileSync(new URL('../data/corridoio-scena.json', import.meta.url), 'utf8'));
const clone = (v) => JSON.parse(JSON.stringify(v));
const deepFreeze = (v) => {
  if (v && typeof v === 'object') {
    Object.freeze(v);
    Object.values(v).forEach(deepFreeze);
  }
  return v;
};

// The 8 placeholder paintings (D49): sizes in cm, 04 tondo, 08 without size.
const PAINTINGS = deepFreeze([
  { numero: 1, larghezza: 70, altezza: 50, aspect: 1.4 },
  { numero: 2, larghezza: 40, altezza: 60, aspect: 0.667 },
  { numero: 3, larghezza: 100, altezza: 70, aspect: 1.43 },
  { numero: 4, larghezza: 40, altezza: 40, aspect: 1, forma: 'tondo' },
  { numero: 5, larghezza: 30, altezza: 30, aspect: 1 },
  { numero: 6, larghezza: 50, altezza: 100, aspect: 0.5 },
  { numero: 7, larghezza: 120, altezza: 80, aspect: 1.5 },
  { numero: 8, aspect: 0.75 },
]);

// A made-up config: a different background with different wall corners,
// vanishing point, spacing and focus slot.
function madeUp() {
  const o = clone(scena.orientations.orizzontale);
  o.image = { file: 'altro-corridoio.png', width: 4000, height: 2500 };
  o.vanishingPoint = [0.55, 0.45];
  o.leftWall = { nearTop: [0.3, 0], farTop: [0.5, 0.36], nearBottom: [0.15, 1], farBottom: [0.5, 0.55] };
  o.hang.spacingCm = 300;
  o.hang.focusDistanceCm = 420;
  return o;
}

test('the shipped scene config is valid', () => {
  assert.deepEqual(validateScena(scena), []);
});

test('validateScena reports a wall whose lines miss the vanishing point', () => {
  const bad = clone(scena);
  bad.orientations.verticale.vanishingPoint = [0.4, 0.3];
  assert.ok(validateScena(bad).some((e) => e.startsWith('verticale: leftWall top and bottom lines')));
  bad.orientations.orizzontale.walk.easing = 'bounce';
  assert.ok(validateScena(bad).some((e) => e.includes('walk.easing')));
});

test('wallModel puts the wall edges back on the configured image lines', () => {
  for (const name of ['orizzontale', 'verticale']) {
    const o = scena.orientations[name];
    const m = wallModel(o);
    // A vertical on the wall at the far end projects onto the far corners.
    const farX = o.leftWall.farTop[0];
    const z = (m.f * m.d) / ((m.vx - farX) * m.A);
    const top = project(m, -m.d, m.ceiling, z);
    const bottom = project(m, -m.d, -m.eye, z);
    assert.ok(Math.abs(top[0] - farX) < 1e-9);
    assert.ok(Math.abs(top[1] - o.leftWall.farTop[1]) < 0.01, `${name} top`);
    assert.ok(Math.abs(bottom[1] - o.leftWall.farBottom[1]) < 0.01, `${name} bottom`);
    assert.ok(Math.abs(m.eye + m.ceiling - o.wallHeightCm) < 1e-9);
  }
});

test('layoutPaintings: numero order, real sizes, default size, tondo, clearance', () => {
  const o = scena.orientations.orizzontale;
  const items = layoutPaintings(PAINTINGS, o);
  assert.deepEqual(items.map((i) => i.numero), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(items.map((i) => i.z), [0, 220, 440, 660, 880, 1100, 1320, 1540]);
  assert.deepEqual([items[0].widthCm, items[0].heightCm], [70, 50]);
  assert.equal(items[3].forma, 'tondo');
  // 08 has no size: long side 60 cm with the image's aspect ratio (portrait 3:4).
  assert.deepEqual([items[7].widthCm, items[7].heightCm], [45, 60]);
  for (const it of items) {
    assert.ok(it.centreYCm + it.heightCm / 2 + o.hang.frameCm <= o.wallHeightCm - o.hang.clearanceTopCm + 1e-9);
    assert.ok(it.centreYCm - it.heightCm / 2 - o.hang.frameCm >= o.hang.clearanceBottomCm - 1e-9);
  }
  assert.equal(items[0].centreYCm, 155);
});

test('layoutPaintings scales down a painting taller than the free wall', () => {
  const o = clone(scena.orientations.orizzontale);
  const [it] = layoutPaintings([{ numero: 1, larghezza: 100, altezza: 400 }], o);
  const band = o.wallHeightCm - o.hang.clearanceTopCm - o.hang.clearanceBottomCm;
  assert.ok(Math.abs(it.heightCm + 2 * o.hang.frameCm - band) < 1e-9);
  assert.ok(Math.abs(it.widthCm / it.heightCm - 0.25) < 1e-9);
});

test('the focus painting sits in the focus slot and the previous one is out of view', () => {
  for (const name of ['orizzontale', 'verticale']) {
    const o = scena.orientations[name];
    const m = wallModel(o);
    const items = layoutPaintings(PAINTINGS, o);
    const cam = cameraZFor(2, o);
    assert.equal(items[2].z - cam, o.hang.focusDistanceCm);
    const q = paintingQuad(m, items[2], cam, o);
    assert.ok(q.every(([x, y]) => x > 0 && x < m.vx && y > 0 && y < 1), `${name}: focus painting on screen`);
    const prev = paintingQuad(m, items[1], cam, o);
    assert.ok(prev === null || prev.every(([x]) => x < 0), `${name}: previous painting off screen`);
  }
});

test('paintings are in perspective: same vanishing point, far edge smaller than near edge', () => {
  const o = scena.orientations.orizzontale;
  const m = wallModel(o);
  const items = layoutPaintings(PAINTINGS, o);
  const [tl, tr, br, bl] = paintingQuad(m, items[0], cameraZFor(0, o), o);
  assert.ok(br[1] - tr[1] < bl[1] - tl[1]);
  // Top and bottom edges, extended, pass through the vanishing point.
  const atVx = (a, b) => a[1] + ((b[1] - a[1]) * (m.vx - a[0])) / (b[0] - a[0]);
  assert.ok(Math.abs(atVx(tl, tr) - m.vy) < 1e-9);
  assert.ok(Math.abs(atVx(bl, br) - m.vy) < 1e-9);
});

test('D45: painting positions come from the scene config alone', () => {
  const real = deepFreeze(clone(scena.orientations.orizzontale));
  const other = deepFreeze(madeUp());
  const positions = (o) => {
    const m = wallModel(o);
    return layoutPaintings(PAINTINGS, o).map((it) => paintingQuad(m, it, cameraZFor(3, o), o));
  };
  // Deterministic: the same config (frozen, so nothing can mutate it) gives the same positions.
  assert.deepEqual(positions(real), positions(clone(real)));
  // A different config moves the paintings accordingly…
  const a = positions(real);
  const b = positions(other);
  assert.notDeepEqual(a, b);
  const items = layoutPaintings(PAINTINGS, other);
  assert.equal(items[1].z, 300);
  assert.equal(items[3].z - cameraZFor(3, other), 420);
  // …onto the made-up wall: the focus painting's edges run to the made-up vanishing point.
  const [tl, tr] = b[3];
  const yAtVp = tl[1] + ((tr[1] - tl[1]) * (0.55 - tl[0])) / (tr[0] - tl[0]);
  assert.ok(Math.abs(yAtVp - 0.45) < 1e-9);
  // Swapping only the image file (a new background made to the same geometry) changes nothing.
  const swapped = clone(real);
  swapped.image.file = 'nuovo-sfondo.png';
  assert.deepEqual(positions(swapped), a);
});

test('aheadOpacity shows the next visibleAhead paintings and fades the one after', () => {
  const o = scena.orientations.orizzontale;
  const items = layoutPaintings(PAINTINGS, o);
  const cam = cameraZFor(0, o);
  assert.deepEqual(items.slice(0, 6).map((it) => aheadOpacity(it, cam, o)), [1, 1, 1, 1, 0, 0]);
  assert.equal(aheadOpacity(items[4], cam + o.hang.spacingCm / 2, o), 0.5);
});

test('viewBox: contain letterboxes, cover with zoom stays inside the image', () => {
  const o = scena.orientations.orizzontale;
  const c = viewBox(o, 1792, 2000);
  assert.equal(c.left, 0);
  assert.equal(c.width, 1792);
  assert.ok(Math.abs(c.top + c.height / 2 - 1000) < 1e-9); // centred vertically
  assert.ok(Math.abs(c.width / c.height - 5504 / 3072) < 1e-9);
  const v = scena.orientations.verticale;
  const box = viewBox(v, 390, 700);
  assert.ok(box.left <= 0 && box.top <= 0);
  assert.ok(box.left + box.width >= 390 && box.top + box.height >= 700);
});

test('indexFromQuery maps ?n= to the painting with that shown position, else the first', () => {
  const posizioni = [1, 2, 3, 4];
  assert.equal(indexFromQuery('3', posizioni), 2);
  assert.equal(indexFromQuery('4', posizioni), 3);
  for (const bad of [null, '', '5', '0', '-1', '2.5', 'abc', '99']) assert.equal(indexFromQuery(bad, posizioni), 0);
});

test('0.3-T5: the CSS view-box formula matches viewBox() for both orientations at any size', () => {
  const sizes = [
    [1440, 745], [1440, 900], [1024, 1366], [390, 696], [360, 650], [1920, 600], [800, 1400], [2560, 1300], [375, 2000], [500, 500],
  ];
  for (const name of ['orizzontale', 'verticale']) {
    const o = scena.orientations[name];
    const vars = viewCssVars(o, 'v');
    for (const [w, h] of sizes) {
      const js = viewBox(o, w, h);
      const css = viewBoxCssFormula(vars, 'v', w, h);
      for (const k of ['left', 'top', 'width', 'height']) {
        assert.ok(Math.abs(js[k] - css[k]) < 1e-9, `${name} ${w}×${h} ${k}: ${js[k]} vs ${css[k]}`);
      }
    }
  }
});

test('0.3-T5: the CSS formula also matches a made-up view (contain with zoom, off-centre)', () => {
  const o = clone(scena.orientations.orizzontale);
  for (const view of [
    { fit: 'contain', zoom: 1.3, centre: [0.2, 0.7] },
    { fit: 'cover', zoom: 1, centre: [0.9, 0.1] },
    { fit: 'contain', zoom: 1, centre: [0.5, 0.5] },
  ]) {
    o.view = view;
    const vars = viewCssVars(o, 'x');
    for (const [w, h] of [[1440, 745], [390, 700], [3000, 900]]) {
      const js = viewBox(o, w, h);
      const css = viewBoxCssFormula(vars, 'x', w, h);
      for (const k of ['left', 'top', 'width', 'height']) assert.ok(Math.abs(js[k] - css[k]) < 1e-9, `${JSON.stringify(view)} ${w}×${h} ${k}`);
    }
  }
});

test('0.3-T5: reveal timings are validated', () => {
  const bad = clone(scena);
  delete bad.reveal.fallbackMs;
  bad.reveal.fadeMs = -1;
  const errors = validateScena(bad);
  assert.ok(errors.includes('reveal.fallbackMs must be positive'));
  assert.ok(errors.includes('reveal.fadeMs must be a number ≥ 0'));
});

test('0.3-T7: the rest pose projects exactly as the walk camera', () => {
  for (const name of ['orizzontale', 'verticale']) {
    const o = scena.orientations[name];
    const m = wallModel(o);
    const items = layoutPaintings(PAINTINGS, o);
    const cam = cameraZFor(2, o);
    for (const it of items) {
      assert.deepEqual(paintingQuad(m, it, cam, o, restPose(cam)), paintingQuad(m, it, cam, o));
    }
  }
});

test('0.3-T7: zoomPose shows the painting front-on, fitted in its area with the wall margin', () => {
  for (const [name, W, H] of [['orizzontale', 1440, 745], ['verticale', 390, 700], ['orizzontale', 1024, 600]]) {
    const o = scena.orientations[name];
    const m = wallModel(o);
    const box = viewBox(o, W, H);
    const lay = zoomLayout(o, W, H);
    for (const it of layoutPaintings(PAINTINGS, o)) {
      const z = zoomPose(m, it, o, box, lay.painting);
      assert.equal(z.pose.yaw, Math.PI / 2);
      const q = paintingQuad(m, it, cameraZFor(it.index, o), o, z.pose).map(([u, v]) => [box.left + u * box.width, box.top + v * box.height]);
      // Front-on: a rectangle, exactly the planned rect.
      const close = (a, b) => Math.abs(a - b) < 1e-6;
      assert.ok(close(q[0][1], q[1][1]) && close(q[2][1], q[3][1]) && close(q[0][0], q[3][0]) && close(q[1][0], q[2][0]), `${name} ${it.numero}: front-on`);
      assert.ok(close(q[0][0], z.rect.left) && close(q[0][1], z.rect.top));
      assert.ok(close(q[2][0] - q[0][0], z.rect.width) && close(q[2][1] - q[0][1], z.rect.height));
      // Inside the area, with the margin on the tighter side.
      const a = lay.painting;
      const mgn = o.zoom.wallMargin;
      assert.ok(z.rect.left >= a.left - 1e-6 && z.rect.left + z.rect.width <= a.left + a.width + 1e-6);
      assert.ok(z.rect.top >= a.top - 1e-6 && z.rect.top + z.rect.height <= a.top + a.height + 1e-6);
      const fill = Math.max(z.rect.width / a.width, z.rect.height / a.height);
      assert.ok(Math.abs(fill - (1 - 2 * mgn)) < 1e-9, 'as large as fits');
      // The camera stays inside the corridor, in front of the wall.
      assert.ok(z.pose.x > -m.d && z.pose.x < m.d);
    }
  }
});

test('0.3-T7: lerpPose and zoomLayout', () => {
  const a = { x: 0, y: 0, z: 10, yaw: 0 };
  const b = { x: -100, y: 20, z: 300, yaw: Math.PI / 2 };
  assert.deepEqual(lerpPose(a, b, 0), a);
  assert.deepEqual(lerpPose(a, b, 1), b);
  const o = scena.orientations.orizzontale;
  assert.equal(zoomLayout(o, 1440, 745).mode, 'side');
  assert.equal(zoomLayout(o, 390, 700).mode, 'stacked');
  const side = zoomLayout(o, 1440, 745);
  assert.ok(side.painting.left + side.painting.width <= side.panel.left, 'panel to the right of the painting');
  const stacked = zoomLayout(o, 390, 700);
  assert.ok(stacked.painting.top + stacked.painting.height <= stacked.panel.top, 'panel below the painting');
});

test('0.3-T7: the zoom block is validated', () => {
  const bad = clone(scena);
  bad.orientations.orizzontale.zoom.easing = 'bounce';
  bad.orientations.verticale.zoom.layouts.side.panel = [0.9, 0, 0.2, 1];
  const errors = validateScena(bad);
  assert.ok(errors.some((e) => e.includes('zoom.easing')));
  assert.ok(errors.some((e) => e.includes('zoom.layouts.side')));
});

test('0.8-T8: a painting on a canvas has no wooden frame and stands out from the wall (D60)', () => {
  for (const name of ['orizzontale', 'verticale']) {
    const o = scena.orientations[name];
    const model = wallModel(o);
    const base = { larghezza: 50, altezza: 40, forma: 'rettangolare' };
    const [plain, tela] = layoutPaintings([{ ...base, numero: 1 }, { ...base, numero: 2, profondita: 3 }], o);
    assert.deepEqual([plain.frameCm, plain.depthCm], [o.hang.frameCm, 0]);
    assert.deepEqual([tela.frameCm, tela.depthCm], [0, 3]);
    const cam = cameraZFor(1, o);
    const front = paintingQuad(model, tela, cam, o);
    const back = paintingQuad(model, tela, cam, o, restPose(cam), 0);
    // The front is nearer the middle of the corridor than the wall behind it.
    for (let i = 0; i < 4; i++) assert.ok(front[i][0] > back[i][0]);

    const sides = canvasSides(model, tela, restPose(cam));
    const lati = sides.map((s) => s.lato);
    assert.ok(lati.includes('vicino') && !lati.includes('lontano'));
    // The near side joins the front's near edge to the wall.
    const vicino = sides.find((s) => s.lato === 'vicino').quad;
    const near = (a, b) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9);
    near(vicino[0], front[0]);
    near(vicino[3], front[3]);
    near(vicino[1], back[0]);
    near(vicino[2], back[3]);
    assert.deepEqual(canvasSides(model, plain, restPose(cam)), []);
    // From beyond it, the other end shows.
    assert.ok(canvasSides(model, tela, restPose(tela.z + 100)).every((s) => s.lato !== 'vicino'));

    // "Vedi" ends exactly on the front.
    const box = viewBox(o, 1280, 720);
    const area = { left: 40, top: 30, width: 700, height: 600 };
    const z = zoomPose(model, tela, o, box, area);
    const q = paintingQuad(model, tela, cam, o, z.pose).map(([x, y]) => [box.left + x * box.width, box.top + y * box.height]);
    assert.ok(Math.abs(q[0][0] - z.rect.left) < 1e-6 && Math.abs(q[2][0] - z.rect.left - z.rect.width) < 1e-6 && Math.abs(q[0][1] - z.rect.top) < 1e-6);
  }
});

test('0.8-T8: the tela block is validated', () => {
  const bad = clone(scena);
  bad.tela = { profonditaCm: 0, colore: 'white', luce: { vicino: 1, lontano: 1, sopra: 1 } };
  assert.equal(validateScena(bad).filter((e) => e.startsWith('tela.')).length, 3);
});
