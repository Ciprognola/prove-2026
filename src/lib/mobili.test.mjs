import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { arredamento, daDavanti, giro, inOrdine, triangoli } from './mobili.mjs';
import { nelQuadro, OCCHIO } from './sala.mjs';

const json = (nome) => JSON.parse(readFileSync(new URL(`../data/${nome}.json`, import.meta.url)));
const mobili = json('ingresso-mobili');
const sale = json('ingresso-sala');
const PROPORZIONE = { orizzontale: 5504 / 3072, verticale: 3072 / 5504 };
const INIZIO = { x: 0, y: 0, z: 0 };

for (const [nome, o] of Object.entries(sale)) {
  const { facce, dietro } = arredamento(mobili[nome]);
  const di = (pezzo) => facce.filter((f) => f.pezzo === pezzo);

  test(`${nome}: the furniture was measured in today's hall (else run scripts/mobili-ingresso/genera.py)`, () => {
    for (const [k, v] of Object.entries(mobili[nome].sala)) assert.deepEqual(v, o[k], k);
    assert.equal(dietro.length, 2);
  });

  test(`${nome}: seen from the start every point lies on its own piece in the picture`, () => {
    for (const f of facce) {
      const [x, y, w, h] = f.quadro;
      for (const p of f.punti) {
        const [u, v] = nelQuadro(o, PROPORZIONE[nome], p);
        assert.ok(u > x - 0.002 && u < x + w + 0.002 && v > y - 0.002 && v < y + h + 0.002, `${f.pezzo} ${p}`);
      }
    }
  });

  test(`${nome}: bench and table have the size of a bench and a table, inside the hall`, () => {
    for (const [pezzo, alto, lungo] of [['panca', 51, 195], ['tavolo', 80, 100]]) {
      const punti = di(pezzo).flatMap((f) => f.punti);
      const misura = (i) => Math.max(...punti.map((p) => p[i])) - Math.min(...punti.map((p) => p[i]));
      assert.ok(Math.abs(OCCHIO + Math.max(...punti.map((p) => p[1])) - alto) < 6, `${pezzo} height`);
      assert.ok(Math.abs(misura(2) - lungo) < 30, `${pezzo} length ${misura(2)}`);
      assert.ok(misura(0) < 60, `${pezzo} depth ${misura(0)}`);
      assert.ok(punti.every(([x, , z]) => Math.abs(x) < o.mezzaLarghezza + 14 && z < o.fondo));
    }
  });

  test(`${nome}: from the start everything is seen and nothing has turned`, () => {
    assert.equal(inOrdine(facce, INIZIO).length, facce.length);
    for (const f of facce) assert.equal(giro(f, INIZIO), 0);
  });
}

test('a face is not seen from behind', () => {
  const punti = [[-100, 0, 300], [-100, 0, 400], [-100, -50, 400]];
  assert.ok(daDavanti({ punti }, INIZIO));
  assert.ok(!daDavanti({ punti }, { x: -150, y: 0, z: 200 }));
});

test('a plant goes on facing whoever walks by, and stays still once passed', () => {
  const pianta = { perno: [-130, 460] };
  assert.ok(giro(pianta, { x: -150, z: 300 }) > 0.3);
  assert.ok(giro(pianta, { x: 0, z: 300 }) < 0);
  assert.equal(giro(pianta, { x: 0, z: 450 }), 0);
});

test('a polygon of n points becomes n - 2 triangles', () => {
  const p = [0, 0, 1];
  const { facce, vertici } = triangoli([{ punti: [p, p, p, p] }, { punti: [p, p, p, p, p] }]);
  assert.deepEqual(facce.map((f) => [f.primo, f.quanti]), [[0, 6], [6, 9]]);
  assert.equal(vertici.length, 45);
});
