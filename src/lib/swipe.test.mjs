import test from 'node:test';
import assert from 'node:assert/strict';
import { BORDO_PX, SWIPE_PX, createSwipe } from './swipe.mjs';

const giu = (s, x = 180, y = 400) => s.inizia({ id: 1, x, y, larghezza: 360 });

test('a left swipe is next, a right swipe is previous, once per touch', () => {
  const s = createSwipe();
  giu(s);
  assert.equal(s.muovi({ id: 1, x: 180 - SWIPE_PX + 1, y: 400 }), 0);
  assert.equal(s.muovi({ id: 1, x: 180 - SWIPE_PX, y: 405 }), 1);
  assert.equal(s.muovi({ id: 1, x: 20, y: 405 }), 0);
  giu(s);
  assert.equal(s.muovi({ id: 1, x: 180 + SWIPE_PX, y: 400 }), -1);
});

test('up, down and diagonal movements are not swipes', () => {
  const s = createSwipe();
  giu(s);
  assert.equal(s.muovi({ id: 1, x: 230, y: 450 }), 0);
  giu(s);
  // Once a scroll, a later sideways movement does not count.
  assert.equal(s.muovi({ id: 1, x: 182, y: 430 }), 0);
  assert.equal(s.muovi({ id: 1, x: 300, y: 430 }), 0);
});

test('touches from the sides of the screen are left to the phone', () => {
  const s = createSwipe();
  giu(s, BORDO_PX - 1);
  assert.equal(s.muovi({ id: 1, x: 200, y: 400 }), 0);
  giu(s, 360 - BORDO_PX + 1);
  assert.equal(s.muovi({ id: 1, x: 100, y: 400 }), 0);
  giu(s, BORDO_PX);
  assert.equal(s.muovi({ id: 1, x: 200, y: 400 }), -1);
  // A mouse has no back gesture at the side.
  s.inizia({ id: 1, x: 2, y: 400 });
  assert.equal(s.muovi({ id: 1, x: 200, y: 400 }), -1);
});

test('a cancelled touch and another finger do nothing', () => {
  const s = createSwipe();
  giu(s);
  assert.equal(s.muovi({ id: 2, x: 20, y: 400 }), 0);
  s.annulla();
  assert.equal(s.muovi({ id: 1, x: 20, y: 400 }), 0);
});
