import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCopy } from './copy-parse.mjs';
import { applicaOrdine, applicaPagina, fileDaPercorso, inOrdine, ordineValido, paginaCambiata, paginaVuota, prossimoOrdine, validaPagina } from './editor-diario.mjs';

const UUID = '0e8f1c5a-1111-4222-8333-944445555666';
const PAGINA = { id: 'mare', ordine: 20, titolo: 'Il mare', pubblicata: true, testo: 'Ciao.', foto: [{ file: './mare.jpg', alt: 'Il mare', didascalia: 'Onde' }], video: false, audio: false, da_confermare: ['Uno.', 'Due.'] };

test('a change is cleaned, and every wrong field says why with a text that exists', () => {
  assert.deepEqual(validaPagina({ titolo: '  Il   mare ', testo: 'a\r\n\r\n\r\n b  c ', pubblicata: false }), { valori: { titolo: 'Il mare', testo: 'a\n\nb c', pubblicata: false }, errori: {} });
  const foto = (f) => ({ foto: [f] });
  const casi = [
    [{ titolo: '' }, 'vuoto'], [{ titolo: '???' }, 'titolo'], [{ titolo: 'x'.repeat(61) }, 'lungo'], [{ testo: 'x'.repeat(451) }, 'lungo'],
    [{ pubblicata: 'sì' }, 'valore'], [{ video: null }, 'valore'], [{ id: 'altro' }, 'valore'], [{ ordine: 1 }, 'valore'], [{ constructor: 1 }, 'valore'],
    [foto({ file: '../../x.jpg' }), 'foto_mancante'], [foto({ file: './index.md' }), 'foto_mancante'], [foto({ percorso: '../x.jpg' }), 'foto_mancante'], [foto({ file: './a.jpg', didascalia: 'x'.repeat(81) }), 'lungo'],
    [{ foto: Array(4).fill({ file: './a.jpg' }) }, 'foto_troppe'], [{ foto: Array(2).fill({ file: './a.jpg' }) }, 'valore'], [{ confermate: [1] }, 'valore'],
  ];
  const testi = parseCopy(readFileSync('docs/copy-it.md', 'utf8'));
  for (const [dati, codice] of casi) {
    assert.deepEqual(Object.values(validaPagina(dati).errori), [codice], JSON.stringify(dati));
    assert.ok(testi[`area.diario.errore.${codice}`], codice);
  }
  for (const codice of ['pagina_vuota', 'ultima', 'foto_grande', 'foto_formato']) assert.ok(testi[`area.diario.errore.${codice}`], codice);
  assert.deepEqual(validaPagina({}, { nuova: true }).errori, { titolo: 'vuoto' });
  assert.equal(validaPagina({ testo: 'x'.repeat(450) }).valori.testo.length, 450);
});

test('a page after a change: photo names, descriptions, checked notes', () => {
  const { valori } = validaPagina({ foto: [{ percorso: `${UUID}.heic`, didascalia: 'Una barca' }, { file: './mare.jpg' }], confermate: ['Uno.', 'altro'] });
  const p = applicaPagina(PAGINA, valori);
  assert.deepEqual(p.foto, [{ file: `./foto-${UUID}.jpg`, alt: 'Una barca', didascalia: 'Una barca' }, { file: './mare.jpg', alt: 'Il mare' }]);
  assert.equal(fileDaPercorso(`${UUID}.png`), p.foto[0].file);
  assert.deepEqual(p.da_confermare, ['Due.']);
  assert.ok(!('confermate' in p));
  assert.equal(paginaVuota(applicaPagina(PAGINA, { testo: null, foto: [] })), true);
  assert.equal(paginaVuota({ ...PAGINA, testo: '', foto: [], audio: true }), false);
});

test('only what is different is sent', () => {
  const stessa = { titolo: 'Il mare', testo: 'Ciao.', pubblicata: true, foto: [{ file: './mare.jpg', didascalia: 'Onde', alt: 'Il mare' }], confermate: [] };
  const cambia = (v) => Object.keys(paginaCambiata(PAGINA, validaPagina({ ...stessa, ...v }).valori));
  assert.deepEqual(cambia({}), []);
  assert.deepEqual(cambia({ testo: null }), ['testo']);
  assert.deepEqual(cambia({ foto: [] }), ['foto']);
  assert.deepEqual(cambia({ confermate: ['Due.'], pubblicata: false }).sort(), ['confermate', 'pubblicata']);
  // The box of a default description is empty: that is not a change.
  const titolata = { ...PAGINA, foto: [{ file: './mare.jpg', alt: 'Il mare' }] };
  assert.deepEqual(paginaCambiata(titolata, validaPagina({ foto: [{ file: './mare.jpg', alt: '' }] }).valori), {});
});

test('the order: pages she did not see keep their place, unknown ones are left out', () => {
  assert.deepEqual(applicaOrdine(['a', 'b', 'c'], ['c', 'a', 'b']), ['c', 'a', 'b']);
  assert.deepEqual(applicaOrdine(['a', 'b', 'nuova', 'c'], ['c', 'b', 'a', 'sparita']), ['c', 'b', 'nuova', 'a']);
  assert.deepEqual(applicaOrdine(['nuova', 'a', 'b'], ['b', 'a']), ['nuova', 'b', 'a']);
  assert.deepEqual([[], ['a', 'a'], [1], 'a', null].map(ordineValido), [false, false, false, false, false]);
  assert.deepEqual(inOrdine([{ id: 'b', ordine: 10 }, { id: 'a', ordine: 10 }, { id: 'c', ordine: 5 }]).map((p) => p.id), ['c', 'a', 'b']);
  assert.deepEqual([prossimoOrdine([]), prossimoOrdine([{ ordine: 110 }]), prossimoOrdine([{ ordine: 115 }])], [10, 120, 120]);
});
