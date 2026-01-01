import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barra, daRichiedere, rispostaValida } from './sconti-barra.mjs';

const dati = (stati, quadri = 0, diario = 0) => ({
  sconti: ['quadri', 'newsletter', 'diario'].map((tipo, i) => ({ tipo, percento: 5, stato: stati[i] })),
  nuovi: [], quadri: { fatti: quadri, su: 10 }, diario: { fatti: diario, su: 11 },
});
const B = 'bloccato';

test('each stretch fills with its own thing; an unlocked one is full whatever the count says', () => {
  const b = barra(dati([B, 'libero', B], 7, 0));
  assert.deepEqual(b.parti.map((p) => [p.quota, p.fatto]), [[0.7, false], [1, true], [0, false]]);
  assert.deepEqual([b.percento, b.massimo, b.finito], [5, 15, false]);
  assert.equal(barra(dati(['impegnato', B, B], 2)).parti[0].quota, 1);
  assert.equal(barra({ ...dati([B, B, B]), diario: { fatti: 0, su: 0 } }).parti[2].quota, 0);
});

test('the bar goes away only when all three are used', () => {
  assert.equal(barra(dati(['usato', 'usato', 'impegnato'])).finito, false);
  assert.equal(barra(dati(['usato', 'usato', 'usato'])).finito, true);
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
