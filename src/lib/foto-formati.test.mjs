import test from 'node:test';
import assert from 'node:assert/strict';
import { leggiOrientamentoJpeg, leggiOrientamentoTiff, misuraJpeg, riconosci, scegliAnteprima, trasformazione, trovaJpeg } from './foto-formati.mjs';

const ascii = (s) => [...s].map((c) => c.charCodeAt(0));
const u16 = (n) => [n >> 8, n & 255];
const concat = (...parti) => Uint8Array.from(parti.flatMap((p) => Array.from(p)));

/**
 * A JPEG with the right markers and nothing else: SOI, optional APP segments, a frame header of the
 * given size and kind (0xc0 baseline, 0xc2 progressive, 0xc3 lossless), a scan whose data holds stuffed
 * 0xff00 bytes and a restart marker, EOI. Not decodable; only the structure is real.
 */
function jpeg(w, h, { sof = 0xc0, app = [], dati = 40 } = {}) {
  const entropia = [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, ...new Array(dati).fill(0x77)];
  return concat([0xff, 0xd8], app, [0xff, sof, ...u16(11), 8, ...u16(h), ...u16(w), 1, 1, 0x11, 0], [0xff, 0xda, ...u16(8), 1, 1, 0, 0, 63, 0], entropia, [0xff, 0xd9]);
}

const riempi = (n, valore = 0) => new Array(n).fill(valore);

// --- Sniffing --------------------------------------------------------------------------

test('the common web formats are told apart by their first bytes', () => {
  assert.equal(riconosci(concat([0xff, 0xd8, 0xff, 0xe0], riempi(20))), 'jpeg');
  assert.equal(riconosci(concat([0x89], ascii('PNG\r\n'), [0x1a, 0x0a], riempi(8))), 'png');
  assert.equal(riconosci(concat(ascii('RIFF'), [1, 2, 3, 4], ascii('WEBPVP8 '))), 'webp');
  assert.equal(riconosci(concat(ascii('GIF89a'), riempi(10))), 'gif');
  assert.equal(riconosci(concat(ascii('BM'), [0x36, 0, 0, 0], [0, 0, 0, 0], [0x36, 0, 0, 0], [40, 0, 0, 0], riempi(8))), 'bmp');
});

test('"BM" alone is not a BMP', () => {
  assert.equal(riconosci(concat(ascii('BMW is a car brand'), riempi(10))), 'sconosciuto');
});

function ftyp(maggiore, compatibili = []) {
  const brands = [...ascii(maggiore), 0, 0, 0, 0, ...compatibili.flatMap(ascii)];
  const taglia = 8 + brands.length;
  return concat([0, 0, 0, taglia], ascii('ftyp'), brands, riempi(32));
}

test('HEIC and HEIF are found by the brand of the ftyp box, major or compatible', () => {
  for (const brand of ['heic', 'heix', 'heim', 'heis', 'hevc', 'mif1', 'msf1']) assert.equal(riconosci(ftyp(brand)), 'heic', brand);
  assert.equal(riconosci(ftyp('isom', ['mp41', 'heic'])), 'heic', 'a compatible brand counts');
});

test('AVIF, CR3 and other ISO containers', () => {
  assert.equal(riconosci(ftyp('avif')), 'avif');
  assert.equal(riconosci(ftyp('crx ', ['isom'])), 'cr3');
  assert.equal(riconosci(ftyp('isom', ['mp42'])), 'sconosciuto', 'a video is not a photo');
  assert.equal(riconosci(ftyp('qt  ')), 'sconosciuto');
});

test('TIFF-based RAW headers, Olympus and Panasonic included, and Fuji RAF', () => {
  assert.equal(riconosci(concat(ascii('II'), [0x2a, 0], [8, 0, 0, 0], riempi(8))), 'tiff');
  assert.equal(riconosci(concat(ascii('MM'), [0, 0x2a], [0, 0, 0, 8], riempi(8))), 'tiff');
  assert.equal(riconosci(concat(ascii('IIRO'), [8, 0, 0, 0], riempi(8))), 'tiff', 'ORF');
  assert.equal(riconosci(concat(ascii('IIRS'), [8, 0, 0, 0], riempi(8))), 'tiff', 'ORF');
  assert.equal(riconosci(concat(ascii('IIU'), [0], [8, 0, 0, 0], riempi(8))), 'tiff', 'RW2');
  assert.equal(riconosci(concat(ascii('FUJIFILMCCD-RAW 0201FF383501'), riempi(8))), 'raf');
});

test('a PDF, text and an empty file are unknown', () => {
  assert.equal(riconosci(concat(ascii('%PDF-1.7'), riempi(20))), 'sconosciuto');
  assert.equal(riconosci(concat(ascii('hello'))), 'sconosciuto');
  assert.equal(riconosci(new Uint8Array(0)), 'sconosciuto');
});

// --- JPEG previews ---------------------------------------------------------------------

test('a JPEG is measured from its frame header and ends at its EOI, stuffed bytes and restarts included', () => {
  const a = jpeg(2400, 1600);
  const m = misuraJpeg(concat(riempi(10, 9), a, riempi(10, 9)), 10);
  assert.deepEqual(m, { inizio: 10, fine: 10 + a.length, larghezza: 2400, altezza: 1600, visibile: true });
});

test('lossless JPEG (the RAW data itself) is found but not visible; progressive is visible', () => {
  assert.equal(misuraJpeg(jpeg(6000, 4000, { sof: 0xc3 }), 0).visibile, false);
  assert.equal(misuraJpeg(jpeg(3000, 2000, { sof: 0xc2 }), 0).visibile, true);
});

test('a truncated JPEG is not a JPEG', () => {
  const a = jpeg(2400, 1600);
  assert.equal(misuraJpeg(a.subarray(0, a.length - 20), 0), null);
  assert.equal(misuraJpeg(a.subarray(0, 10), 0), null);
});

test('every JPEG in a buffer is listed in order; one inside another one\'s metadata is not', () => {
  const miniatura = jpeg(160, 120);
  const grande = jpeg(2400, 1600, { app: [0xff, 0xe1, ...u16(2 + miniatura.length), ...miniatura] });
  const file = concat(riempi(50, 1), jpeg(320, 240), riempi(7, 0), grande, riempi(5, 0xff));
  const trovati = trovaJpeg(file);
  assert.deepEqual(trovati.map((t) => [t.larghezza, t.altezza]), [[320, 240], [2400, 1600]]);
});

test('the preview is the largest one a browser can show, of at least 1200 px', () => {
  const file = concat(jpeg(160, 120), jpeg(1620, 1080), jpeg(6000, 4000, { sof: 0xc3 }), jpeg(5000, 3300), jpeg(1200, 800), riempi(4, 0));
  const scelta = scegliAnteprima(file);
  assert.equal(scelta.larghezza, 5000);
  assert.equal(scelta.altezza, 3300);
  assert.equal(file[scelta.inizio], 0xff);
  assert.equal(file[scelta.inizio + 1], 0xd8);
  assert.equal(file[scelta.fine - 1], 0xd9);
});

test('the lossless data alone, or only small previews, give no preview', () => {
  assert.equal(scegliAnteprima(concat(jpeg(6000, 4000, { sof: 0xc3 }), jpeg(160, 120))), null);
  assert.equal(scegliAnteprima(concat(jpeg(1199, 800), jpeg(640, 480))), null);
  assert.equal(scegliAnteprima(new Uint8Array(100)), null);
  assert.equal(scegliAnteprima(concat(jpeg(1200, 100)))?.larghezza, 1200, 'the long side counts, either way');
  assert.equal(scegliAnteprima(concat(jpeg(100, 1200)))?.altezza, 1200);
});

test('another minimum can be given', () => {
  assert.equal(scegliAnteprima(concat(jpeg(900, 600)), 800)?.larghezza, 900);
  assert.equal(scegliAnteprima(concat(jpeg(900, 600)), 1000), null);
});

// --- Orientation -----------------------------------------------------------------------

/** A TIFF structure with one IFD holding the given [tag, type, count, value] entries. */
function tiff({ piccolo = true, voci = [], primo = 8, riempimento = 0 } = {}) {
  const p16 = (n) => (piccolo ? [n & 255, n >> 8] : [n >> 8, n & 255]);
  const p32 = (n) => (piccolo ? [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255] : [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
  return concat(ascii(piccolo ? 'II' : 'MM'), piccolo ? [0x2a, 0] : [0, 0x2a], p32(primo), riempi(riempimento), p16(voci.length), voci.flatMap(([tag, tipo, n, valore]) => [...p16(tag), ...p16(tipo), ...p32(n), ...p16(valore), 0, 0]), p32(0));
}

test('the orientation is read from the first IFD, in either byte order', () => {
  for (const piccolo of [true, false]) {
    for (let o = 1; o <= 8; o++) {
      const t = tiff({ piccolo, voci: [[0x0100, 4, 1, 4000], [0x0112, 3, 1, o], [0x0101, 4, 1, 3000]] });
      assert.equal(leggiOrientamentoTiff(t), o, `${piccolo ? 'II' : 'MM'} ${o}`);
    }
  }
});

test('no orientation tag, a wrong value or a broken structure give null', () => {
  assert.equal(leggiOrientamentoTiff(tiff({ voci: [[0x0100, 4, 1, 4000]] })), null);
  assert.equal(leggiOrientamentoTiff(tiff({ voci: [[0x0112, 3, 1, 0]] })), null);
  assert.equal(leggiOrientamentoTiff(tiff({ voci: [[0x0112, 3, 1, 9]] })), null);
  assert.equal(leggiOrientamentoTiff(tiff({ voci: [[0x0112, 3, 1, 6]], primo: 5000 })), null, 'the IFD lies outside the data');
  assert.equal(leggiOrientamentoTiff(concat(ascii('hello world'))), null);
  assert.equal(leggiOrientamentoTiff(new Uint8Array(3)), null);
});

test('the TIFF can start later in the buffer', () => {
  const t = tiff({ voci: [[0x0112, 3, 1, 8]] });
  assert.equal(leggiOrientamentoTiff(concat(riempi(33), t), 33), 8);
});

test('a JPEG\'s own EXIF orientation is found in its APP1 segment', () => {
  const t = tiff({ voci: [[0x0112, 3, 1, 3]] });
  const app1 = [0xff, 0xe1, ...u16(2 + 6 + t.length), ...ascii('Exif'), 0, 0, ...t];
  const app0 = [0xff, 0xe0, ...u16(2 + 5), ...ascii('JFIF'), 0];
  assert.equal(leggiOrientamentoJpeg(jpeg(2400, 1600, { app: [...app0, ...app1] })), 3);
  assert.equal(leggiOrientamentoJpeg(jpeg(2400, 1600, { app: app0 })), null);
});

test('the transform of each orientation puts the picture\'s corners where EXIF says', () => {
  // The corners of a 4 × 2 picture, as [x, y] → the upright position.
  const applica = ([a, b, c, d, e, f], [x, y]) => [a * x + c * y + e, b * x + d * y + f];
  const w = 4;
  const h = 2;
  const attesi = {
    // orientation: [size, where the top-left corner (0,0) lands, where the top-right (4,0) lands]
    1: [[4, 2], [0, 0], [4, 0]],
    2: [[4, 2], [4, 0], [0, 0]],
    3: [[4, 2], [4, 2], [0, 2]],
    4: [[4, 2], [0, 2], [4, 2]],
    5: [[2, 4], [0, 0], [0, 4]],
    6: [[2, 4], [2, 0], [2, 4]],
    7: [[2, 4], [2, 4], [2, 0]],
    8: [[2, 4], [0, 4], [0, 0]],
  };
  for (const [o, [taglia, a0, a1]] of Object.entries(attesi)) {
    const t = trasformazione(Number(o), w, h);
    assert.deepEqual([t.larghezza, t.altezza], taglia, `size ${o}`);
    assert.deepEqual(applica(t.matrice, [0, 0]), a0, `top-left ${o}`);
    assert.deepEqual(applica(t.matrice, [w, 0]), a1, `top-right ${o}`);
  }
  assert.deepEqual(trasformazione(undefined, 5, 3).matrice, [1, 0, 0, 1, 0, 0]);
});
