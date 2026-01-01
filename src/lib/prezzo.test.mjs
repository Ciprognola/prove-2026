import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dettaglioPrezzo, formattaImporto, formattaPrezzo, stimaPrezzo } from './prezzo.mjs';
import { notaSupplemento } from './tecniche-altre.mjs';

const config = JSON.parse(readFileSync(new URL('../data/prova/dimmi-configuratore.json', import.meta.url), 'utf-8'));

test('every canvas × technique is base + surcharge, at least the minimum', () => {
  for (const tela of config.tele) {
    for (const tec of config.tecniche.filter((t) => t.supplemento !== null)) {
      const r = stimaPrezzo(config, { forma: tela.forma, misura: tela.misura, tecnica: tec.id });
      assert.equal(r.base, tela.base);
      assert.equal(r.supplemento, tec.supplemento);
      assert.equal(r.totale, Math.max(150, tela.base + tec.supplemento));
      assert.equal(r.da, false);
    }
  }
});

test('no technique yet: no surcharge', () => {
  assert.deepEqual(stimaPrezzo(config, { forma: 'verticale', misura: 'media' }), { base: 250, supplemento: 0, totale: 250, da: false });
  assert.equal(stimaPrezzo(config, { forma: 'verticale', misura: 'media', tecnica: null }).supplemento, 0);
});

test('"decidi" takes the lowest surcharge and says "da"', () => {
  const r = stimaPrezzo(config, { forma: 'tondo', misura: 'piccola', tecnica: 'decidi' });
  assert.deepEqual(r, { base: 150, supplemento: 0, totale: 150, da: true });
  const g = stimaPrezzo(config, { forma: 'orizzontale', misura: 'grande', tecnica: 'decidi' });
  assert.equal(g.totale, 400);
  assert.equal(g.da, true);
});

test('the minimum holds even when the base is lower', () => {
  const low = { ...config, tele: [{ forma: 'tondo', misura: 'piccola', base: 90 }] };
  assert.equal(stimaPrezzo(low, { forma: 'tondo', misura: 'piccola', tecnica: 'acquerello' }).totale, 150);
});

test('a maximum caps the total; null means no cap', () => {
  const capped = { ...config, massimo: 300 };
  assert.equal(stimaPrezzo(capped, { forma: 'orizzontale', misura: 'grande', tecnica: 'olio' }).totale, 300);
  assert.equal(stimaPrezzo(capped, { forma: 'orizzontale', misura: 'piccola', tecnica: 'olio' }).totale, 210);
  assert.equal(stimaPrezzo(config, { forma: 'orizzontale', misura: 'grande', tecnica: 'olio' }).totale, 460);
});

test('unknown ids throw', () => {
  assert.throws(() => stimaPrezzo(config, { forma: 'quadrato', misura: 'media' }), /Unknown canvas/);
  assert.throws(() => stimaPrezzo(config, { forma: 'tondo', misura: 'enorme' }), /Unknown canvas/);
  assert.throws(() => stimaPrezzo(config, { forma: 'tondo', misura: 'media', tecnica: 'pastello' }), /Unknown technique/);
});

test('the cards are Acquerello, Acrilico, Olio and Decidi tu: Tempera is not one of them (D135)', () => {
  assert.deepEqual(config.tecniche.map((t) => t.id), ['acquerello', 'acrilico', 'olio', 'decidi']);
  assert.throws(() => stimaPrezzo(config, { forma: 'tondo', misura: 'media', tecnica: 'tempera' }), /Unknown technique/);
});

test("another painting method adds the fixed surcharge in place of a card's (D136)", () => {
  assert.equal(config.supplementoAltraTecnica, 100);
  const carboncino = stimaPrezzo(config, { forma: 'orizzontale', misura: 'media', tecnica: 'altra', tecnicaAltra: 'carboncino' });
  assert.deepEqual(carboncino, { base: 250, supplemento: 100, totale: 350, da: false });
  const tempera = stimaPrezzo(config, { forma: 'orizzontale', misura: 'piccola', tecnica: 'altra', tecnicaAltra: 'tempera' });
  assert.deepEqual(tempera, { base: 150, supplemento: 100, totale: 250, da: false });
  // No regression for a card: Media orizzontale + Olio is 310 as before.
  assert.equal(stimaPrezzo(config, { forma: 'orizzontale', misura: 'media', tecnica: 'olio' }).totale, 310);
  // It replaces the card surcharge, whatever card was there.
  assert.equal(stimaPrezzo(config, { forma: 'orizzontale', misura: 'media', tecnica: 'olio', tecnicaAltra: 'carboncino' }).totale, 350);
  // "da" belongs to Decidi tu only.
  assert.equal(carboncino.da, false);
});

test('another method follows minimo, massimo and the configured amount', () => {
  const altro = { ...config, supplementoAltraTecnica: 40 };
  assert.equal(stimaPrezzo(altro, { forma: 'orizzontale', misura: 'media', tecnicaAltra: 'seppia' }).totale, 290);
  assert.equal(stimaPrezzo({ ...config, massimo: 300 }, { forma: 'orizzontale', misura: 'media', tecnicaAltra: 'seppia' }).totale, 300);
  assert.equal(stimaPrezzo({ ...config, supplementoAltraTecnica: 0, tele: [{ forma: 'tondo', misura: 'piccola', base: 90 }] }, { forma: 'tondo', misura: 'piccola', tecnicaAltra: 'seppia' }).totale, 150);
  for (const sbagliato of [undefined, null, -5, 'cento', NaN]) {
    assert.throws(() => stimaPrezzo({ ...config, supplementoAltraTecnica: sbagliato }, { forma: 'tondo', misura: 'media', tecnicaAltra: 'seppia' }), /supplementoAltraTecnica/);
  }
});

test("the breakdown names the chosen method's amount; the note and the total both follow the configured amount", () => {
  const d = dettaglioPrezzo(config, { forma: 'orizzontale', misura: 'media', tecnica: 'altra', tecnicaAltra: 'carboncino' });
  assert.deepEqual(d.tecnica, { id: 'altra', altra: 'carboncino', supplemento: 100 });
  assert.equal(d.totale, 350);
  assert.equal(d.da, false);
  const testo = 'Questo stile aggiunge {euro} € al prezzo indicativo.';
  assert.equal(notaSupplemento(testo, config), 'Questo stile aggiunge 100 € al prezzo indicativo.');
  const altro = { ...config, supplementoAltraTecnica: 1250 };
  assert.equal(notaSupplemento(testo, altro), 'Questo stile aggiunge 1.250 € al prezzo indicativo.');
  assert.equal(dettaglioPrezzo(altro, { forma: 'orizzontale', misura: 'media', tecnicaAltra: 'carboncino' }).totale, 1500);
  assert.deepEqual(dettaglioPrezzo(config, { forma: 'orizzontale', misura: 'media', tecnica: 'olio' }).tecnica, { id: 'olio', supplemento: 60 });
});

test('formattaImporto: the number alone', () => {
  assert.equal(formattaImporto(100), '100');
  assert.equal(formattaImporto(1250), '1.250');
});

test('formattaPrezzo: Italian grouping, no decimals', () => {
  assert.equal(formattaPrezzo(290), '290 €');
  assert.equal(formattaPrezzo(1250), '1.250 €');
  assert.equal(formattaPrezzo(1250000), '1.250.000 €');
  assert.equal(formattaPrezzo(150.4), '150 €');
  assert.equal(formattaPrezzo(0), '0 €');
});

test('the breakdown names the canvas, the technique, the total and whether prices are provisional', () => {
  const d = dettaglioPrezzo(config, { forma: 'orizzontale', misura: 'media', tecnica: 'olio' });
  assert.deepEqual(d.tela, { forma: 'orizzontale', misura: 'media', larghezzaCm: 70, altezzaCm: 50, base: 250 });
  assert.deepEqual(d.tecnica, { id: 'olio', supplemento: 60 });
  assert.equal(d.totale, 310);
  assert.equal(d.da, false);
  assert.equal(d.provvisorio, true);
  assert.equal(dettaglioPrezzo({ ...config, provvisorio: false }, { forma: 'tondo', misura: 'piccola', tecnica: 'acquerello' }).provvisorio, false);
  assert.equal(dettaglioPrezzo(config, { forma: 'tondo', misura: 'piccola', tecnica: 'acquerello' }).totale, 150, 'never below the minimum');
  assert.equal(dettaglioPrezzo(config, { forma: 'tondo', misura: 'piccola', tecnica: 'decidi' }).da, true);
});
