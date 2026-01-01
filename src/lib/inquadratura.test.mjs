import test from 'node:test';
import assert from 'node:assert/strict';
import { paintStages, workingSize } from './dipinto-tecniche.mjs';
import {
  SCALA_MAX,
  scalaMinima,
  arrotonda,
  chiaveInquadratura,
  finestra,
  ingrandisciIntorno,
  limita,
  predefinita,
  pxPerFoto,
  sposta,
  spostaDiFrazione,
} from './inquadratura.mjs';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);

// The crop the painting made before the visitor could frame the photo (0.5-T2).
function ritaglioVecchio(fotoW, fotoH, aspect) {
  const w = Math.min(fotoW, fotoH * aspect);
  const h = w / aspect;
  return { x: (fotoW - w) / 2, y: (fotoH - h) / 2, w, h };
}

test('predefinita is the middle of the photo at the cover fit', () => {
  assert.deepEqual(predefinita(), { cx: 0.5, cy: 0.5, scala: 1 });
  assert.notEqual(predefinita(), predefinita(), 'a new object each time');
});

test('a landscape photo on a portrait canvas: the window is the full height and a slice of the width', () => {
  const f = finestra(4000, 3000, 3 / 4, predefinita());
  close(f.h, 3000);
  close(f.w, 2250);
  close(f.x, 875);
  close(f.y, 0);
});

test('a portrait photo on a landscape canvas: the window is the full width and a band of the height', () => {
  const f = finestra(3000, 4000, 4 / 3, predefinita());
  close(f.w, 3000);
  close(f.h, 2250);
  close(f.x, 0);
  close(f.y, 875);
});

test('a photo with the canvas’s own proportion is shown whole', () => {
  const f = finestra(4000, 3000, 4 / 3, predefinita());
  assert.deepEqual([f.x, f.y, f.w, f.h], [0, 0, 4000, 3000]);
});

test('a tondo uses the square window', () => {
  const f = finestra(4000, 3000, 1, predefinita());
  close(f.w, 3000);
  close(f.h, 3000);
  close(f.x, 500);
  const dentro = finestra(4000, 3000, 1, { cx: 0.5, cy: 0.5, scala: 2 });
  close(dentro.w, 1500);
  close(dentro.h, 1500);
});

test('scala shrinks the window: 2 shows half the width and half the height', () => {
  const f = finestra(4000, 3000, 4 / 3, { cx: 0.5, cy: 0.5, scala: 2 });
  close(f.w, 2000);
  close(f.h, 1500);
  close(f.x, 1000);
  close(f.y, 750);
});

test('predefinita gives exactly the old centre crop, for any photo and canvas', () => {
  for (const [w, h] of [[4000, 3000], [3000, 4000], [1000, 1000], [4032, 3024], [817, 1203]]) {
    for (const aspect of [3 / 4, 4 / 3, 1, 5 / 7, 100 / 80, 70 / 50]) {
      const nuovo = finestra(w, h, aspect, predefinita());
      const vecchio = ritaglioVecchio(w, h, aspect);
      assert.deepEqual([nuovo.x, nuovo.y, nuovo.w, nuovo.h], [vecchio.x, vecchio.y, vecchio.w, vecchio.h], `${w}x${h} on ${aspect}`);
    }
  }
});

test('stage 1 of the painting is pixel-equal for the old crop and the default framing', () => {
  // A photo fixture with some structure; the crop is sampled at the working size, as drawImage would.
  const W = 240;
  const H = 180;
  const foto = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      foto.data[i] = (x * 255) / W;
      foto.data[i + 1] = (y * 255) / H;
      foto.data[i + 2] = ((x * 7 + y * 13) % 256);
      foto.data[i + 3] = 255;
    }
  }
  const ritaglia = (r, maxSide) => {
    const { width, height } = workingSize(r.w, r.h, maxSide);
    const out = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const sx = Math.min(W - 1, Math.floor(r.x + ((x + 0.5) * r.w) / width));
        const sy = Math.min(H - 1, Math.floor(r.y + ((y + 0.5) * r.h) / height));
        out.data.set(foto.data.subarray((sy * W + sx) * 4, (sy * W + sx) * 4 + 4), (y * width + x) * 4);
      }
    }
    return out;
  };
  const primo = (src) => {
    let stage = null;
    const run = paintStages(src, 'acrilico', 7, (index, picture) => {
      if (index === 0) stage = picture;
    });
    while (!stage && !run.next().done);
    return stage;
  };
  const aspect = 3 / 4;
  const vecchio = primo(ritaglia(ritaglioVecchio(W, H, aspect), 96));
  const nuovo = primo(ritaglia(finestra(W, H, aspect, predefinita()), 96));
  assert.equal(nuovo.width, vecchio.width);
  assert.equal(nuovo.height, vecchio.height);
  assert.deepEqual(Buffer.from(nuovo.data), Buffer.from(vecchio.data));
  // …and a moved framing is a different picture.
  const spostato = primo(ritaglia(finestra(W, H, aspect, { cx: 0.8, cy: 0.5, scala: 1 }), 96));
  assert.notDeepEqual(Buffer.from(spostato.data), Buffer.from(vecchio.data));
});

test('limita keeps the window inside the photo at each edge', () => {
  // 4000x3000 on a 4:3 canvas at scala 2: the window is 2000x1500, so cx is in [0.25, 0.75].
  const lim = (cx, cy) => limita({ cx, cy, scala: 2 }, 4000, 3000, 4 / 3);
  assert.deepEqual(lim(0, 0.5), { cx: 0.25, cy: 0.5, scala: 2 });
  assert.deepEqual(lim(1, 0.5), { cx: 0.75, cy: 0.5, scala: 2 });
  assert.deepEqual(lim(0.5, 0), { cx: 0.5, cy: 0.25, scala: 2 });
  assert.deepEqual(lim(0.5, 1), { cx: 0.5, cy: 0.75, scala: 2 });
  assert.deepEqual(lim(0.4, 0.6), { cx: 0.4, cy: 0.6, scala: 2 });
  for (const [cx, cy] of [[0, 0], [1, 0], [0, 1], [1, 1], [-3, 9]]) {
    const f = finestra(4000, 3000, 4 / 3, { cx, cy, scala: 2 });
    assert.ok(f.x >= -1e-9 && f.y >= -1e-9 && f.x + f.w <= 4000 + 1e-9 && f.y + f.h <= 3000 + 1e-9);
  }
});

test('at scala 1 the axis that is already covered cannot move; the other one can', () => {
  // Landscape photo on a portrait canvas: the window is the full height.
  const l = limita({ cx: 0.9, cy: 0.1, scala: 1 }, 4000, 3000, 3 / 4);
  close(l.cy, 0.5);
  close(l.cx, 1 - 2250 / 4000 / 2);
  assert.ok(l.cx < 0.9);
});

test('scala is kept between the minimum and 4, and bad numbers fall back', () => {
  assert.equal(limita({ cx: 0.5, cy: 0.5, scala: 0.2 }, 4000, 3000, 4 / 3).scala, 1);
  assert.equal(limita({ cx: 0.5, cy: 0.5, scala: 9 }, 4000, 3000, 4 / 3).scala, SCALA_MAX);
  assert.deepEqual(limita({ cx: NaN, cy: undefined, scala: NaN }, 4000, 3000, 4 / 3), predefinita());
  const alto = ingrandisciIntorno({ cx: 0.5, cy: 0.5, scala: 3.9 }, { u: 0.5, v: 0.5 }, 10, 4000, 3000, 4 / 3);
  assert.equal(alto.scala, SCALA_MAX);
  const basso = ingrandisciIntorno({ cx: 0.5, cy: 0.5, scala: 1.1 }, { u: 0.5, v: 0.5 }, 0.01, 4000, 3000, 4 / 3);
  assert.equal(basso.scala, 1);
});

test('sposta: dragging the photo to the right moves the window to the left', () => {
  const k = pxPerFoto(4000, 3000, 4 / 3, { cx: 0.5, cy: 0.5, scala: 2 }, 400); // 400 px for 2000 photo px
  close(k, 0.2);
  const dopo = sposta({ cx: 0.5, cy: 0.5, scala: 2 }, 40, -20, k, 4000, 3000, 4 / 3);
  close(dopo.cx, 0.5 - 40 / 0.2 / 4000);
  close(dopo.cy, 0.5 + 20 / 0.2 / 3000);
  assert.equal(dopo.scala, 2);
});

test('sposta stops at the photo’s edge', () => {
  const dopo = sposta({ cx: 0.5, cy: 0.5, scala: 2 }, 100000, 100000, 0.2, 4000, 3000, 4 / 3);
  assert.deepEqual(dopo, { cx: 0.25, cy: 0.25, scala: 2 });
});

test('spostaDiFrazione moves by a share of the window', () => {
  const dopo = spostaDiFrazione({ cx: 0.5, cy: 0.5, scala: 2 }, 0.1, -0.02, 4000, 3000, 4 / 3);
  close(dopo.cx, 0.5 + (0.1 * 2000) / 4000);
  close(dopo.cy, 0.5 - (0.02 * 1500) / 3000);
});

test('ingrandisciIntorno keeps the photo point under the pointer fixed, within half a pixel', () => {
  const casi = [
    { foto: [4000, 3000], aspect: 4 / 3, inq: { cx: 0.5, cy: 0.5, scala: 1.5 }, punto: { u: 0.5, v: 0.5 }, fattore: 1.5 },
    { foto: [4000, 3000], aspect: 3 / 4, inq: { cx: 0.5, cy: 0.5, scala: 1 }, punto: { u: 0.2, v: 0.7 }, fattore: 1.8 },
    { foto: [3000, 4000], aspect: 4 / 3, inq: { cx: 0.4, cy: 0.45, scala: 2 }, punto: { u: 0.8, v: 0.3 }, fattore: 1.3 },
    { foto: [4000, 3000], aspect: 1, inq: { cx: 0.55, cy: 0.5, scala: 1.2 }, punto: { u: 0.35, v: 0.65 }, fattore: 2 },
    { foto: [4000, 3000], aspect: 4 / 3, inq: { cx: 0.5, cy: 0.5, scala: 3 }, punto: { u: 0.6, v: 0.4 }, fattore: 0.6 },
  ];
  const TELA_PX = 400;
  for (const { foto: [w, h], aspect, inq, punto, fattore } of casi) {
    const prima = finestra(w, h, aspect, inq);
    const dopo = ingrandisciIntorno(inq, punto, fattore, w, h, aspect);
    const dopoF = finestra(w, h, aspect, dopo);
    // The photo point under the pointer, then and now.
    const pPrima = { x: prima.x + punto.u * prima.w, y: prima.y + punto.v * prima.h };
    const pDopo = { x: dopoF.x + punto.u * dopoF.w, y: dopoF.y + punto.v * dopoF.h };
    const kDopo = TELA_PX / dopoF.w;
    assert.ok(Math.abs(pPrima.x - pDopo.x) * kDopo <= 0.5, `x moved by ${Math.abs(pPrima.x - pDopo.x) * kDopo} px`);
    assert.ok(Math.abs(pPrima.y - pDopo.y) * kDopo <= 0.5, `y moved by ${Math.abs(pPrima.y - pDopo.y) * kDopo} px`);
    close(dopo.scala, Math.min(SCALA_MAX, Math.max(scalaMinima(w, h, aspect), inq.scala * fattore)), 1e-9);
  }
});

test('zooming out at the edge keeps the canvas filled', () => {
  const dopo = ingrandisciIntorno({ cx: 0.95, cy: 0.9, scala: 3 }, { u: 0.9, v: 0.9 }, 0.2, 4000, 3000, 4 / 3);
  const f = finestra(4000, 3000, 4 / 3, dopo);
  assert.ok(f.x >= -1e-9 && f.x + f.w <= 4000 + 1e-9 && f.y >= -1e-9 && f.y + f.h <= 3000 + 1e-9);
  assert.equal(dopo.scala, 1);
  assert.deepEqual([f.x, f.y, f.w, f.h], [0, 0, 4000, 3000]);
});

test('changing the canvas’s proportion re-clamps and keeps the scale', () => {
  // Framed at the right edge of a wide window on a landscape canvas…
  const orizzontale = { cx: 0.75, cy: 0.5, scala: 2 };
  assert.deepEqual(limita(orizzontale, 4000, 3000, 4 / 3), orizzontale);
  // …a portrait canvas has a narrower window (1125 px at scala 2), so the same centre still fits…
  assert.deepEqual(limita(orizzontale, 4000, 3000, 3 / 4), orizzontale);
  // …and a square tondo one in between. A centre that no longer fits is moved in.
  const bordo = { cx: 0.95, cy: 0.5, scala: 1 };
  const verticale = limita(bordo, 4000, 3000, 3 / 4);
  close(verticale.cx, 1 - 2250 / 4000 / 2);
  assert.equal(verticale.scala, 1);
  const tondo = limita(bordo, 4000, 3000, 1);
  close(tondo.cx, 1 - 3000 / 4000 / 2);
  for (const aspect of [3 / 4, 4 / 3, 1]) {
    const f = finestra(4000, 3000, aspect, bordo);
    assert.ok(f.x >= -1e-9 && f.x + f.w <= 4000 + 1e-9, `no empty canvas at ${aspect}`);
  }
});

test('arrotonda gives four decimals; chiaveInquadratura matches for the same crop', () => {
  assert.deepEqual(arrotonda({ cx: 0.123456, cy: 0.5, scala: 1.99999 }), { cx: 0.1235, cy: 0.5, scala: 2 });
  assert.equal(chiaveInquadratura({ cx: 0.12341, cy: 0.5, scala: 2 }), chiaveInquadratura({ cx: 0.12344, cy: 0.5, scala: 2.00001 }));
  assert.notEqual(chiaveInquadratura(predefinita()), chiaveInquadratura({ cx: 0.51, cy: 0.5, scala: 1 }));
});
