// The numbers themselves are checked against the three pages in a browser
// (scripts/corridoio-capture/porte.cjs); here, that nothing is left uncovered.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { altezzaScena, riposo } from './riposo.mjs';

const copre = (r, W, H) => r.left <= 1e-6 && r.top <= 1e-6 && r.left + r.width >= W - 1e-6 && r.top + r.height >= H - 1e-6;

test('the studio and the white wall fill their scene at every size', () => {
  for (const [W, H, o] of [[1366, 700, 'orizzontale'], [2560, 900, 'orizzontale'], [390, 770, 'verticale'], [1200, 460, 'orizzontale']]) {
    for (const id of ['vendita', 'dimmi']) assert.ok(copre(riposo(id, o, { W, H }), W, altezzaScena(id, H)), `${id} ${W}x${H}`);
  }
});

test("on a phone the studio stops at the card, and its picture is as wide as the screen", () => {
  const r = riposo('dimmi', 'verticale', { W: 390, H: 770, telefono: true, svh: 844 });
  assert.equal(r.width, 390);
  assert.ok(r.fine < 770 && r.fine > 500);
  assert.ok(copre(r, 390, r.fine));
});

test("the scenes' least heights are those of the pages", () => {
  const css = (nome) => readFileSync(new URL(`../pages/${nome}.astro`, import.meta.url), 'utf8');
  const minimo = (testo, classe) => Number(new RegExp(`\\n  \\.${classe} \\{[^}]*?min-height: (\\d+)px`).exec(testo)[1]);
  assert.equal(altezzaScena('quadri', 0), minimo(css('i-miei-quadri'), 'corridoio-page'));
  assert.equal(altezzaScena('vendita', 0), minimo(css('in-vendita'), 'muro'));
  assert.equal(altezzaScena('dimmi', 0), minimo(css('dimmi-il-tuo-quadro'), 'studio'));
});
