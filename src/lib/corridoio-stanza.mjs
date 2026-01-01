// The corridor's solid shape (0.9.3-T1, D466). Pure functions, no WebGL: one
// stretch of corridor, `passoCm` long, as triangles. The renderer repeats it
// along Z, so walls, windows, beams and floor stay where they are in the
// house and the visitor moves past them; nothing is ever reset.
//
// Axes and centimetres as in corridoio-geometry.mjs: X across (left wall at
// -d), Y up from the eye, Z along the corridor, painting `i` at i · spacing.
// The three pictures are cut from the approved Corridoio by
// scripts/corridoio-pezzi/genera.py.

/** The pieces, in drawing order. Each has its own picture. */
export const PEZZI = ['muro', 'pavimento', 'arredi'];
/** Floats per vertex: x y z, u v, luce (brightness), bianco (share of lime white). */
export const STRIDE = 7;

// Where things are in arredi.webp (1024 × 1024 px): [left, top, right, bottom].
const ARREDI = 1024;
const TRAVI = [
  { fronte: [0, 0, 1024, 96], sotto: [0, 96, 1024, 160] },
  { fronte: [0, 160, 1024, 256], sotto: [0, 256, 1024, 320] },
  { fronte: [0, 320, 1024, 416], sotto: [0, 416, 1024, 480] },
];
const ASSITO = [0, 480, 1024, 640];
const FONDO = [0, 640, 448, 1024];
const PIANTA = [452, 660, 672, 1000];
const VETRO = [676, 640, 976, 1024];
const LEGNO = [976, 640, 1024, 1024];

/** Texture coordinates of an area of arredi.webp, kept off its neighbours. */
function area([x0, y0, x1, y1], inset = 3) {
  return [(x0 + inset) / ARREDI, (y0 + inset) / ARREDI, (x1 - inset) / ARREDI, (y1 - inset) / ARREDI];
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Errors in the `stanza` block and in each orientation's own; [] when valid. */
export function validateStanza(config) {
  const errors = [];
  const s = config?.stanza;
  if (!s) return ['stanza missing'];
  const positive = (o, name, keys) => {
    for (const k of keys) if (!isNum(o?.[k]) || o[k] <= 0) errors.push(`${name}.${k} must be positive`);
  };
  positive(s, 'stanza', ['passoCm']);
  if (!Number.isInteger(s.travi?.numero) || s.travi.numero < 1) errors.push('stanza.travi.numero must be an integer ≥ 1');
  positive(s.travi, 'stanza.travi', ['larghezzaCm']);
  positive(s.battiscopa, 'stanza.battiscopa', ['altezzaCm', 'sporgeCm']);
  positive(s.finestra, 'stanza.finestra', ['centroCm', 'profonditaCm', 'davanzaleCm']);
  positive(s.sole, 'stanza.sole', ['centroCm', 'larghezzaCm', 'altezzaCm', 'sulPavimentoCm', 'aloneCm']);
  if (!isNum(s.sole?.inclinaCm)) errors.push('stanza.sole.inclinaCm must be a number');
  for (const [name, o] of Object.entries(config.orientations ?? {})) {
    const p = o.stanza;
    positive(p, `${name}.stanza`, ['traviCm', 'assitoCm']);
    positive(p?.finestra, `${name}.stanza.finestra`, ['larghezzaCm', 'davanzaleCm', 'cimaCm']);
    positive(p?.pianta, `${name}.stanza.pianta`, ['dalFondoCm', 'larghezzaCm', 'altezzaCm']);
    if (!isNum(p?.pianta?.xCm)) errors.push(`${name}.stanza.pianta.xCm must be a number`);
    if (errors.length > 0) continue;
    if (!(p.traviCm < p.assitoCm)) errors.push(`${name}.stanza: the beams must hang below the planks`);
    if (!(p.finestra.davanzaleCm < p.finestra.cimaCm && p.finestra.cimaCm < p.traviCm)) {
      errors.push(`${name}.stanza.finestra must end above its sill and below the beams`);
    }
    const half = p.finestra.larghezzaCm / 2;
    if (s.finestra.centroCm - half < 0 || s.finestra.centroCm + half > s.passoCm) errors.push(`${name}.stanza.finestra must fit in one passoCm`);
    // Whole steps only: every painting hangs in the same light at every visit, wherever it is seen from.
    if (s.passoCm % o.hang.spacingCm !== 0) errors.push(`stanza.passoCm must be a multiple of ${name}.hang.spacingCm`);
  }
  return errors;
}

/**
 * How much sun is on the left wall at `z` (0–1): the warm halo over the
 * window's light. The same curve as in the renderer's shader.
 */
export function soleSulMuro(z, stanza) {
  const { passoCm, sole } = stanza;
  const d = z - sole.centroCm;
  const near = d - passoCm * Math.round(d / passoCm);
  return Math.exp(-((near / sole.aloneCm) ** 2));
}

/** Brightness of a painting hanging at `z`: the light of its stretch of wall. */
export function luceQuadro(z, stanza, lighting) {
  return lighting.ombra + (lighting.sole - lighting.ombra) * soleSulMuro(z, stanza);
}

/** The stretches (whole numbers of `passoCm`) to draw for a camera at `z` seeing as far as `finoA`. */
export function tratti(z, finoA, passoCm) {
  const first = Math.floor(z / passoCm) - 1;
  return Array.from({ length: Math.floor(finoA / passoCm) - first + 1 }, (_, i) => first + i);
}

/** Collects quads as triangles; corners in order around the face, each with its [u, v]. */
function raccolta() {
  const v = [];
  return {
    v,
    quad(p, [u0, v0, u1, v1], { luce = 1, bianco = 0 } = {}) {
      const uv = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
      for (const i of [0, 1, 2, 0, 2, 3]) {
        const l = Array.isArray(luce) ? luce[i] : luce;
        v.push(...p[i], ...uv[i], l, bianco);
      }
    },
  };
}

/**
 * One stretch of corridor for an orientation (`o`, its `model` from
 * wallModel()): { muro, pavimento, arredi }, each a Float32Array.
 */
export function creaTratto(stanza, o, model) {
  const { passoCm: P, travi, battiscopa, finestra } = stanza;
  const p = o.stanza;
  const { d, eye } = model;
  const y = (cm) => cm - eye;
  const muro = raccolta();
  const pavimento = raccolta();
  const arredi = raccolta();
  const alto = p.assitoCm;

  // Walls. The texture is one stretch wide and the wall high.
  const parete = (x, z0, z1, c0, c1, opt) => {
    const u = x < 0 ? (z) => z / P : (z) => 0.37 - z / P;
    muro.quad([[x, y(c1), z0], [x, y(c1), z1], [x, y(c0), z1], [x, y(c0), z0]], [u(z0), 1 - c1 / alto, u(z1), 1 - c0 / alto], opt);
  };
  parete(-d, 0, P, 0, alto);
  const f0 = finestra.centroCm - p.finestra.larghezzaCm / 2;
  const f1 = finestra.centroCm + p.finestra.larghezzaCm / 2;
  const { davanzaleCm: b, cimaCm: t } = p.finestra;
  const destra = { luce: 0.94 };
  parete(d, 0, f0, 0, alto, destra);
  parete(d, f1, P, 0, alto, destra);
  parete(d, f0, f1, 0, b, destra);
  parete(d, f0, f1, t, alto, destra);

  // The window: a niche in the wall, limewashed, with the glass at its end.
  const dv = d + finestra.profonditaCm;
  const strombo = (q, luce) => muro.quad(q, [0.04, 0.2, 0.3, 0.75], { luce, bianco: 0.55 });
  strombo([[d, y(t), f1], [dv, y(t), f1], [dv, y(b), f1], [d, y(b), f1]], [0.98, 1.09, 1.09, 0.98]);
  strombo([[d, y(t), f0], [dv, y(t), f0], [dv, y(b), f0], [d, y(b), f0]], [0.98, 1.09, 1.09, 0.98]);
  strombo([[d, y(t), f0], [dv, y(t), f0], [dv, y(t), f1], [d, y(t), f1]], 0.93);
  strombo([[d, y(b), f0], [dv, y(b), f0], [dv, y(b), f1], [d, y(b), f1]], 1.08);
  arredi.quad([[dv, y(t), f1], [dv, y(t), f0], [dv, y(b), f0], [dv, y(b), f1]], area(VETRO, 1));

  const legno = area(LEGNO, 4);
  // Its wooden sill, a little wider than the niche.
  const [s0, s1, sx, sb] = [f0 - 7, f1 + 7, d - 6, b - finestra.davanzaleCm];
  arredi.quad([[sx, y(b), s0], [sx, y(b), s1], [sx, y(sb), s1], [sx, y(sb), s0]], legno, { luce: 0.95 });
  arredi.quad([[d + 8, y(b), s0], [d + 8, y(b), s1], [sx, y(b), s1], [sx, y(b), s0]], legno, { luce: 1.25 });
  arredi.quad([[sx, y(b), s0], [d, y(b), s0], [d, y(sb), s0], [sx, y(sb), s0]], legno, { luce: 0.8 });

  pavimento.quad([[-d, -eye, 0], [-d, -eye, P], [d, -eye, P], [d, -eye, 0]], [0, 0, 1, 1]);

  // Skirting boards.
  const h = battiscopa.altezzaCm;
  for (const [x, luce] of [[-d, 0.95], [d, 0.74]]) {
    const xs = x - Math.sign(x) * battiscopa.sporgeCm;
    arredi.quad([[xs, y(h), 0], [xs, y(h), P], [xs, -eye, P], [xs, -eye, 0]], legno, { luce });
    arredi.quad([[x, y(h), 0], [x, y(h), P], [xs, y(h), P], [xs, y(h), 0]], legno, { luce: luce * 1.25 });
  }

  // Ceiling: planks, and the beams under them.
  const interasse = P / travi.numero;
  for (let i = 0; i < travi.numero; i++) {
    const z0 = (i + 0.5) * interasse - travi.larghezzaCm / 2;
    const z1 = z0 + travi.larghezzaCm;
    const [u0, v0, u1, v1] = area(ASSITO);
    const da = i * interasse;
    arredi.quad([[-d, y(alto), da + interasse], [d, y(alto), da + interasse], [d, y(alto), da], [-d, y(alto), da]], [u0, v0, u1, v1], { luce: 0.9 });
    const legnoTrave = TRAVI[i % TRAVI.length];
    // Every other beam is turned round, so the few painted ones don't show as repeated.
    const verso = ([a, c, e, g]) => (i % 2 ? [e, c, a, g] : [a, c, e, g]);
    const sotto = p.traviCm;
    for (const z of [z0, z1]) {
      arredi.quad([[-d, y(alto), z], [d, y(alto), z], [d, y(sotto), z], [-d, y(sotto), z]], verso(area(legnoTrave.fronte)));
    }
    arredi.quad([[-d, y(sotto), z0], [d, y(sotto), z0], [d, y(sotto), z1], [-d, y(sotto), z1]], verso(area(legnoTrave.sotto)));
  }
  return { muro: new Float32Array(muro.v), pavimento: new Float32Array(pavimento.v), arredi: new Float32Array(arredi.v) };
}

/** The end of the corridor, always as far from the visitor (Z from its own wall): the wall with its window, and the plant. */
export function creaFondo(o, model) {
  const { d, eye } = model;
  const { traviCm, pianta } = o.stanza;
  const r = raccolta();
  // Wider than the corridor, so that nothing shows past it through a niche.
  const lato = area([FONDO[0], FONDO[1] + 40, FONDO[0] + 12, FONDO[1] + 60], 2);
  const su = traviCm + 80;
  for (const s of [-1, 1]) r.quad([[s * d, su - eye, 0], [s * (d + 60), su - eye, 0], [s * (d + 60), -eye - 10, 0], [s * d, -eye - 10, 0]], lato);
  r.quad([[-d, su - eye, 0], [d, su - eye, 0], [d, traviCm - eye, 0], [-d, traviCm - eye, 0]], area(TRAVI[0].fronte));
  r.quad([[-d, traviCm - eye, 0], [d, traviCm - eye, 0], [d, -eye, 0], [-d, -eye, 0]], area(FONDO, 1));
  const { xCm: x, larghezzaCm: w, altezzaCm: h, dalFondoCm: z } = pianta;
  r.quad([[x - w / 2, h - eye, -z], [x + w / 2, h - eye, -z], [x + w / 2, -eye, -z], [x - w / 2, -eye, -z]], area(PIANTA, 1));
  return new Float32Array(r.v);
}
