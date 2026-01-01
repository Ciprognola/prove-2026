import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collegamentiQuadri } from './account-quadri.mjs';

const oggi = new Date('2026-11-02T12:00:00Z');
const q = (numero, slug, extra = {}) => ({ numero, slug, titolo: slug.toUpperCase(), pubblicato: true, in_vendita: false, stato: 'disponibile', ...extra });

test('not for sale → the hallway, numbered by position among the hallway paintings (D99)', () => {
  const out = collegamentiQuadri([q(7, 'mare'), q(2, 'ulivi'), q(4, 'maiko', { in_vendita: true })], oggi);
  assert.equal(out.ulivi.href, '/i-miei-quadri/?n=1');
  assert.equal(out.mare.href, '/i-miei-quadri/?n=2');
  assert.equal(out.mare.titolo, 'MARE');
});

test('for sale → the white wall, numbered by position on the wall (D77, D99)', () => {
  const out = collegamentiQuadri([q(1, 'ulivi'), q(5, 'neve', { in_vendita: true }), q(3, 'maiko', { in_vendita: true })], oggi);
  assert.equal(out.maiko.href, '/in-vendita/?n=1');
  assert.equal(out.neve.href, '/in-vendita/?n=2');
});

test('sold more than 30 days ago: no longer on the white wall, title without a link; it does not count for the positions', () => {
  const out = collegamentiQuadri(
    [
      q(1, 'vecchio', { in_vendita: true, stato: 'venduto', venduto_il: '2026-09-01' }),
      q(2, 'recente', { in_vendita: true, stato: 'venduto', venduto_il: '2026-10-25' }),
      q(3, 'maiko', { in_vendita: true }),
    ],
    oggi,
  );
  assert.deepEqual(out.vecchio, { titolo: 'VECCHIO', href: null });
  assert.equal(out.recente.href, '/in-vendita/?n=1');
  assert.equal(out.maiko.href, '/in-vendita/?n=2');
});

test('unpublished paintings are left out', () => {
  const out = collegamentiQuadri([q(1, 'bozza', { pubblicato: false }), q(2, 'ulivi')], oggi);
  assert.deepEqual(Object.keys(out), ['ulivi']);
  assert.equal(out.ulivi.href, '/i-miei-quadri/?n=1');
});
