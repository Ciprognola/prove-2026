import assert from 'node:assert/strict';
import test from 'node:test';
import { diarioDa } from './ingressi-diario.mjs';

test('diarioDa: the path with its query', () => {
  assert.equal(diarioDa({ pathname: '/ingresso', search: '' }), '/ingresso');
  assert.equal(diarioDa({ pathname: '/i-miei-quadri', search: '?tecnica=olio&n=4' }), '/i-miei-quadri?tecnica=olio&n=4');
});

test('diarioDa: the painting in view replaces the one in the address', () => {
  assert.equal(diarioDa({ pathname: '/in-vendita', search: '' }, '3'), '/in-vendita?n=3');
  assert.equal(diarioDa({ pathname: '/in-vendita', search: '?n=1&misura=grande' }, '3'), '/in-vendita?n=3&misura=grande');
});

test('diarioDa: from the diary itself nothing changes', () => {
  assert.equal(diarioDa({ pathname: '/diario', search: '' }), null);
  assert.equal(diarioDa({ pathname: '/diario/', search: '?x=1' }), null);
});
