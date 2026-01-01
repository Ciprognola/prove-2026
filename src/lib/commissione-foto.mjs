// The reference photo, made ready to leave the browser (0.5-T4, D140): re-drawn
// on a canvas and saved as a JPEG whose long side is at most 3000 px and whose
// size is at most 2.5 MB. A canvas carries no metadata, so the EXIF block
// (GPS position included) of the original does not survive the re-encoding.
// The camera's orientation is applied while decoding (`from-image`), so the
// result is upright without it.
//
// 0.5.5-T2 (D161): `apriFoto` is the one way in for whatever the visitor chose
// in Q2: it recognises the file from its bytes (foto-formati.mjs), decodes it
// (the browser, the self-hosted HEIC decoder, or a camera RAW file's JPEG
// preview) and returns this prepared photo, or throws a `FotoError` that says
// why in one word: `tipo`, `grande`, `illeggibile`. Nothing later in the
// journey prepares or refuses a photo again.
//
// The browser parts (`createImageBitmap`, the canvas, the HEIC decoder) are
// injected, so the stepping runs under node --test; `misureRidotte` is the size math.
import { BYTE_INTESTAZIONE, FORMATI_RAW, leggiOrientamentoJpeg, leggiOrientamentoTiff, riconosci, scegliAnteprima, trasformazione } from './foto-formati.mjs';

/** The biggest file Q2 will read at all (a 60 MP RAW is about 80 MB); over it, `grande`, without reading it. */
export const MAX_INPUT_BYTES = 100 * 1024 * 1024;
export const LATO_MAX_PX = 3000;
/** 2.5 MiB: the same limit as the Worker and the bucket (`foto-commissioni`). */
export const BYTE_MAX = 2_621_440;
/** JPEG qualities tried in turn at one size. */
export const QUALITA = [0.88, 0.8, 0.72];
/** If even the lowest quality is too big, the long side is cut by these factors, one after the other. */
export const RIDUZIONI = [1, 0.8, 0.64, 0.5];

/** An error with a `code`: 'tipo' (not a photo), 'grande' (over the input cap), 'illeggibile' (cannot be decoded or brought under the limit). */
export class FotoError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/**
 * The size of the picture after the re-encoding: its long side at most `latoMax`,
 * the proportions kept, never enlarged.
 * @returns {{ larghezza: number, altezza: number }} whole pixels, at least 1 each
 */
export function misureRidotte(larghezza, altezza, latoMax = LATO_MAX_PX) {
  const lungo = Math.max(larghezza, altezza);
  const fattore = lungo > latoMax ? latoMax / lungo : 1;
  return {
    larghezza: Math.max(1, Math.round(larghezza * fattore)),
    altezza: Math.max(1, Math.round(altezza * fattore)),
  };
}

/**
 * A canvas of the page: `disegna(bitmap, orientamento)` draws on white (a transparent PNG would turn black),
 * upright (`orientamento`: EXIF 1 to 8, the canvas has the upright size), `jpeg(q)` saves.
 */
function canvasDelBrowser(larghezza, altezza) {
  const canvas = document.createElement('canvas');
  canvas.width = larghezza;
  canvas.height = altezza;
  const ctx = canvas.getContext('2d');
  return {
    disegna(bitmap, orientamento = 1) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, larghezza, altezza);
      ctx.imageSmoothingQuality = 'high';
      if (orientamento === 1) {
        ctx.drawImage(bitmap, 0, 0, larghezza, altezza);
        return;
      }
      const t = trasformazione(orientamento, bitmap.width, bitmap.height);
      ctx.save();
      ctx.scale(larghezza / t.larghezza, altezza / t.altezza);
      ctx.transform(...t.matrice);
      ctx.drawImage(bitmap, 0, 0);
      ctx.restore();
    },
    jpeg: (qualita) => new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', qualita)),
  };
}

/** Decodes with the camera's orientation applied; a browser that does not know the option decodes without it. */
async function leggiBitmap(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return createImageBitmap(file);
  }
}

/** Decodes a picture exactly as it is stored: the orientation is applied by the caller. */
const leggiBitmapNudo = (blob) => createImageBitmap(blob, { imageOrientation: 'none' });

/**
 * Re-draws a decoded picture upright and steps its size and quality down until it fits (D140).
 * @param {{ width: number, height: number }} bitmap
 * @param {{ orientamento?: number, creaCanvas?: Function, latoMax?: number, byteMax?: number, qualita?: number[], riduzioni?: number[] }} [options]
 *   `orientamento`: the EXIF orientation (1 to 8) still to be applied to `bitmap`
 * @returns {Promise<{ blob: Blob, larghezza: number, altezza: number, qualita: number }>}
 * @throws when the photo cannot be brought under `byteMax`
 */
export async function preparaBitmap(bitmap, { orientamento = 1, creaCanvas = canvasDelBrowser, latoMax = LATO_MAX_PX, byteMax = BYTE_MAX, qualita = QUALITA, riduzioni = RIDUZIONI } = {}) {
  const dritta = trasformazione(orientamento, bitmap.width, bitmap.height);
  for (const riduzione of riduzioni) {
    const { larghezza, altezza } = misureRidotte(dritta.larghezza, dritta.altezza, Math.floor(latoMax * riduzione));
    const canvas = creaCanvas(larghezza, altezza);
    canvas.disegna(bitmap, orientamento);
    for (const q of qualita) {
      const blob = await canvas.jpeg(q);
      if (blob && blob.size > 0 && blob.size <= byteMax) return { blob, larghezza, altezza, qualita: q };
    }
  }
  throw new Error('The photo does not fit in the size limit');
}

/**
 * @param {Blob} file a photo the browser decodes
 * @param {{ creaBitmap?: (file: Blob) => Promise<{ width: number, height: number, close?: () => void }>, creaCanvas?: Function, latoMax?: number, byteMax?: number, qualita?: number[], riduzioni?: number[] }} [options]
 * @returns {Promise<{ blob: Blob, larghezza: number, altezza: number, qualita: number }>}
 * @throws when the photo cannot be decoded or cannot be brought under `byteMax`
 */
export async function preparaFoto(file, { creaBitmap = leggiBitmap, ...opzioni } = {}) {
  const bitmap = await creaBitmap(file);
  try {
    return await preparaBitmap(bitmap, opzioni);
  } finally {
    bitmap.close?.();
  }
}

const leggiBytes = async (blob) => new Uint8Array(await blob.arrayBuffer());

/** The HEIC decoder, fetched from our own origin only when it is asked for (foto-heic-client.mjs). */
const decodificaHeicDelBrowser = async (file) => (await import('./foto-heic-client.mjs')).decodificaHeic(file);

/**
 * The one way in for the photo the visitor chose (D161): whatever it is, the prepared JPEG
 * (long side at most 3000 px, at most 2.5 MB, no metadata, upright), or a `FotoError`.
 *  - the format is read from the bytes, not from `type` or the name;
 *  - JPEG, PNG, WebP, GIF, BMP and AVIF go to the browser's decoder;
 *  - HEIC/HEIF go to it first (Safari decodes them) and then to the HEIC decoder;
 *  - camera RAW (TIFF-based, CR3, RAF) is its largest embedded JPEG preview, turned by the camera's orientation.
 * @param {File | Blob} file
 * @param {{ leggiBytes?: (blob: Blob) => Promise<Uint8Array>, creaBitmap?: (blob: Blob) => Promise<object>, creaBitmapNudo?: (blob: Blob) => Promise<object>, decodificaHeic?: (file: Blob) => Promise<object>, maxInput?: number } & Omit<Parameters<typeof preparaBitmap>[1], 'orientamento'>} [options]
 *   `creaBitmap`: decodes with the file's own orientation applied; `creaBitmapNudo`: decodes without it
 * @returns {Promise<{ blob: Blob, larghezza: number, altezza: number, qualita: number }>}
 * @throws {FotoError}
 */
export async function apriFoto(file, { leggiBytes: leggi = leggiBytes, creaBitmap = leggiBitmap, creaBitmapNudo = leggiBitmapNudo, decodificaHeic = decodificaHeicDelBrowser, maxInput = MAX_INPUT_BYTES, ...opzioni } = {}) {
  if (!file || typeof file.size !== 'number' || typeof file.slice !== 'function') throw new FotoError('tipo');
  if (file.size > maxInput) throw new FotoError('grande');
  let formato;
  try {
    formato = riconosci(await leggi(file.slice(0, BYTE_INTESTAZIONE)));
  } catch {
    throw new FotoError('illeggibile');
  }
  const tipo = typeof file.type === 'string' ? file.type : '';
  // A format that sniffing does not know but the browser calls an image (a rare one) still gets its chance.
  if (formato === 'sconosciuto' && (!tipo.startsWith('image/') || tipo.startsWith('image/svg'))) throw new FotoError('tipo');

  let bitmap = null;
  try {
    let orientamento = 1; // what is still to be applied to `bitmap`
    if (FORMATI_RAW.has(formato)) {
      const dati = await leggi(file);
      const anteprima = scegliAnteprima(dati);
      if (anteprima) {
        orientamento = (formato === 'tiff' ? leggiOrientamentoTiff(dati) : null) ?? leggiOrientamentoJpeg(dati, anteprima.inizio, anteprima.fine) ?? 1;
        bitmap = await creaBitmapNudo(new Blob([dati.subarray(anteprima.inizio, anteprima.fine)], { type: 'image/jpeg' }));
      } else if (formato === 'tiff') {
        // A TIFF without a preview may be a scan the browser knows (Safari); a RAW file is not.
        bitmap = await creaBitmap(file);
      } else {
        throw new FotoError('illeggibile');
      }
    } else if (formato === 'heic') {
      bitmap = await creaBitmap(file).catch(() => null);
      if (!bitmap) bitmap = await decodificaHeic(file);
    } else {
      bitmap = await creaBitmap(file);
    }
    return await preparaBitmap(bitmap, { ...opzioni, orientamento });
  } catch (error) {
    throw error instanceof FotoError ? error : new FotoError('illeggibile');
  } finally {
    bitmap?.close?.();
  }
}
