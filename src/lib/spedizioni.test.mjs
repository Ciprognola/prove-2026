import { test } from 'node:test';
import assert from 'node:assert/strict';
import { controllaSpedizione, linkValido, modoDaConsegna, passiSpedizione } from './spedizioni.mjs';

test('the way to start from follows what the visitor chose', () => {
  assert.deepEqual(['spedizione', 'estero', 'ritiro', 'mano', 'mano-straordinaria'].map(modoDaConsegna), ['spedizione', 'spedizione', 'ritiro', 'mano', 'mano']);
});

test('an update is checked field by field', () => {
  const si = { modo: 'spedizione', stato: 'spedita', corriere: 'BRT', codice: '12 AB-3', link: 'https://example.com/t?n=1' };
  assert.equal(controllaSpedizione(si), null);
  assert.equal(controllaSpedizione({ modo: 'ritiro', stato: 'pronta' }), null);
  assert.equal(controllaSpedizione({ ...si, modo: 'piccione' }), 'modo');
  assert.equal(controllaSpedizione({ ...si, stato: 'pronta' }), 'stato');
  assert.equal(controllaSpedizione({ modo: 'mano', stato: 'spedita' }), 'stato');
  assert.equal(controllaSpedizione({ ...si, corriere: ' ' }), 'corriere');
  assert.equal(controllaSpedizione({ ...si, codice: '<b>' }), 'codice');
  assert.equal(controllaSpedizione({ ...si, link: 'javascript:alert(1)' }), 'link');
  assert.equal(controllaSpedizione({ modo: 'ritiro', stato: 'pronta', codice: '1' }), 'codice');
});

test('only a plain https address is a link', () => {
  for (const no of ['http://example.com', 'https://', 'https://a b', 'https://a"b', null, `https://a.it/${'x'.repeat(500)}`]) assert.equal(linkValido(no), null);
});

test('the steps show when each was last reached, and nothing after the present one', () => {
  const eventi = [
    { stato: 'preparazione', creato_il: '2026-12-22T10:00:00Z' },
    { stato: 'consegnata', creato_il: '2026-12-22T11:00:00Z' },
    { stato: 'spedita', creato_il: '2026-12-22T12:00:00Z' },
    { stato: 'spedita', creato_il: '2026-12-22T11:30:00Z' },
  ];
  assert.deepEqual(
    passiSpedizione({ modo: 'spedizione', stato: 'spedita' }, eventi).map((p) => [p.stato, p.fatto, p.attuale, p.il]),
    [
      ['preparazione', true, false, '2026-12-22T10:00:00Z'],
      ['spedita', true, true, '2026-12-22T12:00:00Z'],
      ['consegnata', false, false, null],
    ],
  );
});

test('only a commission is painted first (D512)', () => {
  assert.equal(controllaSpedizione({ tipo: 'commissione', modo: 'mano', stato: 'pittura' }), null);
  assert.equal(controllaSpedizione({ tipo: 'acquisto', modo: 'mano', stato: 'pittura' }), 'stato');
  assert.equal(controllaSpedizione({ modo: 'mano', stato: 'pittura' }), 'stato');
  const eventi = [{ stato: 'pittura', creato_il: '2026-12-20T10:00:00Z' }];
  assert.deepEqual(passiSpedizione({ modo: 'ritiro', stato: 'pittura' }, eventi, 'commissione').map((p) => [p.stato, p.fatto]), [['pittura', true], ['preparazione', false], ['pronta', false], ['consegnata', false]]);
  assert.equal(passiSpedizione({ modo: 'ritiro', stato: 'preparazione' }, []).length, 3);
});
