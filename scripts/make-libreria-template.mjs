#!/usr/bin/env node
// Writes the library sheet template (0.5.6-T5, D182, D198) to
// docs/libreria/libreria-quadri.xlsx. The file is committed; run this script
// again only when the columns or the instructions change.
//   node scripts/make-libreria-template.mjs [output.xlsx]
import ExcelJS from 'exceljs';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { COLONNE, TAB_ISTRUZIONI, TAB_QUADRI } from './libreria.mjs';

export const DEFAULT_OUTPUT = 'docs/libreria/libreria-quadri.xlsx';
export const LAST_ROW = 500;
// Fixed, so regenerating the file changes nothing a reader can see.
const FIXED_DATE = new Date(Date.UTC(2026, 9, 29));

const WIDTHS = [26, 28, 8, 26, 14, 14, 14, 11, 12, 28, 16, 15, 44, 60];
const WRAPPED = [13, 14];
const YES_NO = '"sì,no"';

/** The text of the tab "Istruzioni", one paragraph per row. */
export const ISTRUZIONI = [
  'Come compilare il foglio dei quadri',
  'Una riga per ogni quadro. Non cambiare i nomi delle colonne. Solo Foto e Titolo sono obbligatori: le altre celle si possono lasciare vuote.',
  'Foto: il nome esatto del file della foto, con l\'estensione (per esempio IMG_1234.jpg). Vanno bene anche le foto dell\'iPhone (.heic).',
  'Titolo: il titolo del quadro. Se un quadro con lo stesso titolo è già sul sito, viene sostituito da questa riga.',
  'Anno: quattro cifre, per esempio 2019.',
  'Tecnica: come la scriveresti sotto il quadro, per esempio «Olio su tela».',
  'Larghezza (cm) e Altezza (cm): le misure in centimetri. Per un quadro tondo scrivi il diametro in Larghezza e scegli «tondo» in Forma.',
  'Forma, In vendita, Foto provvisoria, Foto piccola ok: scegli dal menu della cella.',
  'Prezzo (€): solo per i quadri in vendita, in euro, senza simboli (per esempio 450).',
  'Etichette: alcune parole separate da virgole, per esempio «paesaggio, neve, montagna».',
  'Foto provvisoria: «sì» se la foto andrà sostituita con una migliore, per esempio una presa dai social.',
  'Foto piccola ok: «sì» per accettare una foto piccola (meno di 1600 pixel sul lato lungo, o meno di 3000 per un quadro in vendita). Senza il «sì» la foto viene segnalata.',
  'Descrizione per chi non vede: una frase su cosa si vede nel quadro. Se la lasci vuota, il sito scrive «Dipinto di Marina Esempio» e il titolo.',
  'La mia storia: il racconto del quadro, con le tue parole.',
  'Quando hai finito, carica prima questo foglio e poi le foto (al massimo 100 file per volta).',
];

/** Drop-down and number rules for rows 2–500, keyed by header name. */
export const VALIDATIONS = {
  Anno: {
    type: 'whole',
    operator: 'between',
    formulae: [1900, 2100],
    errorTitle: 'Anno',
    error: 'Scrivi un anno di quattro cifre, tra 1900 e 2100.',
  },
  'Larghezza (cm)': positive('Scrivi la misura in centimetri, un numero maggiore di zero.'),
  'Altezza (cm)': positive('Scrivi la misura in centimetri, un numero maggiore di zero.'),
  Forma: list('"rettangolare,tondo"', 'Scegli «rettangolare» o «tondo» dal menu.'),
  'In vendita': list(YES_NO, 'Scegli «sì» o «no» dal menu.'),
  'Prezzo (€)': positive('Scrivi il prezzo in euro, un numero maggiore di zero.'),
  'Foto provvisoria': list(YES_NO, 'Scegli «sì» o «no» dal menu.'),
  'Foto piccola ok': list(YES_NO, 'Scegli «sì» o «no» dal menu.'),
};

function positive(error) {
  return { type: 'decimal', operator: 'greaterThan', formulae: [0], errorTitle: 'Numero', error };
}

function list(formula, error) {
  return { type: 'list', allowBlank: true, formulae: [formula], errorTitle: 'Scegli dal menu', error };
}

export async function buildTemplate() {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Sito di Marina Esempio';
  workbook.lastModifiedBy = 'Sito di Marina Esempio';
  workbook.created = FIXED_DATE;
  workbook.modified = FIXED_DATE;

  const quadri = workbook.addWorksheet(TAB_QUADRI, { views: [{ state: 'frozen', ySplit: 1 }] });
  quadri.columns = COLONNE.map((header, i) => ({ header, key: `c${i + 1}`, width: WIDTHS[i] }));
  quadri.getRow(1).font = { bold: true };
  for (const n of WRAPPED) quadri.getColumn(n).alignment = { wrapText: true, vertical: 'top' };
  quadri.getRow(1).alignment = { vertical: 'top' };
  COLONNE.forEach((header, i) => {
    const rule = VALIDATIONS[header];
    if (!rule) return;
    for (let row = 2; row <= LAST_ROW; row += 1) {
      quadri.getCell(row, i + 1).dataValidation = { allowBlank: true, showErrorMessage: true, errorStyle: 'stop', ...rule };
    }
  });

  const istruzioni = workbook.addWorksheet(TAB_ISTRUZIONI);
  istruzioni.getColumn(1).width = 110;
  ISTRUZIONI.forEach((text, i) => {
    const cell = istruzioni.getCell(i + 1, 1);
    cell.value = text;
    cell.alignment = { wrapText: true, vertical: 'top' };
    if (i === 0) cell.font = { bold: true, size: 14 };
  });
  return workbook;
}

export async function writeTemplate(outPath = DEFAULT_OUTPUT) {
  mkdirSync(dirname(outPath), { recursive: true });
  const workbook = await buildTemplate();
  await workbook.xlsx.writeFile(outPath);
  return outPath;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const out = await writeTemplate(process.argv[2] ?? DEFAULT_OUTPUT);
  console.log(`Wrote ${out}`);
}
