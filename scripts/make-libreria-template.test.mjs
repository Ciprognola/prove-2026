import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import ExcelJS from 'exceljs';
import { DEFAULT_OUTPUT, LAST_ROW, writeTemplate } from './make-libreria-template.mjs';
import { readLibreria } from './libreria.mjs';

// Appendix B of the 0.5.6-T5 prompt, word for word.
const ISTRUZIONI = `Come compilare il foglio dei quadri
Una riga per ogni quadro. Non cambiare i nomi delle colonne. Solo Foto e Titolo sono obbligatori: le altre celle si possono lasciare vuote.
Foto: il nome esatto del file della foto, con l'estensione (per esempio IMG_1234.jpg). Vanno bene anche le foto dell'iPhone (.heic).
Titolo: il titolo del quadro. Se un quadro con lo stesso titolo è già sul sito, viene sostituito da questa riga.
Anno: quattro cifre, per esempio 2019.
Tecnica: come la scriveresti sotto il quadro, per esempio «Olio su tela».
Larghezza (cm) e Altezza (cm): le misure in centimetri. Per un quadro tondo scrivi il diametro in Larghezza e scegli «tondo» in Forma.
Forma, In vendita, Foto provvisoria, Foto piccola ok: scegli dal menu della cella.
Prezzo (€): solo per i quadri in vendita, in euro, senza simboli (per esempio 450).
Etichette: alcune parole separate da virgole, per esempio «paesaggio, neve, montagna».
Foto provvisoria: «sì» se la foto andrà sostituita con una migliore, per esempio una presa dai social.
Foto piccola ok: «sì» per accettare una foto piccola (meno di 1600 pixel sul lato lungo, o meno di 3000 per un quadro in vendita). Senza il «sì» la foto viene segnalata.
Descrizione per chi non vede: una frase su cosa si vede nel quadro. Se la lasci vuota, il sito scrive «Dipinto di Marina Esempio» e il titolo.
La mia storia: il racconto del quadro, con le tue parole.
Quando hai finito, carica prima questo foglio e poi le foto (al massimo 100 file per volta).`.split('\n');

const HEADERS = [
  'Foto',
  'Titolo',
  'Anno',
  'Tecnica',
  'Larghezza (cm)',
  'Altezza (cm)',
  'Forma',
  'In vendita',
  'Prezzo (€)',
  'Etichette',
  'Foto provvisoria',
  'Foto piccola ok',
  'Descrizione per chi non vede',
  'La mia storia',
];

let workbook;

before(async () => {
  const out = join(mkdtempSync(join(tmpdir(), 'libreria-')), 'libreria-quadri.xlsx');
  await writeTemplate(out);
  workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(out);
});

test('the template has the tabs Quadri and Istruzioni, in that order', () => {
  assert.deepEqual(workbook.worksheets.map((w) => w.name), ['Quadri', 'Istruzioni']);
});

test('Quadri: bold frozen header row with the 14 columns in order', () => {
  const ws = workbook.getWorksheet('Quadri');
  assert.deepEqual(HEADERS.map((_, i) => ws.getCell(1, i + 1).value), HEADERS);
  assert.equal(ws.getCell(1, 15).value, null);
  for (let i = 1; i <= HEADERS.length; i += 1) assert.equal(ws.getCell(1, i).font.bold, true, HEADERS[i - 1]);
  assert.equal(ws.views[0].state, 'frozen');
  assert.equal(ws.views[0].ySplit, 1);
  assert.ok(ws.getColumn(14).width > ws.getColumn(3).width);
  assert.equal(ws.getCell(2, 13).alignment.wrapText, true);
  assert.equal(ws.getCell(2, 14).alignment.wrapText, true);
});

test('Quadri: drop-downs and number rules cover rows 2–500, and only the right columns', () => {
  const ws = workbook.getWorksheet('Quadri');
  const rule = (header, row) => ws.getCell(row, HEADERS.indexOf(header) + 1).dataValidation;
  for (const row of [2, 250, LAST_ROW]) {
    assert.deepEqual([rule('Forma', row).type, rule('Forma', row).formulae], ['list', ['"rettangolare,tondo"']]);
    for (const header of ['In vendita', 'Foto provvisoria', 'Foto piccola ok']) {
      assert.deepEqual([rule(header, row).type, rule(header, row).formulae], ['list', ['"sì,no"']], header);
    }
    assert.deepEqual(
      [rule('Anno', row).type, rule('Anno', row).operator, rule('Anno', row).formulae],
      ['whole', 'between', [1900, 2100]],
    );
    for (const header of ['Larghezza (cm)', 'Altezza (cm)', 'Prezzo (€)']) {
      assert.deepEqual(
        [rule(header, row).type, rule(header, row).operator, rule(header, row).formulae],
        ['decimal', 'greaterThan', [0]],
        header,
      );
    }
  }
  assert.equal(rule('Anno', LAST_ROW + 1), undefined);
  for (const header of ['Foto', 'Titolo', 'Tecnica', 'Etichette', 'La mia storia']) assert.equal(rule(header, 2), undefined, header);
});

test('Istruzioni: exactly the text of Appendix B, one paragraph per row, column A wide and wrapped', () => {
  const ws = workbook.getWorksheet('Istruzioni');
  assert.equal(ws.rowCount, ISTRUZIONI.length);
  assert.deepEqual(ISTRUZIONI.map((_, i) => ws.getCell(i + 1, 1).value), ISTRUZIONI);
  assert.ok(ws.getColumn(1).width >= 100);
  assert.equal(ws.getCell(2, 1).alignment.wrapText, true);
});

// The public test copy leaves this file out, because its text has the artist's name (ADR-022).
const senzaFoglio = !existsSync('CLAUDE.md') && 'no committed template in the test copy';
test('the committed template has the same headers and instructions, and reads as a sheet with no rows', { skip: senzaFoglio }, async () => {
  assert.ok(existsSync(DEFAULT_OUTPUT), `${DEFAULT_OUTPUT} is missing: run node scripts/make-libreria-template.mjs`);
  const committed = new ExcelJS.Workbook();
  await committed.xlsx.readFile(DEFAULT_OUTPUT);
  const ws = committed.getWorksheet('Quadri');
  assert.deepEqual(HEADERS.map((_, i) => ws.getCell(1, i + 1).value), HEADERS);
  assert.deepEqual(committed.getWorksheet('Istruzioni').getColumn(1).values.slice(1), ISTRUZIONI);
  const { rows, skipped, warnings } = await readLibreria(DEFAULT_OUTPUT);
  assert.deepEqual([rows, skipped, warnings], [[], 0, []]);
});
