import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { BYTE_MAX, LATO_MAX_PX, QUALITA, RIDUZIONI, misureRidotte, preparaFoto } from './commissione-foto.mjs';

test('the long side is cut to 3000 px, the proportions kept', () => {
  assert.deepEqual(misureRidotte(4000, 3000), { larghezza: 3000, altezza: 2250 });
  assert.deepEqual(misureRidotte(3000, 4000), { larghezza: 2250, altezza: 3000 });
  assert.deepEqual(misureRidotte(6000, 6000), { larghezza: 3000, altezza: 3000 });
  assert.deepEqual(misureRidotte(12000, 4000), { larghezza: 3000, altezza: 1000 });
});

test('a picture is never enlarged', () => {
  assert.deepEqual(misureRidotte(3000, 2000), { larghezza: 3000, altezza: 2000 });
  assert.deepEqual(misureRidotte(800, 600), { larghezza: 800, altezza: 600 });
  assert.deepEqual(misureRidotte(1, 1), { larghezza: 1, altezza: 1 });
});

test('a very thin picture keeps at least one pixel', () => {
  assert.deepEqual(misureRidotte(10000, 1), { larghezza: 3000, altezza: 1 });
  assert.deepEqual(misureRidotte(1, 10000), { larghezza: 1, altezza: 3000 });
});

test('another limit can be given', () => {
  assert.deepEqual(misureRidotte(4000, 3000, 2000), { larghezza: 2000, altezza: 1500 });
});

test('the limits are the ones of D140', () => {
  assert.equal(LATO_MAX_PX, 3000);
  assert.equal(BYTE_MAX, 2.5 * 1024 * 1024);
  assert.deepEqual(QUALITA, [0.88, 0.8, 0.72]);
});

// --- The stepping, with a fake canvas whose output size is chosen per quality ---

const fakeBitmap = (width, height) => ({ width, height, closed: false, close() { this.closed = true; } });

/** A canvas that records what was asked and answers with blobs of the given sizes, by quality. */
function fakeCanvas(sizes) {
  const log = { canvases: [], saved: [] };
  const creaCanvas = (larghezza, altezza) => {
    log.canvases.push({ larghezza, altezza });
    return {
      disegna() {},
      jpeg: async (q) => {
        log.saved.push(q);
        const size = sizes(q, log.canvases.length);
        return size === null ? null : new Blob([new Uint8Array(size)], { type: 'image/jpeg' });
      },
    };
  };
  return { creaCanvas, log };
}

test('the first quality that fits is kept, and the lower ones are not tried', async () => {
  const { creaCanvas, log } = fakeCanvas((q) => (q === 0.88 ? BYTE_MAX + 1 : 1000));
  const bitmap = fakeBitmap(4000, 3000);
  const esito = await preparaFoto(new Blob(['x']), { creaBitmap: async () => bitmap, creaCanvas });
  assert.deepEqual(log.saved, [0.88, 0.8]);
  assert.equal(esito.qualita, 0.8);
  assert.equal(esito.larghezza, 3000);
  assert.equal(esito.altezza, 2250);
  assert.equal(esito.blob.size, 1000);
  assert.equal(bitmap.closed, true, 'the decoded bitmap is released');
});

test('quality steps 0.88 → 0.8 → 0.72 at one size', async () => {
  const { creaCanvas, log } = fakeCanvas((q) => (q === 0.72 ? 1000 : BYTE_MAX + 1));
  const esito = await preparaFoto(new Blob(['x']), { creaBitmap: async () => fakeBitmap(2000, 1000), creaCanvas });
  assert.deepEqual(log.saved, [0.88, 0.8, 0.72]);
  assert.equal(log.canvases.length, 1);
  assert.equal(esito.qualita, 0.72);
  assert.deepEqual([esito.larghezza, esito.altezza], [2000, 1000]);
});

test('exactly 2.5 MB is accepted', async () => {
  const { creaCanvas } = fakeCanvas(() => BYTE_MAX);
  const esito = await preparaFoto(new Blob(['x']), { creaBitmap: async () => fakeBitmap(100, 100), creaCanvas });
  assert.equal(esito.blob.size, BYTE_MAX);
});

test('if even 0.72 is too big the picture is made smaller and tried again', async () => {
  // Too big until the third canvas (long side 0.64 × 3000 = 1920).
  const { creaCanvas, log } = fakeCanvas((q, canvases) => (canvases >= 3 ? 1000 : BYTE_MAX + 1));
  const esito = await preparaFoto(new Blob(['x']), { creaBitmap: async () => fakeBitmap(4000, 3000), creaCanvas });
  assert.deepEqual(log.canvases, [
    { larghezza: 3000, altezza: 2250 },
    { larghezza: 2400, altezza: 1800 },
    { larghezza: 1920, altezza: 1440 },
  ]);
  assert.deepEqual([esito.larghezza, esito.altezza], [1920, 1440]);
});

test('a photo that never fits fails, and the bitmap is released all the same', async () => {
  const { creaCanvas, log } = fakeCanvas(() => BYTE_MAX + 1);
  const bitmap = fakeBitmap(4000, 3000);
  await assert.rejects(preparaFoto(new Blob(['x']), { creaBitmap: async () => bitmap, creaCanvas }), /size limit/);
  assert.equal(log.canvases.length, RIDUZIONI.length);
  assert.equal(bitmap.closed, true);
});

test('a canvas that gives no blob counts as too big', async () => {
  const { creaCanvas, log } = fakeCanvas((q) => (q === 0.88 ? null : 1000));
  const esito = await preparaFoto(new Blob(['x']), { creaBitmap: async () => fakeBitmap(100, 100), creaCanvas });
  assert.deepEqual(log.saved, [0.88, 0.8]);
  assert.equal(esito.qualita, 0.8);
});

test('a photo that cannot be decoded fails', async () => {
  await assert.rejects(
    preparaFoto(new Blob(['x']), {
      creaBitmap: async () => {
        throw new Error('decode');
      },
    }),
    /decode/,
  );
});

// --- A real 4000 × 3000 JPEG with EXIF, through sharp standing in for the browser's canvas ---

/** The JPEG's segments: [{ marker, length, start }] up to the start of the scan. */
function segmenti(buf) {
  assert.equal(buf[0], 0xff);
  assert.equal(buf[1], 0xd8, 'starts with SOI');
  const out = [];
  let i = 2;
  while (i < buf.length) {
    assert.equal(buf[i], 0xff, `a marker at ${i}`);
    const marker = buf[i + 1];
    if (marker === 0xda) break; // start of scan: the pixels
    const length = buf.readUInt16BE(i + 2);
    out.push({ marker, length, start: i + 4 });
    i += 2 + length;
  }
  return out;
}

const haExif = (buf) => segmenti(buf).some((s) => s.marker === 0xe1 && buf.toString('latin1', s.start, s.start + 4) === 'Exif');
const haXmp = (buf) => segmenti(buf).some((s) => s.marker === 0xe1 && buf.toString('latin1', s.start, s.start + 28).startsWith('http://ns.adobe.com/xap/1.0/'));
const dimensioni = (buf) => {
  const sof = segmenti(buf).find((s) => [0xc0, 0xc1, 0xc2].includes(s.marker));
  return { altezza: buf.readUInt16BE(sof.start + 1), larghezza: buf.readUInt16BE(sof.start + 3) };
};

function rumore(larghezza, altezza) {
  // Seeded, so the run is the same every time; noisy enough to be a hard case for the size limit.
  const data = Buffer.alloc(larghezza * altezza * 3);
  let seed = 12345;
  for (let i = 0; i < data.length; i += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = ((i / 3) % larghezza) / larghezza > 0.5 ? (seed >>> 24) : (seed >>> 28) * 16;
  }
  return data;
}

test('a 4000 × 3000 JPEG with EXIF comes out at most 3000 px, at most 2.5 MB and without EXIF', async () => {
  const originale = await sharp(rumore(4000, 3000), { raw: { width: 4000, height: 3000, channels: 3 } })
    .jpeg({ quality: 92 })
    .withExif({ IFD0: { ImageDescription: 'Casa di Maria, via Roma 1' }, IFD3: { GPSLatitudeRef: 'N', GPSLongitudeRef: 'E' } })
    .toBuffer();
  assert.equal(haExif(originale), true, 'the test photo carries EXIF');
  assert.deepEqual(dimensioni(originale), { larghezza: 4000, altezza: 3000 });

  // sharp plays the browser: it decodes (with the orientation applied) and encodes a bare JPEG.
  const creaBitmap = async (file) => {
    const { data, info } = await sharp(Buffer.from(await file.arrayBuffer())).rotate().raw().toBuffer({ resolveWithObject: true });
    return { width: info.width, height: info.height, data, channels: info.channels };
  };
  const creaCanvas = (larghezza, altezza) => {
    let bitmap;
    return {
      disegna(b) {
        bitmap = b;
      },
      jpeg: async (qualita) => {
        const buf = await sharp(bitmap.data, { raw: { width: bitmap.width, height: bitmap.height, channels: bitmap.channels } })
          .resize(larghezza, altezza)
          .jpeg({ quality: Math.round(qualita * 100) })
          .toBuffer();
        return new Blob([buf], { type: 'image/jpeg' });
      },
    };
  };

  const esito = await preparaFoto(new Blob([originale], { type: 'image/jpeg' }), { creaBitmap, creaCanvas });
  const uscita = Buffer.from(await esito.blob.arrayBuffer());

  assert.ok(uscita.length <= BYTE_MAX, `${uscita.length} bytes`);
  const { larghezza, altezza } = dimensioni(uscita);
  assert.ok(Math.max(larghezza, altezza) <= 3000, `${larghezza} × ${altezza}`);
  assert.deepEqual([larghezza, altezza], [esito.larghezza, esito.altezza]);
  assert.equal(Math.round((larghezza / altezza) * 100), 133, 'the proportions are kept');
  assert.equal(haExif(uscita), false, 'no EXIF block');
  assert.equal(haXmp(uscita), false, 'no XMP block');
  assert.equal(segmenti(uscita).some((s) => s.marker === 0xed), false, 'no Photoshop block');
  // The Worker's own check of the file's first bytes.
  assert.deepEqual([...uscita.subarray(0, 3)], [0xff, 0xd8, 0xff]);
});
