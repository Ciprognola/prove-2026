import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import {
  cameraCss,
  clampPan,
  coverBand,
  eyeMap,
  postoEtichette,
  fitSize,
  frontalForbiddenBands,
  maxScale,
  mostraAiuto,
  AIUTO_ATTESA_MS,
  zoomOfferto,
  nextIndex,
  sizeCm,
  stripShift,
  validateMuroScena,
  visibleOnWall,
  wallPositions,
  wallScale,
  zoomAround,
  zoomCamera,
  cameraTra,
  vistaCamera,
} from './muro-bianco.mjs';

const build = new Date('2026-10-14T12:00:00Z');

test('visibleOnWall: a sold painting goes 30 days after venduto_il (D8); the rest stays', () => {
  assert.equal(visibleOnWall({ stato: 'disponibile' }, build), true);
  assert.equal(visibleOnWall({ stato: 'riservato' }, build), true);
  assert.equal(visibleOnWall({ stato: 'venduto' }, build), true); // no date: shown
  assert.equal(visibleOnWall({ stato: 'venduto', venduto_il: new Date('2026-10-01') }, build), true);
  assert.equal(visibleOnWall({ stato: 'venduto', venduto_il: new Date('2026-09-14T12:00:00Z') }, build), true); // exactly 30 days
  assert.equal(visibleOnWall({ stato: 'venduto', venduto_il: new Date('2026-09-13') }, build), false);
  assert.equal(visibleOnWall({ stato: 'disponibile', venduto_il: new Date('2020-01-01') }, build), true);
});

test('sizeCm: its own size, or 60 cm on the long side in its own proportions', () => {
  assert.deepEqual(sizeCm({ larghezza: 24, altezza: 30 }, 0.8), { w: 24, h: 30 }); // D105: the photo's shape, the stated long side
  assert.deepEqual(sizeCm({ larghezza: 24, altezza: 30 }, 1), { w: 30, h: 30 });
  assert.deepEqual(sizeCm({ larghezza: 50 }, 1, 'tondo'), { w: 50, h: 50 });
  assert.deepEqual(sizeCm(undefined, 2), { w: 60, h: 30 });
  assert.deepEqual(sizeCm(undefined, 0.5), { w: 30, h: 60 });
});

const fitted = { w: 400, h: 300 };
const viewport = { w: 800, h: 600 };

test('clampPan: at scale 1 the painting stays centred', () => {
  assert.deepEqual(clampPan({ x: 90, y: -50 }, 1, fitted, viewport), { x: 0, y: 0 });
});

test('clampPan: an axis that fills the viewport pans only up to the edge', () => {
  // 400 × 4 = 1600 wide in an 800 viewport → ±400; 300 × 4 = 1200 high in 600 → ±300.
  assert.deepEqual(clampPan({ x: 999, y: -999 }, 4, fitted, viewport), { x: 400, y: -300 });
  assert.deepEqual(clampPan({ x: 120, y: 80 }, 4, fitted, viewport), { x: 120, y: 80 });
});

test('clampPan: an axis the painting does not fill stays centred while the other pans', () => {
  // 2.5 × → 1000 wide (fills 800 → ±100), 750 high (fills 600 → ±75): both pan.
  assert.deepEqual(clampPan({ x: 500, y: 500 }, 2.5, fitted, viewport), { x: 100, y: 75 });
  // A wide viewport: 400 × 1.5 = 600 < 1000 → x stays 0.
  assert.deepEqual(clampPan({ x: 50, y: 20 }, 1.5, fitted, { w: 1000, h: 200 }), { x: 0, y: 20 });
});

test('maxScale (D150): one photo pixel per device pixel, capped at 8, no floor', () => {
  assert.equal(maxScale(2048, 400, 1), 5.12);
  assert.equal(maxScale(2048, 400, 2), 2.56);
  assert.ok(maxScale(960, 330, 3) < 1.5); // too small for this screen
  // D151: a 3× screen counts as 2×
  assert.equal(maxScale(2048, 400, 3), maxScale(2048, 400, 2));
  assert.equal(maxScale(2048, 400, 3), 2.56);
  assert.equal(maxScale(2048, 400, 1), 5.12);
  assert.ok(Math.abs(maxScale(960, 330, 3) - 1.45) < 0.01);
  assert.equal(maxScale(2048, 400, 3, 3), 2048 / 1200); // the cap is a parameter
  assert.equal(maxScale(6000, 1000, 1), 6);
  assert.equal(maxScale(6000, 500, 1), 8); // capped
  assert.equal(maxScale(1500, 1000, 1), 1.5); // no 2× floor
  assert.ok(maxScale(800, 1000, 1) < 1); // never past the photo's own pixels
  assert.equal(maxScale(0, 800, 1), 1);
  assert.equal(maxScale(4000, 800, 0), 5); // bad ratio counts as 1
});

test('zoomOfferto: from the threshold up; the threshold is validated', () => {
  assert.equal(zoomOfferto(1.5, 1.5), true);
  assert.equal(zoomOfferto(1.49, 1.5), false);
  assert.equal(zoomOfferto(5.12), true);
  assert.equal(scena.zoom.minimoOfferto, 1.5);
  const broken = structuredClone(scena);
  broken.zoom.minimoOfferto = 0.5;
  assert.ok(validateMuroScena(broken).some((e) => e.startsWith('zoom.minimoOfferto')));
  delete broken.zoom.minimoOfferto;
  assert.ok(validateMuroScena(broken).some((e) => e.startsWith('zoom.minimoOfferto')));
  assert.equal(scena.zoom.dprMassimo, 2);
  for (const bad of [0.5, undefined, 'x']) {
    const b = structuredClone(scena);
    b.zoom.dprMassimo = bad;
    assert.ok(validateMuroScena(b).some((e) => e.startsWith('zoom.dprMassimo')));
  }
});

test('mostraAiuto (D108, D139): once, after 7 s at rest, never after a painting was opened, only with the tab in view', () => {
  const base = { visto: false, giaZoomato: false, fermoMs: AIUTO_ATTESA_MS, visibile: true };
  assert.equal(mostraAiuto(base), true);
  assert.equal(mostraAiuto({ ...base, fermoMs: AIUTO_ATTESA_MS - 1 }), false);
  assert.equal(mostraAiuto({ ...base, visto: true }), false);
  assert.equal(mostraAiuto({ ...base, giaZoomato: true }), false);
  assert.equal(mostraAiuto({ ...base, visibile: false }), false);
  assert.equal(AIUTO_ATTESA_MS, 7000);
});

test('in-vendita build: every painting has a zoom srcset and a source (hq or originale)', { skip: !existsSync(new URL('../../dist/in-vendita/index.html', import.meta.url)) }, () => {
  const html = readFileSync(new URL('../../dist/in-vendita/index.html', import.meta.url), 'utf8');
  const items = [...html.matchAll(/<article[^>]*data-item[^>]*>/g)].map((m) => m[0]);
  assert.ok(items.length > 0);
  for (const tag of items) {
    assert.match(tag, /data-zoom-srcset="[^"]+"/);
    assert.match(tag, /data-zoom-fonte="(hq|originale)"/);
    assert.match(tag, /data-zoom-width="\d+"/);
  }
});

test('zoomAround keeps the content point under the pointer fixed', () => {
  const state = { scale: 1, x: 0, y: 0 };
  const point = { x: 100, y: -50 };
  const next = zoomAround(state, point, 3);
  assert.equal(next.scale, 3);
  // Content coordinate (point − t) / s is the same before and after.
  assert.deepEqual([(point.x - next.x) / 3, (point.y - next.y) / 3], [(point.x - state.x) / 1, (point.y - state.y) / 1]);
  assert.deepEqual(next, { scale: 3, x: -200, y: 100 });
});

test('zoomAround at the centre only scales; with an existing pan it keeps that pan\'s point', () => {
  assert.deepEqual(zoomAround({ scale: 2, x: 40, y: 0 }, { x: 0, y: 0 }, 4), { scale: 4, x: 80, y: 0 });
  const s = { scale: 2, x: -60, y: 30 };
  const p = { x: 200, y: 100 };
  const n = zoomAround(s, p, 5);
  assert.ok(Math.abs((p.x - n.x) / 5 - (p.x - s.x) / 2) < 1e-9);
  assert.ok(Math.abs((p.y - n.y) / 5 - (p.y - s.y) / 2) < 1e-9);
});

test('nextIndex stays inside the wall: nothing left of painting 1 (D80)', () => {
  assert.equal(nextIndex(0, -1, 8), 0);
  assert.equal(nextIndex(0, 1, 8), 1);
  assert.equal(nextIndex(7, 1, 8), 7);
  assert.equal(nextIndex(3, -1, 8), 2);
  assert.equal(nextIndex(2, 1, 0), 0);
});

// ---------------------------------------------------------------------------
// 0.4-T6: the walking wall
// ---------------------------------------------------------------------------

const scena = JSON.parse(readFileSync(new URL('../data/muro-bianco-scena.json', import.meta.url), 'utf8'));

test('the shipped config is valid, and a broken one is reported', () => {
  assert.deepEqual(validateMuroScena(scena), []);
  const broken = structuredClone(scena);
  broken.walk.easing = 'bounce';
  broken.orientations.verticale.band = { beamBottom: 0.9, skirtingTop: 0.1 };
  delete broken.passaggio.count;
  broken.animali.weights.gechi = -1;
  const errors = validateMuroScena(broken);
  assert.ok(errors.some((e) => e.startsWith('walk.easing')));
  assert.ok(errors.some((e) => e.startsWith('orientations.verticale.band')));
  assert.ok(errors.some((e) => e.startsWith('passaggio.count')));
  assert.ok(errors.some((e) => e.startsWith('animali.weights.gechi')));
  assert.ok(validateMuroScena(null).length > 0);
});

test('wallScale: the largest painting fills fill.h of the height or fill.w of the width', () => {
  const fill = { h: 0.52, w: 0.72 };
  // Height binds: 0.52 × 900 / 70 = 6.686; width would allow 0.72 × 1440 / 100 = 10.37.
  assert.ok(Math.abs(wallScale({ W: 1440, H: 900 }, { w: 100, h: 70 }, fill) - (0.52 * 900) / 70) < 1e-9);
  // Width binds on a phone: 0.72 × 390 / 100 = 2.808 < 0.52 × 844 / 70.
  assert.ok(Math.abs(wallScale({ W: 390, H: 844 }, { w: 100, h: 70 }, fill) - (0.72 * 390) / 100) < 1e-9);
  assert.equal(wallScale({ W: 390, H: 844 }, { w: 0, h: 0 }, fill), 1);
});

const sizes = [
  { wCm: 24, hCm: 30, labelPx: 240 },
  { wCm: 100, hCm: 70, labelPx: 240 },
  { wCm: 50, hCm: 50, labelPx: 300 },
  { wCm: 30, hCm: 90, labelPx: 240 },
  { wCm: 60, hCm: 40, labelPx: 240 },
];

test('wallPositions: painting 1 at 0, increasing', () => {
  const xs = wallPositions(sizes, { W: 1440, H: 900 }, 6.686, 32);
  assert.equal(xs[0], 0);
  assert.equal(xs.length, sizes.length);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] > xs[i - 1]);
  assert.deepEqual(wallPositions([], { W: 1, H: 1 }, 1, 0), []);
  assert.deepEqual(wallPositions([sizes[0]], { W: 1, H: 1 }, 1, 0), [0]);
});

test('wallPositions: resting on any painting, both neighbours lie wholly outside the screen', () => {
  for (const view of [{ W: 1440, H: 900 }, { W: 390, H: 844 }, { W: 360, H: 640 }, { W: 3440, H: 1440 }]) {
    const maxCm = { w: Math.max(...sizes.map((s) => s.wCm)), h: Math.max(...sizes.map((s) => s.hCm)) };
    const k = wallScale(view, maxCm, { h: 0.52, w: 0.72 });
    // The label block is as wide as measured; the painting's box is its width.
    const items = sizes.map((s) => ({ wCm: s.wCm, labelPx: Math.max(s.labelPx, s.wCm * k) }));
    const xs = wallPositions(items, view, k, 32);
    for (let at = 0; at < items.length; at++) {
      for (let j = 0; j < items.length; j++) {
        if (j === at) continue;
        const centre = view.W / 2 + (xs[j] - xs[at]) * k;
        const half = Math.max(items[j].wCm * k, items[j].labelPx) / 2;
        const outside = centre + half <= 0 || centre - half >= view.W;
        assert.ok(outside, `view ${view.W}×${view.H}: painting ${j} (rest ${at}) spans ${centre - half}…${centre + half}`);
      }
    }
  }
});

test('coverBand: the beam and skirting rows follow object-fit: cover', () => {
  const o = scena.orientations.orizzontale;
  // 16:9 image in a 16:9 scene: fractions of the height, straight.
  const same = coverBand(o, { W: 1600, H: 900 });
  assert.ok(Math.abs(same.beamBottomY - 0.0703 * 900) < 1.5);
  assert.ok(Math.abs(same.skirtingTopY - 0.9222 * 900) < 1.5);
  // A tall scene crops the sides, never the height: still the same rows.
  const tall = coverBand(o, { W: 500, H: 900 });
  assert.ok(Math.abs(tall.beamBottomY - 0.0703 * 900) < 1.5);
  // A very wide scene crops the top and bottom: the beam moves up and may leave the picture.
  const wide = coverBand(o, { W: 2400, H: 900 });
  assert.ok(wide.beamBottomY < 0.0703 * 900);
  // No image: T3's CSS wall.
  assert.deepEqual(coverBand(null, { W: 100, H: 200 }), { beamBottomY: 0, skirtingTopY: 176, place: null });
});

test('eyeMap: the eye line is at eyeHeightCm, heights grow upwards, hOf inverts yOf', () => {
  const { eyeY, yOf, hOf } = eyeMap(0.42, { W: 1440, H: 900 }, 6, 155);
  assert.equal(eyeY, 378);
  assert.equal(yOf(155), 378);
  assert.equal(yOf(165), 378 - 60);
  assert.equal(yOf(145), 378 + 60);
  for (const h of [90, 155, 201.5]) assert.ok(Math.abs(hOf(yOf(h)) - h) < 1e-9);
});

test('postoEtichette: the labels end above the controls, moving the eye line first', () => {
  const quadri = [{ hCm: 80, sottoPx: 120 }, { hCm: 30, sottoPx: 160 }];
  const fine = ({ eyeY, k }, q) => eyeY + (q.hCm * k) / 2 + q.sottoPx;
  // Room enough: nothing changes.
  assert.deepEqual(postoEtichette(quadri, { eyeY: 250, k: 3, alto: 100, basso: 500 }), { eyeY: 250, k: 3 });
  // A little short: the eye line goes up, the scale stays.
  assert.deepEqual(postoEtichette(quadri, { eyeY: 250, k: 3, alto: 100, basso: 480 }), { eyeY: 240, k: 3 });
  // Shorter still: the scale shrinks until everything is between the two edges.
  const stretto = postoEtichette(quadri, { eyeY: 250, k: 3, alto: 100, basso: 400 });
  assert.ok(stretto.k < 3 && stretto.k > 1.5);
  for (const q of quadri) assert.ok(fine(stretto, q) <= 400 + 1e-9);
  assert.ok(stretto.eyeY - (80 * stretto.k) / 2 >= 100 - 1e-9);
  // Never under half of the scale; no paintings, no change.
  assert.equal(postoEtichette(quadri, { eyeY: 250, k: 3, alto: 100, basso: 200 }).k, 1.5);
  assert.deepEqual(postoEtichette([], { eyeY: 250, k: 3, alto: 100, basso: 200 }), { eyeY: 250, k: 3 });
});

test('stripShift: opposite to the camera, on and on, one pair of copies at a time', () => {
  assert.equal(stripShift(100, 6, 1500), -600);
  assert.equal(stripShift(-100, 6, 1500), 600);
  assert.equal(stripShift(0, 6, 1500), 0);
  for (const cam of [-1234, 400, 1000, 7777]) {
    const shift = stripShift(cam, 6, 1500);
    assert.ok(Math.abs(shift) <= 1500);
    // The same place of the wall, a whole number of pairs away: the picture never jumps.
    const coppie = (shift + cam * 6) / 3000;
    assert.ok(Math.abs(coppie - Math.round(coppie)) < 1e-9);
  }
});

test('wallPositions: never nearer than passoPx, wide paintings still further', () => {
  const xs = wallPositions(sizes, { W: 400, H: 800 }, 2, 32, 480);
  for (let i = 1; i < xs.length; i++) assert.ok((xs[i] - xs[i - 1]) * 2 >= 480 - 1e-9);
  assert.ok((xs[1] - xs[0]) * 2 === 480);
});

test('zoomCamera: identity at p = 0, the painting on the target at p = 1, scale geometric', () => {
  const rest = { cx: 720, cy: 378 };
  const target = { cx: 720, cy: 450, s0: 4 };
  const start = zoomCamera(0, rest, target);
  assert.deepEqual(start, { cx: 720, cy: 378, s: 1 });
  // Identity: translate(c) scale(1) translate(−p) with c = p.
  assert.equal(cameraCss(start, rest.cx, rest.cy), 'translate(720.00px, 378.00px) scale(1.00000) translate(-720.00px, -378.00px)');
  assert.deepEqual(zoomCamera(1, rest, target), { cx: 720, cy: 450, s: 4 });
  const half = zoomCamera(0.5, rest, target);
  assert.equal(half.s, 2); // the geometric middle, not 2.5
  assert.equal(half.cy, 414);
  // Back out from a zoomed state is the same function with p running down.
  const from = { cx: 700, cy: 460, s0: 9 };
  assert.deepEqual(zoomCamera(0, rest, from), { cx: 720, cy: 378, s: 1 });
  assert.equal(zoomCamera(1, rest, from).s, 9);
});

test('cameraTra: from any camera to any other, both ends exact, the scale geometric', () => {
  const da = { cx: 100, cy: 200, s: 2 };
  const a = { cx: 300, cy: 100, s: 8 };
  assert.deepEqual(cameraTra(da, a, 0), da);
  assert.deepEqual(cameraTra(da, a, 1), a);
  assert.deepEqual(cameraTra(da, a, 0.5), { cx: 200, cy: 150, s: 4 });
});

test('vistaCamera (D108): the painting and its price card fit the area, centred in it', () => {
  const area = { left: 40, top: 30, width: 600, height: 500 };
  const c = vistaCamera({ w: 200, h: 300 }, { x: 20, y: 10 }, area);
  assert.equal(c.cx, 340);
  assert.equal(c.cy, 280);
  assert.equal(c.s, 480 / 300);
  assert.ok((200 / 2) * c.s + 20 <= area.width / 2);
  // No card: the painting alone decides.
  assert.equal(vistaCamera({ w: 300, h: 100 }, { x: 0, y: 0 }, area).s, 2);
});

test('validateMuroScena (0.6-T8): the "Vedi" layouts and the "Salta a…" block are checked', () => {
  const scena = JSON.parse(readFileSync(new URL('../data/muro-bianco-scena.json', import.meta.url), 'utf8'));
  assert.deepEqual(validateMuroScena(scena), []);
  const rotta = structuredClone(scena);
  rotta.vista.layouts.side.panel = [0.9, 0.1, 0.2, 0.9];
  delete rotta.saltaA;
  const errori = validateMuroScena(rotta).join('\n');
  assert.match(errori, /vista\.layouts\.side\.panel/);
  assert.match(errori, /saltaA missing/);
});

test('fitSize: as wide as fitMargin.w, or as high as fitMargin.h', () => {
  const margin = { w: 0.96, h: 0.92 };
  const wide = fitSize(2, { W: 1000, H: 800 }, margin);
  assert.deepEqual(wide, { w: 960, h: 480 });
  const tall = fitSize(0.5, { W: 1000, H: 800 }, margin);
  assert.ok(Math.abs(tall.h - 736) < 1e-9 && Math.abs(tall.w - 368) < 1e-9);
  assert.deepEqual(fitSize(0, { W: 100, H: 100 }, { w: 1, h: 1 }), { w: 100, h: 100 });
});

test('frontalForbiddenBands: heights whose strip meets a control anywhere along the wall', () => {
  const k = 6;
  const { yOf, hOf } = eyeMap(0.42, { W: 1440, H: 900 }, k, 155);
  const R = 10;
  const margin = 12;
  // An arrow (48 px) centred on the eye line, left and right: one band.
  const arrow = { left: 0, right: 48, top: 378 - 24, bottom: 378 + 24 };
  const arrow2 = { ...arrow, left: 1392, right: 1440 };
  const bands = frontalForbiddenBands([arrow, arrow2], yOf, hOf, R, k, null, margin);
  assert.equal(bands.length, 1);
  const reach = R * k + margin;
  assert.ok(Math.abs(bands[0][1] - hOf(378 - 24 - reach)) < 1e-9);
  assert.ok(Math.abs(bands[0][0] - hOf(378 + 24 + reach)) < 1e-9);
  // Every height inside is truly forbidden, every height outside is truly free.
  const hits = (h) => yOf(h) + R * k + margin > arrow.top && yOf(h) - R * k - margin < arrow.bottom;
  for (let h = 60; h <= 260; h += 0.5) {
    const inside = bands.some(([a, b]) => h >= a && h <= b);
    if (Math.abs(h - bands[0][0]) > 0.01 && Math.abs(h - bands[0][1]) > 0.01) assert.equal(inside, hits(h), `h = ${h}`);
  }
  // Two far-apart controls stay two bands; overlapping ones merge; null rects are skipped.
  const title = { left: 0, right: 200, top: 20, bottom: 50 };
  const two = frontalForbiddenBands([title, arrow, null], yOf, hOf, R, k, null, margin);
  assert.equal(two.length, 2);
  assert.ok(two[0][0] < two[0][1] && two[0][1] < two[1][0]);
  const merged = frontalForbiddenBands([arrow, { ...arrow, top: 300, bottom: 420 }], yOf, hOf, R, k, null, margin);
  assert.equal(merged.length, 1);
  // Clipped to the gecko band; a control outside it vanishes.
  const clipped = frontalForbiddenBands([title, arrow], yOf, hOf, R, k, [110, 195], margin);
  assert.ok(clipped.every(([a, b]) => a >= 110 && b <= 195));
  assert.equal(clipped.length, 1);
});
