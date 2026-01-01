#!/usr/bin/env node
// Puts the HEIC decoder where the site serves it from (0.5.5-T2, D161): the
// WebAssembly build of libheif that the `libheif-js` package ships, copied
// UNMODIFIED into `public/vendor/libheif/` next to its licence texts, so the
// browser loads it from our own origin (no CDN) and only when a visitor picks
// a HEIC photo it cannot open itself (src/lib/foto-heic-client.mjs).
//
// libheif and libde265 are LGPL-3.0 (the package says LGPL-3.0). The LGPL lets
// a site use them as a separate, unmodified file that is replaceable: that is
// why this is a plain copy and not something the bundler folds into our own
// scripts. Run before `astro dev` and `astro build` (see package.json); safe
// to re-run by hand. The decoder itself is git-ignored; the licence texts and the note beside it are committed.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DESTINAZIONE = 'public/vendor/libheif';
export const FILE_DECODER = 'libheif-bundle.mjs';

/**
 * @param {{ pacchetto?: string, destinazione?: string }} [options] `pacchetto`: the folder of the installed `libheif-js`
 * @returns {string[]} the files written
 */
export function copiaDecoder({ pacchetto = 'node_modules/libheif-js', destinazione = DESTINAZIONE } = {}) {
  const versione = JSON.parse(readFileSync(path.join(pacchetto, 'package.json'), 'utf-8')).version;
  mkdirSync(destinazione, { recursive: true });
  const copie = [
    ['libheif-wasm/libheif-bundle.mjs', FILE_DECODER],
    ['LICENSE', 'LICENSE-libheif-js.txt'],
    ['libheif-wasm/LICENSE', 'LICENSE-libheif.txt'],
  ];
  for (const [da, a] of copie) copyFileSync(path.join(pacchetto, da), path.join(destinazione, a));
  writeFileSync(
    path.join(destinazione, 'LEGGIMI.txt'),
    [
      `libheif ${FILE_DECODER}: the HEIC/HEIF decoder of "libheif-js" ${versione} (https://github.com/catdad-experiments/libheif-js),`,
      'an Emscripten build of libheif (https://github.com/strukturag/libheif) with its WebAssembly inside.',
      'Licence: LGPL-3.0 (texts next to this file). The file is used UNMODIFIED, as a separate file, and loaded only',
      'when a visitor chooses a HEIC photo that their browser cannot open. To replace it, put another build of',
      `libheif with the same interface at /vendor/libheif/${FILE_DECODER}.`,
      '',
    ].join('\n'),
  );
  return [...copie.map(([, a]) => a), 'LEGGIMI.txt'].map((f) => path.join(destinazione, f));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  for (const f of copiaDecoder()) console.log(f);
}
