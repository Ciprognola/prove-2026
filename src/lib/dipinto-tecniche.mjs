// The painting engine's pure part (0.5-T2, D115): pixel filters and the nine
// stages of a visitor's photo painted in one of four techniques. Browser-free
// (the worker and the main-thread fallback in dipinto-worker.mjs and
// dipinto-client.mjs only move pixels in and out), so it runs under node --test.
//
// A picture is `{ width, height, data }` with `data` an RGBA Uint8ClampedArray,
// like ImageData. Inside, the filters work on a Frame (three Float32 planes,
// 0..1): `fromImageData` / `toImageData` convert. The same photo and the same
// seed always give the same nine stages.
//
// The looks are placeholders for Marina's real samples: "clearly different",
// not perfect.

import { hashSeed, mulberry32 } from './strokes.mjs';

// ---------------------------------------------------------------------------
// Techniques and stages
// ---------------------------------------------------------------------------

export const TECNICHE_ID = ['acquerello', 'tempera', 'acrilico', 'olio', 'decidi'];

// ground: the primed paper or canvas; grade: colour grade of the photo;
// base: the second stage (blur radius, posterize levels); kuwahara / levels:
// how flat the colour areas are; texture: paper or brush texture; bleed: how
// much the edges darken and spread; ink: how crisp the dark outline stays;
// sheen: how much varnish the technique takes.
const ACRILICO = {
  ground: [0.945, 0.92, 0.87],
  grade: { saturation: 1.32, contrast: 1.15, warmth: 0.02, lift: 0 },
  base: { blur: 16, levels: 5, wash: 0 },
  kuwahara: 4,
  levels: 14,
  smooth: 0,
  texture: { kind: 'strokes', amp: 0.075, length: 14 },
  bleed: 0,
  ink: 0.12,
  impasto: 0,
  sheen: 0.7,
};

export const TECNICHE = {
  acquerello: {
    ground: [0.972, 0.957, 0.92],
    grade: { saturation: 0.88, contrast: 0.92, warmth: 0.015, lift: 0.3 },
    base: { blur: 14, levels: 6, wash: 0.35 },
    kuwahara: 3,
    levels: 10,
    smooth: 1.4,
    texture: { kind: 'paper', amp: 0.045, length: 0 },
    bleed: 0.4,
    ink: 0,
    impasto: 0,
    sheen: 0,
  },
  tempera: {
    ground: [0.945, 0.925, 0.88],
    grade: { saturation: 1.02, contrast: 1.1, warmth: 0, lift: 0 },
    base: { blur: 12, levels: 4, wash: 0 },
    kuwahara: 6,
    levels: 9,
    smooth: 0,
    texture: { kind: 'paper', amp: 0.014, length: 0 },
    bleed: 0,
    ink: 0.3,
    impasto: 0,
    sheen: 0.08,
  },
  acrilico: ACRILICO,
  olio: {
    ground: [0.94, 0.905, 0.84],
    grade: { saturation: 1.14, contrast: 1.1, warmth: 0.08, lift: 0 },
    base: { blur: 18, levels: 6, wash: 0 },
    kuwahara: 7,
    levels: 20,
    smooth: 0.9,
    texture: { kind: 'strokes', amp: 0.095, length: 22 },
    bleed: 0,
    ink: 0.06,
    impasto: 0.22,
    sheen: 1,
  },
  decidi: ACRILICO,
};

const STAGES = 9;

// Smoothness of the painting's passes (0.5-T3c, D125).
// BASE_SOFT / PAINT_SOFT: how far each side of a step the lightness glides
// between levels (posterizeLuma); BASE_FLAT: the share of the base that is
// quantised (the rest is the plain blur); MASK_EDGE: half the width of the
// transition between painted and not yet painted, in rank (0..1); MASK_FRAY:
// how far the dabs (unit spread) push that line, in rank; DAB_DIVISOR: a dab
// is the canvas's short side over this many px.
const BASE_SOFT = 0.4;
const BASE_FLAT = 0.6;
const PAINT_SOFT = 0.25;
const MASK_EDGE = 0.14;
const MASK_FRAY = 0.08;
const DAB_DIVISOR = 26;

// Per stage: how much pencil is left, whether the base colours are down, how
// much of the canvas is painted, darkest first (a third: shadows, two thirds:
// midtones, all: lights),
// the blend from rough to fine brushwork, detail, varnish and the finish.
const STAGE_TABLE = [
  { sketch: 1, base: 0, tonal: 0, paint: 0, detail: 0, sheen: 0, finish: 0 },
  { sketch: 0.85, base: 1, tonal: 0, paint: 0, detail: 0, sheen: 0, finish: 0 },
  { sketch: 0.7, base: 1, tonal: 1 / 3, paint: 0.4, detail: 0, sheen: 0, finish: 0 },
  { sketch: 0.55, base: 1, tonal: 2 / 3, paint: 0.5, detail: 0, sheen: 0, finish: 0 },
  { sketch: 0.4, base: 1, tonal: 1, paint: 0.6, detail: 0, sheen: 0, finish: 0 },
  { sketch: 0.28, base: 1, tonal: 1, paint: 0.85, detail: 0.35, sheen: 0, finish: 0 },
  { sketch: 0.16, base: 1, tonal: 1, paint: 1, detail: 0.8, sheen: 0, finish: 0 },
  { sketch: 0.07, base: 1, tonal: 1, paint: 1, detail: 1, sheen: 1, finish: 0 },
  { sketch: 0, base: 1, tonal: 1, paint: 1, detail: 1, sheen: 1, finish: 1 },
];

/** The preset of a technique id; throws on an unknown one. */
export function presetOf(tecnica) {
  const preset = TECNICHE[tecnica];
  if (!preset) throw new Error(`Unknown technique "${tecnica}"`);
  return preset;
}

/**
 * What stage 1..9 of a technique contains: `sketch` (pencil opacity), `base`,
 * `tonal` (share of the tonal range painted), `paint` (rough to fine), `detail`,
 * `sheen` (varnish, scaled by the technique's own; none for acquerello) and
 * `finish`.
 */
export function stageParams(tecnica, stage) {
  const preset = presetOf(tecnica);
  if (!Number.isInteger(stage) || stage < 1 || stage > STAGES) throw new Error(`Stage must be 1..${STAGES}, got ${stage}`);
  const row = STAGE_TABLE[stage - 1];
  return { ...row, sheen: row.sheen * preset.sheen, stage };
}

export const STAGE_COUNT = STAGES;

// ---------------------------------------------------------------------------
// Frames
// ---------------------------------------------------------------------------

/** ImageData-like → Frame (planes 0..1). */
export function fromImageData({ width, height, data }) {
  const n = width * height;
  const r = new Float32Array(n);
  const g = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    r[i] = data[j] / 255;
    g[i] = data[j + 1] / 255;
    b[i] = data[j + 2] / 255;
  }
  return { width, height, r, g, b };
}

/** Frame → ImageData-like (opaque). */
export function toImageData({ width, height, r, g, b }) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++, j += 4) {
    data[j] = Math.round(r[i] * 255);
    data[j + 1] = Math.round(g[i] * 255);
    data[j + 2] = Math.round(b[i] * 255);
    data[j + 3] = 255;
  }
  return { width, height, data };
}

function cloneFrame(f) {
  return { width: f.width, height: f.height, r: f.r.slice(), g: f.g.slice(), b: f.b.slice() };
}

function blankFrame(width, height, colour) {
  const n = width * height;
  return { width, height, r: new Float32Array(n).fill(colour[0]), g: new Float32Array(n).fill(colour[1]), b: new Float32Array(n).fill(colour[2]) };
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

/** The Rec. 601 luminance of a frame, 0..1. */
export function luminance(f) {
  const n = f.width * f.height;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = 0.299 * f.r[i] + 0.587 * f.g[i] + 0.114 * f.b[i];
  return out;
}

/** Greyscale frame. */
export function greyscale(f) {
  const l = luminance(f);
  return { width: f.width, height: f.height, r: l, g: l.slice(), b: l.slice() };
}

// One running-sum box blur of radius r along rows (`stride` 1) or columns
// (`stride` = width); edges are clamped.
function boxPass(src, dst, w, h, r, vertical) {
  if (r < 1) {
    dst.set(src);
    return;
  }
  const len = vertical ? h : w;
  const lines = vertical ? w : h;
  const step = vertical ? w : 1;
  const norm = 1 / (2 * r + 1);
  for (let line = 0; line < lines; line++) {
    const base = vertical ? line : line * w;
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[base + Math.min(len - 1, Math.max(0, k)) * step];
    for (let i = 0; i < len; i++) {
      dst[base + i * step] = sum * norm;
      const add = Math.min(len - 1, i + r + 1);
      const drop = Math.max(0, i - r);
      sum += src[base + add * step] - src[base + drop * step];
    }
  }
}

/** A Gaussian-like blur of one plane: three box passes (sigma in px). */
export function blurPlane(plane, w, h, sigma) {
  if (!(sigma > 0.3)) return plane.slice();
  // Box radii whose three passes approximate a Gaussian of this sigma.
  const wIdeal = Math.sqrt((12 * sigma * sigma) / 3 + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const m = Math.round((12 * sigma * sigma - 3 * wl * wl - 12 * wl - 9) / (-4 * wl - 4));
  let a = plane;
  let b = new Float32Array(plane.length);
  let c = new Float32Array(plane.length);
  for (let pass = 0; pass < 3; pass++) {
    const r = ((pass < m ? wl : wu) - 1) / 2;
    boxPass(a, b, w, h, r, false);
    boxPass(b, c, w, h, r, true);
    a = c;
    c = new Float32Array(plane.length);
  }
  return a;
}

/** Gaussian-like blur of a frame. */
export function blurFrame(f, sigma) {
  return { width: f.width, height: f.height, r: blurPlane(f.r, f.width, f.height, sigma), g: blurPlane(f.g, f.width, f.height, sigma), b: blurPlane(f.b, f.width, f.height, sigma) };
}

/** Sobel gradient magnitude of a plane (not normalised). */
export function sobel(plane, w, h) {
  const out = new Float32Array(w * h);
  const at = (x, y) => plane[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = -at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1) + at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1);
      const gy = -at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1) + at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1);
      out[y * w + x] = Math.hypot(gx, gy);
    }
  }
  return out;
}

/** Quantises every channel to `levels` steps. */
export function posterize(f, levels) {
  const out = cloneFrame(f);
  const k = Math.max(2, levels) - 1;
  for (const plane of [out.r, out.g, out.b]) for (let i = 0; i < plane.length; i++) plane[i] = Math.round(plane[i] * k) / k;
  return out;
}

/**
 * Quantises the lightness to `levels` steps and leaves the hue and the
 * saturation alone (a per-channel posterize shifts hues into blotches).
 * `soft` (0 = hard steps, the default; up to 0.5): the share of a level, each
 * side of the step, over which the lightness glides to the next level instead
 * of jumping, so a smooth gradient stays smooth (the steepest slope is
 * 0.75 / soft times the input's).
 */
export function posterizeLuma(f, levels, soft = 0) {
  const out = cloneFrame(f);
  const k = Math.max(2, levels) - 1;
  const n = f.width * f.height;
  for (let i = 0; i < n; i++) {
    const l = 0.299 * f.r[i] + 0.587 * f.g[i] + 0.114 * f.b[i];
    let q;
    if (soft > 0) {
      const x = l * k;
      const floor = Math.floor(x);
      q = (floor + smoothstep(0.5 - soft, 0.5 + soft, x - floor)) / k;
    } else {
      q = Math.round(l * k) / k;
    }
    const scale = l > 0.004 ? q / l : 1;
    out.r[i] = clamp01(f.r[i] * scale + (l <= 0.004 ? q : 0));
    out.g[i] = clamp01(f.g[i] * scale + (l <= 0.004 ? q : 0));
    out.b[i] = clamp01(f.b[i] * scale + (l <= 0.004 ? q : 0));
  }
  return out;
}

/**
 * Colour grade: `saturation` and `contrast` are factors (1 = unchanged),
 * `warmth` shifts red up and blue down, `lift` pulls every channel towards white.
 */
export function grade(f, { saturation = 1, contrast = 1, warmth = 0, lift = 0 }) {
  const out = cloneFrame(f);
  const n = f.width * f.height;
  for (let i = 0; i < n; i++) {
    const l = 0.299 * f.r[i] + 0.587 * f.g[i] + 0.114 * f.b[i];
    let r = l + (f.r[i] - l) * saturation;
    let g = l + (f.g[i] - l) * saturation;
    let b = l + (f.b[i] - l) * saturation;
    r = (r - 0.5) * contrast + 0.5 + warmth;
    g = (g - 0.5) * contrast + 0.5 + warmth * 0.25;
    b = (b - 0.5) * contrast + 0.5 - warmth;
    out.r[i] = clamp01(r + lift * (1 - r));
    out.g[i] = clamp01(g + lift * (1 - g));
    out.b[i] = clamp01(b + lift * (1 - b));
  }
  return out;
}

/**
 * A cheap painterly smoothing (Kuwahara filter): each pixel takes the mean
 * colour of whichever of its four neighbouring squares is the least varied,
 * which flattens areas and keeps edges. Summed-area tables make it O(pixels).
 */
export function kuwahara(f, radius) {
  const { width: w, height: h } = f;
  if (radius < 1) return cloneFrame(f);
  const W = w + 1;
  const sat = () => new Float64Array(W * (h + 1));
  const sr = sat();
  const sg = sat();
  const sb = sat();
  const sl = sat();
  const sq = sat();
  for (let y = 0; y < h; y++) {
    let rr = 0;
    let gg = 0;
    let bb = 0;
    let ll = 0;
    let qq = 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const l = 0.299 * f.r[i] + 0.587 * f.g[i] + 0.114 * f.b[i];
      rr += f.r[i];
      gg += f.g[i];
      bb += f.b[i];
      ll += l;
      qq += l * l;
      const j = (y + 1) * W + x + 1;
      sr[j] = sr[j - W] + rr;
      sg[j] = sg[j - W] + gg;
      sb[j] = sb[j - W] + bb;
      sl[j] = sl[j - W] + ll;
      sq[j] = sq[j - W] + qq;
    }
  }
  const box = (t, x0, y0, x1, y1) => t[(y1 + 1) * W + x1 + 1] - t[y0 * W + x1 + 1] - t[(y1 + 1) * W + x0] + t[y0 * W + x0];
  const out = blankFrame(w, h, [0, 0, 0]);
  const r = radius;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let best = Infinity;
      let br = 0;
      let bg = 0;
      let bb = 0;
      // The four quadrants meeting at the pixel, each clipped to the picture.
      for (let q = 0; q < 4; q++) {
        const x0 = q & 1 ? x : x - r;
        const x1 = q & 1 ? x + r : x;
        const y0 = q & 2 ? y : y - r;
        const y1 = q & 2 ? y + r : y;
        const cx0 = Math.max(0, x0);
        const cx1 = Math.min(w - 1, x1);
        const cy0 = Math.max(0, y0);
        const cy1 = Math.min(h - 1, y1);
        const count = (cx1 - cx0 + 1) * (cy1 - cy0 + 1);
        if (count <= 0) continue;
        const meanL = box(sl, cx0, cy0, cx1, cy1) / count;
        const variance = box(sq, cx0, cy0, cx1, cy1) / count - meanL * meanL;
        if (variance < best) {
          best = variance;
          br = box(sr, cx0, cy0, cx1, cy1) / count;
          bg = box(sg, cx0, cy0, cx1, cy1) / count;
          bb = box(sb, cx0, cy0, cx1, cy1) / count;
        }
      }
      const i = y * w + x;
      out.r[i] = br;
      out.g[i] = bg;
      out.b[i] = bb;
    }
  }
  return out;
}

/** Normalises a plane to zero mean and unit spread (so a texture's `amp` is a share of the colour). */
function normalise(plane) {
  let mean = 0;
  for (let i = 0; i < plane.length; i++) mean += plane[i];
  mean /= plane.length;
  let variance = 0;
  for (let i = 0; i < plane.length; i++) variance += (plane[i] - mean) ** 2;
  const spread = Math.sqrt(variance / plane.length) || 1;
  for (let i = 0; i < plane.length; i++) plane[i] = (plane[i] - mean) / spread;
  return plane;
}

function noisePlane(w, h, random) {
  const plane = new Float32Array(w * h);
  for (let i = 0; i < plane.length; i++) plane[i] = random();
  return plane;
}

/**
 * Paper or canvas grain from the seeded PRNG, zero mean and unit spread: two
 * octaves of soft noise.
 */
export function paperTexture(w, h, random) {
  const fine = blurPlane(noisePlane(w, h, random), w, h, 0.8);
  const coarse = blurPlane(noisePlane(w, h, random), w, h, 3);
  const out = new Float32Array(w * h);
  normalise(fine);
  normalise(coarse);
  for (let i = 0; i < out.length; i++) out[i] = fine[i] * 0.7 + coarse[i] * 0.7;
  return normalise(out);
}

// Noise smeared along a direction: the look of a bristle drawn that way.
function streakPlane(noise, w, h, length, angleDeg) {
  const out = new Float32Array(w * h);
  const dx = Math.cos((angleDeg * Math.PI) / 180);
  const dy = Math.sin((angleDeg * Math.PI) / 180);
  const taps = 9;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = 0; k < taps; k++) {
        const t = (k / (taps - 1) - 0.5) * length;
        const sx = Math.min(w - 1, Math.max(0, Math.round(x + dx * t)));
        const sy = Math.min(h - 1, Math.max(0, Math.round(y + dy * t)));
        sum += noise[sy * w + sx];
      }
      out[y * w + x] = sum / taps;
    }
  }
  return out;
}

/**
 * Brush-stroke texture, zero mean and unit spread: bristle streaks of `length`
 * px, their direction changing from one patch of the picture to the next.
 * `grain` is the blur of the noise the streaks are drawn from, in px (the
 * bristle's width).
 */
export function strokeTexture(w, h, random, length, grain = 0.7) {
  const noise = blurPlane(noisePlane(w, h, random), w, h, grain);
  const angles = [-22, 8, 38];
  const planes = angles.map((a) => normalise(streakPlane(noise, w, h, length, a)));
  const patch = Math.max(24, Math.round(Math.min(w, h) / 9));
  const cols = Math.ceil(w / patch);
  const rows = Math.ceil(h / patch);
  const pick = new Uint8Array(cols * rows);
  for (let i = 0; i < pick.length; i++) pick[i] = Math.floor(random() * angles.length);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) out[y * w + x] = planes[pick[Math.floor(y / patch) * cols + Math.floor(x / patch)]][y * w + x];
  }
  return out;
}

// A plane upscaled bilinearly (the size of a coarse plane up to w × h).
function upscale(plane, cw, ch, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(ch - 1, Math.max(0, ((y + 0.5) * ch) / h - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(ch - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(cw - 1, Math.max(0, ((x + 0.5) * cw) / w - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(cw - 1, x0 + 1);
      const tx = fx - x0;
      const top = plane[y0 * cw + x0] * (1 - tx) + plane[y0 * cw + x1] * tx;
      const bottom = plane[y1 * cw + x0] * (1 - tx) + plane[y1 * cw + x1] * tx;
      out[y * w + x] = top * (1 - ty) + bottom * ty;
    }
  }
  return out;
}

/**
 * The shape of the dabs the paint arrives in, zero mean and unit spread: soft
 * blobs of about `size` px, drawn the way the technique's own grain is (brush
 * techniques smear them along a stroke direction, the others leave them
 * round). Made at a quarter of the size, since nothing in it is fine.
 */
export function dabTexture(w, h, random, kind, size) {
  const ds = 4;
  const cw = Math.max(2, Math.ceil(w / ds));
  const ch = Math.max(2, Math.ceil(h / ds));
  const small = Math.max(1, size / ds);
  const coarse = kind === 'strokes' ? strokeTexture(cw, ch, random, small * 2.6, small * 0.45) : normalise(blurPlane(noisePlane(cw, ch, random), cw, ch, small * 0.5));
  return normalise(upscale(coarse, cw, ch, w, h));
}

/** `a` and `b` mixed by `t` (a number, or a plane of weights). */
export function mix(a, b, t) {
  const out = cloneFrame(a);
  const n = a.width * a.height;
  const plane = typeof t === 'number' ? null : t;
  for (let i = 0; i < n; i++) {
    const k = plane ? plane[i] : t;
    out.r[i] = a.r[i] + (b.r[i] - a.r[i]) * k;
    out.g[i] = a.g[i] + (b.g[i] - a.g[i]) * k;
    out.b[i] = a.b[i] + (b.b[i] - a.b[i]) * k;
  }
  return out;
}

// ---------------------------------------------------------------------------
// The nine stages
// ---------------------------------------------------------------------------

// The q-quantile of a non-negative plane, from a histogram (a sort of a
// megapixel plane would cost more than the edge filter itself).
function percentile(plane, q) {
  let max = 0;
  for (let i = 0; i < plane.length; i++) if (plane[i] > max) max = plane[i];
  if (max <= 0) return 0;
  const bins = 1024;
  const histogram = new Uint32Array(bins);
  for (let i = 0; i < plane.length; i++) histogram[Math.min(bins - 1, Math.floor((plane[i] / max) * bins))]++;
  let seen = 0;
  for (let b = 0; b < bins; b++) {
    seen += histogram[b];
    if (seen >= plane.length * q) return ((b + 1) / bins) * max;
  }
  return max;
}

/**
 * The rank of every value of a plane among all of them, 0 (the lowest) to 1
 * (the highest), from a histogram with the position inside a bin
 * interpolated: whatever the photo, about a third of the pixels rank below
 * 1/3. Values the photo repeats share a rank; the caller breaks the tie.
 */
export function rankPlane(plane) {
  const n = plane.length;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < n; i++) {
    if (plane[i] < min) min = plane[i];
    if (plane[i] > max) max = plane[i];
  }
  const out = new Float32Array(n);
  if (!(max > min)) return out.fill(0.5);
  const bins = 1024;
  const histogram = new Uint32Array(bins);
  const scale = (bins - 1e-3) / (max - min);
  for (let i = 0; i < n; i++) histogram[Math.floor((plane[i] - min) * scale)]++;
  const before = new Float64Array(bins);
  let seen = 0;
  for (let b = 0; b < bins; b++) {
    before[b] = seen;
    seen += histogram[b];
  }
  for (let i = 0; i < n; i++) {
    const position = (plane[i] - min) * scale;
    const b = Math.floor(position);
    out[i] = (before[b] + (position - b) * histogram[b]) / n;
  }
  return out;
}

// The sketch's ink, 0..1: strongest edges of a slightly blurred photo, plus a
// light diagonal hatching in the dark areas.
function sketchInk(f, random) {
  const { width: w, height: h } = f;
  const lum = blurPlane(luminance(f), w, h, 1.1);
  const edges = sobel(lum, w, h);
  const top = percentile(edges, 0.94) || 1;
  const ink = new Float32Array(w * h);
  const phase = Math.floor(random() * 5);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const line = Math.pow(clamp01(edges[i] / (top * 1.3)), 0.8);
      const dark = 1 - smoothstep(0.1, 0.55, lum[i]);
      const hatch = (x + y + phase) % 5 === 0 ? 1 : 0;
      ink[i] = clamp01(line * 0.95 + hatch * dark * 0.22);
    }
  }
  return ink;
}

function applyTexture(f, plane, amp) {
  const n = f.width * f.height;
  for (let i = 0; i < n; i++) {
    const k = 1 + amp * plane[i];
    f.r[i] = clamp01(f.r[i] * k);
    f.g[i] = clamp01(f.g[i] * k);
    f.b[i] = clamp01(f.b[i] * k);
  }
}

// Light from the left: the texture's horizontal slope lights one side of every ridge.
function applyImpasto(f, plane, amount) {
  const { width: w, height: h } = f;
  for (let y = 0; y < h; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const slope = (plane[i - 1] - plane[i + 1]) * amount * 0.5;
      f.r[i] = clamp01(f.r[i] + slope);
      f.g[i] = clamp01(f.g[i] + slope);
      f.b[i] = clamp01(f.b[i] + slope);
    }
  }
}

/**
 * The layers every stage is a mix of, built once per photo: `grade` (the
 * photo in the technique's colours), `base` (a few flat washes), `rough` and
 * `fine` (the brushwork before and after the details), `ink` (the pencil) and
 * the `ground`. `grain` scales what the technique puts on top of the colour:
 * texture, impasto, outline and bleed (1: as the technique has them; 0: none,
 * to look at the passes under them). A generator: each `yield` is a step
 * boundary, so a caller on the main thread can hand control back between the
 * heavy filters.
 */
export function* buildLayers(src, tecnica, seed, { grain: grainShare = 1, lato } = {}) {
  const preset = presetOf(tecnica);
  const random = mulberry32(typeof seed === 'string' ? hashSeed(seed) : seed >>> 0);
  const { width: w, height: h } = src;
  // The size the brushes are relative to: the picture's short side, or `lato` when the picture is only part
  // of the canvas (0.5.5-T2, D162), so a brush is as big as it would be on the whole canvas.
  const corto = lato ?? Math.min(w, h);
  const ground = blankFrame(w, h, preset.ground);

  const graded = grade(src, preset.grade);
  yield 'grade';

  const ink = sketchInk(src, random);
  yield 'sketch';

  // Base colours: very blurred, few levels. The levels glide into each other
  // (BASE_SOFT) and part of the unquantised blur stays in (BASE_FLAT): the hard
  // steps of a blurred photo are large contours, which read as blotches.
  const washes = blurFrame(graded, Math.max(2, corto / preset.base.blur));
  let base = mix(washes, posterizeLuma(washes, preset.base.levels, BASE_SOFT), BASE_FLAT);
  base = blurFrame(base, 2);
  if (preset.base.wash > 0) base = mix(base, ground, preset.base.wash);
  yield 'base';

  // The brushwork: flat areas, then the technique's grain.
  let paint = kuwahara(graded, preset.kuwahara);
  yield 'kuwahara';
  if (preset.smooth > 0) paint = blurFrame(paint, preset.smooth);
  paint = posterizeLuma(paint, preset.levels, PAINT_SOFT);
  const edgeLum = blurPlane(luminance(graded), w, h, 1.2);
  const edge = sobel(edgeLum, w, h);
  const edgeTop = percentile(edge, 0.94) || 1;
  for (let i = 0; i < edge.length; i++) edge[i] = clamp01(edge[i] / (edgeTop * 1.3));
  if (preset.bleed > 0 && grainShare > 0) {
    // Watercolour pigment gathers and bleeds at the edges.
    const bled = blurPlane(edge, w, h, 2.2);
    for (let i = 0; i < bled.length; i++) {
      const k = 1 - preset.bleed * grainShare * bled[i] * 0.55;
      paint.r[i] *= k;
      paint.g[i] *= k;
      paint.b[i] *= k;
    }
  }
  if (preset.ink > 0 && grainShare > 0) {
    // Tempera and the others keep a thin dark outline.
    for (let i = 0; i < edge.length; i++) {
      const k = 1 - preset.ink * grainShare * edge[i];
      paint.r[i] *= k;
      paint.g[i] *= k;
      paint.b[i] *= k;
    }
  }
  yield 'paint';

  const grain = preset.texture.kind === 'strokes' ? strokeTexture(w, h, random, preset.texture.length) : paperTexture(w, h, random);
  applyTexture(paint, grain, preset.texture.amp * grainShare);
  if (preset.impasto > 0) applyImpasto(paint, grain, preset.impasto * grainShare);
  yield 'texture';

  // The rough pass is the same painting before its fine work: softer.
  const rough = blurFrame(paint, Math.max(1.5, corto / 160));
  // The details: what the brush left out, put back from the graded photo.
  const soft = blurFrame(graded, 2.2);
  const fine = cloneFrame(paint);
  for (let i = 0; i < fine.r.length; i++) {
    fine.r[i] = clamp01(fine.r[i] + (graded.r[i] - soft.r[i]) * 0.9);
    fine.g[i] = clamp01(fine.g[i] + (graded.g[i] - soft.g[i]) * 0.9);
    fine.b[i] = clamp01(fine.b[i] + (graded.b[i] - soft.b[i]) * 0.9);
  }
  yield 'detail';

  // Where the painting is light or dark, for the shadows, midtones and lights
  // stages: the rank of each pixel's blurred luminance, so a stage covers the
  // same share of the canvas whatever the photo. The dabs break the line
  // between painted and not yet painted into brush-sized pieces.
  const rank = rankPlane(blurPlane(luminance(graded), w, h, Math.max(2, corto / 90)));
  const dab = dabTexture(w, h, random, preset.texture.kind, Math.max(8, corto / DAB_DIVISOR));
  return { ground, ink, base, paint, rough, fine, rank, dab, graded, width: w, height: h };
}

/**
 * The tonal mask of a stage: 1 where the painting is already down. The
 * darkest `tonal` share of the canvas (by rank), with a wide transition and a
 * line frayed by `dab`; the share of the mask at 0.5 or more is `tonal`.
 */
export function tonalMask(rank, dab, tonal) {
  const out = new Float32Array(rank.length);
  if (tonal >= 1) return out.fill(1);
  if (tonal <= 0) return out;
  for (let i = 0; i < rank.length; i++) out[i] = 1 - smoothstep(tonal - MASK_EDGE, tonal + MASK_EDGE, rank[i] + MASK_FRAY * dab[i]);
  return out;
}

/** Stage 1..9 of a technique from its layers. */
export function composeStage(layers, tecnica, stage) {
  const p = stageParams(tecnica, stage);
  const { ground, ink, base, rough, paint, fine, rank, dab, width: w, height: h } = layers;

  let out = p.base ? base : ground;
  if (p.base && p.tonal > 0) {
    const brush = mix(rough, paint, p.paint);
    out = mix(base, brush, tonalMask(rank, dab, p.tonal));
  }
  if (p.detail > 0) out = mix(out, fine, p.detail);
  out = cloneFrame(out);

  // Varnish: a soft sheen from the upper left and a little more depth.
  if (p.sheen > 0) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const glow = Math.max(0, 1 - Math.hypot(x / w - 0.25, (y / h - 0.2) * 0.9) * 1.6);
        const k = p.sheen * (0.035 * glow * glow + 0.006);
        out.r[i] = clamp01(out.r[i] * (1 + 0.02 * p.sheen) + k);
        out.g[i] = clamp01(out.g[i] * (1 + 0.02 * p.sheen) + k);
        out.b[i] = clamp01(out.b[i] * (1 + 0.02 * p.sheen) + k);
      }
    }
  }
  // The finished piece: a breath of darkening towards the edges, like paint
  // that has not reached the very border.
  if (p.finish > 0) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const d = Math.min(x, y, w - 1 - x, h - 1 - y) / Math.min(w, h);
        const k = 1 - 0.06 * (1 - smoothstep(0, 0.08, d));
        out.r[i] *= k;
        out.g[i] *= k;
        out.b[i] *= k;
      }
    }
  }
  // The pencil, as graphite over whatever is down.
  if (p.sketch > 0) {
    for (let i = 0; i < ink.length; i++) {
      const a = clamp01(ink[i] * p.sketch);
      out.r[i] = out.r[i] * (1 - a) + 0.24 * a;
      out.g[i] = out.g[i] * (1 - a) + 0.23 * a;
      out.b[i] = out.b[i] * (1 - a) + 0.22 * a;
    }
  }
  return out;
}

/**
 * The nine stages of a photo painted in `tecnica`. A generator: it yields at
 * every step boundary (see buildLayers, and once per stage) and returns the
 * nine ImageData-like pictures. `src` is an ImageData-like picture; `onStage`,
 * when given, is called with (index 0..8, picture) as each stage is made, so
 * a worker can hand it over at once. `lato`: the short side of the whole canvas when `src` is only the part of
 * it the photo covers (see buildLayers); by default `src` is the whole canvas.
 */
export function* paintStages(src, tecnica, seed, onStage, { lato } = {}) {
  const layers = yield* buildLayers(fromImageData(src), tecnica, seed, { lato });
  const stages = [];
  for (let stage = 1; stage <= STAGES; stage++) {
    const picture = toImageData(composeStage(layers, tecnica, stage));
    stages.push(picture);
    if (onStage) onStage(stage - 1, picture);
    yield `stage-${stage}`;
  }
  return stages;
}

/** Runs `paintStages` to the end at once: the nine pictures. */
export function paintAll(src, tecnica, seed) {
  const run = paintStages(src, tecnica, seed);
  for (;;) {
    const step = run.next();
    if (step.done) return step.value;
  }
}

/**
 * The size a photo is painted at: its long side at most `maxSide` px, the
 * shape kept.
 */
export function workingSize(width, height, maxSide = 1024) {
  const k = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}
