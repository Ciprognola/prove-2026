import test from 'node:test';
import assert from 'node:assert/strict';
import { angoli, conDuePagine, giriDi, giriMassimi, giroPerOrlo, indirizzoRitorno, misuraPagina, orloDi, pagineAperte, postoDi, primaDaLeggere, siGira } from './diario-libro.mjs';

test('back leads to the page the diary was opened from, never off the site', () => {
  assert.equal(indirizzoRitorno('/i-miei-quadri?n=4'), '/i-miei-quadri?n=4');
  assert.equal(indirizzoRitorno('/dimmi-il-tuo-quadro#fine'), '/dimmi-il-tuo-quadro#fine');
  for (const da of [null, undefined, '', 'ingresso', '//altro.it', '/\\altro.it', '/\t/altro.it', 'https://altro.it', 'javascript:alert(1)', '/diario', '/diario/?x=1']) {
    assert.equal(indirizzoRitorno(da), '/ingresso', String(da));
  }
});

test('one page at a time: every turn shows the next page', () => {
  assert.equal(giriMassimi(11, false), 11);
  for (let g = 0; g < 12; g++) {
    assert.deepEqual(pagineAperte(g, 11, false), [g]);
    assert.equal(giriDi(postoDi(g, false), false), g);
  }
});

test('two pages: the cover, the endpaper with page 1, then pairs; every page is shown once', () => {
  assert.deepEqual([0, 1, 2, 3].map((g) => pagineAperte(g, 4, true)), [[0], [1], [2, 3], [4]]);
  for (const ultima of [1, 2, 10, 11, 12]) {
    const viste = [];
    for (let g = 0; g <= giriMassimi(ultima, true); g++) {
      const aperte = pagineAperte(g, ultima, true);
      assert.ok(aperte.length > 0);
      assert.equal(giriDi(postoDi(g, true), true), g);
      for (const p of aperte) assert.equal(giriDi(p, true), g);
      viste.push(...aperte);
    }
    assert.deepEqual(viste, Array.from({ length: ultima + 1 }, (_, i) => i));
  }
});

test('the first page still to read skips those open now', () => {
  assert.equal(primaDaLeggere(['a', 'b', 'c'], ['a']), 1);
  assert.equal(primaDaLeggere(['a', 'b', 'c'], ['a'], ['b']), 2);
  assert.equal(primaDaLeggere(['a', 'b'], ['b', 'a', 'tolta']), -1);
});

test('the book fits its table', () => {
  assert.equal(conDuePagine(1280, 600), true);
  assert.equal(conDuePagine(768, 900), false);
  assert.equal(conDuePagine(336, 420), false);
  for (const [l, a] of [[336, 420], [366, 620], [740, 860], [1240, 600], [1880, 860], [820, 416]]) {
    const doppia = conDuePagine(l, a);
    const { largo, alto } = misuraPagina(l, a, doppia);
    assert.ok(alto <= a && largo * (doppia ? 2 : 1) <= l, `${l}×${a}`);
    assert.ok(largo >= 320, `${l}×${a}: ${largo}`);
  }
});

test('a sheet lies flat at both ends and its free edge leads, both ways', () => {
  for (const verso of [1, -1]) {
    assert.ok(angoli(0, 8, { verso }).every((a) => Math.abs(a) < 1e-9));
    assert.ok(angoli(1, 8, { verso }).every((a) => Math.abs(a - 180) < 1e-9));
    const meta = angoli(0.5, 8, { verso });
    assert.ok(verso > 0 ? meta[7] > meta[0] + 20 : meta[7] < meta[0] - 20, String(meta));
  }
  assert.deepEqual(angoli(0.25, 3, { rigido: true }), [45, 45, 45]);
});

test('the edge of the paper goes where the finger is', () => {
  for (const opzioni of [{}, { verso: -1 }, { rigido: true }]) {
    for (const x of [0.95, 0.5, 0, -0.5, -0.95]) assert.ok(Math.abs(orloDi(giroPerOrlo(x, opzioni), opzioni) - x) < 0.01, `${JSON.stringify(opzioni)} ${x}`);
  }
});

test('a page let go early falls back, a flick turns it', () => {
  assert.equal(siGira(0.2, 0), false);
  assert.equal(siGira(0.6, 0), true);
  assert.equal(siGira(0.1, 2), true);
  assert.equal(siGira(0.8, -2), false);
});
