import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { presa } from '../../scripts/porte-ingresso.mjs';
import { puntoNelPoligono } from './ingresso-cavalletto.mjs';
import { dentro, ORIENTAZIONI, PORTE, riquadro, validatePorte } from './porte.mjs';
import { firmaPorte } from './porte-firma.mjs';
import { vanoNelQuadro } from './sala.mjs';
import { foglioNelQuadro, studio } from './stanze.mjs';

const dati = (nome) => JSON.parse(readFileSync(new URL(`../data/${nome}`, import.meta.url), 'utf8'));
const porte = dati('ingresso-porte.json');
const sale = dati('ingresso-sala.json');
const uscite = dati('ingresso-uscite.json');
const PROPORZIONE = { orizzontale: 5504 / 3072, verticale: 3072 / 5504 };

test('the shipped doors are valid; bad values are reported', () => {
  assert.deepEqual(validatePorte(porte), []);
  const rotto = structuredClone(porte);
  rotto.cammino.fineA = 0;
  rotto.cammino.durataMs.quadri = -1;
  rotto.dimmi.verticale.vano = [[0, 0]];
  delete rotto.vendita;
  const errori = validatePorte(rotto);
  for (const parte of ['fineA', 'durataMs.quadri', 'dimmi.verticale.vano', 'vendita.orizzontale']) assert.ok(errori.some((e) => e.includes(parte)), parte);
});

for (const id of PORTE) {
  for (const orientamento of ORIENTAZIONI) {
    const { vano } = porte[id][orientamento];
    test(`${id} ${orientamento}: the opening lies in the door one can click, clockwise and convex, and has its picture`, () => {
      const uscita = uscite.find((u) => u.id === id).frames[orientamento].map(([x, y]) => [x / 100, y / 100]);
      const centro = [0, 1].map((i) => vano.reduce((s, p) => s + p[i], 0) / vano.length);
      assert.ok(puntoNelPoligono(centro, uscita));
      assert.ok(dentro(vano, ...centro) > 0);
      assert.ok(existsSync(presa(id, orientamento)));
    });

    test(`${id} ${orientamento}: the solid hall is open where the painted one is`, () => {
      const solido = vanoNelQuadro(sale[orientamento], PROPORZIONE[orientamento], id);
      const [a, b] = [riquadro(vano, 1e4, 1e4), riquadro(solido, 1e4, 1e4)];
      for (const lato of ['left', 'width']) assert.ok(Math.abs(a[lato] - b[lato]) < 25, `${lato}: ${a[lato]}, ${b[lato]}`);
      assert.ok(Math.abs(a.top + a.height - b.top - b.height) < 280);
    });
  }
}

for (const orientamento of ORIENTAZIONI) {
  test(`dimmi ${orientamento}: the studio lies in the hall where the walk sees it`, () => {
    const o = sale[orientamento];
    const posto = { x: (o.porte.dimmi.x[0] + o.porte.dimmi.x[1]) / 2, z: porte.cammino.dimmi[orientamento].arrivoZ };
    const { foglio } = studio({ s: porte.dimmi[orientamento].studio, proporzione: PROPORZIONE[orientamento], posto, soglia: o.fondo });
    const { larghezza, punto, ancora } = foglioNelQuadro(o, PROPORZIONE[orientamento], foglio);
    const atteso = { larghezza, punto, ancora };
    const { stanza } = porte.dimmi[orientamento];
    for (const [suo, giusto] of [[stanza.larghezza, larghezza], [stanza.punto[0], punto[0]], [stanza.ancora[0], ancora[0]], [stanza.ancora[1], ancora[1]]])
      assert.ok(Math.abs(suo - giusto) < 1e-4, `stanza should be ${JSON.stringify(atteso)}`);
  });
}

test('the rooms behind the doors are the rooms of today', () => {
  const presa = readFileSync(new URL('../assets/ingresso/porte.txt', import.meta.url), 'utf8').trim();
  assert.equal(presa, firmaPorte(), 'a room has changed: take the pictures again with scripts/porte-cattura.cjs, look at the hall, commit');
});

test('dentro: the distance to the nearest edge, negative outside; riquadro: whole px, inside the picture', () => {
  const q = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.equal(dentro(q, 5, 3), 3);
  assert.equal(dentro(q, -2, 5), -2);
  assert.deepEqual(riquadro([[0.105, 0.2], [0.5, 0.2], [0.5, 1]], 100, 50), { left: 10, top: 10, width: 40, height: 40 });
});
