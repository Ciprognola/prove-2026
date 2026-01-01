// From a picture to the pencil strokes that draw it (0.8-T7c): edges one pixel
// wide, linked into chains, chains that continue each other joined into one long
// stroke, wobble smoothed away, crumbs dropped. Pure, so it is tested in node.

const ALTA = 60; // an edge starts where the colour changes at least this much…
const BASSA = 22; // …and is followed down to this
const SALTO = 14; // the widest gap two ends of a stroke are joined across, in pixels
const PIEGA = Math.cos((32 * Math.PI) / 180); // the sharpest turn a join may make
/** The shortest stroke worth drawing, by phase (home-reveal-fasi.mjs): the house keeps its small parts, foliage does not. */
const MINIMO = [40, 40, 24, 34];

/** Edge strength and direction per pixel, from the channel that changes most. */
function gradienti(data, w, h) {
  const forza = new Float32Array(w * h);
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      for (let c = 0; c < 3; c++) {
        const v = (dx, dy) => data[(i + dy * w + dx) * 3 + c];
        const sx = v(1, -1) + 2 * v(1, 0) + v(1, 1) - v(-1, -1) - 2 * v(-1, 0) - v(-1, 1);
        const sy = v(-1, 1) + 2 * v(0, 1) + v(1, 1) - v(-1, -1) - 2 * v(0, -1) - v(1, -1);
        const f = Math.hypot(sx, sy);
        if (f > forza[i]) {
          forza[i] = f;
          gx[i] = sx / f;
          gy[i] = sy / f;
        }
      }
    }
  }
  return { forza, gx, gy };
}

/** The crest of each edge, one pixel wide. */
function creste({ forza, gx, gy }, w, h) {
  const out = new Uint8Array(w * h);
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      if (forza[i] < BASSA) continue;
      const dx = Math.round(gx[i]);
      const dy = Math.round(gy[i]);
      if (forza[i] >= forza[i + dy * w + dx] && forza[i] > forza[i - dy * w - dx]) out[i] = 1;
    }
  }
  return out;
}

// Follows a crest from pixel i, straight on where it can.
function segui(i, verso, cresta, preso, { gx, gy }, w) {
  const punti = [];
  let dx = -gy[i] * verso;
  let dy = gx[i] * verso;
  for (;;) {
    let meglio = -1;
    let voto = 0.2;
    for (let oy = -2; oy <= 2; oy++) {
      for (let ox = -2; ox <= 2; ox++) {
        const j = i + oy * w + ox;
        if ((!ox && !oy) || !cresta[j] || preso[j]) continue;
        const d = Math.hypot(ox, oy);
        const v = (ox * dx + oy * dy) / d - 0.12 * d;
        if (v > voto) {
          voto = v;
          meglio = j;
        }
      }
    }
    if (meglio < 0) return punti;
    const ox = (meglio % w) - (i % w);
    const oy = Math.floor(meglio / w) - Math.floor(i / w);
    const d = Math.hypot(ox, oy);
    dx = 0.75 * dx + (0.25 * ox) / d;
    dy = 0.75 * dy + (0.25 * oy) / d;
    const n = Math.hypot(dx, dy) || 1;
    dx /= n;
    dy /= n;
    // The neighbours are the same line: taken too, or it would be drawn twice.
    for (let ny = -1; ny <= 1; ny++) for (let nx = -1; nx <= 1; nx++) preso[meglio + ny * w + nx] = 1;
    punti.push(meglio % w, Math.floor(meglio / w));
    i = meglio;
  }
}

const inverti = (p) => {
  const out = [];
  for (let i = p.length - 2; i >= 0; i -= 2) out.push(p[i], p[i + 1]);
  return out;
};
export function lunghezza(p) {
  let l = 0;
  for (let i = 2; i < p.length; i += 2) l += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return l;
}
// The direction the stroke leaves in at its end, over its last 12 points.
function uscita(p) {
  const n = p.length;
  const da = Math.max(0, n - 24);
  const dx = p[n - 2] - p[da];
  const dy = p[n - 1] - p[da + 1];
  const d = Math.hypot(dx, dy) || 1;
  return [dx / d, dy / d];
}

/** Joins strokes whose ends continue each other, the longest first. */
function unisci(tratti) {
  const vivi = [...tratti].sort((a, b) => b.punti.length - a.punti.length);
  const griglia = new Map();
  const chiave = (x, y) => `${Math.floor(x / SALTO)},${Math.floor(y / SALTO)}`;
  const capi = (t) => [
    [t.punti[0], t.punti[1]],
    [t.punti.at(-2), t.punti.at(-1)],
  ];
  const metti = (t) => {
    for (const [x, y] of capi(t)) {
      const c = chiave(x, y);
      if (!griglia.has(c)) griglia.set(c, new Set());
      griglia.get(c).add(t);
    }
  };
  const togli = (t) => {
    for (const [x, y] of capi(t)) griglia.get(chiave(x, y))?.delete(t);
  };
  vivi.forEach(metti);
  const fuori = [];
  const usati = new Set();
  for (const t of vivi) {
    if (usati.has(t)) continue;
    usati.add(t);
    togli(t);
    for (let lato = 0; lato < 2; lato++) {
      for (;;) {
        const n = t.punti.length;
        const x = t.punti[n - 2];
        const y = t.punti[n - 1];
        const [ux, uy] = uscita(t.punti);
        let meglio = null;
        let voto = 0;
        for (let gy = -1; gy <= 1; gy++) {
          for (let gx = -1; gx <= 1; gx++) {
            for (const altro of griglia.get(chiave(x + gx * SALTO, y + gy * SALTO)) ?? []) {
              if (altro.fase !== t.fase) continue;
              for (const punti of [altro.punti, inverti(altro.punti)]) {
                const dx = punti[0] - x;
                const dy = punti[1] - y;
                const d = Math.hypot(dx, dy);
                if (d > SALTO) continue;
                const [vx, vy] = uscita(inverti(punti)).map((v) => -v);
                const dritto = ux * vx + uy * vy;
                const verso = d < 3 ? 1 : (dx * ux + dy * uy) / d;
                if (dritto < PIEGA || verso < 0.7) continue;
                const v = dritto + verso - d / SALTO;
                if (v > voto) {
                  voto = v;
                  meglio = { altro, punti };
                }
              }
            }
          }
        }
        if (!meglio) break;
        usati.add(meglio.altro);
        togli(meglio.altro);
        t.punti.push(...meglio.punti);
      }
      t.punti = inverti(t.punti);
    }
    fuori.push(t);
  }
  return fuori;
}

/** Evens out the wobble of the pixels; the ends stay where they are. */
function liscia(p, volte = 3) {
  for (let v = 0; v < volte; v++) {
    const q = p.slice();
    for (let i = 4; i < p.length - 4; i++) q[i] = (p[i - 4] + 2 * p[i - 2] + 3 * p[i] + 2 * p[i + 2] + p[i + 4]) / 9;
    p = q;
  }
  return p;
}

/** Fewer points for the same line (Douglas–Peucker). */
export function semplifica(p, scarto = 0.9) {
  const tieni = new Set([0, p.length - 2]);
  const pila = [[0, p.length - 2]];
  while (pila.length) {
    const [a, b] = pila.pop();
    const dx = p[b] - p[a];
    const dy = p[b + 1] - p[a + 1];
    const d = Math.hypot(dx, dy) || 1;
    let max = scarto;
    let dove = -1;
    for (let i = a + 2; i < b; i += 2) {
      const e = Math.abs((p[i] - p[a]) * dy - (p[i + 1] - p[a + 1]) * dx) / d;
      if (e > max) {
        max = e;
        dove = i;
      }
    }
    if (dove < 0) continue;
    tieni.add(dove);
    pila.push([a, dove], [dove, b]);
  }
  return [...tieni].sort((a, b) => a - b).flatMap((i) => [p[i], p[i + 1]]);
}

/**
 * The strokes of a picture.
 * @param {Uint8Array | Buffer} data RGB bytes
 * @param {number} w
 * @param {number} h
 * @param {(x: number, y: number) => number} [faseDi] the phase of a point
 * @returns {{ fase: number, punti: number[] }[]} `punti`: x, y pairs in pixels
 */
export function trovaTratti(data, w, h, faseDi = () => 0) {
  const campo = gradienti(data, w, h);
  const cresta = creste(campo, w, h);
  const preso = new Uint8Array(w * h);
  const semi = [];
  for (let i = 0; i < cresta.length; i++) if (cresta[i] && campo.forza[i] >= ALTA) semi.push(i);
  semi.sort((a, b) => campo.forza[b] - campo.forza[a] || a - b);
  const catene = [];
  for (const i of semi) {
    if (preso[i]) continue;
    preso[i] = 1;
    const avanti = segui(i, 1, cresta, preso, campo, w);
    const dietro = segui(i, -1, cresta, preso, campo, w);
    const punti = [...inverti(dietro), i % w, Math.floor(i / w), ...avanti];
    if (punti.length < 12) continue;
    // The phase most of its points are in.
    const voti = new Map();
    for (let j = 0; j < punti.length; j += 6) {
      const f = faseDi(punti[j], punti[j + 1]);
      voti.set(f, (voti.get(f) ?? 0) + 1);
    }
    const fase = [...voti].sort((a, b) => b[1] - a[1])[0][0];
    catene.push({ fase, punti });
  }
  return unisci(catene)
    .map(({ fase, punti }) => ({ fase, punti: semplifica(liscia(punti)) }))
    .filter(({ fase, punti }) => lunghezza(punti) >= (MINIMO[fase] ?? 0));
}
