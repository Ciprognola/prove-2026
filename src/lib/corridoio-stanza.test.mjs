import assert from 'node:assert/strict';
import { test } from 'node:test';
import scena from '../data/corridoio-scena.json' with { type: 'json' };
import { ORIENTATIONS, cameraZFor, layoutPaintings, wallModel } from './corridoio-geometry.mjs';
import { PEZZI, STRIDE, creaFondo, creaTratto, luceQuadro, soleSulMuro, tratti, validateStanza } from './corridoio-stanza.mjs';

const clone = (v) => JSON.parse(JSON.stringify(v));
const points = (v) => Array.from({ length: v.length / STRIDE }, (_, i) => [...v.slice(i * STRIDE, (i + 1) * STRIDE)]);

test('the scene config is valid, and mistakes are named', () => {
  assert.deepEqual(validateStanza(scena), []);
  const bad = clone(scena);
  bad.orientations.verticale.stanza.finestra.cimaCm = 420;
  assert.match(validateStanza(bad).join(), /verticale\.stanza\.finestra/);
  const step = clone(scena);
  step.stanza.passoCm = 700;
  assert.match(validateStanza(step).join(), /multiple of/);
  assert.deepEqual(validateStanza({}), ['stanza missing']);
});

for (const name of ORIENTATIONS) {
  const o = scena.orientations[name];
  const model = wallModel(o);

  test(`${name}: a stretch fits the corridor and meets the next one`, () => {
    const tratto = creaTratto(scena.stanza, o, model);
    for (const nome of PEZZI) {
      const p = points(tratto[nome]);
      assert.ok(p.length > 0 && p.length % 3 === 0, nome);
      assert.ok(p.flat().every(Number.isFinite), nome);
    }
    // Walls and floor run from one end of the stretch to the other, and their picture closes on itself.
    for (const [nome, x] of [['muro', -model.d], ['muro', model.d], ['pavimento', -model.d]]) {
      const p = points(tratto[nome]).filter((q) => Math.abs(q[0] - x) < 1e-3);
      const at = (z) => p.find((q) => Math.abs(q[2] - z) < 1e-3);
      const turns = at(scena.stanza.passoCm)[3] - at(0)[3];
      assert.ok(Math.abs(Math.abs(turns) - 1) < 1e-6, `${nome} ${x}: ${turns}`);
    }
  });

  test(`${name}: the window is a hole in the right wall`, () => {
    const { muro } = creaTratto(scena.stanza, o, model);
    const { finestra } = o.stanza;
    const [z, y] = [scena.stanza.finestra.centroCm, (finestra.davanzaleCm + finestra.cimaCm) / 2 - model.eye];
    const onWall = points(muro);
    for (let i = 0; i < onWall.length; i += 6) {
      const face = onWall.slice(i, i + 6);
      if (!face.every((q) => Math.abs(q[0] - model.d) < 1e-3)) continue;
      const zs = face.map((q) => q[2]);
      const ys = face.map((q) => q[1]);
      assert.ok(!(Math.min(...zs) < z && z < Math.max(...zs) && Math.min(...ys) < y && y < Math.max(...ys)));
    }
  });

  test(`${name}: the drawn stretches reach from behind the visitor to the end wall, at every painting`, () => {
    const P = scena.stanza.passoCm;
    for (let i = 0; i < 40; i++) {
      const z = cameraZFor(i, o);
      const k = tratti(z, z + model.zFar, P);
      assert.ok(k[0] * P <= z - P + 1e-9 + P && k[0] * P < z);
      assert.ok((k.at(-1) + 1) * P > z + model.zFar);
      assert.ok(k.length <= 7);
    }
  });

  test(`${name}: walls and paintings fill the screen past the frame, up to 32:9 (0.9.4-T2)`, () => {
    // The nearest thing on the wall that still shows at the screen's side edge, however wide the screen.
    const mezza = 32 / 9 / 2;
    const vicino = (model.f * model.d) / mezza;
    // The stretch behind the visitor starts well before it, and no painting is dropped while it still shows.
    for (let i = 0; i < 40; i++) {
      const z = cameraZFor(i, o);
      assert.ok(tratti(z, z + model.zFar, scena.stanza.passoCm)[0] * scena.stanza.passoCm < z + vicino);
    }
    assert.ok(vicino > o.walk.nearClipCm, `${vicino} cm`);
  });

  test(`${name}: the end wall and the plant`, () => {
    const p = points(creaFondo(o, model));
    assert.ok(p.some((q) => q[2] === 0) && p.some((q) => q[2] < 0));
  });

  test(`${name}: a painting is lit by its place on the wall, never by the visitor's`, () => {
    const items = layoutPaintings(Array.from({ length: 9 }, () => ({ aspect: 1 })), o);
    const light = items.map((it) => luceQuadro(it.z, scena.stanza, o.hang.lighting));
    for (const k of light) assert.ok(k >= o.hang.lighting.ombra && k <= o.hang.lighting.sole);
    for (let i = 3; i < light.length; i++) assert.ok(Math.abs(light[i] - light[i - 3]) < 1e-12);
  });
}

test('the sun is brightest at its window and the same in every stretch', () => {
  const { centroCm } = scena.stanza.sole;
  assert.equal(soleSulMuro(centroCm, scena.stanza), 1);
  assert.ok(soleSulMuro(centroCm + scena.stanza.passoCm / 2, scena.stanza) < 0.01);
  assert.ok(Math.abs(soleSulMuro(50, scena.stanza) - soleSulMuro(50 - 3 * scena.stanza.passoCm, scena.stanza)) < 1e-12);
});
