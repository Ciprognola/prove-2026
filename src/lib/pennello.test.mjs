import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ORIENTATIONS, cameraZFor, restPose, wallModel } from './corridoio-geometry.mjs';
import { pennelloInVista, postiPennello, validatePennello } from './pennello.mjs';

const scena = JSON.parse(readFileSync(new URL('../data/corridoio-scena.json', import.meta.url), 'utf-8'));
const vista = (nome, index, posti) => {
  const o = scena.orientations[nome];
  const cameraZ = cameraZFor(index, o);
  return pennelloInVista({ posti, model: wallModel(o), o, cameraZ, pose: restPose(cameraZ), dalMuroCm: scena.pennello.orientations[nome].dalMuroCm });
};

test('the config is valid, and a brush too close to the next one is not', () => {
  assert.deepEqual(validatePennello(scena.pennello, scena.orientations), []);
  assert.ok(validatePennello({ ...scena.pennello, ogni: 2 }, scena.orientations).some((m) => /ogni/.test(m)));
  assert.ok(validatePennello(undefined, scena.orientations).length > 0);
});

test('postiPennello: always between two paintings', () => {
  assert.deepEqual(postiPennello(15, { primo: 2, ogni: 6 }), [1, 7, 13]);
  assert.deepEqual(postiPennello(14, { primo: 2, ogni: 6 }), [1, 7]);
  assert.deepEqual(postiPennello(2, { primo: 2, ogni: 6 }), [0]);
  assert.deepEqual(postiPennello(1, { primo: 2, ogni: 6 }), []);
});

test('in front of its painting it lies on the floor, inside the picture; past it the next one counts', () => {
  for (const nome of ORIENTATIONS) {
    const p = vista(nome, 1, [1, 7]);
    assert.equal(p.dopo, 1);
    assert.equal(p.opacita, 1);
    assert.ok(p.x > 0 && p.x < 0.75 && p.y > 0.5 && p.y < 1, nome);
    assert.ok(vista(nome, 0, [1]).scala < p.scala);
    assert.equal(vista(nome, 7, [1, 7]).dopo, 7);
    assert.equal(vista(nome, 12, [1, 7]), null);
  }
});
