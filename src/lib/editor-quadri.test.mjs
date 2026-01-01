import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSatteriMarkdownProcessor } from '@astrojs/markdown-satteri';
import { LIMITI, QUADRO_NUOVO, applicaCampi, leggiNumero, oggiInItalia, scriviNumero, soloCambiati, storiaDaMarkdown, storiaInMarkdown, titoloDaFile, validaCampi } from './editor-quadri.mjs';

const opzioni = { oggi: '2026-12-22', modelloAlt: 'Dipinto di Marina Esempio: {titolo}' };
const errori = (dati, o) => validaCampi(dati, o).errori;

test('valid fields are kept and cleaned', () => {
  const { valori, errori: e } = validaCampi({
    titolo: '  Barca \n sul   lago\u0000 ',
    anno: 2021,
    tecnica: null,
    dimensioni_cm: { larghezza: 30.5, altezza: 40, altro: 1 },
    etichette: ['Mare', ' mare ', '', 'Estate  al sole'],
    storia: ' Prima riga  \r\nseconda\n\n\n\nfine ',
    prezzo_eur: 99.5,
    stato: 'venduto',
    venduto_il: '2026-12-22',
  });
  assert.deepEqual(e, {});
  assert.deepEqual(valori, {
    titolo: 'Barca sul lago',
    anno: 2021,
    tecnica: null,
    dimensioni_cm: { larghezza: 30.5, altezza: 40 },
    etichette: ['mare', 'estate al sole'],
    storia: 'Prima riga\nseconda\n\nfine',
    prezzo_eur: 99.5,
    stato: 'venduto',
    venduto_il: '2026-12-22',
  });
});

test('invalid values are refused with a word for each field', () => {
  assert.deepEqual(errori({ titolo: ' ' }), { titolo: 'vuoto' });
  assert.deepEqual(errori({ titolo: '!!!' }), { titolo: 'titolo' }, 'no letter or digit: no address');
  assert.deepEqual(errori({ titolo: 'x'.repeat(LIMITI.titolo + 1) }), { titolo: 'lungo' });
  assert.deepEqual(errori({ titolo: null }), { titolo: 'vuoto' });
  assert.deepEqual(errori({}, { nuovo: true }), { titolo: 'vuoto' });
  for (const anno of [1899, 3000, 2020.5, '2020']) assert.deepEqual(errori({ anno }), { anno: 'anno' });
  for (const d of [{ larghezza: 0, altezza: 10 }, { larghezza: 10 }, { larghezza: '10', altezza: 10 }, { larghezza: 10.55, altezza: 10 }, 5]) {
    assert.deepEqual(errori({ dimensioni_cm: d }), { dimensioni_cm: 'misure' });
  }
  for (const prezzo_eur of [0, -5, 1e9, 10.555, NaN, Infinity, '10']) assert.deepEqual(errori({ prezzo_eur }), { prezzo_eur: 'prezzo' });
  assert.deepEqual(errori({ etichette: Array.from({ length: 21 }, (_, i) => `e${i}`) }), { etichette: 'etichette_troppe' });
  assert.deepEqual(errori({ etichette: ['x'.repeat(41)] }), { etichette: 'etichetta_lunga' });
  assert.deepEqual(errori({ stato: 'regalato', forma: 'ovale', in_vendita: 'sì' }), { stato: 'valore', forma: 'valore', in_vendita: 'valore' });
  assert.deepEqual(errori({ venduto_il: '2026-13-45' }), { venduto_il: 'valore' });
});

test('a field that is not hers to change is refused', () => {
  for (const nome of ['slug', 'numero', 'immagine', 'pubblicato_il', 'constructor', '__proto__x']) assert.deepEqual(errori({ [nome]: 'x' }), { [nome]: 'valore' });
  assert.deepEqual(errori(JSON.parse('{"__proto__": 1}')), {}, 'as an own key it is refused or ignored, never merged');
});

test('the sale date follows the state, a round painting has one measure, an unwritten description follows the title', () => {
  const base = { ...QUADRO_NUOVO, titolo: 'Everest', alt: 'Dipinto di Marina Esempio: Everest', prezzo_eur: 100, dimensioni_cm: { larghezza: 100, altezza: 70 } };
  assert.equal(applicaCampi(base, { stato: 'venduto' }, opzioni).venduto_il, '2026-12-22');
  assert.equal(applicaCampi({ ...base, stato: 'venduto', venduto_il: '2026-11-01' }, { anno: 2020 }, opzioni).venduto_il, '2026-11-01');
  assert.ok(!('venduto_il' in applicaCampi({ ...base, stato: 'venduto', venduto_il: '2026-11-01' }, { stato: 'disponibile' }, opzioni)));
  assert.deepEqual(applicaCampi(base, { forma: 'tondo' }, opzioni).dimensioni_cm, { larghezza: 100, altezza: 100 });
  assert.equal(applicaCampi(base, { titolo: 'K2 $& $1' }, opzioni).alt, 'Dipinto di Marina Esempio: K2 $& $1');
  assert.equal(applicaCampi({ ...base, alt: 'Una montagna' }, { titolo: 'K2' }, opzioni).alt, 'Una montagna');
  assert.ok(!('prezzo_eur' in applicaCampi(base, { prezzo_eur: null }, opzioni)));
  assert.equal(applicaCampi(base, { in_vendita: false }, opzioni).prezzo_eur, 100, 'D199: the price stays');
});

test('only what differs is sent', () => {
  const q = { titolo: 'Everest', dimensioni_cm: { larghezza: 1, altezza: 2 } };
  assert.deepEqual(soloCambiati(q, { titolo: 'Everest', anno: null, etichette: [], prezzo_visibile: true, dimensioni_cm: { larghezza: 1, altezza: 2 }, tecnica: 'Olio' }), { tecnica: 'Olio' });
});

test('the date is the one in Italy', () => {
  assert.equal(oggiInItalia(Date.parse('2026-12-22T23:30:00Z')), '2026-12-23');
});

test('the story shows exactly her words, whatever they are, and comes back the same', async () => {
  const md = await createSatteriMarkdownProcessor();
  const storie = [
    'Un quadro del *2021*, 50% più grande & "bello".\nSeconda riga.\n\nAltro paragrafo.',
    '---\ntitolo: "x"\n---',
    '<script>alert(1)</script> <img src=x onerror=alert(1)>',
    '[clic](javascript:alert(1)) ![x](http://a.b/c.png) `codice` ~~no~~',
    'www.esempio.it, http://esempio.it e mail@esempio.it',
    '# Titolo\n> citazione\n- uno\n+ due\n1. tre\n2) quattro\n===\n| a | b |\n|---|---|',
    '${{ secrets.X }} $(rm -rf /) ../../etc \\ fine\\',
    '&lt;b&gt; \\* [^1]\n[^1]: nota',
  ];
  for (const storia of storie) {
    const markdown = storiaInMarkdown(storia);
    assert.equal(storiaDaMarkdown(markdown), storia);
    const { code } = await md.render(markdown);
    const senzaLink = code.replace(/<a href="(?:https?:\/\/|mailto:)[^"<>]*">|<\/a>/g, '');
    assert.deepEqual([...new Set([...senzaLink.matchAll(/<\/?([a-z0-9]+)/gi)].map((m) => m[1]))].sort().filter((x) => x !== 'br'), ['p'], `only paragraphs: ${code}`);
    const visto = senzaLink.replace(/<br\s*\/?>/g, '').replace(/<\/?p>/g, '').replace(/&#x3C;|&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x26;|&#38;|&amp;/g, '&');
    const tipografico = (x) => x.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/—/g, '---').replace(/–/g, '--').replace(/…/g, '...').replace(/\s+/g, ' ').trim();
    assert.equal(tipografico(visto), tipografico(storia));
  }
});

test('numbers as she types them', () => {
  for (const [testo, n] of [['30,5', 30.5], ['30.5', 30.5], ['1.250', 1250], ['1.250,50', 1250.5], [' 450 € ', 450], ['70 cm', 70], ['', null]]) assert.equal(leggiNumero(testo), n, testo);
  for (const testo of ['abc', '-5', '1,2,3', '12x30', '1e5']) assert.ok(Number.isNaN(leggiNumero(testo)), testo);
  assert.equal(scriviNumero(30.5), '30,5');
  assert.equal(scriviNumero(undefined), '');
});

test('a title from the file name, when it has one', () => {
  for (const [nome, titolo] of [['barca_sul_lago.jpg', 'Barca sul lago'], ['Neve_a_Londra-Olio-50x70.HEIC', 'Neve a Londra'], ['IMG_1234.HEIC', ''], ['20261222_101010.jpg', ''], ['WhatsApp Image 2026.jpg', ''], ['DSC0001.jpg', '']]) {
    assert.equal(titoloDaFile(nome), titolo, nome);
  }
});

test('a stretched canvas and its depth (0.8-T8)', () => {
  assert.deepEqual(validaCampi({ tela: true, profondita: 3.5 }), { valori: { tela: true, profondita: 3.5 }, errori: {} });
  assert.deepEqual(errori({ tela: 'sì', profondita: 11 }), { tela: 'valore', profondita: 'profondita' });
  assert.deepEqual(errori({ profondita: 0 }), { profondita: 'profondita' });
  const q = applicaCampi({ titolo: 'Mare' }, { tela: true, profondita: 4 }, opzioni);
  assert.deepEqual([q.tela, q.profondita], [true, 4]);
  // Off the canvas, nothing about it is left.
  const senza = applicaCampi(q, { tela: false }, opzioni);
  assert.ok(!('tela' in senza) && !('profondita' in senza));
  assert.deepEqual(soloCambiati({ titolo: 'Mare' }, { tela: false, profondita: null }), {});
});
