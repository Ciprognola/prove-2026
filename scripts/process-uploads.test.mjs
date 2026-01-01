import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import {
  ARCHIVE_MAX_BYTES,
  encodeArchivePhoto,
  encodeUnder,
  hqTitle,
  HALLWAY_MAX_BYTES,
  highestNumero,
  parseIndexMd,
  prTitle,
  parseDetails,
  parseEtichette,
  parseFilename,
  processInbox,
  removePlaceholders,
  renderIndexMd,
  renderPrBody,
  scanInbox,
  slugify,
  titleFromFilename,
  uniqueSlug,
} from './process-uploads.mjs';
import { folderArchive } from './archivio-foto.mjs';

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'uploads-'));
  const inboxDir = join(root, 'inbox');
  const contentDir = join(root, 'quadri');
  mkdirSync(inboxDir);
  mkdirSync(contentDir);
  return { inboxDir, contentDir, archive: folderArchive(join(root, 'archivio')) };
}

async function writeImage(path, width = 200, height = 100, extra = (s) => s) {
  await extra(sharp({ create: { width, height, channels: 3, background: '#c0a080' } })).toFile(path);
}

test('parseDetails reads every key and the story after ---', () => {
  const { fields, story, warnings } = parseDetails(
    [
      'titolo: Barca sul lago',
      'anno: 2021',
      'tecnica: Acrilico su tela',
      'dimensioni: 50 x 70',
      'forma: tondo',
      'alt: Una barca azzurra',
      'provvisoria: sì',
      '---',
      "Ho dipinto questa barca d'estate.",
      '',
      'Seconda riga.',
    ].join('\r\n'),
  );
  assert.deepEqual(fields, {
    titolo: 'Barca sul lago',
    anno: 2021,
    tecnica: 'Acrilico su tela',
    dimensioni_cm: { larghezza: 50, altezza: 70 },
    forma: 'tondo',
    alt: 'Una barca azzurra',
    foto_provvisoria: true,
  });
  assert.equal(story, "Ho dipinto questa barca d'estate.\n\nSeconda riga.");
  assert.deepEqual(warnings, []);
});

test('parseDetails accepts decimal commas, × and X in dimensioni', () => {
  assert.deepEqual(parseDetails('dimensioni: 30,5 × 40').fields.dimensioni_cm, { larghezza: 30.5, altezza: 40 });
  assert.deepEqual(parseDetails('dimensioni: 30X40,25').fields.dimensioni_cm, { larghezza: 30, altezza: 40.25 });
});

test('parseDetails turns invalid values and unknown keys into warnings', () => {
  const { fields, warnings } = parseDetails(
    ['anno: duemila', 'dimensioni: grande', 'forma: ovale', 'provvisoria: forse', 'colore: rosso', 'riga storta'].join('\n'),
  );
  assert.deepEqual(fields, {});
  assert.equal(warnings.length, 6);
  assert.match(warnings[0], /anno non valido/);
  assert.match(warnings[4], /Chiave sconosciuta/);
});

test('parseDetails: provvisoria accepts si and no', () => {
  assert.equal(parseDetails('provvisoria: si').fields.foto_provvisoria, true);
  assert.equal(parseDetails('provvisoria: No').fields.foto_provvisoria, false);
});

test('titleFromFilename removes the number prefix and capitalises', () => {
  assert.equal(titleFromFilename('08-segnaposto-ritratto.jpg'), 'Segnaposto ritratto');
  assert.equal(titleFromFilename('barca_sul-lago.PNG'), 'Barca sul lago');
  assert.equal(titleFromFilename('12.jpg'), 'Senza titolo');
});

test('slugify removes accents and punctuation; uniqueSlug appends a counter', () => {
  assert.equal(slugify('Segnaposto · Collina al mattino'), 'segnaposto-collina-al-mattino');
  assert.equal(slugify("L'età dell'oro!"), 'l-eta-dell-oro');
  const taken = new Set(['barca', 'barca-2']);
  assert.equal(uniqueSlug('barca', taken), 'barca-3');
  assert.equal(uniqueSlug('nuovo', taken), 'nuovo');
});

test('scanInbox sorts by file name, pairs details, and warns about the rest', async () => {
  const { inboxDir } = setup();
  for (const name of ['10-b.jpg', '2-a.PNG', 'x.gif', 'orfano.txt', '.gitkeep']) writeFileSync(join(inboxDir, name), 'x');
  writeFileSync(join(inboxDir, '2-a.txt'), 'titolo: A');
  const { items, warnings } = scanInbox(inboxDir);
  assert.deepEqual(items.map((i) => i.name), ['2-a.PNG', '10-b.jpg']);
  assert.equal(items[0].detailsName, '2-a.txt');
  assert.equal(items[1].detailsName, null);
  assert.equal(warnings.length, 2);
  assert.ok(warnings.some((w) => w.includes('x.gif')));
  assert.ok(warnings.some((w) => w.includes('orfano.txt')));
});

test('processInbox assigns numero in file-name order after the highest existing one', async () => {
  const { inboxDir, contentDir, archive } = setup();
  mkdirSync(join(contentDir, '07-vecchio'));
  await writeImage(join(inboxDir, '02-secondo.jpg'));
  await writeImage(join(inboxDir, '01-primo.png'));
  writeFileSync(join(inboxDir, '01-primo.txt'), 'titolo: Primo\nanno: 2020\n---\nStoria.');
  assert.equal(highestNumero(contentDir), 7);

  const { entries, warnings } = await processInbox({ inboxDir, contentDir, archive, today: '2026-10-12' });
  assert.deepEqual(entries.map((e) => [e.numero, e.folder]), [
    [8, '08-primo'],
    [9, '09-secondo'],
  ]);
  const md = readFileSync(join(contentDir, '08-primo', 'index.md'), 'utf8');
  assert.match(md, /^---\nnumero: 8\ntitolo: "Primo"\nslug: "primo"\nanno: 2020\n/);
  assert.match(md, /immagine: "\.\/originale\.jpg"/);
  assert.match(md, /pubblicato_il: 2026-10-12\n/);
  assert.match(md, /---\n\nStoria\.\n$/);
  assert.match(readFileSync(join(contentDir, '09-secondo', 'index.md'), 'utf8'), /alt: "Dipinto di Marina Esempio: Secondo"/);
  assert.equal(warnings.length, 3); // both names are old-style; 02-secondo also has no details file
  assert.deepEqual(scanInbox(inboxDir).items, []); // processed files are gone
});

test('titles with no usable slug still get distinct folders', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'a.jpg'));
  await writeImage(join(inboxDir, 'b.jpg'));
  writeFileSync(join(inboxDir, 'a.txt'), 'titolo: ???');
  writeFileSync(join(inboxDir, 'b.txt'), 'titolo: !!!');
  const { entries } = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(entries.map((e) => e.slug), ['quadro', 'quadro-2']);
});

test('processInbox strips metadata (GPS EXIF) and keeps the format', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'gps.jpg'), 300, 200, (s) =>
    s.jpeg().withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '41/1 54/1 0/1' } }),
  );
  const before = await sharp(join(inboxDir, 'gps.jpg')).metadata();
  assert.ok(before.exif, 'the test image must carry EXIF');
  const { entries } = await processInbox({ inboxDir, contentDir, archive });
  const out = join(contentDir, entries[0].folder, 'originale.jpg');
  assert.ok(existsSync(out));
  const after = await sharp(out).metadata();
  assert.equal(after.exif, undefined);
  assert.equal(after.format, 'jpeg');
});

test('processInbox caps the long side at 4000 px and never upscales', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'big.webp'), 5000, 1000, (s) => s.webp());
  await writeImage(join(inboxDir, 'small.jpg'), 300, 200);
  const { entries } = await processInbox({ inboxDir, contentDir, archive });
  const big = entries.find((e) => e.source === 'big.webp');
  const small = entries.find((e) => e.source === 'small.jpg');
  assert.deepEqual(big.pixels, { width: 4000, height: 800 });
  assert.deepEqual(small.pixels, { width: 300, height: 200 });
});

test('processInbox leaves a corrupt image in the inbox with a warning', async () => {
  const { inboxDir, contentDir, archive } = setup();
  writeFileSync(join(inboxDir, 'rotto.jpg'), 'non è un jpeg');
  const { entries, warnings } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(entries.length, 0);
  assert.ok(warnings.some((w) => w.includes('rotto.jpg')));
  assert.ok(existsSync(join(inboxDir, 'rotto.jpg')));
  assert.deepEqual(scanInbox(contentDir).items, []);
});

test('renderIndexMd omits empty optional fields', () => {
  const md = renderIndexMd(
    { numero: 1, titolo: 'A "b"', slug: 'a-b', forma: 'rettangolare', immagine: 'originale.jpg', alt: 'x', foto_provvisoria: false, pubblicato_il: '2026-10-12' },
    '',
  );
  assert.ok(!md.includes('anno:'));
  assert.ok(!md.includes('dimensioni_cm'));
  assert.match(md, /titolo: "A \\"b\\""/);
});

const pf = (name) => parseFilename(name);

test('parseFilename reads the two PO examples exactly', () => {
  const a = pf('Silenzio_del_Sakura-Acrilico_su_tela-24x30.jpg');
  assert.deepEqual(a, {
    fields: { titolo: 'Silenzio del Sakura', tecnica: 'Acrilico su tela', dimensioni_cm: { larghezza: 24, altezza: 30 } },
    warnings: [],
    matched: true,
  });
  const b = pf('Strada_di_Campagna-Olio_ed_acrilico_su_tela-50x70-In_vendita-200EUR.jpg');
  assert.deepEqual(b, {
    fields: {
      titolo: 'Strada di Campagna',
      tecnica: 'Olio ed acrilico su tela',
      dimensioni_cm: { larghezza: 50, altezza: 70 },
      in_vendita: true,
      prezzo_eur: 200,
    },
    warnings: [],
    matched: true,
  });
});

test('parseFilename: round paintings, decimals and price spellings', () => {
  assert.deepEqual(pf('Luna-Olio-tondo50.jpg').fields, {
    titolo: 'Luna', tecnica: 'Olio', forma: 'tondo', dimensioni_cm: { larghezza: 50, altezza: 50 },
  });
  assert.deepEqual(pf('Luna-Olio-Ø50.jpg').fields.dimensioni_cm, { larghezza: 50, altezza: 50 });
  assert.equal(pf('Luna-Olio-Ø50.jpg').fields.forma, 'tondo');
  assert.deepEqual(pf('Luna-Olio-Tondo_30,5.jpg').fields.dimensioni_cm, { larghezza: 30.5, altezza: 30.5 });
  assert.deepEqual(pf('A-Olio-30,5x40.jpg').fields.dimensioni_cm, { larghezza: 30.5, altezza: 40 });
  for (const price of ['200EUR', '200_EUR', '200€', '200', '200euro']) {
    const r = pf(`A-Olio-50x70-In_vendita-${price}.jpg`);
    assert.equal(r.fields.prezzo_eur, 200, price);
    assert.equal(r.fields.in_vendita, true, price);
    assert.deepEqual(r.warnings, [], price);
  }
  assert.equal(pf('A-Olio-50x70-in_vendita-99,50€.jpg').fields.prezzo_eur, 99.5);
});

test('parseFilename: "In vendita" without a price, stray parts and a price alone', () => {
  const a = pf('A-Olio-50x70-In_vendita.jpg');
  assert.equal(a.fields.in_vendita, true);
  assert.ok(!('prezzo_eur' in a.fields));
  assert.equal(a.warnings.length, 1);
  const b = pf('A-Olio-50x70-200EUR.jpg');
  assert.ok(!b.fields.in_vendita && !('prezzo_eur' in b.fields));
  assert.equal(b.warnings.length, 1);
  const c = pf('A-Olio-50x70-In_vendita-200EUR-boh.jpg');
  assert.equal(c.fields.prezzo_eur, 200);
  assert.equal(c.warnings.length, 1);
});

test('parseFilename: a title with a dash, accents, apostrophes, .png.png', () => {
  const a = pf('Sole-e-luna-Olio-40x40.jpg');
  assert.equal(a.fields.titolo, 'Sole-e-luna');
  assert.ok(a.warnings.includes('titolo con trattino, controlla'));
  const b = pf("L'albero_di_Già-acrilico_su_tela-60x80.jpg");
  assert.equal(b.fields.titolo, "L'albero di Già");
  assert.equal(b.fields.tecnica, 'Acrilico su tela');
  // NFD input is normalised to NFC.
  assert.equal(pf('Già-Olio-10x10.jpg').fields.titolo, 'Già');
  const c = pf('Notte-Olio-24x30.png.png');
  assert.equal(c.matched, true);
  assert.equal(c.fields.titolo, 'Notte');
  assert.deepEqual(c.fields.dimensioni_cm, { larghezza: 24, altezza: 30 });
});

test('parseFilename: an old-style name falls back to the title from the name', () => {
  const r = pf('03-barca_sul-lago.jpg');
  assert.equal(r.matched, false);
  assert.deepEqual(r.fields, { titolo: 'Barca sul lago' });
  assert.deepEqual(r.warnings, ['nome del file non nel formato titolo-tecnica-misure']);
  // A measure in the first two segments is not a measure.
  assert.equal(pf('24x30-Olio.jpg').matched, false);
});

test('processInbox: file-name fields are used, a details file overrides them', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'Strada-Olio-50x70-In_vendita-200EUR.jpg'));
  await writeImage(join(inboxDir, 'Mare-Olio-40x40-In_vendita-90EUR.jpg'));
  writeFileSync(join(inboxDir, 'Mare-Olio-40x40-In_vendita-90EUR.txt'), 'tecnica: Acrilico\nanno: 2022\ndimensioni: 41 x 42\n---\nStoria.');
  const { entries, warnings } = await processInbox({ inboxDir, contentDir, archive, today: '2026-10-14' });
  assert.deepEqual(warnings.filter((w) => !/foto piccola per lo zoom/.test(w)), []);
  const md = readFileSync(join(contentDir, '01-mare', 'index.md'), 'utf8');
  assert.match(md, /tecnica: "Acrilico"/);
  assert.match(md, /larghezza: 41\n {2}altezza: 42/);
  assert.match(md, /anno: 2022/);
  assert.match(md, /in_vendita: true\nprezzo_eur: 90\nstato: disponibile/);
  const strada = readFileSync(join(contentDir, '02-strada', 'index.md'), 'utf8');
  assert.match(strada, /tecnica: "Olio"/);
  assert.match(strada, /in_vendita: true\nprezzo_eur: 200\n/);
  assert.equal(entries.length, 2);
  const body = renderPrBody(entries, warnings);
  assert.match(body, /\| N\. \| Azione \| Titolo \| Tecnica \|/);
  assert.match(body, /\| Tecnica \| Dimensioni \| Forma \| In vendita \| Prezzo \|/);
  assert.match(body, /\| 200 € \|/);
  assert.match(body, /\| 90 € \|/);
});

test('renderIndexMd: in_vendita false without a price', () => {
  const md = renderIndexMd(
    { numero: 1, titolo: 'A', slug: 'a', forma: 'rettangolare', immagine: 'originale.jpg', alt: 'x', foto_provvisoria: false, pubblicato_il: '2026-10-14' },
    '',
  );
  assert.match(md, /in_vendita: false\nstato: disponibile/);
  assert.ok(!md.includes('prezzo_eur'));
});

function placeholder(contentDir, folder, titolo) {
  mkdirSync(join(contentDir, folder));
  writeFileSync(join(contentDir, folder, 'index.md'), `---\nnumero: 1\ntitolo: ${JSON.stringify(titolo)}\n---\n`);
}

test('processInbox removes the placeholders on the first real upload (D49)', async () => {
  const { inboxDir, contentDir, archive } = setup();
  placeholder(contentDir, '01-segnaposto-a', 'Segnaposto · A');
  placeholder(contentDir, '02-segnaposto-b', 'Segnaposto · B');
  placeholder(contentDir, '03-segnaposto-ritratto', 'Segnaposto ritratto'); // no details file: title from the name
  await writeImage(join(inboxDir, 'Strada-Olio-50x70.jpg'));
  const { entries, removed } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(removed, 3);
  assert.deepEqual(entries.map((e) => e.folder), ['01-strada']);
  assert.ok(!existsSync(join(contentDir, '02-segnaposto-b')));
  assert.match(renderPrBody(entries, [], { removed }), /Rimossi 3 segnaposto \(D49\)/);
});

test('placeholders stay when the inbox is empty, and real paintings are never removed', async () => {
  const { inboxDir, contentDir, archive } = setup();
  placeholder(contentDir, '01-segnaposto-a', 'Segnaposto · A');
  const none = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(none.removed, 0);
  assert.ok(existsSync(join(contentDir, '01-segnaposto-a')));
  placeholder(contentDir, '02-vero', 'Il mare');
  assert.equal(removePlaceholders(contentDir), 1);
  assert.ok(existsSync(join(contentDir, '02-vero')));
  await writeImage(join(inboxDir, 'Nuovo-Olio-10x10.jpg'));
  const next = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(next.entries.map((e) => e.numero), [3]);
});

// A noisy photo-like image (blurred noise): compresses badly, so it exercises the byte cap.
async function writeNoisy(path, width, height, format = 'jpeg') {
  const raw = Buffer.alloc(width * height * 3);
  let x = 12345;
  for (let i = 0; i < raw.length; i += 1) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    raw[i] = x >> 16;
  }
  const img = sharp(raw, { raw: { width, height, channels: 3 } }).blur(2);
  await (format === 'png' ? img.png() : img.jpeg({ quality: 95 })).toFile(path);
}

test('two uploads with one title in a batch: the later one wins, with a warning (D82)', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'a.jpg'), 200, 100);
  await writeImage(join(inboxDir, 'b.jpg'), 300, 150);
  writeFileSync(join(inboxDir, 'a.txt'), 'titolo: Mare');
  writeFileSync(join(inboxDir, 'b.txt'), 'titolo: Mare');
  const { entries, warnings } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].azione, 'nuovo');
  assert.deepEqual(entries[0].pixels, { width: 300, height: 150 });
  assert.ok(warnings.some((w) => /vale l'ultimo/.test(w)));
  assert.deepEqual(readdirSync(contentDir), ['01-mare']);
});

test('encodeUnder: a large noisy image ends under 1 MiB and not below 2048 px (D81)', async () => {
  const { inboxDir } = setup();
  const file = join(inboxDir, 'noisy.jpg');
  await writeNoisy(file, 3000, 2000);
  assert.ok(statSync(file).size > HALLWAY_MAX_BYTES);
  const r = await encodeUnder(file, HALLWAY_MAX_BYTES);
  assert.ok(r.buffer.length <= HALLWAY_MAX_BYTES);
  assert.equal(r.overLimit, false);
  assert.ok(Math.max(r.width, r.height) >= 2048);
});

test('encodeUnder: gives up at 2048 px and says so', async () => {
  const { inboxDir } = setup();
  const file = join(inboxDir, 'noisy.jpg');
  await writeNoisy(file, 2600, 1800);
  const r = await encodeUnder(file, 1000);
  assert.equal(r.overLimit, true);
  assert.equal(Math.max(r.width, r.height), 2048);
});

test('a hallway painting is always stored as originale.jpg, a PNG converted (D81)', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeNoisy(join(inboxDir, 'Notte-Olio-30x40.png'), 3200, 2400, 'png');
  const { entries, warnings } = await processInbox({ inboxDir, contentDir, archive });
  const dir = join(contentDir, entries[0].folder);
  assert.deepEqual(readdirSync(dir).sort(), ['index.md', 'originale.jpg']);
  assert.ok(statSync(join(dir, 'originale.jpg')).size <= HALLWAY_MAX_BYTES);
  assert.ok(Math.max(entries[0].pixels.width, entries[0].pixels.height) >= 2048);
  assert.match(readFileSync(join(dir, 'index.md'), 'utf8'), /immagine: "\.\/originale\.jpg"/);
  assert.deepEqual(warnings, []);
});

test('re-uploading a title replaces the painting and keeps its number and date (D82)', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'Mare-Olio-40x40.jpg'), 200, 100);
  await writeImage(join(inboxDir, 'Cielo-Olio-40x40.jpg'), 200, 100);
  await processInbox({ inboxDir, contentDir, archive, today: '2026-10-01' });
  // Hand-set fields that an upload never sets (Cielo sorts first: it is painting 1).
  const mdPath = join(contentDir, '01-cielo', 'index.md');
  writeFileSync(mdPath, readFileSync(mdPath, 'utf8').replace('stato: disponibile', 'stato: riservato\nin_offerta: true').replace('forma:', 'anno: 2019\nforma:'));
  await writeImage(join(inboxDir, 'Cielo-Olio-40x40.jpg'), 400, 300);
  writeFileSync(join(inboxDir, 'Cielo-Olio-40x40.txt'), '---\nLa mia storia.');
  const { entries } = await processInbox({ inboxDir, contentDir, archive, today: '2026-10-14' });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].azione, 'aggiornato');
  assert.deepEqual(readdirSync(contentDir).sort(), ['01-cielo', '02-mare']);
  const { data, body } = parseIndexMd(readFileSync(mdPath, 'utf8'));
  assert.equal(data.numero, 1);
  assert.equal(data.pubblicato_il, '2026-10-01');
  assert.equal(data.stato, 'riservato');
  assert.equal(data.in_offerta, true);
  assert.equal(data.anno, 2019);
  assert.equal(body, 'La mia storia.');
  const meta = await sharp(join(contentDir, '01-cielo', 'originale.jpg')).metadata();
  assert.equal(meta.width, 400);
});

test('parseIndexMd reads what renderIndexMd writes', () => {
  const md = renderIndexMd(
    { numero: 3, titolo: 'A "b"', slug: 'a-b', anno: 2020, dimensioni_cm: { larghezza: 30.5, altezza: 40 }, forma: 'rettangolare', immagine: 'originale.jpg', alt: 'x', foto_provvisoria: false, in_vendita: true, prezzo_eur: 90, pubblicato_il: '2026-10-12' },
    'Storia.',
  );
  const { data, body } = parseIndexMd(md);
  assert.equal(data.titolo, 'A "b"');
  assert.deepEqual(data.dimensioni_cm, { larghezza: 30.5, altezza: 40 });
  assert.equal(data.prezzo_eur, 90);
  assert.equal(data.pubblicato, true);
  assert.equal(body, 'Storia.');
});

test('a sale original over 1 MiB is compressed under 1 MiB, PNG becomes JPEG (D85)', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeNoisy(join(inboxDir, 'Rumore-Olio-30x40-In_vendita-100EUR.png'), 3200, 2400, 'png');
  const { entries } = await processInbox({ inboxDir, contentDir, archive });
  const dir = join(contentDir, entries[0].folder);
  // D176: a painting for sale also gets its zoom photo, PNG kept.
  assert.deepEqual(readdirSync(dir).sort(), ['alta-qualita.png', 'index.md', 'originale.jpg']);
  assert.ok(statSync(join(dir, 'originale.jpg')).size <= HALLWAY_MAX_BYTES);
  assert.equal(entries[0].in_vendita, true);
});

test('a replace switches the image and deletes the old original (D82)', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'Mare-Olio-40x40.png'), 200, 100, (s) => s.png());
  await processInbox({ inboxDir, contentDir, archive });
  await writeImage(join(inboxDir, 'Mare-Olio-40x40-In_vendita-90EUR.jpg'), 3200, 2000);
  const { entries } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(entries[0].azione, 'aggiornato');
  assert.deepEqual(readdirSync(join(contentDir, '01-mare')).sort(), ['alta-qualita.jpg', 'index.md', 'originale.jpg']);
  const { data } = parseIndexMd(readFileSync(join(contentDir, '01-mare', 'index.md'), 'utf8'));
  assert.equal(data.in_vendita, true);
  assert.equal(data.prezzo_eur, 90);
});

async function saleSetup() {
  const ctx = setup();
  await writeImage(join(ctx.inboxDir, 'Maiko-Olio-30x40-In_vendita-200EUR.jpg'), 400, 300);
  await writeImage(join(ctx.inboxDir, 'Mare-Olio-30x40.jpg'), 400, 300);
  await processInbox({ ...ctx, today: '2026-10-01' });
  return ctx;
}

test('-HQ photo: written as alta-qualita next to a painting for sale, capped at 6000 px, fields untouched (D85)', async () => {
  const { inboxDir, contentDir, archive } = await saleSetup();
  const before = readFileSync(join(contentDir, '01-maiko', 'index.md'), 'utf8');
  await writeImage(join(inboxDir, 'Maiko-HQ.jpg'), 7000, 1400, (s) => s.jpeg({ quality: 90 }));
  const { entries, hqUpdates, warnings } = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(entries, []);
  assert.deepEqual(hqUpdates.map((h) => [h.titolo, h.pixels]), [['Maiko', { width: 6000, height: 1200 }]]);
  assert.deepEqual(readdirSync(join(contentDir, '01-maiko')).sort(), ['alta-qualita.jpg', 'index.md', 'originale.jpg']);
  assert.equal(readFileSync(join(contentDir, '01-maiko', 'index.md'), 'utf8'), before);
  assert.deepEqual(readdirSync(inboxDir), []);
  assert.deepEqual(warnings, []);
  assert.equal(prTitle([], hqUpdates), 'Foto HQ: Maiko');
});

test('-HQ: _hq suffix, underscores in the title, PNG kept, small photo is listed, a second HQ replaces the first', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'Silenzio_del_Sakura-Acrilico-24x30-In_vendita-100EUR.jpg'), 400, 300);
  await processInbox({ inboxDir, contentDir, archive });
  await writeImage(join(inboxDir, 'Silenzio_del_Sakura_hq.png'), 800, 600, (s) => s.png());
  const first = await processInbox({ inboxDir, contentDir, archive });
  assert.ok(existsSync(join(contentDir, '01-silenzio-del-sakura', 'alta-qualita.png')));
  // D197: a small photo is listed apart from the warnings.
  assert.deepEqual(first.fotoPiccole, [{ titolo: 'Silenzio del Sakura', lato: 800, accettata: false, file: 'Silenzio_del_Sakura_hq.png' }]);
  assert.ok(!first.warnings.some((w) => /foto piccola/.test(w)));
  await writeImage(join(inboxDir, 'Silenzio_del_Sakura-hq.JPG'), 3500, 2000);
  await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(readdirSync(join(contentDir, '01-silenzio-del-sakura')).sort(), ['alta-qualita.jpg', 'index.md', 'originale.jpg']);
});

test('-HQ for a painting not for sale replaces the archived photo, no zoom photo (D176)', async () => {
  const { inboxDir, contentDir, archive } = await saleSetup();
  await writeImage(join(inboxDir, 'Mare-HQ.jpg'), 3500, 2000);
  const { warnings, hqUpdates, entries } = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(entries, []);
  assert.deepEqual(hqUpdates.map((h) => [h.titolo, h.zoom]), [['Mare', false]]);
  assert.deepEqual(readdirSync(inboxDir), []);
  assert.deepEqual(warnings, []);
  assert.ok(!existsSync(join(contentDir, '02-mare', 'alta-qualita.jpg')));
  const got = await archive.get('mare', join(inboxDir, '..', 'out'));
  assert.equal((await sharp(got).metadata()).width, 3500);
  assert.match(renderPrBody([], warnings, { hqUpdates }), /Foto in archivio aggiornata: Mare$/m);
  assert.equal(prTitle([], hqUpdates), 'Foto HQ: Mare');
});

test('-HQ with no matching painting stays in the inbox with a warning, and creates nothing', async () => {
  const { inboxDir, contentDir, archive } = await saleSetup();
  await writeImage(join(inboxDir, 'Sconosciuto-HQ.jpg'), 3500, 2000);
  const { warnings, hqUpdates } = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(hqUpdates, []);
  assert.deepEqual(readdirSync(inboxDir), ['Sconosciuto-HQ.jpg']);
  assert.deepEqual(warnings, ['Sconosciuto-HQ.jpg: foto HQ senza quadro corrispondente, lasciata nella cartella']);
  assert.deepEqual(readdirSync(contentDir).sort(), ['01-maiko', '02-mare']);
  assert.equal(await archive.has('sconosciuto'), false);
});

test('-HQ sees the sale status this batch ends with (painting and HQ in one upload)', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'Zeta-Olio-30x40-In_vendita-50EUR.jpg'), 400, 300);
  await writeImage(join(inboxDir, 'Zeta-HQ.jpg'), 3500, 2000);
  const { entries } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].hq, true);
  assert.ok(existsSync(join(contentDir, '01-zeta', 'alta-qualita.jpg')));
});

test('a re-upload that ends the sale removes alta-qualita and says so (D87, D88)', async () => {
  const { inboxDir, contentDir, archive } = await saleSetup();
  await writeImage(join(inboxDir, 'Maiko-HQ.jpg'), 3500, 2000);
  await processInbox({ inboxDir, contentDir, archive });
  assert.ok(existsSync(join(contentDir, '01-maiko', 'alta-qualita.jpg')));
  await writeImage(join(inboxDir, 'Maiko-Olio-30x40.jpg'), 400, 300);
  const { entries, warnings, hqRemoved } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(entries[0].azione, 'aggiornato');
  assert.equal(entries[0].hq, false);
  assert.deepEqual(hqRemoved, ['Maiko']);
  assert.ok(!existsSync(join(contentDir, '01-maiko', 'alta-qualita.jpg')));
  assert.ok(warnings.some((w) => /era in vendita, ora non più/.test(w)));
  assert.match(renderPrBody(entries, warnings, { hqRemoved }), /Foto HQ rimossa: Maiko \(D87\)/);
});

test('a re-upload that keeps the sale keeps alta-qualita and, without a price, the old price (D88)', async () => {
  const { inboxDir, contentDir, archive } = await saleSetup();
  await writeImage(join(inboxDir, 'Maiko-HQ.jpg'), 3500, 2000);
  await processInbox({ inboxDir, contentDir, archive });
  await writeImage(join(inboxDir, 'Maiko-Olio-30x40-In_vendita.jpg'), 400, 300);
  const { entries } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(entries[0].hq, true);
  const { data } = parseIndexMd(readFileSync(join(contentDir, '01-maiko', 'index.md'), 'utf8'));
  assert.equal(data.in_vendita, true);
  assert.equal(data.prezzo_eur, 200);
  assert.ok(existsSync(join(contentDir, '01-maiko', 'alta-qualita.jpg')));
});

test('renderPrBody has an HQ column; hqTitle takes the first segment', () => {
  assert.match(renderPrBody([{ numero: 1, titolo: 'A', forma: 'rettangolare', in_vendita: true, hq: true, folder: '01-a', immagine: 'originale.jpg' }], []), /\| Provvisoria \| HQ \|[\s\S]*\| sì \| — \| no \| sì \|/);
  assert.equal(hqTitle('Silenzio_del_Sakura-Acrilico-HQ'), 'Silenzio del Sakura');
  assert.equal(hqTitle('maiko_HQ'), 'Maiko');
});

// 0.4-T5 (D100): a details file uploaded alone.
async function textSetup() {
  const ctx = setup();
  await writeImage(join(ctx.inboxDir, 'La_musa_del_fotografo-Olio-30x40.jpg'), 400, 300);
  writeFileSync(join(ctx.inboxDir, 'La_musa_del_fotografo-Olio-30x40.txt'), 'anno: 2020\n---\nLa vecchia storia.');
  await processInbox({ ...ctx, today: '2026-10-01' });
  return ctx;
}

test('text-only: the story is replaced, the image, number and date are untouched (D100)', async () => {
  const { inboxDir, contentDir, archive } = await textSetup();
  const dir = join(contentDir, '01-la-musa-del-fotografo');
  const imageBefore = readFileSync(join(dir, 'originale.jpg'));
  writeFileSync(join(inboxDir, 'La_musa_del_fotografo.txt'), '---\nLa nuova storia.');
  const { entries } = await processInbox({ inboxDir, contentDir, archive, today: '2026-10-20' });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].azione, 'testo');
  const { data, body } = parseIndexMd(readFileSync(join(dir, 'index.md'), 'utf8'));
  assert.equal(body, 'La nuova storia.');
  assert.equal(data.numero, 1);
  assert.equal(data.pubblicato_il, '2026-10-01');
  assert.equal(data.immagine, './originale.jpg');
  assert.equal(data.anno, 2020);
  assert.ok(readFileSync(join(dir, 'originale.jpg')).equals(imageBefore));
  assert.deepEqual(readdirSync(inboxDir), []);
});

test('text-only: no --- section keeps the story; a key changes and the others stay (D100)', async () => {
  const { inboxDir, contentDir, archive } = await textSetup();
  const dir = join(contentDir, '01-la-musa-del-fotografo');
  writeFileSync(join(inboxDir, 'La_musa_del_fotografo.txt'), 'anno: 2023');
  await processInbox({ inboxDir, contentDir, archive });
  const { data, body } = parseIndexMd(readFileSync(join(dir, 'index.md'), 'utf8'));
  assert.equal(body, 'La vecchia storia.');
  assert.equal(data.anno, 2023);
  assert.equal(data.tecnica, 'Olio');
  assert.deepEqual(data.dimensioni_cm, { larghezza: 30, altezza: 40 });
  // An empty section clears the story.
  writeFileSync(join(inboxDir, 'La_musa_del_fotografo.txt'), '---\n');
  await processInbox({ inboxDir, contentDir, archive });
  assert.equal(parseIndexMd(readFileSync(join(dir, 'index.md'), 'utf8')).body, '');
});

test('text-only: a title with no painting stays in the inbox with a warning (D100)', async () => {
  const { inboxDir, contentDir, archive } = await textSetup();
  writeFileSync(join(inboxDir, 'Sconosciuto.txt'), '---\nCiao.');
  const { entries, warnings } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(entries.length, 0);
  assert.deepEqual(readdirSync(inboxDir), ['Sconosciuto.txt']);
  assert.ok(warnings.some((w) => /senza quadro corrispondente/.test(w)));
});

test('text-only: in_vendita no ends the sale and removes alta-qualita (D87, D100)', async () => {
  const { inboxDir, contentDir, archive } = await saleSetup();
  await writeImage(join(inboxDir, 'Maiko-HQ.jpg'), 3500, 2000);
  await processInbox({ inboxDir, contentDir, archive });
  const dir = join(contentDir, '01-maiko');
  assert.ok(existsSync(join(dir, 'alta-qualita.jpg')));
  const imageBefore = readFileSync(join(dir, 'originale.jpg'));
  writeFileSync(join(inboxDir, 'Maiko.txt'), 'in_vendita: no');
  const { entries, hqRemoved } = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(hqRemoved, ['Maiko']);
  assert.ok(!existsSync(join(dir, 'alta-qualita.jpg')));
  const { data } = parseIndexMd(readFileSync(join(dir, 'index.md'), 'utf8'));
  assert.equal(data.in_vendita, false);
  assert.equal(data.prezzo_eur, 200); // D199
  assert.ok(readFileSync(join(dir, 'originale.jpg')).equals(imageBefore));
  assert.match(renderPrBody(entries, [], { hqRemoved }), /\| testo \|/);
  assert.equal(prTitle(entries), 'Dettagli: Maiko');
});

test('an image and a .txt with one base name still replace the painting (D82 unchanged)', async () => {
  const { inboxDir, contentDir, archive } = await textSetup();
  await writeImage(join(inboxDir, 'La_musa_del_fotografo.jpg'), 500, 300);
  writeFileSync(join(inboxDir, 'La_musa_del_fotografo.txt'), '---\nDa sostituzione.');
  const { entries } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(entries[0].azione, 'aggiornato');
});

// D105: the stated size is never changed; the PR warns when it does not match the photo.
test('misure: a swapped size warns with the suggestion and keeps the size (D105)', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'Il_cagnolino-Olio-15x20.jpg'), 400, 300);
  const { misure } = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(misure, ['«Il cagnolino»: misure 15 x 20 cm, ma la foto è orizzontale: forse 20 x 15 cm?']);
  const { data } = parseIndexMd(readFileSync(join(contentDir, '01-il-cagnolino', 'index.md'), 'utf8'));
  assert.deepEqual(data.dimensioni_cm, { larghezza: 15, altezza: 20 });
});

test('misure: a mismatch warns and keeps the size; a match is silent; a tondo is skipped', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'Parigi-Olio-32x38.jpg'), 300, 400);
  await writeImage(join(inboxDir, 'Ok-Olio-40x30.jpg'), 400, 300);
  await writeImage(join(inboxDir, 'Luna-Olio-tondo50.jpg'), 400, 300);
  const { misure } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(misure.length, 1);
  assert.match(misure[0], /^«Parigi»: le proporzioni della foto \(300 x 400 px\) non corrispondono alle misure 32 x 38 cm: controlla le misure o il ritaglio della foto$/);
  const { data } = parseIndexMd(readFileSync(join(contentDir, readdirSync(contentDir).find((f) => f.endsWith('-parigi')), 'index.md'), 'utf8'));
  assert.deepEqual(data.dimensioni_cm, { larghezza: 32, altezza: 38 });
});

test('misure: a text-only size is checked against the existing original, and put first in the PR body', async () => {
  const { inboxDir, contentDir, archive } = await textSetup();
  writeFileSync(join(inboxDir, 'La_musa_del_fotografo.txt'), 'dimensioni: 40 x 80');
  const result = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(result.misure.length, 1);
  const body = renderPrBody(result.entries, result.warnings, { misure: result.misure });
  assert.ok(body.startsWith('## Misure da controllare\n\n- «La musa del fotografo»'));
  assert.ok(body.includes('Il quadro è mostrato intero; correggi le misure con un file .txt (D100) se servono.'));
  assert.ok(body.indexOf('## Misure da controllare') < body.indexOf('| N. |'));
  assert.ok(!renderPrBody(result.entries, [], { misure: [] }).includes('Misure da controllare'));
});

// 0.5.6-T4 (D176, D191): the photo archive.
const withArchive = (archive, over = {}) => ({ ...archive, ...over });
const outDir = (inboxDir, name) => join(inboxDir, '..', name);
const quietly = async (fn) => {
  const quiet = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = quiet;
  }
};

test('archive: a new painting not for sale is archived and gets no zoom photo', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'Rosa-Olio-30x40.jpg'), 3200, 2400, (s) => s.jpeg({ quality: 90 }));
  const { entries, archiveFailures, warnings } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(archiveFailures, 0);
  assert.deepEqual(warnings, []);
  assert.deepEqual(await archive.names(), ['rosa.jpg']);
  assert.deepEqual(entries[0].archivio, { lato: 3200 });
  assert.deepEqual(readdirSync(join(contentDir, '01-rosa')).sort(), ['index.md', 'originale.jpg']);
  assert.match(renderPrBody(entries, warnings), /\| — \| sì · 3200 px \|\n/);
});

test('archive: a new painting for sale gets alta-qualita equal to the archived bytes', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'Rosa-Olio-30x40-In_vendita-100EUR.jpg'), 3200, 2400, (s) => s.jpeg({ quality: 90 }));
  const { entries, warnings } = await processInbox({ inboxDir, contentDir, archive });
  const dir = join(contentDir, '01-rosa');
  assert.deepEqual(readdirSync(dir).sort(), ['alta-qualita.jpg', 'index.md', 'originale.jpg']);
  const archived = readFileSync(await archive.get('rosa', outDir(inboxDir, 'out')));
  assert.ok(readFileSync(join(dir, 'alta-qualita.jpg')).equals(archived));
  assert.equal(entries[0].hq, true);
  assert.deepEqual(warnings, []);
});

test('archive: a re-upload replaces the archived photo, also with another extension', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'Rosa-Olio-30x40.jpg'), 400, 300);
  await processInbox({ inboxDir, contentDir, archive });
  await writeImage(join(inboxDir, 'Rosa-Olio-30x40.png'), 800, 600, (s) => s.png());
  const { entries } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(entries[0].azione, 'aggiornato');
  assert.deepEqual(await archive.names(), ['rosa.png']);
  assert.deepEqual(entries[0].archivio, { lato: 800 });
});

test('archive: back on sale with a details file alone, the zoom photo is rebuilt from the archive (D176)', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'Rosa-Olio-30x40.jpg'), 3200, 2400, (s) => s.jpeg({ quality: 90 }));
  await processInbox({ inboxDir, contentDir, archive });
  const dir = join(contentDir, '01-rosa');
  assert.ok(!existsSync(join(dir, 'alta-qualita.jpg')));
  writeFileSync(join(inboxDir, 'Rosa.txt'), 'in_vendita: sì');
  const { entries, warnings, zoomFromArchive } = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(zoomFromArchive, ['Rosa']);
  assert.ok(readFileSync(join(dir, 'alta-qualita.jpg')).equals(readFileSync(await archive.get('rosa', outDir(inboxDir, 'out')))));
  assert.ok(!warnings.some((w) => /archivio/.test(w)));
  const body = renderPrBody(entries, warnings, { zoomFromArchive });
  assert.match(body, /Foto zoom dall'archivio: Rosa$/m);
  assert.match(body, /\| testo \|.*\| — \|\n/);
});

test('archive: back on sale with nothing archived, a warning says to upload -HQ', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'La_musa_del_fotografo-Olio-30x40.jpg'), 400, 300);
  await processInbox({ inboxDir, contentDir, archive });
  // A painting from before the archive existed: an archive that has nothing.
  const empty = folderArchive(outDir(inboxDir, 'vuoto'));
  writeFileSync(join(inboxDir, 'La_musa_del_fotografo.txt'), 'in_vendita: sì');
  const { warnings, zoomFromArchive } = await processInbox({ inboxDir, contentDir, archive: empty });
  assert.deepEqual(zoomFromArchive, []);
  assert.ok(!existsSync(join(contentDir, '01-la-musa-del-fotografo', 'alta-qualita.jpg')));
  assert.ok(
    warnings.includes(
      '«La musa del fotografo»: nessuna foto in archivio, zoom con la foto normale; carica La_musa_del_fotografo-HQ.jpg per lo zoom completo',
    ),
  );
});

test('archive: a painting already for sale keeps its alta-qualita when only a details file arrives', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'Rosa-Olio-30x40-In_vendita-100EUR.jpg'), 400, 300);
  await processInbox({ inboxDir, contentDir, archive });
  const dir = join(contentDir, '01-rosa');
  const before = readFileSync(join(dir, 'alta-qualita.jpg'));
  const empty = folderArchive(outDir(inboxDir, 'vuoto'));
  writeFileSync(join(inboxDir, 'Rosa.txt'), 'anno: 2020');
  const { warnings, zoomFromArchive } = await processInbox({ inboxDir, contentDir, archive: empty });
  assert.deepEqual(warnings, []);
  assert.deepEqual(zoomFromArchive, []);
  assert.ok(readFileSync(join(dir, 'alta-qualita.jpg')).equals(before));
});

test('archive: leaving sale with nothing archived archives the alta-qualita first, then removes it (D87)', async () => {
  const { inboxDir, contentDir } = await saleSetup();
  const dir = join(contentDir, '01-maiko');
  await writeImage(join(dir, 'alta-qualita.jpg'), 3500, 2000);
  const zoom = readFileSync(join(dir, 'alta-qualita.jpg'));
  const empty = folderArchive(outDir(inboxDir, 'vuoto'));
  writeFileSync(join(inboxDir, 'Maiko.txt'), 'in_vendita: no');
  const { hqRemoved, archiveFailures } = await processInbox({ inboxDir, contentDir, archive: empty });
  assert.deepEqual(hqRemoved, ['Maiko']);
  assert.equal(archiveFailures, 0);
  assert.ok(!existsSync(join(dir, 'alta-qualita.jpg')));
  assert.ok(zoom.equals(readFileSync(await empty.get('maiko', outDir(inboxDir, 'out')))));
});

test('archive: leaving sale with an archived photo leaves the archive untouched', async () => {
  const { inboxDir, contentDir, archive } = await saleSetup();
  const before = readFileSync(await archive.get('maiko', outDir(inboxDir, 'out1')));
  writeFileSync(join(inboxDir, 'Maiko.txt'), 'in_vendita: no');
  const { hqRemoved } = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(hqRemoved, ['Maiko']);
  assert.ok(!existsSync(join(contentDir, '01-maiko', 'alta-qualita.jpg')));
  assert.ok(before.equals(readFileSync(await archive.get('maiko', outDir(inboxDir, 'out2')))));
});

test('archive: -HQ for a painting for sale replaces both the archived and the zoom photo', async () => {
  const { inboxDir, contentDir, archive } = await saleSetup();
  await writeImage(join(inboxDir, 'Maiko-HQ.jpg'), 3500, 2000);
  const { hqUpdates } = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(hqUpdates.map((h) => h.zoom), [true]);
  const archived = readFileSync(await archive.get('maiko', outDir(inboxDir, 'out')));
  assert.ok(readFileSync(join(contentDir, '01-maiko', 'alta-qualita.jpg')).equals(archived));
  assert.equal((await sharp(archived).metadata()).width, 3500);
});

test('archive: a failing put still processes the painting, warns, and counts the failure', async () => {
  const { inboxDir, contentDir, archive } = setup();
  const broken = withArchive(archive, {
    async put() {
      throw new Error('HTTP 502');
    },
  });
  await writeImage(join(inboxDir, 'Rosa-Olio-30x40-In_vendita-100EUR.jpg'), 3200, 2400, (s) => s.jpeg({ quality: 90 }));
  const result = await quietly(() => processInbox({ inboxDir, contentDir, archive: broken }));
  assert.equal(result.archiveFailures, 1);
  assert.ok(result.warnings.includes("«Rosa»: foto non salvata in archivio, rilancia l'Action"));
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].archivio, null);
  assert.deepEqual(readdirSync(join(contentDir, '01-rosa')).sort(), ['alta-qualita.jpg', 'index.md', 'originale.jpg']);
  assert.deepEqual(readdirSync(inboxDir), []);
  assert.match(renderPrBody(result.entries, result.warnings), /\| sì \| no \|\n/);
});

test('archive: leaving sale when the archive cannot be reached keeps the only copy', async () => {
  const { inboxDir, contentDir } = await saleSetup();
  const dir = join(contentDir, '01-maiko');
  const down = withArchive(folderArchive(outDir(inboxDir, 'vuoto')), {
    async has() {
      throw new Error('HTTP 502');
    },
  });
  writeFileSync(join(inboxDir, 'Maiko.txt'), 'in_vendita: no');
  const result = await quietly(() => processInbox({ inboxDir, contentDir, archive: down }));
  assert.equal(result.archiveFailures, 1);
  assert.deepEqual(result.hqRemoved, []);
  assert.ok(existsSync(join(dir, 'alta-qualita.jpg')));
});

test('encodeArchivePhoto: a PNG over 25 MiB becomes JPEG at quality 92, then 85', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enc-'));
  const src = join(dir, 'a.png');
  await writeImage(src, 100, 100, (s) => s.png());
  const big = Buffer.alloc(ARCHIVE_MAX_BYTES + 1);
  const small = Buffer.alloc(10);
  const calls = [];
  const result = (buffer, ext) => ({ buffer, ext, pixels: { width: 100, height: 100 }, warnings: [] });
  const encode = async (_path, format, quality) => {
    calls.push([format, quality]);
    if (format === 'png') return result(big, 'png');
    return result(quality === 85 ? small : big, 'jpg');
  };
  const r = await encodeArchivePhoto(src, 'png', encode);
  assert.deepEqual(calls, [['png', undefined], ['jpg', 92], ['jpg', 85]]);
  assert.equal(r.ext, 'jpg');
  assert.equal(r.buffer.length, 10);
  // Under the limit: one encoding, format kept.
  const calls2 = [];
  const ok = await encodeArchivePhoto(src, 'png', async (_path, format) => {
    calls2.push(format);
    return result(small, format);
  });
  assert.deepEqual(calls2, ['png']);
  assert.equal(ok.ext, 'png');
});

// 0.5.6-T4 (D175, D192): tags.
test('parseEtichette: trimmed, collapsed, lowercased, deduplicated, order kept', () => {
  const { tags, warnings } = parseEtichette('  Mare,  Paesaggio   LIGURE , mare, ÈTÀ , ,Mare ');
  assert.deepEqual(tags, ['mare', 'paesaggio ligure', 'è' + 'tà']);
  assert.deepEqual(warnings, []);
});

test('parseEtichette: a tag over 40 characters and any tag past the 20th are dropped with a warning', () => {
  const long = 'a'.repeat(41);
  const many = Array.from({ length: 22 }, (_, i) => `t${i + 1}`).join(',');
  const a = parseEtichette(`${long}, ok`);
  assert.deepEqual(a.tags, ['ok']);
  assert.equal(a.warnings.length, 1);
  assert.match(a.warnings[0], /troppo lunga/);
  const b = parseEtichette(many);
  assert.equal(b.tags.length, 20);
  assert.equal(b.tags.at(-1), 't20');
  assert.equal(b.warnings.length, 2);
  assert.equal(parseEtichette('a'.repeat(40)).tags.length, 1);
});

test('parseDetails: etichette is read; an empty value sets nothing', () => {
  assert.deepEqual(parseDetails('etichette: Mare, Sera').fields.etichette, ['mare', 'sera']);
  assert.deepEqual(parseDetails('etichette:').fields, {});
  assert.deepEqual(parseDetails('etichette: , ,').fields, {});
});

test('renderIndexMd writes etichette as a quoted flow list only when not empty; parseIndexMd reads it back', () => {
  const base = { numero: 1, titolo: 'A', slug: 'a', forma: 'rettangolare', immagine: 'originale.jpg', alt: 'x', foto_provvisoria: false, pubblicato_il: '2026-10-01' };
  assert.ok(!/etichette/.test(renderIndexMd({ ...base, etichette: [] }, '')));
  assert.ok(!/etichette/.test(renderIndexMd(base, '')));
  const md = renderIndexMd({ ...base, etichette: ['mare', 'sera "blu"'] }, '');
  assert.match(md, /^etichette: \["mare", "sera \\"blu\\""\]$/m);
  assert.deepEqual(parseIndexMd(md).data.etichette, ['mare', 'sera "blu"']);
});

test('etichette: a re-upload and a details file alone keep the old list unless the file sets the key', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeImage(join(inboxDir, 'Rosa-Olio-30x40.jpg'), 400, 300);
  writeFileSync(join(inboxDir, 'Rosa-Olio-30x40.txt'), 'etichette: Mare, Sera');
  await processInbox({ inboxDir, contentDir, archive });
  const read = () => parseIndexMd(readFileSync(join(contentDir, '01-rosa', 'index.md'), 'utf8')).data.etichette;
  assert.deepEqual(read(), ['mare', 'sera']);
  await writeImage(join(inboxDir, 'Rosa-Olio-30x40.jpg'), 400, 300);
  await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(read(), ['mare', 'sera']);
  writeFileSync(join(inboxDir, 'Rosa.txt'), 'anno: 2020\netichette:');
  await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(read(), ['mare', 'sera']);
  writeFileSync(join(inboxDir, 'Rosa.txt'), 'etichette: Notte');
  await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(read(), ['notte']);
  await writeImage(join(inboxDir, 'Rosa-Olio-30x40.jpg'), 400, 300);
  writeFileSync(join(inboxDir, 'Rosa-Olio-30x40.txt'), 'etichette: Giorno');
  await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(read(), ['giorno']);
});

const readData = (contentDir, folder) => parseIndexMd(readFileSync(join(contentDir, folder, 'index.md'), 'utf8')).data;

test('D199: off sale, then on sale through two details files: the price is the same', async () => {
  const { inboxDir, contentDir, archive } = await saleSetup();
  writeFileSync(join(inboxDir, 'Maiko.txt'), 'in_vendita: no');
  await processInbox({ inboxDir, contentDir, archive });
  assert.equal(readData(contentDir, '01-maiko').prezzo_eur, 200);
  writeFileSync(join(inboxDir, 'Maiko.txt'), 'in_vendita: sì');
  const { warnings } = await processInbox({ inboxDir, contentDir, archive });
  const data = readData(contentDir, '01-maiko');
  assert.equal(data.in_vendita, true);
  assert.equal(data.prezzo_eur, 200);
  assert.ok(!warnings.some((w) => /senza un prezzo/.test(w)));
});

test('D199: a replacement without In_vendita goes off sale and keeps the price; a new price replaces it', async () => {
  const { inboxDir, contentDir, archive } = await saleSetup();
  await writeImage(join(inboxDir, 'Maiko-Olio-30x40.jpg'), 400, 300);
  await processInbox({ inboxDir, contentDir, archive });
  let data = readData(contentDir, '01-maiko');
  assert.equal(data.in_vendita, false);
  assert.equal(data.prezzo_eur, 200);
  await writeImage(join(inboxDir, 'Maiko-Olio-30x40-In_vendita-250EUR.jpg'), 400, 300);
  await processInbox({ inboxDir, contentDir, archive });
  data = readData(contentDir, '01-maiko');
  assert.equal(data.in_vendita, true);
  assert.equal(data.prezzo_eur, 250);
});

test('D199: renderIndexMd writes the price of a painting not for sale', () => {
  const md = renderIndexMd(
    { numero: 1, titolo: 'A', slug: 'a', forma: 'rettangolare', immagine: 'originale.jpg', alt: 'x', foto_provvisoria: false, in_vendita: false, prezzo_eur: 120, pubblicato_il: '2026-10-14' },
    '',
  );
  assert.match(md, /in_vendita: false\nprezzo_eur: 120\n/);
});

test('renderPrBody: the first line counts what the run did', () => {
  const e = (azione) => ({ numero: 1, titolo: 'A', forma: 'rettangolare', in_vendita: false, folder: '01-a', immagine: 'originale.jpg', azione });
  const first = (entries, opts) => renderPrBody(entries, [], opts).split('\n').find((l) => l.startsWith('Questa PR'));
  assert.match(first([e('nuovo')]), /Aggiunge 1 dipinto a `content\/quadri\/` e svuota `uploads\/inbox\/`\.$/);
  assert.match(first([e('nuovo'), e('nuovo')]), /Aggiunge 2 dipinti a `content/);
  assert.match(first([e('aggiornato')]), /Aggiorna 1 dipinto in `content\/quadri\/` e svuota/);
  assert.match(first([e('testo'), e('aggiornato')]), /Aggiorna 2 dipinti in `content/);
  assert.match(first([e('nuovo'), e('testo'), e('aggiornato')]), /Aggiunge 1 dipinto e ne aggiorna 2 in `content\/quadri\/` e svuota/);
  assert.match(first([e('testo')], { arrivi: true }), /Aggiorna 1 dipinto in `content\/quadri\/`; le foto restano sul ramo `arrivi` e non entrano nella storia di `dev`\.$/);
});

test('0.8-T8: tela and profondita in the details file, and in index.md only for a canvas (D69)', () => {
  assert.deepEqual(parseDetails('tela: sì\nprofondita: 3,5').fields, { tela: true, profondita: 3.5 });
  assert.deepEqual(parseDetails('Tela: no\nProfondità: 2 cm').fields, { tela: false, profondita: 2 });
  const bad = parseDetails('tela: forse\nprofondita: 40');
  assert.deepEqual(bad.fields, {});
  assert.equal(bad.warnings.length, 2);
  const entry = { numero: 1, titolo: 'Mare', slug: 'mare', forma: 'rettangolare', immagine: 'originale.jpg', alt: 'x', foto_provvisoria: false, pubblicato_il: '2026-12-22' };
  const { data } = parseIndexMd(renderIndexMd({ ...entry, tela: true, profondita: 3.5 }, ''));
  assert.deepEqual([data.tela, data.profondita], [true, 3.5]);
  assert.doesNotMatch(renderIndexMd({ ...entry, profondita: 3 }, ''), /tela|profondita/);
});
