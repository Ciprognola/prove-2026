import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aspettoQuadro, leggiInquadratura, ritaglio } from './ritaglio.mjs';

const cm = (larghezza, altezza) => ({ dimensioni_cm: { larghezza, altezza } });

test('the painting has the proportions of its size, a tondo is a circle', () => {
  assert.equal(aspettoQuadro({ forma: 'tondo', ...cm(30, 40) }, 2160, 3840), 1);
  assert.equal(aspettoQuadro(cm(40, 20), 2160, 3840), 2);
  assert.equal(aspettoQuadro({}, 200, 400), 0.5);
});

test('a photo that matches the size stays whole; any other is fitted, in the middle by default', () => {
  assert.equal(ritaglio(cm(50, 70), 1000, 1400), null);
  assert.equal(ritaglio(cm(50, 70), 1000, 1420), null, 'within the tolerance');
  assert.equal(ritaglio({}, 1000, 1400), null, 'no size: the photo as it is');
  assert.deepEqual(ritaglio(cm(30, 30), 2160, 3840), { left: 0, top: 840, width: 2160, height: 2160 });
  assert.deepEqual(ritaglio({ forma: 'tondo' }, 2160, 3840), { left: 0, top: 840, width: 2160, height: 2160 });
});

test('her framing moves and enlarges the part shown, and never leaves the photo', () => {
  assert.deepEqual(ritaglio({ forma: 'tondo', inquadratura: { cx: 0.5, cy: 0, scala: 1 } }, 2160, 3840), { left: 0, top: 0, width: 2160, height: 2160 });
  assert.deepEqual(ritaglio({ inquadratura: { cx: 1, cy: 1, scala: 2 } }, 1000, 800), { left: 500, top: 400, width: 500, height: 400 });
  for (const inquadratura of [{ cx: 0, cy: 1, scala: 1.37 }, { cx: 0.33, cy: 0.71, scala: 3.99 }, { cx: 0.5, cy: 0.5, scala: 0.2 }]) {
    for (const quadro of [cm(33.3, 70.1), cm(100, 7), { forma: 'tondo' }]) {
      const r = ritaglio({ ...quadro, inquadratura }, 1237, 811);
      assert.ok(r.left >= 0 && r.top >= 0 && r.left + r.width <= 1237 && r.top + r.height <= 811 && r.width > 0 && r.height > 0);
    }
  }
});

test('only a real framing is stored', () => {
  assert.deepEqual(leggiInquadratura({ cx: 0.123456, cy: 1, scala: 2, altro: 'x' }), { cx: 0.1235, cy: 1, scala: 2 });
  for (const v of [null, 'x', {}, { cx: 0.5, cy: 0.5, scala: 0.9 }, { cx: 0.5, cy: 0.5, scala: 5 }, { cx: -0.1, cy: 0.5, scala: 1 }, { cx: NaN, cy: 0.5, scala: 1 }, { cx: '0.5', cy: 0.5, scala: 1 }]) assert.equal(leggiInquadratura(v), null);
});
