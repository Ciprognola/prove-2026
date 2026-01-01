// 0.5.6-T5: the library sheet (D182, D198) read by scripts/libreria.mjs and used by processInbox.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import sharp from 'sharp';
import { parseMarker } from './arrivi.mjs';
import { folderArchive } from './archivio-foto.mjs';
import { COLONNE, readLibreria } from './libreria.mjs';
import { contaFotoPiccole, parseIndexMd, prTitle, processInbox, renderPrBody } from './process-uploads.mjs';

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'uploads-libreria-'));
  const inboxDir = join(root, 'inbox');
  const contentDir = join(root, 'quadri');
  mkdirSync(inboxDir);
  mkdirSync(contentDir);
  return { root, inboxDir, contentDir, archive: folderArchive(join(root, 'archivio')) };
}

async function writeImage(path, width = 400, height = 300) {
  await sharp({ create: { width, height, channels: 3, background: '#c0a080' } }).jpeg().toFile(path);
}

/** A sheet like the template: tab "Quadri", the header row, then one row per object (keys are header names). */
async function writeSheet(path, rows, { header = COLONNE, tab = 'Quadri' } = {}) {
  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet(tab);
  ws.addRow(header);
  for (const row of rows) ws.addRow(header.map((name) => row[name] ?? null));
  await workbook.xlsx.writeFile(path);
}

const readIndex = (contentDir, folder) => parseIndexMd(readFileSync(join(contentDir, folder, 'index.md'), 'utf8'));

/** Five paintings, listed in an order that is not the file-name order. */
const FIVE = [
  {
    Foto: 'IMG_0003.jpg',
    Titolo: 'Terzo sole',
    Anno: 2019,
    Tecnica: 'Olio su tela',
    'Larghezza (cm)': 30.5,
    'Altezza (cm)': 40,
    Forma: 'rettangolare',
    'In vendita': 'sì',
    'Prezzo (€)': 450,
    Etichette: 'Paesaggio, neve,  Montagna',
    'Foto provvisoria': 'sì',
    'Descrizione per chi non vede': 'Un sole rosso su una montagna',
    'La mia storia': 'Prima riga.\n\nSeconda riga.',
  },
  { Foto: 'IMG_0001.jpg', Titolo: 'Primo specchio', Forma: 'tondo', 'Larghezza (cm)': 40 },
  { Foto: 'img_0002.JPG', Titolo: 'Secondo ulivo', Anno: 2021, Tecnica: 'Acrilico' },
  { Foto: 'IMG_0004.jpg', Titolo: 'Quarto vento', 'In vendita': 'sì' },
  { Foto: 'IMG_0005.jpg', Titolo: 'Quinta nebbia', 'Foto piccola ok': 'sì' },
];

async function fiveSetup(photos = ['IMG_0001.jpg', 'IMG_0002.jpg', 'IMG_0003.jpg', 'IMG_0004.jpg', 'IMG_0005.jpg']) {
  const ctx = setup();
  await writeSheet(join(ctx.inboxDir, 'Libreria.xlsx'), FIVE);
  for (const name of photos) await writeImage(join(ctx.inboxDir, name));
  return ctx;
}

// ------------------------------------------------------------ the sheet reader

test('readLibreria: every column becomes the same field as in the details file', async () => {
  const { inboxDir } = setup();
  await writeSheet(join(inboxDir, 'a.xlsx'), [FIVE[0]]);
  const { file, rows, skipped, warnings } = await readLibreria(join(inboxDir, 'a.xlsx'));
  assert.deepEqual([file, skipped, warnings], ['a.xlsx', 0, []]);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    riga: 2,
    foto: 'IMG_0003.jpg',
    fields: {
      titolo: 'Terzo sole',
      anno: 2019,
      tecnica: 'Olio su tela',
      dimensioni_cm: { larghezza: 30.5, altezza: 40 },
      forma: 'rettangolare',
      in_vendita: true,
      prezzo_eur: 450,
      etichette: ['paesaggio', 'neve', 'montagna'],
      foto_provvisoria: true,
      alt: 'Un sole rosso su una montagna',
    },
    story: 'Prima riga.\n\nSeconda riga.',
    fotoPiccolaOk: false,
    warnings: [],
  });
});

test('readLibreria: text, numbers and rich text cells are all read, and trimmed', async () => {
  const { inboxDir } = setup();
  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet('Quadri');
  ws.addRow(COLONNE);
  const row = ws.addRow([]);
  row.getCell(1).value = '  IMG_1.heic  ';
  row.getCell(2).value = { richText: [{ text: 'Barca ', font: { bold: true } }, { text: 'sul lago' }] };
  row.getCell(3).value = '2020';
  row.getCell(5).value = '30,5';
  row.getCell(6).value = 40;
  row.getCell(9).value = '90,50 €';
  row.getCell(8).value = 'Sì';
  row.getCell(12).value = ' SÌ ';
  await workbook.xlsx.writeFile(join(inboxDir, 'a.xlsx'));
  const { rows } = await readLibreria(join(inboxDir, 'a.xlsx'));
  assert.equal(rows[0].foto, 'IMG_1.heic');
  assert.equal(rows[0].fields.titolo, 'Barca sul lago');
  assert.equal(rows[0].fields.anno, 2020);
  assert.deepEqual(rows[0].fields.dimensioni_cm, { larghezza: 30.5, altezza: 40 });
  assert.equal(rows[0].fields.prezzo_eur, 90.5);
  assert.equal(rows[0].fields.in_vendita, true);
  assert.equal(rows[0].fotoPiccolaOk, true);
});

test('readLibreria: empty rows are skipped; a row without Foto or Titolo is reported and skipped', async () => {
  const { inboxDir } = setup();
  await writeSheet(join(inboxDir, 'a.xlsx'), [
    { Foto: 'a.jpg', Titolo: 'A' },
    {},
    { Titolo: 'Senza foto' },
    { Foto: 'senza-titolo.jpg' },
    { Anno: 2020 },
    { Foto: 'b.jpg', Titolo: 'B' },
  ]);
  const { rows, skipped, warnings } = await readLibreria(join(inboxDir, 'a.xlsx'));
  assert.deepEqual(rows.map((r) => [r.riga, r.foto]), [[2, 'a.jpg'], [7, 'b.jpg']]);
  assert.equal(skipped, 3);
  assert.deepEqual(warnings, ['riga 4: manca la foto', 'riga 5: manca il titolo', 'riga 6: manca la foto', 'riga 6: manca il titolo']);
});

test('readLibreria: a round painting may give only Larghezza; a rectangle needs both sizes', async () => {
  const { inboxDir } = setup();
  await writeSheet(join(inboxDir, 'a.xlsx'), [
    { Foto: 'a.jpg', Titolo: 'A', Forma: 'tondo', 'Larghezza (cm)': 40 },
    { Foto: 'b.jpg', Titolo: 'B', Forma: 'Tondo', 'Altezza (cm)': 25 },
    { Foto: 'c.jpg', Titolo: 'C', 'Larghezza (cm)': 40 },
    { Foto: 'd.jpg', Titolo: 'D', Forma: 'tondo', 'Larghezza (cm)': 40, 'Altezza (cm)': 42 },
  ]);
  const { rows } = await readLibreria(join(inboxDir, 'a.xlsx'));
  assert.deepEqual(rows[0].fields, { titolo: 'A', forma: 'tondo', dimensioni_cm: { larghezza: 40, altezza: 40 } });
  assert.deepEqual(rows[1].fields.dimensioni_cm, { larghezza: 25, altezza: 25 });
  assert.equal(rows[2].fields.dimensioni_cm, undefined);
  assert.match(rows[2].warnings[0], /^riga 4: dimensioni incomplete/);
  assert.deepEqual(rows[3].fields.dimensioni_cm, { larghezza: 40, altezza: 42 });
});

test('readLibreria: "In vendita" without a price warns as the file name does; an invalid price is omitted', async () => {
  const { inboxDir } = setup();
  await writeSheet(join(inboxDir, 'a.xlsx'), [
    { Foto: 'a.jpg', Titolo: 'A', 'In vendita': 'sì' },
    { Foto: 'b.jpg', Titolo: 'B', 'In vendita': 'sì', 'Prezzo (€)': 'tanto' },
    { Foto: 'c.jpg', Titolo: 'C', 'In vendita': 'no', 'Prezzo (€)': 100 },
    { Foto: 'd.jpg', Titolo: 'D', 'In vendita': 'forse', Anno: 'duemila', Forma: 'ovale' },
  ]);
  const { rows } = await readLibreria(join(inboxDir, 'a.xlsx'));
  assert.deepEqual(rows[0].warnings, ['riga 2: «In vendita» senza un prezzo valido (prezzo omesso)']);
  assert.equal(rows[0].fields.prezzo_eur, undefined);
  assert.deepEqual(rows[1].warnings, ['riga 3: prezzo non valido: «tanto» (campo omesso)']);
  assert.equal(rows[2].fields.in_vendita, false);
  assert.equal(rows[3].warnings.length, 3);
  assert.match(rows[3].warnings.join(' | '), /anno non valido.*forma non valida.*in_vendita non valido/);
});

test('readLibreria: columns are found by name, in any order; the Foto and Titolo columns are required', async () => {
  const { inboxDir } = setup();
  await writeSheet(join(inboxDir, 'a.xlsx'), [{ Foto: 'a.jpg', Titolo: 'A', Anno: 2020 }], { header: ['Anno', 'Titolo', 'Foto'] });
  const { rows } = await readLibreria(join(inboxDir, 'a.xlsx'));
  assert.deepEqual([rows[0].foto, rows[0].fields], ['a.jpg', { titolo: 'A', anno: 2020 }]);
  await writeSheet(join(inboxDir, 'b.xlsx'), [{ Foto: 'a.jpg' }], { header: ['Foto', 'Anno'] });
  await assert.rejects(readLibreria(join(inboxDir, 'b.xlsx')), /manca la colonna «Titolo»/);
  writeFileSync(join(inboxDir, 'c.xlsx'), 'non è un foglio');
  await assert.rejects(readLibreria(join(inboxDir, 'c.xlsx')));
});

// -------------------------------------------------------------- processInbox

test('sheet: all fields set, etichette included, and the story as the body', async () => {
  const { inboxDir, contentDir, archive } = await fiveSetup();
  const { entries, warnings } = await processInbox({ inboxDir, contentDir, archive, today: '2026-10-29' });
  assert.equal(entries.length, 5);
  assert.deepEqual(warnings.filter((w) => !/misure|IMG_000/.test(w)), ['riga 5: «In vendita» senza un prezzo valido (prezzo omesso)']);
  const { data, body } = readIndex(contentDir, '01-terzo-sole');
  assert.deepEqual(
    [data.titolo, data.anno, data.tecnica, data.dimensioni_cm, data.forma, data.in_vendita, data.prezzo_eur, data.etichette, data.foto_provvisoria, data.alt],
    ['Terzo sole', 2019, 'Olio su tela', { larghezza: 30.5, altezza: 40 }, 'rettangolare', true, 450, ['paesaggio', 'neve', 'montagna'], true, 'Un sole rosso su una montagna'],
  );
  assert.equal(body, 'Prima riga.\n\nSeconda riga.');
  // The painting is for sale, so it also has its zoom photo.
  assert.deepEqual(readdirSync(join(contentDir, '01-terzo-sole')).sort(), ['alta-qualita.jpg', 'index.md', 'originale.jpg']);
  // The default alt text still applies when the cell is empty.
  assert.equal(readIndex(contentDir, '03-secondo-ulivo').data.alt, 'Dipinto di Marina Esempio: Secondo ulivo');
});

test('sheet: new paintings are numbered in sheet order, after the highest number already on the site', async () => {
  const { inboxDir, contentDir, archive } = await fiveSetup();
  mkdirSync(join(contentDir, '07-vecchio'));
  const { entries } = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(entries.map((e) => [e.numero, e.folder]), [
    [8, '08-terzo-sole'],
    [9, '09-primo-specchio'],
    [10, '10-secondo-ulivo'],
    [11, '11-quarto-vento'],
    [12, '12-quinta-nebbia'],
  ]);
});

test('sheet: a photo is matched by file name ignoring case; the extension counts', async () => {
  const { inboxDir, contentDir, archive } = await fiveSetup();
  // "img_0002.JPG" in the sheet, "IMG_0002.jpg" in the inbox: matched. A row naming
  // another extension is not.
  await writeSheet(join(inboxDir, 'Libreria.xlsx'), [FIVE[2], { Foto: 'IMG_0001.png', Titolo: 'Altro' }]);
  const { entries, warnings } = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(entries.map((e) => e.titolo), ['Secondo ulivo']);
  assert.ok(warnings.includes('riga 3: foto «IMG_0001.png» non trovata, caricala e la riga verrà elaborata'));
});

test('sheet: the row wins over a file name in the D73 format', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeSheet(join(inboxDir, 'a.xlsx'), [{ Foto: 'Barca-Olio-50x70.jpg', Titolo: 'La barca', Tecnica: 'Acrilico' }]);
  await writeImage(join(inboxDir, 'Barca-Olio-50x70.jpg'), 500, 700);
  await processInbox({ inboxDir, contentDir, archive });
  const { data } = readIndex(contentDir, '01-la-barca');
  assert.deepEqual([data.titolo, data.tecnica, data.dimensioni_cm], ['La barca', 'Acrilico', { larghezza: 50, altezza: 70 }]);
});

test('sheet: a row whose photo is missing waits with a warning, and the sheet stays', async () => {
  const { inboxDir, contentDir, archive } = await fiveSetup(['IMG_0001.jpg', 'IMG_0003.jpg', 'IMG_0004.jpg', 'IMG_0005.jpg']);
  const { entries, warnings, sheets } = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(entries.map((e) => e.titolo), ['Terzo sole', 'Primo specchio', 'Quarto vento', 'Quinta nebbia']);
  assert.ok(warnings.includes('riga 4: foto «img_0002.JPG» non trovata, caricala e la riga verrà elaborata'));
  assert.deepEqual(readdirSync(inboxDir), ['Libreria.xlsx']);
  assert.deepEqual(sheets, [{ file: 'Libreria.xlsx', elaborate: 4, rimaste: 1 }]);
});

test('sheet: a photo the sheet does not name stays in the inbox with a warning', async () => {
  const { inboxDir, contentDir, archive } = await fiveSetup();
  await writeImage(join(inboxDir, 'Extra-Olio-30x40.jpg'));
  writeFileSync(join(inboxDir, 'Extra-Olio-30x40.txt'), 'titolo: Extra');
  const { entries, warnings, leftovers } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(entries.length, 5);
  assert.ok(warnings.includes('Extra-Olio-30x40.jpg: foto non presente nel foglio, lasciata nella cartella'));
  assert.deepEqual(readdirSync(inboxDir).sort(), ['Extra-Olio-30x40.jpg', 'Extra-Olio-30x40.txt']);
  assert.deepEqual(leftovers.sort(), ['Extra-Olio-30x40.jpg', 'Extra-Olio-30x40.txt']);
  assert.equal(readdirSync(contentDir).length, 5);
});

test('sheet: without a sheet an unnamed photo is processed as before', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'Extra-Olio-30x40.jpg'));
  const { entries, sheets } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(entries.length, 1);
  assert.deepEqual(sheets, []);
});

test('sheet: a title already on the site replaces that painting and keeps its number (D82)', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'Silenzio-Olio-30x40.jpg'));
  await writeImage(join(inboxDir, 'Mare-Olio-30x40.jpg'));
  await processInbox({ inboxDir, contentDir, archive, today: '2026-10-01' });
  // Numbered in file-name order: Mare first.
  assert.deepEqual(readdirSync(contentDir).sort(), ['01-mare', '02-silenzio']);

  await writeSheet(join(inboxDir, 'a.xlsx'), [
    { Foto: 'nuova.jpg', Titolo: 'Mare', Anno: 2022, Tecnica: 'Acrilico' },
    { Foto: 'terza.jpg', Titolo: 'Terza' },
  ]);
  await writeImage(join(inboxDir, 'nuova.jpg'));
  await writeImage(join(inboxDir, 'terza.jpg'));
  const { entries } = await processInbox({ inboxDir, contentDir, archive, today: '2026-10-29' });
  assert.deepEqual(entries.map((e) => [e.azione, e.folder]), [['aggiornato', '01-mare'], ['nuovo', '03-terza']]);
  const { data } = readIndex(contentDir, '01-mare');
  assert.deepEqual([data.numero, data.anno, data.tecnica, data.pubblicato_il], [1, 2022, 'Acrilico', '2026-10-01']);
});

test('sheet: two rows with one title: the last wins, with the usual warning', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeSheet(join(inboxDir, 'a.xlsx'), [
    { Foto: 'a.jpg', Titolo: 'Doppio', Anno: 2001 },
    { Foto: 'b.jpg', Titolo: 'Doppio', Anno: 2002 },
  ]);
  await writeImage(join(inboxDir, 'a.jpg'));
  await writeImage(join(inboxDir, 'b.jpg'));
  const { entries, warnings, sheets } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(entries.length, 1);
  assert.equal(readIndex(contentDir, '01-doppio').data.anno, 2002);
  assert.ok(warnings.some((w) => /b\.jpg: stesso titolo di un altro file di questa consegna, vale l'ultimo/.test(w)));
  assert.deepEqual(sheets, [{ file: 'a.xlsx', elaborate: 2, rimaste: 0 }]);
  assert.deepEqual(readdirSync(inboxDir), []);
});

test('sheet: a details .txt for the same photo still overrides the row', async () => {
  const { inboxDir, contentDir, archive } = await fiveSetup();
  writeFileSync(join(inboxDir, 'IMG_0002.txt'), 'tecnica: Tempera\nanno: 1999\n---\nLa storia dal file.');
  writeFileSync(join(inboxDir, 'IMG_0003.txt'), 'tecnica: Tempera');
  await processInbox({ inboxDir, contentDir, archive });
  const second = readIndex(contentDir, '03-secondo-ulivo');
  assert.deepEqual([second.data.tecnica, second.data.anno, second.data.titolo, second.body], ['Tempera', 1999, 'Secondo ulivo', 'La storia dal file.']);
  // A file without a story section keeps the row's story.
  const third = readIndex(contentDir, '01-terzo-sole');
  assert.deepEqual([third.data.tecnica, third.body], ['Tempera', 'Prima riga.\n\nSeconda riga.']);
  assert.deepEqual(readdirSync(inboxDir), []);
});

test('sheet: "Foto piccola ok" accepts a small photo; the others are flagged', async () => {
  const { inboxDir, contentDir, archive } = await fiveSetup();
  const { fotoPiccole } = await processInbox({ inboxDir, contentDir, archive });
  // 400 px photos: all small. Terzo sole and Quarto vento are for sale (3000 px), the others need 1600 px.
  assert.equal(fotoPiccole.length, 5);
  assert.deepEqual(fotoPiccole.filter((f) => f.accettata).map((f) => f.titolo), ['Quinta nebbia']);
  assert.deepEqual(contaFotoPiccole(fotoPiccole), { totale: 5, accettate: 1 });
  // And not stored.
  assert.doesNotMatch(readFileSync(join(contentDir, '05-quinta-nebbia', 'index.md'), 'utf8'), /piccola/);
});

test('sheet: a round painting and a painting for sale without a price', async () => {
  const { inboxDir, contentDir, archive } = await fiveSetup();
  const { warnings } = await processInbox({ inboxDir, contentDir, archive });
  const tondo = readIndex(contentDir, '02-primo-specchio').data;
  assert.deepEqual([tondo.forma, tondo.dimensioni_cm], ['tondo', { larghezza: 40, altezza: 40 }]);
  const venduto = readIndex(contentDir, '04-quarto-vento').data;
  assert.deepEqual([venduto.in_vendita, venduto.prezzo_eur], [true, undefined]);
  assert.ok(warnings.includes('riga 5: «In vendita» senza un prezzo valido (prezzo omesso)'));
});

test('sheet: it leaves the inbox when every row is done, with the Foglio line and the title', async () => {
  const { inboxDir, contentDir, archive } = await fiveSetup();
  const result = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(readdirSync(inboxDir), []);
  assert.deepEqual(result.sheets, [{ file: 'Libreria.xlsx', elaborate: 5, rimaste: 0 }]);
  assert.equal(prTitle(result.entries, result.hqUpdates, { libreria: true }), 'Libreria: 5 quadri');
  assert.equal(prTitle(result.entries, result.hqUpdates), 'Nuovi quadri: 5 dipinti');
  const body = renderPrBody(result.entries, result.warnings, { sheets: result.sheets });
  assert.match(body, /^Foglio Libreria\.xlsx: 5 righe elaborate, 0 rimaste$/m);
});

test('sheet: a sheet with rows left says so in the PR body; a skipped row counts as left', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeSheet(join(inboxDir, 'a.xlsx'), [
    { Foto: 'a.jpg', Titolo: 'A' },
    { Foto: 'b.jpg', Titolo: 'B' },
    { Titolo: 'Senza foto' },
  ]);
  await writeImage(join(inboxDir, 'a.jpg'));
  const result = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(result.sheets, [{ file: 'a.xlsx', elaborate: 1, rimaste: 2 }]);
  assert.deepEqual(readdirSync(inboxDir), ['a.xlsx']);
  assert.match(renderPrBody(result.entries, result.warnings, { sheets: result.sheets }), /^Foglio a\.xlsx: 1 righe elaborate, 2 rimaste$/m);
  assert.ok(result.warnings.includes('riga 4: manca la foto'));
});

test('sheet: two pushes, the first with half the photos, a re-run with all, give one complete result', async () => {
  // Run 1: the sheet and 3 of 5 photos. A pull request would hold 3 paintings.
  const first = await fiveSetup(['IMG_0001.jpg', 'IMG_0003.jpg', 'IMG_0005.jpg']);
  const run1 = await processInbox(first);
  assert.deepEqual(run1.entries.map((e) => e.folder), ['01-terzo-sole', '02-primo-specchio', '03-quinta-nebbia']);
  assert.deepEqual(run1.sheets, [{ file: 'Libreria.xlsx', elaborate: 3, rimaste: 2 }]);
  assert.deepEqual(readdirSync(first.inboxDir), ['Libreria.xlsx']);

  // Run 2: `dev` has not changed (the pull request is not merged) and the branch
  // `arrivi` now holds every file, so the whole inbox is processed again from scratch.
  const second = await fiveSetup();
  const run2 = await processInbox(second);
  assert.deepEqual(run2.entries.map((e) => e.folder), [
    '01-terzo-sole',
    '02-primo-specchio',
    '03-secondo-ulivo',
    '04-quarto-vento',
    '05-quinta-nebbia',
  ]);
  assert.deepEqual(run2.sheets, [{ file: 'Libreria.xlsx', elaborate: 5, rimaste: 0 }]);
  assert.deepEqual(readdirSync(second.inboxDir), []);
  // The paintings of run 1 are the same in run 2.
  for (const folder of ['01-terzo-sole', '02-primo-specchio']) {
    assert.equal(readFileSync(join(second.contentDir, folder, 'index.md'), 'utf8').split('pubblicato_il')[0], readFileSync(join(first.contentDir, folder, 'index.md'), 'utf8').split('pubblicato_il')[0]);
  }
});

test('sheet: an unreadable sheet stays with a warning, and the photos are left aside', async () => {
  const { inboxDir, contentDir, archive } = setup();
  writeFileSync(join(inboxDir, 'rotto.xlsx'), 'non è un foglio');
  await writeImage(join(inboxDir, 'a.jpg'));
  const { entries, warnings, sheets } = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(entries, []);
  assert.match(warnings[0], /^rotto\.xlsx: foglio non leggibile \(.+\), lasciato nella cartella$/);
  assert.ok(warnings.includes('a.jpg: foto non presente nel foglio, lasciata nella cartella'));
  assert.deepEqual(readdirSync(inboxDir).sort(), ['a.jpg', 'rotto.xlsx']);
  assert.deepEqual(sheets, [{ file: 'rotto.xlsx', elaborate: 0, rimaste: null }]);
});

test("sheet: Excel's lock file is not a sheet, and more sheets are read in name order", async () => {
  const { inboxDir, contentDir, archive } = setup();
  writeFileSync(join(inboxDir, '~$Libreria.xlsx'), 'lock');
  await writeSheet(join(inboxDir, 'b-seconda.xlsx'), [{ Foto: 'b.jpg', Titolo: 'Bi' }]);
  await writeSheet(join(inboxDir, 'a-prima.xlsx'), [{ Foto: 'a.jpg', Titolo: 'Ai' }]);
  await writeImage(join(inboxDir, 'a.jpg'));
  await writeImage(join(inboxDir, 'b.jpg'));
  const { entries, warnings } = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(entries.map((e) => e.folder), ['01-ai', '02-bi']);
  assert.ok(warnings.some((w) => /~\$Libreria\.xlsx/.test(w)));
  assert.deepEqual(readdirSync(inboxDir), ['~$Libreria.xlsx']);
});

test('sheet: a -HQ photo the sheet does not name still replaces the archived photo', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeSheet(join(inboxDir, 'a.xlsx'), [{ Foto: 'a.jpg', Titolo: 'Maiko', 'In vendita': 'sì', 'Prezzo (€)': 200 }]);
  await writeImage(join(inboxDir, 'a.jpg'));
  await processInbox({ inboxDir, contentDir, archive });
  await writeSheet(join(inboxDir, 'b.xlsx'), []);
  await writeImage(join(inboxDir, 'Maiko-HQ.jpg'), 3500, 2000);
  const { hqUpdates, warnings } = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(hqUpdates.map((h) => h.titolo), ['Maiko']);
  assert.deepEqual(warnings.filter((w) => /Maiko-HQ/.test(w)), []);
});

test('the PR body ends with the marker listing the files left over, only for the branch arrivi', async () => {
  const { inboxDir, contentDir, archive } = await fiveSetup(['IMG_0001.jpg', 'IMG_0003.jpg']);
  writeFileSync(join(inboxDir, 'nota.pdf'), 'x');
  const result = await processInbox({ inboxDir, contentDir, archive });
  const body = renderPrBody(result.entries, result.warnings, { sheets: result.sheets, arrivi: true, leftovers: result.leftovers });
  assert.deepEqual(parseMarker(body), ['Libreria.xlsx', 'nota.pdf']);
  assert.ok(body.trimEnd().endsWith('-->'));
  assert.match(body, /restano sul ramo `arrivi`/);
  assert.doesNotMatch(body, /svuota `uploads\/inbox\/`/);
  // On `dev` the PR empties the inbox itself: no marker, the old wording.
  const plain = renderPrBody(result.entries, result.warnings, { sheets: result.sheets, leftovers: result.leftovers });
  assert.equal(parseMarker(plain), null);
  assert.match(plain, /svuota `uploads\/inbox\/`/);
  assert.ok(existsSync(join(inboxDir, 'Libreria.xlsx')));
});
