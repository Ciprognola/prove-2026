// apriFoto: the one way in for the visitor's photo (0.5.5-T2, D161), with the decoders injected.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BYTE_MAX, FotoError, MAX_INPUT_BYTES, apriFoto } from './commissione-foto.mjs';

const ascii = (s) => [...s].map((c) => c.charCodeAt(0));
const u16 = (n) => [n >> 8, n & 255];
const bytes = (...parti) => Uint8Array.from(parti.flatMap((p) => Array.from(p)));
/** A JPEG with the right markers (SOI, frame header, scan, EOI) and no picture. */
const finto = (w, h, sof = 0xc0) => bytes([0xff, 0xd8, 0xff, sof, ...u16(11), 8, ...u16(h), ...u16(w), 1, 1, 0x11, 0], [0xff, 0xda, ...u16(8), 1, 1, 0, 0, 63, 0, 5, 6, 7], [0xff, 0xd9]);
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0], new Array(40).fill(1));
const PNG = bytes([0x89], ascii('PNG\r\n'), [0x1a, 0x0a], new Array(40).fill(0));
const HEIC = bytes([0, 0, 0, 24], ascii('ftyp'), ascii('heic'), [0, 0, 0, 0], ascii('mif1'), ascii('heic'), new Array(32).fill(0));
const file = (contenuto, type = '', name = 'x') => Object.assign(new Blob([contenuto], { type }), { name });
const bmp = (nome, width, height) => ({ nome, width, height, closed: false, close() { this.closed = true; } });
/** A canvas that records what it was asked to draw and always saves a small JPEG. */
const sempreFit = (log = []) => ({
  creaCanvas: (larghezza, altezza) => ({
    disegna(bitmap, orientamento) {
      log.push({ larghezza, altezza, orientamento, da: bitmap.nome });
    },
    jpeg: async () => new Blob([new Uint8Array(500)], { type: 'image/jpeg' }),
  }),
});
const rifiuta = async () => {
  throw new Error('cannot decode');
};

test('the input cap is 100 MiB and a file over it is refused unread', async () => {
  assert.equal(MAX_INPUT_BYTES, 100 * 1024 * 1024);
  const enorme = {
    size: MAX_INPUT_BYTES + 1,
    type: 'image/jpeg',
    slice() {
      throw new Error('it must not be read');
    },
  };
  await assert.rejects(apriFoto(enorme), (e) => e instanceof FotoError && e.code === 'grande');
  // At the cap itself it is read.
  const esito = await apriFoto(file(JPEG, 'image/jpeg'), { ...sempreFit(), maxInput: JPEG.length, creaBitmap: async () => bmp('jpeg', 100, 50) });
  assert.equal(esito.blob.size, 500);
});

test('something that is not a photo is "tipo", whatever its name or type say', async () => {
  await assert.rejects(apriFoto(file(bytes(ascii('%PDF-1.7'), new Array(30).fill(0)), 'application/pdf', 'foto.jpg')), (e) => e.code === 'tipo');
  await assert.rejects(apriFoto(file(bytes(ascii('<svg xmlns="x"/>')), 'image/svg+xml')), (e) => e.code === 'tipo');
  await assert.rejects(apriFoto(null), (e) => e.code === 'tipo');
  await assert.rejects(apriFoto('foto.jpg'), (e) => e.code === 'tipo');
});

test('the format comes from the bytes: a PNG with an empty type and no extension is a photo', async () => {
  const ricevuti = [];
  const esito = await apriFoto(file(PNG, '', 'senza-estensione'), { ...sempreFit(), creaBitmap: async (f) => (ricevuti.push(f), bmp('png', 640, 480)) });
  assert.equal(ricevuti.length, 1);
  assert.deepEqual([esito.larghezza, esito.altezza], [640, 480]);
});

test('an unknown format the browser calls an image still gets tried; one it cannot decode is "illeggibile"', async () => {
  const strano = file(bytes(ascii('????'), new Array(30).fill(0)), 'image/x-strano');
  const esito = await apriFoto(strano, { ...sempreFit(), creaBitmap: async () => bmp('strano', 10, 10) });
  assert.equal(esito.larghezza, 10);
  await assert.rejects(apriFoto(strano, { creaBitmap: rifiuta }), (e) => e.code === 'illeggibile');
});

test('a photo the browser cannot decode (truncated, corrupt) is "illeggibile"', async () => {
  await assert.rejects(apriFoto(file(JPEG, 'image/jpeg'), { creaBitmap: rifiuta }), (e) => e instanceof FotoError && e.code === 'illeggibile');
});

test('a photo that cannot be brought under the limit is "illeggibile", and the bitmap is released', async () => {
  const b = bmp('jpeg', 4000, 3000);
  const troppo = { creaCanvas: () => ({ disegna() {}, jpeg: async () => new Blob([new Uint8Array(BYTE_MAX + 1)]) }) };
  await assert.rejects(apriFoto(file(JPEG, 'image/jpeg'), { ...troppo, creaBitmap: async () => b }), (e) => e.code === 'illeggibile');
  assert.equal(b.closed, true);
});

test('HEIC goes to the browser first; where it decodes it the HEIC decoder is never loaded', async () => {
  let caricato = 0;
  const esito = await apriFoto(file(HEIC, '', 'IMG_0001.HEIC'), {
    ...sempreFit(),
    creaBitmap: async () => bmp('browser', 4032, 3024),
    decodificaHeic: async () => (caricato++, bmp('heic', 1, 1)),
  });
  assert.equal(caricato, 0);
  assert.deepEqual([esito.larghezza, esito.altezza], [3000, 2250]);
});

test('HEIC the browser cannot decode goes to the HEIC decoder; if that fails too it is "illeggibile"', async () => {
  const log = [];
  const decodificati = [];
  const esito = await apriFoto(file(HEIC, 'image/heic'), {
    ...sempreFit(log),
    creaBitmap: rifiuta,
    decodificaHeic: async (f) => (decodificati.push(f), bmp('heic', 4032, 3024)),
  });
  assert.equal(decodificati.length, 1);
  assert.equal(log[0].da, 'heic');
  assert.equal(esito.larghezza, 3000);
  await assert.rejects(apriFoto(file(HEIC), { creaBitmap: rifiuta, decodificaHeic: rifiuta }), (e) => e.code === 'illeggibile');
});

test('the HEIC decoder is not used for other formats', async () => {
  await assert.rejects(
    apriFoto(file(JPEG), { creaBitmap: rifiuta, decodificaHeic: async () => bmp('heic', 1, 1) }),
    (e) => e.code === 'illeggibile',
  );
});

/** A TIFF-based RAW: header, an IFD0 with an Orientation tag (or none), then the given JPEGs. */
function raw(orientamento, anteprime) {
  const voci = orientamento === null ? [] : [[0x0112, 3, 1, orientamento]];
  const ifd = bytes([voci.length, 0], voci.flatMap(([tag, tipo, n, valore]) => [tag & 255, tag >> 8, tipo, 0, n, 0, 0, 0, valore & 255, valore >> 8, 0, 0]), [0, 0, 0, 0]);
  return bytes(ascii('II'), [0x2a, 0, 8, 0, 0, 0], ifd, ...anteprime);
}

test('camera RAW is its largest embedded preview, turned by the TIFF orientation', async () => {
  const dng = raw(6, [finto(160, 120), finto(6000, 4000, 0xc3), finto(2400, 1600)]);
  const log = [];
  const nudi = [];
  const esito = await apriFoto(file(dng, '', 'IMG.dng'), {
    ...sempreFit(log),
    creaBitmap: async () => {
      throw new Error('the file itself is not decoded');
    },
    creaBitmapNudo: async (blob) => (nudi.push(blob), bmp('anteprima', 2400, 1600)),
  });
  assert.equal(nudi.length, 1);
  assert.equal(nudi[0].type, 'image/jpeg');
  assert.equal(nudi[0].size, finto(2400, 1600).length, 'exactly the preview, SOI to EOI');
  assert.equal(log[0].orientamento, 6);
  assert.deepEqual([esito.larghezza, esito.altezza], [1600, 2400], 'a quarter turn swaps the sides');
});

test('a RAW file without an orientation tag is drawn as it is', async () => {
  const log = [];
  await apriFoto(file(raw(null, [finto(2400, 1600)])), { ...sempreFit(log), creaBitmapNudo: async () => bmp('a', 2400, 1600) });
  assert.equal(log[0].orientamento, 1);
});

test('a RAW file with no usable preview is "illeggibile"', async () => {
  const soloGrezzi = raw(1, [finto(6000, 4000, 0xc3), finto(160, 120), finto(1000, 700)]);
  await assert.rejects(apriFoto(file(soloGrezzi), { creaBitmapNudo: async () => bmp('x', 1, 1) }), (e) => e.code === 'illeggibile');
});

test('a preview the browser cannot decode is "illeggibile"', async () => {
  await assert.rejects(apriFoto(file(raw(1, [finto(2400, 1600)])), { creaBitmapNudo: rifiuta }), (e) => e.code === 'illeggibile');
});

test('CR3 and RAF use the preview too', async () => {
  const cr3 = bytes([0, 0, 0, 24], ascii('ftyp'), ascii('crx '), [0, 0, 0, 1], ascii('crx '), ascii('isom'), new Array(20).fill(0), finto(1620, 1080), finto(6000, 4000));
  const raf = bytes(ascii('FUJIFILMCCD-RAW 0201'), new Array(40).fill(0), finto(6000, 4000));
  for (const [nome, dati] of [['cr3', cr3], ['raf', raf]]) {
    const nudi = [];
    const esito = await apriFoto(file(dati), { ...sempreFit(), creaBitmapNudo: async (b) => (nudi.push(b), bmp(nome, 6000, 4000)) });
    assert.equal(nudi[0].size, finto(6000, 4000).length, nome);
    assert.equal(esito.larghezza, 3000, nome);
  }
});

test('the orientation turns the photo before the size is cut', async () => {
  const log = [];
  await apriFoto(file(raw(8, [finto(4000, 3000)])), { ...sempreFit(log), creaBitmapNudo: async () => bmp('a', 4000, 3000) });
  // 4000 × 3000 turned a quarter is 3000 × 4000, then cut to 3000 on the long side: 2250 × 3000.
  assert.deepEqual([log[0].larghezza, log[0].altezza], [2250, 3000]);
});
