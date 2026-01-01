import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FILE_DECODER, copiaDecoder } from './copy-heic-decoder.mjs';

function finto() {
  const radice = mkdtempSync(path.join(tmpdir(), 'heic-'));
  const pacchetto = path.join(radice, 'libheif-js');
  mkdirSync(path.join(pacchetto, 'libheif-wasm'), { recursive: true });
  writeFileSync(path.join(pacchetto, 'package.json'), JSON.stringify({ name: 'libheif-js', version: '9.9.9' }));
  writeFileSync(path.join(pacchetto, 'LICENSE'), 'LGPL of the module');
  writeFileSync(path.join(pacchetto, 'libheif-wasm', 'LICENSE'), 'licences of libheif');
  writeFileSync(path.join(pacchetto, 'libheif-wasm', 'libheif-bundle.mjs'), 'export default () => 1;');
  return { radice, pacchetto, destinazione: path.join(radice, 'public', 'vendor', 'libheif') };
}

test('the decoder is copied unmodified, with both licence texts and a note, into the folder served as /vendor/libheif', () => {
  const { pacchetto, destinazione } = finto();
  const scritti = copiaDecoder({ pacchetto, destinazione });
  assert.equal(readFileSync(path.join(destinazione, FILE_DECODER), 'utf-8'), 'export default () => 1;');
  assert.equal(readFileSync(path.join(destinazione, 'LICENSE-libheif-js.txt'), 'utf-8'), 'LGPL of the module');
  assert.equal(readFileSync(path.join(destinazione, 'LICENSE-libheif.txt'), 'utf-8'), 'licences of libheif');
  const nota = readFileSync(path.join(destinazione, 'LEGGIMI.txt'), 'utf-8');
  assert.match(nota, /9\.9\.9/);
  assert.match(nota, /LGPL-3\.0/);
  assert.match(nota, /UNMODIFIED/);
  assert.equal(scritti.length, 4);
  assert.ok(scritti.every((f) => existsSync(f)));
});

test('running it twice is fine', () => {
  const { pacchetto, destinazione } = finto();
  copiaDecoder({ pacchetto, destinazione });
  assert.doesNotThrow(() => copiaDecoder({ pacchetto, destinazione }));
});

test('a package that is not installed stops the build with a clear error', () => {
  const { radice, destinazione } = finto();
  assert.throws(() => copiaDecoder({ pacchetto: path.join(radice, 'manca'), destinazione }), /ENOENT/);
});
