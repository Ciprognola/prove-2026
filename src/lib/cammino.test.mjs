import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { camminata, diritto, vistaSala, vistaTra } from './cammino.mjs';
import { facceDellaSala, nelQuadro, OCCHIO, siVede } from './sala.mjs';
import { misuraMuro, PASSO_STANZA, stanzaBianca, studio, TIPO } from './stanze.mjs';

const dati = (nome) => JSON.parse(readFileSync(new URL(`../data/${nome}`, import.meta.url), 'utf8'));
const sale = dati('ingresso-sala.json');
const porte = dati('ingresso-porte.json');
const PROPORZIONE = { orizzontale: 5504 / 3072, verticale: 3072 / 5504 };
const vicino = (a, b, scarto = 1e-6) => assert.ok(Math.abs(a - b) <= scarto, `${a} is not ${b}`);

for (const [orientamento, o] of Object.entries(sale)) {
  for (const [id, lato] of [['quadri', -1], ['vendita', 1]]) {
    const { z: [a, b], spessore } = o.porte[id];
    const { versoPorta, sguardo, arrivoZ } = porte.cammino[id][orientamento];
    const porta = { x: lato * (o.mezzaLarghezza + spessore / 2), z: (a + b) / 2 };
    const arrivo = { x: lato * 345, z: arrivoZ };
    const strada = camminata({ porta, arrivo, versoPorta, sguardo });

    test(`${id} ${orientamento}: the walk starts at the hall's picture and ends at rest in the room`, () => {
      const [inizio, fine] = [strada(0), strada(1)];
      for (const asse of ['x', 'z', 'yaw']) vicino(inizio[asse], 0);
      vicino(fine.x, arrivo.x);
      vicino(fine.z, arrivo.z);
      vicino(fine.yaw, 0);
    });

    test(`${id} ${orientamento}: it goes through the opening, never through the wall, without a jump`, () => {
      let prima = strada(0);
      for (let i = 1; i <= 400; i++) {
        const c = strada(i / 400);
        // In the wall's thickness one is between the posts, with room for the shoulders.
        const nelMuro = Math.abs(c.x) >= o.mezzaLarghezza - 5 && Math.abs(c.x) <= o.mezzaLarghezza + spessore + 5;
        if (nelMuro) assert.ok(c.z > a + 20 && c.z < b - 20, `z ${c.z} at x ${c.x}`);
        assert.ok(Math.hypot(c.x - prima.x, c.z - prima.z) < 6);
        assert.ok(Math.abs(c.yaw - prima.yaw) < 0.03);
        prima = c;
      }
    });
  }

  test(`${orientamento}: from the first position the solid hall is its picture`, () => {
    for (const f of facceDellaSala(o, PROPORZIONE[orientamento])) {
      if (f.sempre) continue;
      assert.ok(siVede(f, { x: 0, y: 0, z: 1 }), f.nome);
    }
    const [u, v] = nelQuadro(o, PROPORZIONE[orientamento], [0, 0, 500]);
    vicino(u, o.punto[0]);
    vicino(v, o.punto[1]);
  });

  const punti = ({ v }) => Array.from({ length: v.length / PASSO_STANZA }, (_, i) => [...v.slice(i * PASSO_STANZA, (i + 1) * PASSO_STANZA)]);
  test(`${orientamento}: at rest the white wall is its picture, corner by corner`, () => {
    const c = porte.vendita[orientamento].muro;
    const m = misuraMuro(c);
    const posto = { x: 300, z: 480 };
    const [parete] = stanzaBianca({ m, proporzione: PROPORZIONE[orientamento], posto, sinistra: 400, destra: 400, trave: c.trave });
    assert.equal(parete.tipo, TIPO.quadro);
    for (const [x, y, z, u, v] of punti(parete)) {
      vicino(u, 0.5 + (c.fuoco * (x - posto.x)) / (z - posto.z) / PROPORZIONE[orientamento], 1e-4);
      vicino(v, 0.5 - (c.fuoco * y) / (z - posto.z), 1e-4);
    }
  });

  test(`${orientamento}: at rest the easel's sheet is the whole picture, its feet on the floor`, () => {
    const s = porte.dimmi[orientamento].studio;
    const posto = { x: 1, z: 750 };
    const { facce, foglio } = studio({ s, proporzione: PROPORZIONE[orientamento], posto, soglia: o.fondo });
    // Nothing of it lies over the hall's floor.
    assert.ok(Math.min(...facce.flatMap(punti).map((p) => p[2])) >= o.fondo);
    assert.equal(facce.at(-1).tipo, TIPO.foglio);
    vicino((s.fuoco * foglio.altezza) / (foglio.z - posto.z), 1);
    vicino(foglio.y - s.piediCavalletto * foglio.altezza, -OCCHIO);
    // It stands in the room, before the end wall.
    assert.ok(foglio.z < Math.max(...punti(facce[0]).map((p) => p[2])) - 50);
  });
}

test('the middle door: straight on; the view goes from the hall to the room', () => {
  assert.deepEqual(diritto({ x: 4, z: 700 })(0.5), { x: 2, y: 0, z: 350, yaw: 0 });
  const a = vistaSala(sale.orizzontale, { left: 10, top: 20, width: 1000, height: 500 });
  vicino(a.f, 714);
  const b = { f: 2000, x: 1, y: 2 };
  vicino(vistaTra(a, b, 0).f, a.f);
  vicino(vistaTra(a, b, 1).f, b.f);
  vicino(vistaTra(a, b, 0.5).x, (a.x + 1) / 2);
});
