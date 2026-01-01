import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mulberry32 } from './animali.mjs';
import { computeCoverPlacement } from './draw-cover.mjs';
import { crossingAt, crossingSeconds } from './farfalle-passaggio.mjs';
import { footprint } from './gechi.mjs';
import { gechiSulDipinto, pianoFarfalle, vistaDipinto } from './home-animali.mjs';
import { HOME_REVEAL } from './home-reveal-config.mjs';

const scena = JSON.parse(readFileSync(new URL('../data/corridoio-scena.json', import.meta.url), 'utf8'));
const { animali, sourceSize, crop } = HOME_REVEAL;
const SCHERMI = [[1440, 900], [1920, 1080], [1024, 768], [360, 640], [360, 740], [412, 839], [390, 844], [768, 1024]];
const orientamento = (w, h) => (w >= h ? 'orizzontale' : 'verticale');
function vista(width, height) {
  const sul = gechiSulDipinto(animali.geco, animali.percorsi[orientamento(width, height)], scena.gechi.lengthCm, sourceSize);
  const posto = computeCoverPlacement(sourceSize.width, sourceSize.height, width, height, crop.x, crop.y);
  return { sul, posto, v: vistaDipinto(posto, { width, height }, sul) };
}

test('a route point lands on its % of the picture, whatever the screen', () => {
  for (const [w, h] of SCHERMI) {
    const { sul, posto, v } = vista(w, h);
    animali.percorsi[orientamento(w, h)].forEach((p, i) =>
      p.punti.forEach(([x, y], j) => {
        const { z, h: alt } = sul.routes[i].points[j];
        const [px, py] = v.project(z, alt);
        assert.ok(Math.abs(px - (posto.x + (x / 100) * posto.width)) < 0.01);
        assert.ok(Math.abs(py - (posto.y + (y / 100) * posto.height)) < 0.01);
      }),
    );
  }
});

test('two geckos climb in view on every screen', () => {
  for (const [w, h] of SCHERMI) {
    const { sul, v } = vista(w, h);
    assert.equal(sul.routes.length, 2);
    for (const r of sul.routes) {
      assert.ok(r.points[1].h > r.points[0].h && r.points[2].h > r.points[1].h);
      for (const p of r.points.slice(0, -1)) {
        // Its box's corners are empty: what shows is within about half of it.
        const f = footprint(v, p.z, p.h, scena.gechi.lengthCm / 4);
        assert.ok(f.left >= 0 && f.right <= w && f.top >= 0 && f.bottom <= h, `${w}x${h}`);
      }
    }
  }
});

test('each gecko starts on its wall, goes its own way and ends wholly past the edge', () => {
  const k = sourceSize.height / sourceSize.width; // a % of the height in % of the width
  for (const o of ['orizzontale', 'verticale']) {
    const muro = animali.muri[o].map(([x, y]) => [x, y * k]);
    // Signed: how far a point is inside (+) or outside (-) the wall.
    const dentro = ([px, py]) => {
      const y = py * k;
      let si = false;
      let d = Infinity;
      muro.forEach(([bx, by], i) => {
        const [ax, ay] = muro.at(i - 1);
        if (by > y !== ay > y && px < ((ax - bx) * (y - by)) / (ay - by) + bx) si = !si;
        const t = Math.min(1, Math.max(0, ((px - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
        d = Math.min(d, Math.hypot(px - ax - t * (bx - ax), y - ay - t * (by - ay)));
      });
      return si ? d : -d;
    };
    const versi = animali.percorsi[o].map(({ punti }) => {
      for (const p of punti.slice(0, -1)) assert.ok(dentro(p) > 0);
      assert.ok(dentro(punti.at(-1)) < -animali.geco / 2, `${o} ${dentro(punti.at(-1))}`);
      const [a, b] = punti.slice(-2);
      return Math.atan2((a[1] - b[1]) * k, b[0] - a[0]);
    });
    assert.ok(Math.abs(versi[0] - versi[1]) > 0.5);
  }
});

test('the butterflies cross from left to right in their time, each at its own height', () => {
  for (const [w, h] of SCHERMI) {
    const o = orientamento(w, h);
    const piano = pianoFarfalle(animali.farfalle, scena.farfalle.colours, o, { width: w, height: h }, mulberry32(7));
    const fasce = [];
    piano.forEach(({ spec }, i) => {
      assert.ok(Math.abs(crossingSeconds(spec, w) - animali.farfalle.voli[i].secondi) < 1e-9);
      let x = -Infinity;
      for (let t = 0; t <= animali.farfalle.voli[i].secondi; t += 0.1) {
        const p = crossingAt(spec, t, w);
        assert.ok(p.x > x);
        x = p.x;
      }
      fasce.push([spec.y0 - spec.amp - spec.size / 2, spec.y0 + spec.amp + spec.size / 2]);
    });
    fasce.sort((a, b) => a[0] - b[0]).slice(1).forEach((f, i) => assert.ok(f[0] > fasce[i][1], `${w}x${h}`));
  }
});
