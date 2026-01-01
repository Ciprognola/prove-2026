import test from 'node:test';
import assert from 'node:assert/strict';
import dati from '../data/muro-arredi.json' with { type: 'json' };
import porte from '../data/ingresso-porte.json' with { type: 'json' };
import { arredoNelQuadro, arrediNellaStanza, filaArredi, passoArredo } from './muro-arredi.mjs';
import { misuraMuro } from './stanze.mjs';

test('filaArredi: one piece before painting 1 and one after each, all known', () => {
  const fila = filaArredi(dati.fila, 20);
  assert.equal(fila.length, 21);
  for (const { nome } of fila) assert.ok(dati.pezzi[nome], nome);
  assert.deepEqual(filaArredi(['a', '-b'], 2), [{ nome: 'a', specchio: false }, { nome: 'b', specchio: true }, { nome: 'a', specchio: false }]);
});

test('no two neighbours are the same piece', () => {
  const nomi = filaArredi(dati.fila, 3 * dati.fila.length).map((p) => p.nome);
  for (let i = 1; i < nomi.length; i++) assert.notEqual(nomi[i], nomi[i - 1]);
});

for (const [orientamento, W, H] of [['orizzontale', 1376, 768], ['verticale', 430, 770]]) {
  test(`${orientamento}: seen from where the walk ends, each piece is where the page shows it`, () => {
    const c = porte.vendita[orientamento].muro;
    const m = misuraMuro(c);
    const posto = { x: 300, z: 480 };
    const quota = dati.quota[orientamento];
    const stanza = arrediNellaStanza({ dati, quanti: 3, quota, larga: W / H, m, posto, destra: 1e4 });
    assert.equal(stanza.length, 4);
    filaArredi(dati.fila, 3).forEach(({ nome }, i) => {
      const q = arredoNelQuadro(dati.pezzi[nome], m);
      const s = stanza[i];
      const px = (c.fuoco * H) / (s.z - posto.z);
      const vicino = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${nome}: ${a} ≠ ${b}`);
      vicino((s.x - posto.x) * px, passoArredo(i, quota) * W);
      vicino(s.largo * px, q.larghezza * H);
      vicino(0.5 * H - (s.giu + s.alto) * px, q.cima * H);
    });
    // The room ends before the last ones: they are left out, never cut.
    assert.ok(arrediNellaStanza({ dati, quanti: 30, quota, larga: W / H, m, posto, destra: 2000 }).length < 31);
  });
}
