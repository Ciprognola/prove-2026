import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  SQUARE_TOLERANCE,
  centreBox,
  fadeAt,
  formatShare,
  matchFormato,
  orientationOf,
  paintingRect,
  paintingShare,
  sizeRange,
  validateCentro,
  validateFormati,
} from './centro.mjs';
import { validateScena } from './corridoio-geometry.mjs';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const scena = read('../data/corridoio-scena.json');
const formati = read('../data/formati-tela.json');
const c = scena.centro;
const clone = (v) => structuredClone(v);
const size = (w, h) => ({ larghezza: w, altezza: h });

test('the formats file and the centre block are valid; errors are named', () => {
  assert.deepEqual(validateFormati(formati), []);
  assert.deepEqual(validateCentro(c), []);
  assert.deepEqual(validateScena(scena), []);
  // Provisional until D9, with the seed list of 0.3-T11.
  assert.equal(formati.provvisorio, true);
  assert.equal(formati.predefinito, 'medio');
  assert.deepEqual(
    formati.formati.map((f) => `${f.id} ${f.larghezzaCm}×${f.altezzaCm} ${f.forma}`),
    ['piccolo 30×40 rettangolare', 'medio 50×70 rettangolare', 'grande 80×100 rettangolare', 'orizzontale 100×70 rettangolare', 'verticale 70×100 rettangolare', 'tondo 50×50 tondo'],
  );

  const bad = clone(formati);
  bad.predefinito = 'enorme';
  assert.ok(validateFormati(bad).some((e) => e.includes('predefinito')));
  const twice = clone(formati);
  twice.formati[1].id = 'piccolo';
  assert.ok(validateFormati(twice).some((e) => e.includes('used twice')));
  const oval = clone(formati);
  oval.formati[5].altezzaCm = 60;
  assert.ok(validateFormati(oval).some((e) => e.includes('tondo')));
  const shape = clone(formati);
  shape.formati[0].forma = 'ovale';
  assert.ok(validateFormati(shape).some((e) => e.includes('forma')));
  assert.ok(validateFormati({ ...formati, formati: [] }).length > 0);

  const s = clone(scena);
  s.centro.scala.minShare = 1.2;
  assert.ok(validateScena(s).some((e) => e.startsWith('centro.scala')));
  s.centro = undefined;
  assert.ok(validateScena(s).includes('centro missing'));
  assert.ok(validateCentro({ ...c, fadeInAt: 1.5 }).some((e) => e.includes('fadeInAt')));
  assert.ok(validateCentro({ ...c, box: { ...c.box, verticale: [0.5, 0, 0.4, 1] } }).some((e) => e.includes('box.verticale')));
  assert.ok(validateCentro({ ...c, scala: { ...c.scala, curve: 'cubic' } }).some((e) => e.includes('curve')));
});

test('orientation: square within the tolerance', () => {
  assert.equal(orientationOf(100, 70), 'orizzontale');
  assert.equal(orientationOf(70, 100), 'verticale');
  assert.equal(orientationOf(50, 50), 'quadrato');
  assert.equal(orientationOf(50, 50 * (1 - SQUARE_TOLERANCE)), 'quadrato');
  assert.equal(orientationOf(50, 47), 'orizzontale');
});

test('matching: same shape, then orientation, then the nearest size; no size → default', () => {
  const m = (dimensioni_cm, forma) => matchFormato({ dimensioni_cm, forma }, formati).id;
  // The 8 placeholder paintings.
  assert.equal(m(size(70, 50), 'rettangolare'), 'orizzontale');
  assert.equal(m(size(40, 60), 'rettangolare'), 'medio');
  assert.equal(m(size(100, 70), 'rettangolare'), 'orizzontale');
  assert.equal(m(size(40, 40), 'tondo'), 'tondo');
  assert.equal(m(size(30, 30), 'rettangolare'), 'piccolo');
  assert.equal(m(size(50, 100), 'rettangolare'), 'verticale');
  assert.equal(m(size(120, 80), 'rettangolare'), 'orizzontale');
  assert.equal(m(undefined, 'rettangolare'), 'medio');
  // Shape first: a tondo never matches a rectangle, a rectangle never a tondo.
  assert.equal(m(size(120, 120), 'tondo'), 'tondo');
  assert.equal(m(size(50, 50), 'rettangolare'), 'medio');
  // A tie goes to the first in the list.
  assert.equal(matchFormato({ dimensioni_cm: size(40, 40), forma: 'tondo' }, { ...formati, formati: [...formati.formati, { id: 't30', nome: 'T', larghezzaCm: 30, altezzaCm: 30, forma: 'tondo' }] }).id, 'tondo');
  // Orientation before size: a large portrait never matches the landscape format.
  assert.equal(m(size(95, 105), 'rettangolare'), 'grande');
  assert.equal(m(size(90, 130), 'rettangolare'), 'grande');
  assert.equal(m(size(160, 60), 'rettangolare'), 'orizzontale');
  // No format of the painting's shape: the default.
  const noTondo = { ...formati, formati: formati.formati.filter((f) => f.forma !== 'tondo') };
  assert.equal(matchFormato({ dimensioni_cm: size(40, 40), forma: 'tondo' }, noTondo).id, 'medio');
  // The default shape is rettangolare.
  assert.equal(matchFormato({ dimensioni_cm: size(32, 41) }, formati).id, 'piccolo');
  // No size: the default when it has the painting's shape, else the first of that shape (0.3-T12c).
  assert.equal(m(undefined, 'tondo'), 'tondo');
  assert.equal(m({ larghezza: 0, altezza: 0 }, 'tondo'), 'tondo');
  const twoTondi = { ...formati, formati: [...formati.formati, { id: 't30', nome: 'T', larghezzaCm: 30, altezzaCm: 30, forma: 'tondo' }] };
  assert.equal(matchFormato({ forma: 'tondo' }, twoTondi).id, 'tondo');
  assert.equal(matchFormato({ forma: 'tondo' }, { ...twoTondi, predefinito: 't30' }).id, 't30');
  assert.equal(matchFormato({ forma: 'rettangolare' }, { ...formati, predefinito: 'tondo' }).id, 'piccolo');
  assert.equal(matchFormato({ forma: 'tondo' }, noTondo).id, 'medio');
});

test('editing the formats file changes the result with no code change', () => {
  const edited = clone(formati);
  // Resized: medio becomes 40×60, the exact size of placeholder 02.
  edited.formati.find((f) => f.id === 'medio').larghezzaCm = 40;
  edited.formati.find((f) => f.id === 'medio').altezzaCm = 60;
  // Added: a large landscape canvas, and a small tondo.
  edited.formati.push({ id: 'panorama', nome: 'Panorama', larghezzaCm: 120, altezzaCm: 80, forma: 'rettangolare' });
  edited.formati.push({ id: 'tondino', nome: 'Tondino', larghezzaCm: 30, altezzaCm: 30, forma: 'tondo' });
  // Removed: verticale.
  edited.formati = edited.formati.filter((f) => f.id !== 'verticale');
  // A new default.
  edited.predefinito = 'grande';
  assert.deepEqual(validateFormati(edited), []);
  const m = (dimensioni_cm, forma = 'rettangolare') => matchFormato({ dimensioni_cm, forma }, edited).id;
  assert.equal(m(size(120, 80)), 'panorama');
  assert.equal(m(size(35, 35), 'tondo'), 'tondino');
  assert.equal(m(size(50, 100)), 'grande');
  assert.equal(m(undefined), 'grande');
  // The scale follows the list: the longest long side is now 120 cm.
  const share = (id, list) => formatShare(list.formati.find((f) => f.id === id), list.formati, c.scala);
  assert.equal(share('panorama', edited), c.scala.maxShare);
  assert.ok(share('grande', edited) < c.scala.maxShare);
  assert.equal(share('grande', formati), c.scala.maxShare);
  assert.equal(share('tondino', edited), c.scala.minShare);
});

test('centre size: monotonic and compressed, between minShare and maxShare', () => {
  const list = formati.formati;
  const share = (id) => formatShare(list.find((f) => f.id === id), list, c.scala);
  assert.equal(share('piccolo'), c.scala.minShare);
  for (const id of ['grande', 'orizzontale', 'verticale']) assert.equal(share(id), c.scala.maxShare);
  assert.ok(share('piccolo') < share('tondo') && share('tondo') < share('medio') && share('medio') < share('grande'));
  // Monotonic over a sweep of long sides, and compressed: sqrt gives more
  // than the linear mapping in between.
  let last = -Infinity;
  for (let L = 40; L <= 100; L += 2.5) {
    const f = { larghezzaCm: L, altezzaCm: L * 0.7, forma: 'rettangolare' };
    const s = formatShare(f, list, c.scala);
    assert.ok(s >= last, `share falls at ${L} cm`);
    last = s;
    const linear = formatShare(f, list, { ...c.scala, curve: 'linear' });
    if (L > 40 && L < 100) assert.ok(s > linear);
  }
  // The largest is at most 1/minShare times the smallest on screen.
  assert.ok(share('grande') / share('piccolo') <= 1 / c.scala.minShare + 1e-9);
  // One format alone: maxShare.
  assert.equal(formatShare(list[0], [list[0]], c.scala), c.scala.maxShare);
});

test('centre box: clear of "Indietro" and the controls, inside the configured area', () => {
  const scene = { width: 390, height: 844 };
  const box = centreBox(scene, c.box.verticale, { top: 60, bottom: 650 }, c.clearancePx);
  assert.equal(box.top, 60 + c.clearancePx);
  assert.equal(box.top + box.height, 650 - c.clearancePx);
  assert.ok(Math.abs(box.left - c.box.verticale[0] * 390) < 1e-9);
  assert.ok(Math.abs(box.left + box.width - c.box.verticale[2] * 390) < 1e-9);
  // The area wins where it is tighter.
  const roomy = centreBox(scene, [0.1, 0.2, 0.9, 0.7], { top: 0, bottom: 844 }, 16);
  assert.ok(Math.abs(roomy.top - 0.2 * 844) < 1e-9 && Math.abs(roomy.height - 0.5 * 844) < 1e-9);
  // No room: an empty box, never a negative one.
  assert.equal(centreBox(scene, c.box.verticale, { top: 500, bottom: 480 }, 16).height, 0);
});

test('painting rectangle: own proportions, tondo a circle, centred, scaled by share', () => {
  const box = { left: 100, top: 50, width: 400, height: 300 };
  const wide = paintingRect(box, 1.5, 'rettangolare', 1);
  assert.deepEqual(wide, { left: 100, top: 67, width: 400, height: 267 });
  const tall = paintingRect(box, 0.5, 'rettangolare', 1);
  assert.deepEqual(tall, { left: 225, top: 50, width: 150, height: 300 });
  const tondo = paintingRect(box, 1.02, 'tondo', 0.5);
  assert.equal(tondo.width, tondo.height);
  assert.equal(tondo.width, 150);
  const half = paintingRect(box, 1.5, 'rettangolare', 0.5);
  assert.equal(half.width, 200);
  assert.equal(half.left + half.width / 2, box.left + box.width / 2);
  assert.ok(Math.abs(half.top + half.height / 2 - (box.top + box.height / 2)) <= 0.5);
  // Every rectangle stays inside the box.
  for (const aspect of [0.3, 0.7, 1, 1.4, 3]) {
    for (const share of [c.scala.minShare, 0.8, c.scala.maxShare]) {
      const r = paintingRect(box, aspect, 'rettangolare', share);
      assert.ok(r.left >= box.left && r.top >= box.top && r.left + r.width <= box.left + box.width + 0.5 && r.top + r.height <= box.top + box.height + 0.5);
    }
  }
});

test('fades: linear from t0 over ms; zero length at its end at once', () => {
  const f = { from: 1, to: 0, t0: 1000, ms: 300 };
  assert.equal(fadeAt(f, 900), 1);
  assert.equal(fadeAt(f, 1150), 0.5);
  assert.equal(fadeAt(f, 2000), 0);
  assert.equal(fadeAt({ from: 0, to: 1, t0: 0, ms: 0 }, 0), 1);
  // The walk's fade-in starts at fadeInAt of the walk; the fade-out is
  // over well before then at every orientation, reduced motion included.
  for (const name of ['orizzontale', 'verticale']) {
    const walk = scena.orientations[name].walk;
    assert.ok(c.fadeOutMs < c.fadeInAt * walk.durationMs);
    assert.ok(c.reducedMotionFadeMs <= c.fadeInAt * walk.reducedMotionMs);
  }
  assert.ok(c.fadeOutMs < c.fadeInAt * scena.saltaA.twoStepWalkMs);
});

test('centre size from the real sizes (D74): range, ends, monotonic, fallback', () => {
  const sized = [size(24, 30), size(50, 70), size(100, 80), size(40, 40)].map((d) => ({ dimensioni_cm: d }));
  const range = sizeRange(sized, formati);
  assert.deepEqual(range, { lo: 30, hi: 100 });
  // A painting without a size does not move the range.
  assert.deepEqual(sizeRange([...sized, {}], formati), range);
  const share = (p) => paintingShare(p, range, formati, c.scala);
  assert.equal(share(sized[0]), c.scala.minShare);
  assert.equal(share(sized[2]), c.scala.maxShare);
  let last = -Infinity;
  for (let L = 20; L <= 120; L += 5) {
    const s = share({ dimensioni_cm: size(L, L * 0.7) });
    assert.ok(s >= last, `share falls at ${L} cm`);
    assert.ok(s >= c.scala.minShare && s <= c.scala.maxShare);
    last = s;
  }
  // No size: exactly today's result through the nearest format.
  for (const p of [{}, { forma: 'tondo' }]) {
    assert.equal(share(p), formatShare(matchFormato(p, formati), formati.formati, c.scala));
  }
});

test('sizeRange falls back to the format list with fewer than two distinct sizes', () => {
  const own = formati.formati.map((f) => Math.max(f.larghezzaCm, f.altezzaCm));
  const fallback = { lo: Math.min(...own), hi: Math.max(...own) };
  assert.deepEqual(sizeRange([], formati), fallback);
  assert.deepEqual(sizeRange([{}], formati), fallback);
  assert.deepEqual(sizeRange([{ dimensioni_cm: size(50, 70) }, { dimensioni_cm: size(70, 40) }], formati), fallback);
  // With the fallback range, a painting equal to a format shares like that format.
  const f = formati.formati[0];
  const p = { dimensioni_cm: size(f.larghezzaCm, f.altezzaCm), forma: f.forma };
  assert.equal(paintingShare(p, fallback, formati, c.scala), formatShare(f, formati.formati, c.scala));
});
