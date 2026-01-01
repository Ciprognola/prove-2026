// The HEIC decoder, loaded only when it is needed (0.5.5-T2, D161): a visitor
// who picks a HEIC photo that their browser cannot open by itself (Chrome and
// Firefox cannot; Safari can) gets it opened here. The decoder is the
// WebAssembly build of libheif of the `libheif-js` package, copied unmodified
// to /vendor/libheif/ at build time (scripts/copy-heic-decoder.mjs, LGPL-3.0).
// It comes from our own origin and makes no network request of its own; a page
// that never meets a HEIC file never fetches it. It is a separate file, not
// part of our bundle, so it is loaded by URL.
//
// The decoding runs on this thread (a 12 MP photo takes a second or two); the
// card shows its "preparing" line meanwhile.

export const URL_DECODER = '/vendor/libheif/libheif-bundle.mjs';

let caricamento = null;

/** The decoder, loaded once. A failed load is tried again on the next photo. */
function caricaDecoder() {
  caricamento ??= import(/* @vite-ignore */ URL_DECODER)
    .then(async (modulo) => {
      // The factory returns the decoder; some builds hand it back as a promise.
      const libheif = await modulo.default();
      if (typeof libheif?.HeifDecoder !== 'function') throw new Error('The HEIC decoder did not load');
      return libheif;
    })
    .catch((errore) => {
      caricamento = null;
      throw errore;
    });
  return caricamento;
}

/**
 * Decodes a HEIC/HEIF photo to a bitmap (the primary picture, the camera's rotation applied by libheif).
 * @param {Blob} file
 * @returns {Promise<ImageBitmap>}
 * @throws when the decoder cannot be loaded or the file cannot be decoded
 */
export async function decodificaHeic(file) {
  const libheif = await caricaDecoder();
  const dati = new Uint8Array(await file.arrayBuffer());
  const immagini = new libheif.HeifDecoder().decode(dati);
  if (!immagini?.length) throw new Error('No picture in the HEIC file');
  // The primary picture is first; take the largest in case a file also lists a preview.
  const immagine = immagini.reduce((a, b) => (b.get_width() * b.get_height() > a.get_width() * a.get_height() ? b : a));
  const larghezza = immagine.get_width();
  const altezza = immagine.get_height();
  const pixel = new ImageData(larghezza, altezza);
  await new Promise((resolve, reject) => {
    immagine.display(pixel, (esito) => (esito ? resolve() : reject(new Error('HEIF processing error'))));
  });
  for (const i of immagini) i.free?.();
  return createImageBitmap(pixel);
}
