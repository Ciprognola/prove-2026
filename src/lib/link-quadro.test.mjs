import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkQuadro, quadroDaIndirizzo, stanzaQuadro } from './link-quadro.mjs';

test('one link per painting, to the room it hangs in now', () => {
  assert.equal(linkQuadro('everest'), '/quadri/everest/');
  assert.equal(stanzaQuadro({ slug: 'everest', in_vendita: false }), '/i-miei-quadri/?quadro=everest');
  assert.equal(stanzaQuadro({ slug: 'everest', in_vendita: true }), '/in-vendita/?quadro=everest');
});

test('a room opens at the painting of ?n= or ?quadro=, else at the first', () => {
  // A filtered room: the numbers have gaps.
  const parete = { posizioni: [1, 3, 4], slugs: ['a', 'c', 'd'] };
  assert.equal(quadroDaIndirizzo('?n=3', parete), 1);
  assert.equal(quadroDaIndirizzo('?quadro=d', parete), 2);
  assert.equal(quadroDaIndirizzo('?quadro=d&n=3', parete), 1);
  assert.equal(quadroDaIndirizzo('?quadro=d&n=2', parete), 2);
  for (const altro of ['', '?quadro=', '?quadro=b', '?n=', '?n=2', '?n=0', '?n=-1', '?n=2.5', '?n=abc', '?n=99', '?da=volantino']) assert.equal(quadroDaIndirizzo(altro, parete), 0, altro);
});
