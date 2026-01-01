// What a chosen file really is, and how to get a photo out of it (0.5.5-T2, D161),
// without a DOM: pure functions on bytes, tested on small synthetic buffers.
//
// Windows often gives HEIC and camera RAW files an empty `type`, and a name can
// lie, so the format is read from the first bytes (`riconosci`). A camera RAW
// file is not decoded: every RAW format carries a JPEG preview of the picture,
// and `scegliAnteprima` finds the largest one a browser can show. Its camera
// orientation is read from the TIFF header (`leggiOrientamentoTiff`) or, failing
// that, from the preview's own EXIF block, and applied by the caller with
// `trasformazione`.

/** How many bytes `riconosci` needs: a container's `ftyp` box fits well inside. */
export const BYTE_INTESTAZIONE = 4096;
/** A RAW file's preview must be at least this long on its long side to be worth painting from. */
export const LATO_MIN_ANTEPRIMA = 1200;

const ascii = (bytes, da, a) => String.fromCharCode(...bytes.subarray(da, Math.min(a, bytes.length)));
const BRAND_HEIC = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);
const BRAND_AVIF = new Set(['avif', 'avis']);

/**
 * The format of a file from its first bytes.
 *  - `jpeg`, `png`, `webp`, `gif`, `bmp`, `avif`: a browser decodes it directly;
 *  - `heic`: HEIC/HEIF (the browser may decode it, Safari does; else the HEIC decoder);
 *  - `tiff`: a TIFF, which is how DNG, CR2, NEF, ARW, ORF, PEF, RW2 and SRW are built;
 *  - `cr3`, `raf`: the other RAW containers;
 *  - `sconosciuto` otherwise.
 * @param {Uint8Array} bytes the first bytes of the file (`BYTE_INTESTAZIONE` are enough)
 * @returns {'jpeg' | 'png' | 'webp' | 'gif' | 'bmp' | 'avif' | 'heic' | 'tiff' | 'cr3' | 'raf' | 'sconosciuto'}
 */
export function riconosci(bytes) {
  const b = bytes;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 4) === 'PNG') return 'png';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'webp';
  if (b.length >= 6 && ascii(b, 0, 4) === 'GIF8') return 'gif';
  // "BM", four bytes of size, two reserved words that are zero, then the DIB header's size.
  if (b.length >= 18 && b[0] === 0x42 && b[1] === 0x4d && b[6] === 0 && b[7] === 0 && b[8] === 0 && b[9] === 0 && [12, 40, 52, 56, 64, 108, 124].includes(b[14] | (b[15] << 8))) return 'bmp';
  if (b.length >= 12 && ascii(b, 4, 8) === 'ftyp') {
    const brands = new Set([ascii(b, 8, 12)]);
    const taglia = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
    const fine = Math.min(b.length, taglia >= 16 ? taglia : 32);
    for (let i = 16; i + 4 <= fine; i += 4) brands.add(ascii(b, i, i + 4));
    if (brands.has('crx ')) return 'cr3';
    if ([...brands].some((x) => BRAND_HEIC.has(x))) return 'heic';
    if ([...brands].some((x) => BRAND_AVIF.has(x))) return 'avif';
    return 'sconosciuto';
  }
  if (b.length >= 8) {
    // "II*\0" and "MM\0*" are TIFF; Olympus ("IIRO", "IIRS") and Panasonic ("IIU\0") use their own magic number.
    const intel = b[0] === 0x49 && b[1] === 0x49;
    const motorola = b[0] === 0x4d && b[1] === 0x4d;
    if (intel && ((b[2] === 0x2a && b[3] === 0) || (b[2] === 0x55 && b[3] === 0) || (b[2] === 0x52 && (b[3] === 0x4f || b[3] === 0x53)))) return 'tiff';
    if (motorola && b[2] === 0 && b[3] === 0x2a) return 'tiff';
  }
  if (b.length >= 15 && ascii(b, 0, 15) === 'FUJIFILMCCD-RAW') return 'raf';
  return 'sconosciuto';
}

/** The formats that go straight to `createImageBitmap`. */
export const FORMATI_DIRETTI = new Set(['jpeg', 'png', 'webp', 'gif', 'bmp', 'avif']);
/** The formats whose picture is the JPEG preview inside them. */
export const FORMATI_RAW = new Set(['tiff', 'cr3', 'raf']);

// --- JPEG previews inside a file ----------------------------------------------------

// The start-of-frame markers; 0xc4 (DHT), 0xc8 (JPG) and 0xcc (DAC) are not among them.
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
/** Baseline, extended sequential and progressive: what a browser can show. 0xc3 and the rest (lossless, arithmetic) are not. */
const SOF_VISIBILI = new Set([0xc0, 0xc1, 0xc2]);

/**
 * Walks one JPEG that starts at `inizio` (its SOI), by its markers.
 * @returns {{ inizio: number, fine: number, larghezza: number, altezza: number, visibile: boolean } | null} `fine` is one past the EOI; null when the data stops first or is not a JPEG
 */
export function misuraJpeg(bytes, inizio) {
  const n = bytes.length;
  if (bytes[inizio] !== 0xff || bytes[inizio + 1] !== 0xd8) return null;
  let j = inizio + 2;
  let larghezza = 0;
  let altezza = 0;
  let visibile = false;
  let visto = false;
  while (j + 1 < n) {
    if (bytes[j] !== 0xff) return null;
    while (bytes[j + 1] === 0xff) j++; // fill bytes
    const m = bytes[j + 1];
    if (m === 0xd9) return visto ? { inizio, fine: j + 2, larghezza, altezza, visibile } : null;
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8) || m === 0x00) {
      j += 2;
      continue;
    }
    if (j + 3 >= n) return null;
    const lunghezza = (bytes[j + 2] << 8) | bytes[j + 3];
    if (lunghezza < 2) return null;
    if (SOF.has(m) && !visto && j + 8 < n) {
      altezza = (bytes[j + 5] << 8) | bytes[j + 6];
      larghezza = (bytes[j + 7] << 8) | bytes[j + 8];
      visibile = SOF_VISIBILI.has(m);
      visto = true;
    }
    j += 2 + lunghezza;
    if (m === 0xda) {
      // The entropy-coded data runs to the next marker that is not a stuffed 0xff00 or a restart.
      while (j + 1 < n) {
        if (bytes[j] === 0xff) {
          const x = bytes[j + 1];
          if (x === 0x00 || (x >= 0xd0 && x <= 0xd7)) j += 2;
          else if (x === 0xff) j++;
          else break;
        } else {
          j++;
        }
      }
    }
  }
  return null;
}

/**
 * Every JPEG (SOI … EOI) that can be found in the bytes, in order. A JPEG inside another's
 * metadata (an EXIF thumbnail) is not listed apart: the scan continues after the outer one.
 */
export function trovaJpeg(bytes) {
  const trovati = [];
  const n = bytes.length;
  let i = 0;
  while (i + 3 < n) {
    i = bytes.indexOf(0xff, i);
    if (i < 0 || i + 3 >= n) break;
    if (bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
      const jpeg = misuraJpeg(bytes, i);
      if (jpeg) {
        trovati.push(jpeg);
        i = jpeg.fine;
        continue;
      }
    }
    i++;
  }
  return trovati;
}

/**
 * The preview to paint from: the JPEG with the most pixels among those a browser can show and
 * whose long side is at least `latoMin`. Null when there is none.
 * @param {Uint8Array} bytes
 * @returns {{ inizio: number, fine: number, larghezza: number, altezza: number } | null}
 */
export function scegliAnteprima(bytes, latoMin = LATO_MIN_ANTEPRIMA) {
  let migliore = null;
  for (const jpeg of trovaJpeg(bytes)) {
    if (!jpeg.visibile || Math.max(jpeg.larghezza, jpeg.altezza) < latoMin) continue;
    if (!migliore || jpeg.larghezza * jpeg.altezza > migliore.larghezza * migliore.altezza) migliore = jpeg;
  }
  return migliore;
}

// --- Orientation ----------------------------------------------------------------------

/**
 * The Orientation tag (0x0112) of the first IFD of a TIFF structure that starts at `inizio`.
 * @returns {number | null} 1 to 8, or null when there is none or the structure is not valid
 */
export function leggiOrientamentoTiff(bytes, inizio = 0) {
  if (inizio < 0 || inizio + 8 > bytes.length) return null;
  const a = bytes[inizio];
  const b = bytes[inizio + 1];
  const piccolo = a === 0x49 && b === 0x49;
  if (!piccolo && !(a === 0x4d && b === 0x4d)) return null;
  const u16 = (p) => (p + 2 <= bytes.length ? (piccolo ? bytes[p] | (bytes[p + 1] << 8) : (bytes[p] << 8) | bytes[p + 1]) : null);
  const u32 = (p) => (p + 4 <= bytes.length ? (piccolo ? (bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24)) >>> 0 : ((bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]) >>> 0) : null);
  const ifd = u32(inizio + 4);
  if (ifd === null) return null;
  const inizioIfd = inizio + ifd;
  const voci = u16(inizioIfd);
  if (voci === null || voci > 512) return null;
  for (let k = 0; k < voci; k++) {
    const p = inizioIfd + 2 + k * 12;
    if (u16(p) === 0x0112) {
      const valore = u16(p + 8);
      return valore !== null && valore >= 1 && valore <= 8 ? valore : null;
    }
  }
  return null;
}

/** The orientation in a JPEG's own EXIF block (APP1), or null. Looks at the segments before the picture only. */
export function leggiOrientamentoJpeg(bytes, inizio = 0, fine = bytes.length) {
  if (bytes[inizio] !== 0xff || bytes[inizio + 1] !== 0xd8) return null;
  let j = inizio + 2;
  while (j + 3 < fine && bytes[j] === 0xff) {
    const m = bytes[j + 1];
    if (m === 0xda || m === 0xd9) break;
    const lunghezza = (bytes[j + 2] << 8) | bytes[j + 3];
    if (m === 0xe1 && ascii(bytes, j + 4, j + 10) === 'Exif\0\0') return leggiOrientamentoTiff(bytes, j + 10);
    j += 2 + lunghezza;
  }
  return null;
}

/**
 * How to draw a `larghezza` × `altezza` picture so the camera's orientation (EXIF 1 to 8) is applied.
 * @returns {{ larghezza: number, altezza: number, matrice: [number, number, number, number, number, number] }}
 *   the upright size, and the `ctx.transform(...matrice)` that draws the picture at (0, 0) into it
 */
export function trasformazione(orientamento, larghezza, altezza) {
  const w = larghezza;
  const h = altezza;
  switch (orientamento) {
    case 2: return { larghezza: w, altezza: h, matrice: [-1, 0, 0, 1, w, 0] };
    case 3: return { larghezza: w, altezza: h, matrice: [-1, 0, 0, -1, w, h] };
    case 4: return { larghezza: w, altezza: h, matrice: [1, 0, 0, -1, 0, h] };
    case 5: return { larghezza: h, altezza: w, matrice: [0, 1, 1, 0, 0, 0] };
    case 6: return { larghezza: h, altezza: w, matrice: [0, 1, -1, 0, h, 0] };
    case 7: return { larghezza: h, altezza: w, matrice: [0, -1, -1, 0, h, w] };
    case 8: return { larghezza: h, altezza: w, matrice: [0, -1, 1, 0, 0, w] };
    default: return { larghezza: w, altezza: h, matrice: [1, 0, 0, 1, 0, 0] };
  }
}
