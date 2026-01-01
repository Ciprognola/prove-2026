import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ORIENTATIONS, cameraZFor, restPose, wallModel } from './corridoio-geometry.mjs';
import { pennelloInVista, postoPennello, validatePennello } from './pennello.mjs';

const scena = JSON.parse(readFileSync(new URL('../data/corridoio-scena.json', import.meta.url), 'utf-8'));
const vista = (nome, index, dopo) => {
  const o = scena.orientations[nome];
  const cameraZ = cameraZFor(index, o);
  return pennelloInVista({ dopo, model: wallModel(o), o, cameraZ, pose: restPose(cameraZ), dalMuroCm: scena.pennello.orientations[nome].dalMuroCm });
};

test('the config is valid, and one without its place is not', () => {
  assert.deepEqual(validatePennello(scena.pennello, scena.orientations), []);
  assert.ok(validatePennello({ ...scena.pennello, primo: 0 }, scena.orientations).some((m) => /primo/.test(m)));
  assert.ok(validatePennello(undefined, scena.orientations).length > 0);
});

test('postoPennello: one place, always between two paintings', () => {
  assert.deepEqual([15, 2, 1].map((count) => postoPennello(count, { primo: 2 })), [1, 0, null]);
});

test('in front of its painting it lies on the floor, inside the picture; past it there is no other', () => {
  for (const nome of ORIENTATIONS) {
    const p = vista(nome, 1, 1);
    assert.equal(p.opacita, 1);
    assert.ok(p.x > 0 && p.x < 0.75 && p.y > 0.5 && p.y < 1, nome);
    assert.ok(vista(nome, 0, 1).scala < p.scala);
    for (let index = 3; index < 15; index += 1) assert.equal(vista(nome, index, 1), null);
    assert.equal(vista(nome, 0, null), null);
  }
});
