// The whole photo on the canvas, with bare canvas around it (0.5.5-T2, D162).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCALA_MAX,
  SCALA_MIN_VALIDA,
  finestra,
  ingrandisciIntorno,
  limita,
  misureDipinto,
  parteVisibile,
  posizioneCover,
  posizioneDaScala,
  predefinita,
  scalaDaPosizione,
  scalaMinima,
} from './inquadratura.mjs';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);
const FOTO = [[4000, 3000], [3000, 4000], [6000, 1500], [1500, 6000], [1000, 1000]];
const TELE = [3 / 4, 4 / 3, 1, 5 / 7, 100 / 80];

test('the minimum scale is the contain fit: 1 for the canvas own proportions, less for any other', () => {
  close(scalaMinima(4000, 3000, 4 / 3), 1);
  close(scalaMinima(3000, 4000, 4 / 3), 3 / 4 / (4 / 3)); // a portrait photo on a landscape canvas
  close(scalaMinima(4000, 3000, 3 / 4), 3 / 4 / (4 / 3)); // …and the other way round
  close(scalaMinima(4000, 3000, 1), 3 / 4); // a tondo is square
  close(scalaMinima(6000, 1500, 70 / 50), 70 / 50 / 4); // a panorama
  assert.equal(scalaMinima(100000, 1000, 1), SCALA_MIN_VALIDA, 'extreme panoramas stop at the sanity bound');
  assert.equal(SCALA_MIN_VALIDA, 0.1);
});

test('at the minimum the window holds the whole photo, tight on one axis', () => {
  for (const [w, h] of FOTO) {
    for (const aspect of TELE) {
      const inq = limita({ cx: 0.2, cy: 0.9, scala: 0.0001 }, w, h, aspect);
      const f = finestra(w, h, aspect, inq);
      assert.ok(f.w >= w - 1e-6 && f.h >= h - 1e-6, `${w}x${h} on ${aspect}: window ${f.w}x${f.h}`);
      assert.ok(Math.abs(f.w - w) < 1e-6 || Math.abs(f.h - h) < 1e-6, `${w}x${h} on ${aspect}: one side is tight`);
      const p = parteVisibile(w, h, aspect, inq);
      close(p.src.w, w, 1e-6);
      close(p.src.h, h, 1e-6);
    }
  }
});

test('where the window is larger than the photo the photo stays centred; where it is smaller it pans', () => {
  // A portrait photo on a landscape canvas, zoomed out to the whole photo: centred both ways, nothing to pan.
  const intera = limita({ cx: 0.1, cy: 0.9, scala: 0.1 }, 3000, 4000, 4 / 3);
  assert.equal(intera.cx, 0.5);
  assert.equal(intera.cy, 0.5);
  // Between the contain and the cover fit: wider than the photo, but not taller.
  const meta = limita({ cx: 0.1, cy: 0.9, scala: 0.8 }, 3000, 4000, 4 / 3);
  assert.equal(meta.cx, 0.5, 'the window is wider than the photo');
  assert.ok(meta.cy > 0.5 && meta.cy < 1, 'but the photo is taller than the window: it pans up and down');
  for (const [cx, cy] of [[0, 0], [1, 1], [-4, 7], [0.3, 0.6]]) {
    const l = limita({ cx, cy, scala: 0.6 }, 3000, 4000, 4 / 3);
    assert.ok(l.cx >= 0 && l.cx <= 1 && l.cy >= 0 && l.cy <= 1);
  }
});

test('the cover fit has no margins: the visible part is the whole window, the destination the whole canvas', () => {
  for (const [w, h] of [...FOTO, [817, 1203]]) {
    for (const aspect of TELE) {
      const p = parteVisibile(w, h, aspect, predefinita());
      assert.equal(p.copre, true, `${w}x${h} on ${aspect}`);
      assert.deepEqual(p.dest, { x: 0, y: 0, w: 1, h: 1 });
      const f = finestra(w, h, aspect, predefinita());
      for (const [a, b] of [[p.src.x, f.x], [p.src.y, f.y], [p.src.w, f.w], [p.src.h, f.h]]) close(a, b, 1e-9);
    }
  }
});

test('a portrait photo shown whole on a landscape canvas has bare canvas left and right', () => {
  const p = parteVisibile(3000, 4000, 4 / 3, limita({ cx: 0.5, cy: 0.5, scala: 0.1 }, 3000, 4000, 4 / 3));
  assert.equal(p.copre, false);
  assert.deepEqual(p.src, { x: 0, y: 0, w: 3000, h: 4000 });
  close(p.dest.y, 0);
  close(p.dest.h, 1);
  close(p.dest.w, 3 / 4 / (4 / 3)); // the photo's width over the canvas's
  close(p.dest.x, (1 - p.dest.w) / 2);
});

test('the source rectangle is always inside the photo, whatever the framing', () => {
  const dadi = [0, 0.05, 0.3, 0.5, 0.97, 1, -2, 3];
  for (const [w, h] of FOTO) {
    for (const aspect of TELE) {
      for (const scala of [0.01, 0.1, 0.3, 0.7, 1, 1.5, 4, 9]) {
        for (const cx of dadi) {
          for (const cy of dadi) {
            const { src, dest } = parteVisibile(w, h, aspect, { cx, cy, scala });
            const dove = `${w}x${h} ${aspect} ${scala} ${cx},${cy}`;
            assert.ok(src.x >= 0 && src.y >= 0, dove);
            assert.ok(src.w > 0 && src.h > 0, dove);
            assert.ok(src.x + src.w <= w + 1e-6 && src.y + src.h <= h + 1e-6, dove);
            assert.ok(dest.x >= 0 && dest.y >= 0 && dest.x + dest.w <= 1 + 1e-9 && dest.y + dest.h <= 1 + 1e-9, dove);
          }
        }
      }
    }
  }
});

test('the painting works at the pixel size the part has on a canvas of the usual size', () => {
  // The photo fills the canvas: the canvas is the crop, 1024 on the long side, as before.
  const pieno = misureDipinto(4000, 3000, 4 / 3, predefinita());
  assert.deepEqual([pieno.telaW, pieno.telaH, pieno.parteW, pieno.parteH], [1024, 768, 1024, 768]);
  assert.equal(pieno.parte.copre, true);
  // A portrait photo whole on a landscape canvas: the canvas is 1024 × 731 and the part is its middle.
  const verticale = limita({ cx: 0.5, cy: 0.5, scala: 0.1 }, 3000, 4000, 70 / 50);
  const intera = misureDipinto(3000, 4000, 70 / 50, verticale);
  assert.equal(intera.telaW, 1024);
  assert.equal(intera.telaH, Math.round(1024 / 1.4));
  assert.equal(intera.parteH, intera.telaH);
  close(intera.parteW / intera.telaW, 3 / 4 / 1.4, 0.002);
  // A small photo is not enlarged: the canvas shrinks with it.
  const piccola = misureDipinto(300, 400, 70 / 50, limita({ cx: 0.5, cy: 0.5, scala: 0.1 }, 300, 400, 70 / 50));
  assert.equal(piccola.parteH, 400);
  assert.equal(piccola.parteW, 300);
  assert.ok(piccola.telaW < 1024);
  // A tondo is square, and a panorama on it is a thin band across.
  const tondo = misureDipinto(6000, 1500, 1, limita({ cx: 0.5, cy: 0.5, scala: 0.1 }, 6000, 1500, 1));
  assert.equal(tondo.telaW, tondo.telaH);
  assert.equal(tondo.parteW, tondo.telaW);
  assert.ok(tondo.parteH < tondo.telaH / 3);
  assert.ok(Math.round(tondo.parte.dest.y * tondo.telaH) + tondo.parteH <= tondo.telaH + 1);
});

test('the slider starts where the cover fit is: 0, ¼ or ½', () => {
  assert.equal(posizioneCover(1), 0);
  assert.equal(posizioneCover(0.99), 0);
  assert.equal(posizioneCover(0.98), 0.25);
  assert.equal(posizioneCover(0.8), 0.25);
  assert.equal(posizioneCover(1 / 1.5 + 0.001), 0.25);
  assert.equal(posizioneCover(1 / 1.5), 0.5, 'a whole photo exactly 1.5 times smaller already counts as "otherwise"');
  assert.equal(posizioneCover(0.5), 0.5);
  assert.equal(posizioneCover(0.1), 0.5);
});

test('the slider maps piecewise: minimum to the cover fit, then the cover fit to 4', () => {
  for (const minima of [1, 0.8, 0.5, 0.12]) {
    const p0 = posizioneCover(minima);
    close(scalaDaPosizione(0, minima), p0 === 0 ? 1 : minima);
    close(scalaDaPosizione(p0, minima), 1);
    close(scalaDaPosizione(1, minima), SCALA_MAX);
    // Geometric inside each part.
    if (p0 > 0) close(scalaDaPosizione(p0 / 2, minima), Math.sqrt(minima));
    close(scalaDaPosizione((p0 + 1) / 2, minima), Math.sqrt(SCALA_MAX));
    // Increasing, and the inverse gives the position back.
    let prima = 0;
    for (let p = 0; p <= 1.0001; p += 0.05) {
      const q = Math.min(1, p);
      const s = scalaDaPosizione(q, minima);
      assert.ok(s > prima - 1e-12, `${minima}: ${s} after ${prima}`);
      prima = s;
      close(posizioneDaScala(s, minima), q, 1e-9);
    }
    for (const s of [minima, 1, 1.7, 3.2, SCALA_MAX]) close(scalaDaPosizione(posizioneDaScala(s, minima), minima), s, 1e-9);
  }
});

test('a position or scale outside the range is held to it', () => {
  close(posizioneDaScala(0.01, 0.5), 0);
  close(posizioneDaScala(99, 0.5), 1);
  close(scalaDaPosizione(-1, 0.5), 0.5);
  close(scalaDaPosizione(2, 0.5), SCALA_MAX);
  close(scalaDaPosizione(NaN, 1), 1);
});

test('a new photo opens at the cover fit, which is where the thumb sits', () => {
  close(posizioneDaScala(predefinita().scala, scalaMinima(4000, 3000, 4 / 3)), 0);
  close(posizioneDaScala(predefinita().scala, scalaMinima(6000, 1500, 70 / 50)), 0.5);
  close(posizioneDaScala(predefinita().scala, scalaMinima(4000, 3000, 70 / 50)), 0.25);
});

test('zooming out with the wheel reaches the whole photo and no further', () => {
  const [w, h, aspect] = [6000, 1500, 70 / 50];
  let inq = predefinita();
  for (let i = 0; i < 60; i++) inq = ingrandisciIntorno(inq, { u: 0.3, v: 0.4 }, 1 / 1.12, w, h, aspect);
  close(inq.scala, scalaMinima(w, h, aspect));
  const p = parteVisibile(w, h, aspect, inq);
  close(p.src.w, w, 1e-6);
  close(p.src.h, h, 1e-6);
  assert.equal(inq.cx, 0.5);
  assert.equal(inq.cy, 0.5);
});

test('changing the canvas in Q1 re-clamps a framing that is now too small', () => {
  // Whole photo on a 4:3 canvas…
  const larga = limita({ cx: 0.5, cy: 0.5, scala: 0.57 }, 3000, 4000, 4 / 3);
  close(larga.scala, 0.57);
  // …then a portrait canvas: the photo has the canvas's proportions, so the minimum is 1.
  assert.equal(limita(larga, 3000, 4000, 3 / 4).scala, 1);
});
