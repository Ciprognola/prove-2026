// D53 (0.3-T10): how much picture the hall's turn shows beyond today's
// Ingresso frame, per side, as a share of the frame's width and height.
//
//   node scripts/corridoio-capture/d53.mjs <geometry.json>
//
// <geometry.json>: a list of { name, sceneGeometry } where sceneGeometry is
// what turn-client.mjs's prepareTurn() measured on the hall page for that
// screen (farfalle.py collects it): the overlay box (viewport), the hall
// image's box (hallImage) and the doorway. For every 5 ms of the turn it
// poses the hall layer with turn.mjs exactly as the browser does, maps the
// screen's four corners back onto the hall page (the pose is a homography, so
// the corners bound everything on screen) and measures how far past each edge
// of the hall image they land. The hall shows until the end of the crossfade;
// `whileOpaque` keeps only the frames where the hall's opacity is ≥ 0.5,
// `secondHalf` the frames from half the turn's duration on.
import { readFileSync } from 'node:fs';
import scena from '../../src/data/corridoio-scena.json' with { type: 'json' };
import { EASINGS } from '../../src/lib/corridoio-geometry.mjs';
import { applyHomography, squareToQuad } from '../../src/lib/homography.mjs';
import { crossfadeOpacity, projectRect, turnFrame } from '../../src/lib/turn.mjs';

/** Inverse of a squareToQuad homography: screen [x, y] → unit square [u, v]. */
function invert(m) {
  const M = [
    [m.a, m.b, m.c],
    [m.d, m.e, m.f],
    [m.g, m.h, 1],
  ];
  const [[a, b, c], [d, e, f], [g, h, i]] = M;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  const inv = [
    [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
  ];
  return ([x, y]) => {
    const w = inv[2][0] * x + inv[2][1] * y + inv[2][2];
    return [(inv[0][0] * x + inv[0][1] * y + inv[0][2]) / w, (inv[1][0] * x + inv[1][1] * y + inv[1][2]) / w];
  };
}

export function measure(sceneGeometry, turn = scena.turn, stepMs = 5) {
  const { viewport: vp, hallImage: img } = sceneGeometry;
  const screen = [
    [0, 0],
    [vp.width, 0],
    [vp.width, vp.height],
    [0, vp.height],
  ];
  const zero = () => ({ left: 0, right: 0, top: 0, bottom: 0, atMs: { left: 0, right: 0, top: 0, bottom: 0 } });
  const all = zero();
  const opaque = zero();
  const late = zero();
  let rest = null;
  for (let elapsed = 0; elapsed <= turn.durationMs; elapsed += stepMs) {
    const p = EASINGS[turn.easing](Math.min(1, elapsed / turn.durationMs));
    const fr = turnFrame(p, turn, sceneGeometry);
    const quad = projectRect(fr.hall.intrinsics, vp, fr.hall.pose);
    if (!quad) continue;
    const toSquare = invert(squareToQuad(quad));
    // Screen corners on the hall page (CSS px of the page, before the pose).
    const pts = screen.map((s) => {
      const [u, v] = toSquare(s);
      return [vp.left + u * vp.width, vp.top + v * vp.height];
    });
    const xs = pts.map((q) => q[0]);
    const ys = pts.map((q) => q[1]);
    const beyond = {
      left: Math.max(0, img.left - Math.min(...xs)) / img.width,
      right: Math.max(0, Math.max(...xs) - (img.left + img.width)) / img.width,
      top: Math.max(0, img.top - Math.min(...ys)) / img.height,
      bottom: Math.max(0, Math.max(...ys) - (img.top + img.height)) / img.height,
    };
    if (elapsed === 0) rest = beyond;
    const hallOpacity = 1 - crossfadeOpacity(elapsed, turn);
    for (const [acc, use] of [[all, hallOpacity > 0], [opaque, hallOpacity >= 0.5], [late, hallOpacity > 0 && elapsed >= turn.durationMs / 2]]) {
      if (!use) continue;
      for (const side of ['left', 'right', 'top', 'bottom']) {
        if (beyond[side] > acc[side]) {
          acc[side] = beyond[side];
          acc.atMs[side] = elapsed;
        }
      }
    }
    // Sanity: the screen must stay inside the hall page (turn.mjs's cover zoom).
    const eps = 0.5;
    if (Math.min(...xs) < vp.left - eps || Math.max(...xs) > vp.left + vp.width + eps || Math.min(...ys) < vp.top - eps || Math.max(...ys) > vp.top + vp.height + eps) {
      throw new Error(`screen leaves the hall page at ${elapsed} ms`);
    }
  }
  const pct = (o) => Object.fromEntries(['left', 'right', 'top', 'bottom'].map((k) => [k, Number((100 * o[k]).toFixed(2))]));
  return { atRest: pct(rest), wholeTurn: { ...pct(all), atMs: all.atMs }, whileOpaque: { ...pct(opaque), atMs: opaque.atMs }, secondHalf: { ...pct(late), atMs: late.atMs } };
}

if (process.argv[2]) {
  const cases = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const out = cases.map((c) => ({ name: c.name, image: c.sceneGeometry.hallImage, viewport: c.sceneGeometry.viewport, ...measure(c.sceneGeometry) }));
  process.stdout.write(`${JSON.stringify(out, null, 1)}\n`);
}
