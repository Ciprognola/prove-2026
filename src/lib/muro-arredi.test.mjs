import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import dati from '../data/muro-arredi.json' with { type: 'json' };
import porte from '../data/ingresso-porte.json' with { type: 'json' };
import { arredoNelQuadro, spargiArredi, strati } from './muro-arredi.mjs';
import { OCCHIO } from './sala.mjs';
import { misuraMuro } from './stanze.mjs';

/** A repeatable Math.random. */
const caso = (seme) => () => {
  seme = (seme * 16807) % 2147483647;
  return seme / 2147483647;
};

test('spargiArredi: one cat and one robin, plants over the whole wall', () => {
  const posti = new Set();
  for (let seme = 1; seme <= 300; seme++) {
    for (const spazi of [2, 3, 10, 21]) {
      const fila = spargiArredi(spazi, dati, caso(seme * 7919));
      const nomi = Array(spazi).fill(null);
      for (const { nome, spazio } of fila) {
        assert.ok(dati.pezzi[nome], nome);
        assert.equal(nomi[spazio], null);
        nomi[spazio] = nome;
      }
      for (const animale of ['gatto', 'pettirosso']) assert.equal(nomi.filter((n) => n === animale).length, 1);
      const piante = nomi.filter((n) => dati.piante.includes(n));
      piante.forEach((p, i) => i > 0 && assert.notEqual(p, piante[i - 1]));
      nomi.forEach((n, i) => i > 0 && assert.ok(n || nomi[i - 1], 'two bare gaps in a row'));
      if (spazi === 21) posti.add(nomi.indexOf('gatto'));
    }
  }
  assert.equal(posti.size, 19); // the cat may be anywhere between two paintings
  assert.ok(!posti.has(0) && !posti.has(20), 'never at the ends, where a phone does not show it');
});

test('arredoNelQuadro: what hangs is at its height, what stands off the wall a little larger and lower', () => {
  const m = misuraMuro(porte.vendita.orizzontale.muro);
  const { gatto, pianta } = dati.pezzi;
  const piede = (p) => arredoNelQuadro(p, m).cima + arredoNelQuadro(p, m).altezza - p.aria * arredoNelQuadro(p, m).scala;
  assert.ok(Math.abs(piede(gatto) - (0.5 + (OCCHIO - gatto.base) / m.cm)) < 1e-9);
  assert.ok(piede(pianta) > porte.vendita.orizzontale.muro.piede);
});

test('strati: the parts of the two drawings', () => {
  const leggi = (nome) => Object.keys(strati(readFileSync(new URL(`../../scripts/arredi-muro/${nome}.svg`, import.meta.url), 'utf8')));
  assert.deepEqual(leggi('gatto'), ['mensola', 'corpo', 'coda', 'punta', 'zampa', 'orecchio', 'orecchio-destro', 'testa']);
  assert.deepEqual(leggi('pettirosso'), ['mensola', 'corpo', 'testa']);
});
