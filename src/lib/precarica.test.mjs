import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chiaveFatto, connessioneNormale, daPrecaricare, immaginiPerSchermo } from './precarica.mjs';

test('connessioneNormale: each rule', () => {
  assert.equal(connessioneNormale({ saveData: true }), false);
  assert.equal(connessioneNormale({ saveData: true, effectiveType: '4g', downlink: 50 }), false);
  for (const effectiveType of ['slow-2g', '2g', '3g']) assert.equal(connessioneNormale({ effectiveType }), false);
  assert.equal(connessioneNormale({ effectiveType: '4g', downlink: 1.49 }), false);
  assert.equal(connessioneNormale({ effectiveType: '4g', downlink: 1.5 }), true);
  assert.equal(connessioneNormale({ saveData: false, effectiveType: '4g', downlink: 10 }), true);
});

test('connessioneNormale: a browser that exposes nothing counts as normal', () => {
  assert.equal(connessioneNormale({}), true);
  assert.equal(connessioneNormale(), true);
  assert.equal(connessioneNormale({ downlink: undefined, effectiveType: undefined, saveData: undefined }), true);
  assert.equal(connessioneNormale({ downlink: 0 }), true); // 0 means "unknown" in some browsers
});

const ELENCO = {
  pagine: [
    { url: '/home', immagini: [{ tipo: 'picture' }] },
    { url: '/ingresso', immagini: [{ tipo: 'picture' }, { tipo: 'sprite' }] },
    { url: '/in-vendita', immagini: [{ tipo: 'img' }, { tipo: 'zoom' }] },
  ],
};

test('daPrecaricare: the current page first, then the manifest order', () => {
  assert.deepEqual(daPrecaricare(ELENCO, '/home').map((p) => p.url), ['/home', '/ingresso', '/in-vendita']);
  assert.deepEqual(daPrecaricare(ELENCO, '/ingresso').map((p) => p.url), ['/ingresso', '/home', '/in-vendita']);
  assert.deepEqual(daPrecaricare(ELENCO, '/altrove').map((p) => p.url), ['/home', '/ingresso', '/in-vendita']);
});

test('daPrecaricare: no zoom files', () => {
  const vendita = daPrecaricare(ELENCO, '/in-vendita')[0];
  assert.deepEqual(vendita.immagini, [{ tipo: 'img' }]);
  assert.deepEqual(daPrecaricare(null, '/home'), []);
});

test('immaginiPerSchermo: skips the other orientation', () => {
  const lista = [{ id: 1 }, { id: 2, orientamento: 'orizzontale' }, { id: 3, orientamento: 'verticale' }];
  assert.deepEqual(immaginiPerSchermo(lista, true).map((i) => i.id), [1, 3]);
  assert.deepEqual(immaginiPerSchermo(lista, false).map((i) => i.id), [1, 2]);
});

test('chiaveFatto', () => {
  assert.equal(chiaveFatto('abc'), 'casa.precarica.abc');
});
