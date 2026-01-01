import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creaFineScelte } from './fine-scelte.mjs';

test('mouse: hovering shows the description, leaving hides it', () => {
  const s = creaFineScelte();
  assert.equal(s.scelta(), null);
  s.sopra('salva');
  assert.equal(s.scelta(), 'salva');
  s.sopra('manda');
  assert.equal(s.scelta(), 'manda');
  s.fuori('salva'); // a stale leave does not hide the one now hovered
  assert.equal(s.scelta(), 'manda');
  s.fuori('manda');
  assert.equal(s.scelta(), null);
});

test('touch: the main choice is described from the start', () => {
  assert.equal(creaFineScelte({ base: 'manda' }).scelta(), 'manda');
});

test('hover wins over focus, focus over the base', () => {
  const s = creaFineScelte({ base: 'manda' });
  s.fuoco('cambia');
  assert.equal(s.scelta(), 'cambia');
  s.sopra('salva');
  assert.equal(s.scelta(), 'salva');
  s.fuori('salva');
  assert.equal(s.scelta(), 'cambia');
  s.sfuoco('cambia');
  assert.equal(s.scelta(), 'manda');
});
