// 0.5.6-T5: HEIC photos (D195), the 15 MiB zoom photo (D196), small photos (D197).
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { folderArchive } from './archivio-foto.mjs';
import {
  bigPhotoWarning,
  contaFotoPiccole,
  encodeZoomPhoto,
  parseDetails,
  parseIndexMd,
  processInbox,
  renderPrBody,
  scanInbox,
  ZOOM_MAX_BYTES,
} from './process-uploads.mjs';

const MiB = 1024 * 1024;
const fixture = (name) => new URL(`./fixtures/${name}`, import.meta.url);

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'uploads-foto-'));
  const inboxDir = join(root, 'inbox');
  const contentDir = join(root, 'quadri');
  mkdirSync(inboxDir);
  mkdirSync(contentDir);
  return { root, inboxDir, contentDir, archive: folderArchive(join(root, 'archivio')) };
}

async function writeImage(path, width, height) {
  await sharp({ create: { width, height, channels: 3, background: '#c0a080' } }).jpeg().toFile(path);
}

async function writeNoise(path, width, height) {
  const raw = Buffer.alloc(width * height * 3);
  let x = 12345;
  for (let i = 0; i < raw.length; i += 1) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    raw[i] = x >> 16;
  }
  await sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 92 }).toFile(path);
}

const readIndex = (contentDir, folder) => parseIndexMd(readFileSync(join(contentDir, folder, 'index.md'), 'utf8')).data;

// ---------------------------------------------------------------- HEIC (D195)

test('scanInbox accepts .heic and .heif in any letter case', () => {
  const { inboxDir } = setup();
  for (const name of ['a.heic', 'B.HEIC', 'c.heif', 'D.HeIf', 'e.avif']) writeFileSync(join(inboxDir, name), 'x');
  const { items, warnings } = scanInbox(inboxDir);
  assert.deepEqual(items.map((i) => [i.name, i.format]), [['a.heic', 'heic'], ['B.HEIC', 'heic'], ['c.heif', 'heic'], ['D.HeIf', 'heic']]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /e\.avif/);
});

test('a HEIC photo becomes originale.jpg and a JPEG in the archive, and leaves the inbox', async () => {
  const { inboxDir, contentDir, archive } = setup();
  copyFileSync(fixture('4-colori.heic'), join(inboxDir, 'Cielo-Olio-30x40.HEIC'));
  const { entries, warnings, archiveFailures } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(entries.length, 1);
  assert.deepEqual(warnings.filter((w) => !/misure/.test(w)), []);
  assert.equal(archiveFailures, 0);
  assert.deepEqual(readdirSync(inboxDir), []);
  assert.deepEqual(readdirSync(join(contentDir, '01-cielo')).sort(), ['index.md', 'originale.jpg']);
  const meta = await sharp(join(contentDir, '01-cielo', 'originale.jpg')).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height, meta.exif], ['jpeg', 320, 240, undefined]);
  const archived = await archive.get('cielo', join(inboxDir, '..', 'out'));
  assert.match(archived, /\.jpg$/);
  assert.equal((await sharp(archived).metadata()).format, 'jpeg');
});

test('a HEIC photo for sale gets a JPEG zoom photo, and the camera rotation is applied', async () => {
  const { inboxDir, contentDir, archive } = setup();
  copyFileSync(fixture('4-colori-ruotata.heic'), join(inboxDir, 'Notte-Olio-30x40-In_vendita-100EUR.heif'));
  await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(readdirSync(join(contentDir, '01-notte')).sort(), ['alta-qualita.jpg', 'index.md', 'originale.jpg']);
  for (const file of ['originale.jpg', 'alta-qualita.jpg']) {
    const meta = await sharp(join(contentDir, '01-notte', file)).metadata();
    assert.deepEqual([meta.width, meta.height], [240, 320], file);
  }
  assert.equal(readIndex(contentDir, '01-notte').in_vendita, true);
});

test('a HEIC file that will not decode stays in the inbox with the usual warning', async () => {
  const { inboxDir, contentDir, archive } = setup();
  writeFileSync(join(inboxDir, 'Rotta-Olio-30x40.heic'), 'questo non è un file HEIC');
  const { entries, warnings } = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(entries, []);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^Rotta-Olio-30x40\.heic: immagine non elaborabile \(.+\), lasciata nella cartella$/);
  assert.deepEqual(readdirSync(inboxDir), ['Rotta-Olio-30x40.heic']);
  assert.deepEqual(readdirSync(contentDir), []);
});

// ------------------------------------------------- zoom photo at most 15 MiB (D196)

test('encodeZoomPhoto: a photo at most 15 MiB is returned as it is', async () => {
  const photo = { buffer: Buffer.alloc(ZOOM_MAX_BYTES), ext: 'png', pixels: { width: 6000, height: 4000 }, warnings: [] };
  const calls = [];
  const same = await encodeZoomPhoto(photo, async (...args) => calls.push(args));
  assert.equal(same, photo);
  assert.deepEqual(calls, []);
});

test('encodeZoomPhoto: JPEG quality 85, then long side 5000 px, then 4000 px, until it fits', async () => {
  const big = Buffer.alloc(ZOOM_MAX_BYTES + 1);
  const small = Buffer.alloc(10);
  const photo = { buffer: Buffer.alloc(20 * MiB), ext: 'png', pixels: { width: 6000, height: 4000 }, warnings: [] };
  const attempt = (fits) => {
    const calls = [];
    const reencode = async (_bytes, side, quality) => {
      calls.push([side, quality]);
      return { buffer: fits(side) ? small : big, pixels: { width: side, height: Math.round((side * 2) / 3) } };
    };
    return { calls, reencode };
  };

  let a = attempt((side) => side === 6000);
  let r = await encodeZoomPhoto(photo, a.reencode);
  assert.deepEqual(a.calls, [[6000, 85]]);
  assert.deepEqual([r.ext, r.buffer.length, r.pixels.width], ['jpg', 10, 6000]);

  a = attempt((side) => side === 5000);
  r = await encodeZoomPhoto(photo, a.reencode);
  assert.deepEqual(a.calls, [[6000, 85], [5000, 85]]);
  assert.equal(r.pixels.width, 5000);

  a = attempt((side) => side === 4000);
  r = await encodeZoomPhoto(photo, a.reencode);
  assert.deepEqual(a.calls, [[6000, 85], [5000, 85], [4000, 85]]);
  assert.equal(r.pixels.width, 4000);

  // Never above the photo's own size: a 4500 px photo goes straight to 4000.
  a = attempt((side) => side === 4000);
  r = await encodeZoomPhoto({ ...photo, pixels: { width: 4500, height: 3000 } }, a.reencode);
  assert.deepEqual(a.calls, [[4500, 85], [4000, 85]]);

  a = attempt(() => false);
  r = await encodeZoomPhoto(photo, a.reencode);
  assert.deepEqual(a.calls, [[6000, 85], [5000, 85], [4000, 85]]);
  assert.deepEqual(r.warnings, ['foto per lo zoom oltre 15 MiB anche a 4000 px']);
});

test('a painting for sale with a 17 MiB photo: zoom photo at most 15 MiB, the archive keeps the whole photo', async () => {
  const { inboxDir, contentDir, archive } = setup();
  const file = join(inboxDir, 'Grande-Olio-30x40-In_vendita-300EUR.jpg');
  await writeNoise(file, 5600, 3800);
  const received = statSync(file).size;
  assert.ok(received > ZOOM_MAX_BYTES && received < 25 * MiB, `fixture is ${received} bytes`);

  const { entries, warnings } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(entries.length, 1);
  const zoom = join(contentDir, '01-grande', 'alta-qualita.jpg');
  assert.ok(statSync(zoom).size <= ZOOM_MAX_BYTES);
  const archived = await archive.get('grande', join(inboxDir, '..', 'out'));
  assert.ok(statSync(archived).size > ZOOM_MAX_BYTES, 'the archive keeps the photo whole');
  assert.ok(statSync(archived).size <= 25 * MiB);
  assert.deepEqual(
    warnings.filter((w) => /foto grande/.test(w)),
    [`«Grande»: foto grande (${(received / MiB).toFixed(1).replace('.', ',')} MB), sul sito ridotta per lo zoom; in archivio resta intera`],
  );
});

test('a big photo is accepted with a warning also when the painting is not for sale', async () => {
  const { inboxDir, contentDir, archive } = setup();
  await writeNoise(join(inboxDir, 'Enorme-Olio-30x40.jpg'), 5600, 3800);
  const { entries, warnings } = await processInbox({ inboxDir, contentDir, archive });
  assert.equal(entries.length, 1);
  assert.equal(warnings.filter((w) => /^«Enorme»: foto grande \(\d+,\d MB\), sul sito ridotta per lo zoom; in archivio resta intera$/.test(w)).length, 1);
});

test('bigPhotoWarning: silent up to 15 MiB, takes the larger of the received and the archived photo', () => {
  assert.equal(bigPhotoWarning('A', 15 * MiB, 10 * MiB), null);
  assert.equal(bigPhotoWarning('A', 14 * MiB, 15 * MiB + 1) !== null, true);
  assert.equal(bigPhotoWarning('A', 15 * MiB + 1, 1), '«A»: foto grande (15,0 MB), sul sito ridotta per lo zoom; in archivio resta intera');
  assert.equal(bigPhotoWarning('A', 20.5 * MiB, 1), '«A»: foto grande (20,5 MB), sul sito ridotta per lo zoom; in archivio resta intera');
});

// ---------------------------------------------------------- small photos (D197)

async function runOne(name, width, height, details) {
  const ctx = setup();
  await writeImage(join(ctx.inboxDir, name), width, height);
  if (details) writeFileSync(join(ctx.inboxDir, name.replace(/\.jpg$/, '.txt')), details);
  return { ...ctx, result: await processInbox(ctx) };
}

test('small photo: under 1600 px on the long side is flagged, 1600 px is not', async () => {
  let { result } = await runOne('Piccola-Olio-30x40.jpg', 1599, 1000);
  assert.deepEqual(result.fotoPiccole, [{ titolo: 'Piccola', lato: 1599, accettata: false, file: 'Piccola-Olio-30x40.jpg' }]);
  assert.deepEqual(contaFotoPiccole(result.fotoPiccole), { totale: 1, accettate: 0 });
  // The painting is still processed, and the old warning is gone.
  assert.equal(result.entries.length, 1);
  assert.ok(!result.warnings.some((w) => /foto piccola/.test(w)));

  ({ result } = await runOne('Giusta-Olio-30x40.jpg', 1600, 1000));
  assert.deepEqual(result.fotoPiccole, []);
});

test('small photo: the long side counts, so a tall photo is measured by its height', async () => {
  const { result } = await runOne('Alta-Olio-30x40.jpg', 800, 1700);
  assert.deepEqual(result.fotoPiccole, []);
});

test('small photo for sale: under 3000 px is flagged, 3000 px is not', async () => {
  let { result } = await runOne('Vendita-Olio-30x40-In_vendita-100EUR.jpg', 2999, 2000);
  assert.deepEqual(result.fotoPiccole.map((f) => [f.titolo, f.lato]), [['Vendita', 2999]]);
  ({ result } = await runOne('Vendita-Olio-30x40-In_vendita-100EUR.jpg', 3000, 2000));
  assert.deepEqual(result.fotoPiccole, []);
  // 2000 px is fine for a painting not for sale.
  ({ result } = await runOne('Privata-Olio-30x40.jpg', 2000, 1500));
  assert.deepEqual(result.fotoPiccole, []);
});

test('small photo: judged on the sale status the run ends with', async () => {
  const ctx = setup();
  await writeImage(join(ctx.inboxDir, 'Mare-Olio-30x40.jpg'), 2000, 1500);
  assert.deepEqual((await processInbox(ctx)).fotoPiccole, []);
  await writeImage(join(ctx.inboxDir, 'Mare-Olio-30x40-In_vendita-90EUR.jpg'), 2000, 1500);
  assert.deepEqual((await processInbox(ctx)).fotoPiccole.map((f) => f.lato), [2000]);
});

test('foto_piccola: sì accepts a small photo on purpose; it is still listed, and not stored', async () => {
  const { result, contentDir } = await runOne('Cara-Olio-30x40.jpg', 800, 600, 'foto_piccola: sì');
  assert.deepEqual(result.fotoPiccole, [{ titolo: 'Cara', lato: 800, accettata: true, file: 'Cara-Olio-30x40.jpg' }]);
  assert.deepEqual(contaFotoPiccole(result.fotoPiccole), { totale: 1, accettate: 1 });
  assert.deepEqual(result.warnings, []);
  assert.doesNotMatch(readFileSync(join(contentDir, '01-cara', 'index.md'), 'utf8'), /piccola/);
});

test('foto_piccola: no and an invalid value do not accept; the invalid value warns', async () => {
  let { result } = await runOne('Cara-Olio-30x40.jpg', 800, 600, 'foto_piccola: no');
  assert.equal(result.fotoPiccole[0].accettata, false);
  ({ result } = await runOne('Cara-Olio-30x40.jpg', 800, 600, 'foto_piccola: forse'));
  assert.equal(result.fotoPiccole[0].accettata, false);
  assert.ok(result.warnings.some((w) => /foto_piccola non valido: «forse»/.test(w)));
  assert.equal(parseDetails('foto_piccola: SÌ').fotoPiccolaOk, true);
  assert.deepEqual(parseDetails('foto_piccola: si').fields, {});
});

test('contaFotoPiccole: the status fails for totale minus accettate', () => {
  assert.deepEqual(contaFotoPiccole([]), { totale: 0, accettate: 0 });
  const list = [{ accettata: true }, { accettata: false }, { accettata: false }];
  assert.deepEqual(contaFotoPiccole(list), { totale: 3, accettate: 1 });
});

test('an -HQ photo that is too small is listed too', async () => {
  const ctx = setup();
  await writeImage(join(ctx.inboxDir, 'Maiko-Olio-30x40-In_vendita-200EUR.jpg'), 4000, 3000);
  await processInbox(ctx);
  await writeImage(join(ctx.inboxDir, 'Maiko-HQ.jpg'), 2500, 1800);
  const { fotoPiccole, hqUpdates } = await processInbox(ctx);
  assert.equal(hqUpdates.length, 1);
  assert.deepEqual(fotoPiccole.map((f) => [f.titolo, f.lato]), [['Maiko', 2500]]);
});

test('renderPrBody: "Foto piccole" lists the title and long side, ` · accettata` when accepted', () => {
  const body = renderPrBody([], [], {
    fotoPiccole: [
      { titolo: 'Piccola', lato: 1200, accettata: false },
      { titolo: 'Cara', lato: 800, accettata: true },
    ],
  });
  assert.match(body, /^## Foto piccole$/m);
  assert.match(body, /^- Piccola: lato lungo 1200 px$/m);
  assert.match(body, /^- Cara: lato lungo 800 px · accettata$/m);
  assert.match(body, /foto_piccola: sì/);
  assert.doesNotMatch(renderPrBody([], [], {}), /Foto piccole/);
  // Everything accepted: listed, but no hint on how to accept.
  assert.doesNotMatch(renderPrBody([], [], { fotoPiccole: [{ titolo: 'Cara', lato: 800, accettata: true }] }), /Per accettare/);
});

test('a leftover check: no file named in the report is invented', async () => {
  const { inboxDir, contentDir, archive } = setup();
  writeFileSync(join(inboxDir, 'nota.pdf'), 'x');
  const { leftovers } = await processInbox({ inboxDir, contentDir, archive });
  assert.deepEqual(leftovers, ['nota.pdf']);
  assert.ok(existsSync(join(inboxDir, 'nota.pdf')));
});
