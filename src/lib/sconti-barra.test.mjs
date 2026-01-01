import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barra, daRichiedere, rispostaValida } from './sconti-barra.mjs';

const dati = (stati, quadri = 0, diario = 0) => ({
  sconti: ['quadri', 'newsletter', 'diario'].map((tipo, i) => ({ tipo, percento: 5, stato: stati[i] })),
  nuovi: [], quadri: { fatti: quadri, su: 10 }, diario: { fatti: diario, su: 11 },
});
const B = 'bloccato';

test('the stars count what is unlocked, whichever came first and also when used', () => {
  assert.deepEqual(barra(dati([B, B, 'libero'], 7, 11)), { accese: 1, percento: 5, massimo: 15, chiusi: false, finito: false });
  assert.deepEqual(barra(dati(['libero', B, B], 10)), barra(dati([B, 'libero', B])));
  assert.equal(barra(dati(['impegnato', B, 'usato'])).accese, 2);
  assert.equal(barra(dati([B, B, B], 9)).accese, 0);
});

test('the bar goes away only when all three are used', () => {
  assert.equal(barra(dati(['usato', 'usato', 'impegnato'])).finito, false);
  assert.equal(barra(dati(['usato', 'usato', 'usato'])).finito, true);
});

test('after the first order nothing more can be earned: the bar promises no more, and goes when nothing is left to use (D402)', () => {
  const C = 'chiuso';
  assert.deepEqual(barra(dati(['usato', C, C])), { accese: 1, percento: 5, massimo: 15, chiusi: true, finito: true });
  assert.equal(barra(dati(['usato', 'libero', C])).finito, false);
  assert.equal(barra(dati(['usato', 'libero', 'libero'])).chiusi, false);
  assert.equal(daRichiedere(dati([C, C, C]), { visti: 3, diario: 1 }, { visti: 4, diario: 2 }), false);
});

test('asks again only for what is still locked and grew', () => {
  const prima = { visti: 3, diario: 1 };
  assert.equal(daRichiedere(dati([B, B, B]), prima, { visti: 4, diario: 1 }), true);
  assert.equal(daRichiedere(dati(['libero', B, B]), prima, { visti: 4, diario: 1 }), false);
  assert.equal(daRichiedere(dati(['libero', B, B]), prima, { visti: 4, diario: 2 }), true);
  assert.equal(daRichiedere(dati([B, B, B]), prima, prima), false);
});

test('an answer without the three kinds is not used', () => {
  assert.equal(rispostaValida(dati([B, B, B])), true);
  for (const no of [null, {}, { sconti: [] }, { errore: 'servizio' }]) assert.equal(rispostaValida(no), false);
});
