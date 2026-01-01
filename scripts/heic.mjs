// HEIC/HEIF decoding for the upload Action (0.5.6-T5, D195). The same
// `libheif-js` package the browser uses (src/lib/foto-heic-client.mjs), here
// through its Node entry point.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export const HEIC_EXTENSIONS = ['.heic', '.heif'];

let decoder = null;

function libheif() {
  decoder ??= require('libheif-js');
  return decoder;
}

/**
 * Decodes the primary (largest) picture of a HEIC/HEIF file, the camera's
 * rotation applied by libheif. Returns raw RGBA that sharp takes as
 * `sharp(data, { raw })`; no metadata survives.
 * @param {Buffer | Uint8Array} bytes
 * @returns {Promise<{ data: Buffer, raw: { width: number, height: number, channels: 4 } }>}
 * @throws when the file is not a decodable HEIC/HEIF picture
 */
export async function decodeHeic(bytes) {
  const images = new (libheif().HeifDecoder)().decode(new Uint8Array(bytes));
  if (!images?.length) throw new Error('nessuna immagine nel file HEIC');
  try {
    const image = images.reduce((a, b) => (b.get_width() * b.get_height() > a.get_width() * a.get_height() ? b : a));
    const width = image.get_width();
    const height = image.get_height();
    const pixels = { data: new Uint8ClampedArray(width * height * 4), width, height };
    await new Promise((resolve, reject) => {
      image.display(pixels, (result) => (result ? resolve() : reject(new Error('file HEIC non decodificabile'))));
    });
    return { data: Buffer.from(pixels.data.buffer), raw: { width, height, channels: 4 } };
  } finally {
    for (const image of images) image.free?.();
  }
}
