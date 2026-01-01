// The library sheet (0.5.6-T5, D182, D198): one .xlsx with one row per painting,
// uploaded to uploads/inbox/ together with the photos. This module only reads
// the sheet into rows; scripts/process-uploads.mjs matches the rows to photos.
// The template is built by scripts/make-libreria-template.mjs.
import ExcelJS from 'exceljs';
import { basename } from 'node:path';
import { parseDetails, parsePrezzo, stripAccents } from './process-uploads.mjs';

export const TAB_QUADRI = 'Quadri';
export const TAB_ISTRUZIONI = 'Istruzioni';

/** The columns of the tab "Quadri", in order (D198). */
export const COLONNE = [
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

/** "Larghezza (cm)" → "larghezza (cm)": the key a header is looked up by. */
const headerKey = (text) => stripAccents(String(text)).toLowerCase().replace(/\s+/g, ' ').trim();

/** The text of a cell: a number, text, rich text, a formula result or a link; trimmed. */
export function cellText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(Number(value.toPrecision(12)));
  if (typeof value === 'boolean') return value ? 'sì' : 'no';
  if (value instanceof Date) return '';
  if (Array.isArray(value.richText)) return value.richText.map((part) => part.text ?? '').join('').trim();
  if ('result' in value) return cellText(value.result);
  if ('text' in value) return cellText(value.text);
  return '';
}

/** A single-line value: line breaks inside a cell become spaces. */
const oneLine = (text) => text.replace(/\s*[\r\n]+\s*/g, ' ').trim();

/**
 * Reads the tab "Quadri" (or the first tab that is not "Istruzioni") of a sheet.
 * Returns { file, rows, skipped, warnings }; `rows` are
 * { riga, foto, fields, story, fotoPiccolaOk, warnings } in sheet order, with
 * `riga` the row number in the sheet (the header is row 1). Empty rows are
 * skipped silently; a row without Foto or Titolo is reported in `warnings` and
 * counted in `skipped`.
 * @throws when the file is not a readable sheet or lacks the Foto or Titolo column
 */
export async function readLibreria(filePath) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const sheet = workbook.getWorksheet(TAB_QUADRI) ?? workbook.worksheets.find((w) => w.name !== TAB_ISTRUZIONI);
  if (!sheet) throw new Error(`nessun foglio «${TAB_QUADRI}»`);

  const columns = new Map();
  sheet.getRow(1).eachCell((cell, n) => {
    const key = headerKey(cellText(cell.value));
    if (key && !columns.has(key)) columns.set(key, n);
  });
  for (const required of ['Foto', 'Titolo']) {
    if (!columns.has(headerKey(required))) throw new Error(`manca la colonna «${required}»`);
  }

  const rows = [];
  const warnings = [];
  let skipped = 0;
  for (let n = 2; n <= sheet.rowCount; n += 1) {
    const row = sheet.getRow(n);
    const cell = {};
    for (const name of COLONNE) {
      const at = columns.get(headerKey(name));
      cell[name] = at ? cellText(row.getCell(at).value) : '';
    }
    if (COLONNE.every((name) => !cell[name])) continue;
    if (!cell.Foto || !cell.Titolo) {
      if (!cell.Foto) warnings.push(`riga ${n}: manca la foto`);
      if (!cell.Titolo) warnings.push(`riga ${n}: manca il titolo`);
      skipped += 1;
      continue;
    }
    rows.push(rowFromCells(n, cell));
  }
  return { file: basename(filePath), rows, skipped, warnings };
}

/** One row → the same fields the details file gives, through the same parser (parseDetails). */
function rowFromCells(riga, cell) {
  const warnings = [];
  const forma = oneLine(cell.Forma);
  const tondo = stripAccents(forma.toLowerCase()) === 'tondo';
  const larghezza = oneLine(cell['Larghezza (cm)']);
  const altezza = oneLine(cell['Altezza (cm)']);
  let dimensioni = '';
  if (larghezza && altezza) dimensioni = `${larghezza} x ${altezza}`;
  else if (tondo && (larghezza || altezza)) dimensioni = `${larghezza || altezza} x ${larghezza || altezza}`;
  else if (larghezza || altezza) warnings.push('dimensioni incomplete: servono larghezza e altezza (campo omesso)');

  const lines = [
    ['titolo', oneLine(cell.Titolo)],
    ['anno', oneLine(cell.Anno)],
    ['tecnica', oneLine(cell.Tecnica)],
    ['dimensioni', dimensioni],
    ['forma', forma],
    ['in_vendita', oneLine(cell['In vendita'])],
    ['etichette', oneLine(cell.Etichette)],
    ['provvisoria', oneLine(cell['Foto provvisoria'])],
    ['foto_piccola', oneLine(cell['Foto piccola ok'])],
    ['alt', oneLine(cell['Descrizione per chi non vede'])],
  ]
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}: ${value}`);
  const story = cell['La mia storia'].replace(/\r\n?/g, '\n').trim();
  const parsed = parseDetails([...lines, ...(story ? ['---', story] : [])].join('\n'));
  warnings.push(...parsed.warnings);

  const fields = { ...parsed.fields };
  const prezzo = oneLine(cell['Prezzo (€)']);
  if (prezzo) {
    const eur = parsePrezzo(prezzo);
    if (eur) fields.prezzo_eur = eur;
    else warnings.push(`prezzo non valido: «${prezzo}» (campo omesso)`);
  } else if (fields.in_vendita === true) {
    warnings.push('«In vendita» senza un prezzo valido (prezzo omesso)');
  }
  return {
    riga,
    foto: oneLine(cell.Foto),
    fields,
    story: parsed.story,
    fotoPiccolaOk: parsed.fotoPiccolaOk === true,
    warnings: warnings.map((w) => `riga ${riga}: ${w}`),
  };
}
