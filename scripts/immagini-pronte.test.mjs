import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ELENCO, elencoImmagini, prendiImmagini } from './immagini-pronte.mjs';

const cartella = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'immagini-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const SITO = 'https://sito.test';

/** A published site made of `file` (path → contents). */
const sitoFinto = (file, chieste = []) => async (url) => {
  const nome = url.slice(SITO.length + 1);
  chieste.push(nome);
  return nome in file ? new Response(file[nome]) : new Response('no', { status: 404 });
};

/** A finished build with two resized pictures and one untouched original. */
function build(t) {
  const distDir = cartella(t);
  const cacheDir = cartella(t);
  fs.mkdirSync(path.join(distDir, '_astro'));
  for (const nome of ['a.H1_x.avif', 'a.H1_y.webp']) {
    fs.writeFileSync(path.join(distDir, '_astro', nome), `dati ${nome}`);
    fs.writeFileSync(path.join(cacheDir, nome), `dati ${nome}`);
  }
  fs.writeFileSync(path.join(distDir, '_astro', 'originale.H1.png'), 'originale');
  fs.writeFileSync(path.join(distDir, '_astro', 'pagina.js'), 'js');
  return elencoImmagini({ distDir, cacheDir });
}

test('the list holds the resized pictures only', (t) => {
  assert.deepEqual(Object.keys(build(t)), ['a.H1_x.avif', 'a.H1_y.webp']);
  assert.deepEqual(elencoImmagini({ distDir: '/nowhere', cacheDir: '/nowhere' }), {});
});

test('takes the missing pictures and leaves those already here', async (t) => {
  const elenco = build(t);
  const cacheDir = cartella(t);
  fs.writeFileSync(path.join(cacheDir, 'a.H1_y.webp'), 'qui');
  const chieste = [];
  const sito = sitoFinto({ [ELENCO]: JSON.stringify(elenco), '_astro/a.H1_x.avif': 'dati a.H1_x.avif' }, chieste);
  assert.equal(await prendiImmagini({ sito: SITO, cacheDir, fetchImpl: sito, log() {} }), 1);
  assert.deepEqual(chieste, [ELENCO, '_astro/a.H1_x.avif']);
  assert.equal(fs.readFileSync(path.join(cacheDir, 'a.H1_x.avif'), 'utf-8'), 'dati a.H1_x.avif');
  assert.equal(fs.readFileSync(path.join(cacheDir, 'a.H1_y.webp'), 'utf-8'), 'qui');
});

test('a damaged picture, a missing one and a path are not taken', async (t) => {
  const elenco = { ...build(t), '../fuori.webp': 'x', 'c/d.webp': 'x', 'script.js': 'x' };
  const cacheDir = cartella(t);
  const sito = sitoFinto({ [ELENCO]: JSON.stringify(elenco), '_astro/a.H1_x.avif': 'tagliata' });
  assert.equal(await prendiImmagini({ sito: SITO, cacheDir, fetchImpl: sito, log() {} }), 0);
  assert.deepEqual(fs.readdirSync(cacheDir), []);
});

test('without the list, or offline, the build goes on', async (t) => {
  const cacheDir = cartella(t);
  const senza = [sitoFinto({}), sitoFinto({ [ELENCO]: '<html>' }), sitoFinto({ [ELENCO]: '[]' }), async () => { throw new Error('offline'); }];
  for (const fetchImpl of senza) assert.equal(await prendiImmagini({ sito: SITO, cacheDir, fetchImpl, log() {} }), 0);
});
