#!/usr/bin/env node
// Dev-only: samples the design-token palette from the two approved style-board
// frames and reports contrast-adjusted final values (0.2-T8). Not part of the
// build; rerun by hand (and re-check docs/design-tokens.md) if a frame or a
// role's final value needs to change. Read-only: never modifies the frames.
import sharp from 'sharp';

const ESTERNO = 'assets/approved/A-0.1-01-esterno.png';
const INGRESSO = 'assets/approved/A-0.1-01-ingresso.png';
const SCALE = 5504 / 800; // regions below are given in 800px-wide preview coordinates

// One hand-picked region per role, chosen by eye against an 800px preview of
// each frame, then averaged in code over the matching full-resolution crop.
const REGIONS = {
  paper: { file: INGRESSO, x: 695, y: 180, w: 42, h: 70, note: 'bright wall of the right-hand room' },
  surface: { file: ESTERNO, x: 430, y: 140, w: 60, h: 60, note: 'sunlit facade, right of the dormer' },
  ink: { file: INGRESSO, x: 330, y: 20, w: 60, h: 15, note: 'ceiling beam' },
  wood: { file: ESTERNO, x: 174, y: 210, w: 10, h: 15, note: 'window shutter slat' },
  terracotta: { file: INGRESSO, x: 380, y: 380, w: 60, h: 40, note: 'floor tiles' },
  accent: { file: ESTERNO, x: 282, y: 262, w: 22, h: 70, note: 'gate post' },
};

// leaf and sky are too thin/sparse in either frame for a clean regional
// average; they're taken as the best-matching swatch from a quantized
// dominant-colour histogram of the whole esterno frame instead.
const HISTOGRAM_ROLES = {
  leaf: {
    file: ESTERNO,
    hueRange: [55, 150],
    minSat: 0.18,
    lightnessRange: [0.2, 0.6],
    note: 'distant olive trees (histogram, hue~60°)',
  },
  sky: {
    file: ESTERNO,
    hueRange: [205, 245],
    minSat: 0.4,
    lightnessRange: [0.5, 0.75],
    note: 'hill band (histogram, hue~220°)',
  },
};

function rgbToHex(r, g, b) {
  return `#${[r, g, b].map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, '0')).join('')}`;
}

function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHsl(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  switch (max) {
    case r:
      h = (g - b) / d + (g < b ? 6 : 0);
      break;
    case g:
      h = (b - r) / d + 2;
      break;
    default:
      h = (r - g) / d + 4;
  }
  return { h: (h / 6) * 360, s, l };
}

function hslToRgb(h, s, l) {
  h /= 360;
  function hue2rgb(p, q, t) {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  }
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue2rgb(p, q, h + 1 / 3) * 255, hue2rgb(p, q, h) * 255, hue2rgb(p, q, h - 1 / 3) * 255];
}

function relativeLuminance([r, g, b]) {
  const [rs, gs, bs] = [r, g, b].map((c) => {
    c /= 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

export function contrastRatio(hexA, hexB) {
  const lA = relativeLuminance(hexToRgb(hexA));
  const lB = relativeLuminance(hexToRgb(hexB));
  const [lighter, darker] = lA > lB ? [lA, lB] : [lB, lA];
  return (lighter + 0.05) / (darker + 0.05);
}

// Darkens `hex` (keeping its hue and saturation) until its contrast ratio
// against `bgHex` reaches at least `targetRatio`. Only ever darkens, since
// every role here needs to read clearly against a light background.
export function darkenForContrast(hex, bgHex, targetRatio) {
  const { h, s, l } = rgbToHsl(...hexToRgb(hex));
  if (contrastRatio(hex, bgHex) >= targetRatio) return hex;
  let lo = 0;
  let hi = l;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const candidate = rgbToHex(...hslToRgb(h, s, mid));
    if (contrastRatio(candidate, bgHex) < targetRatio) hi = mid;
    else lo = mid;
  }
  return rgbToHex(...hslToRgb(h, s, lo));
}

async function averageRegion({ file, x, y, w, h }) {
  const left = Math.round(x * SCALE);
  const top = Math.round(y * SCALE);
  const width = Math.round(w * SCALE);
  const height = Math.round(h * SCALE);
  const { data, info } = await sharp(file)
    .extract({ left, top, width, height })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let rs = 0;
  let gs = 0;
  let bs = 0;
  const n = data.length / info.channels;
  for (let i = 0; i < data.length; i += info.channels) {
    rs += data[i];
    gs += data[i + 1];
    bs += data[i + 2];
  }
  return rgbToHex(rs / n, gs / n, bs / n);
}

async function bestHistogramMatch({ file, hueRange, minSat, lightnessRange = [0, 1] }) {
  const { data, info } = await sharp(file).resize({ width: 400 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const counts = new Map();
  for (let i = 0; i + 2 < data.length; i += info.channels) {
    const r = Math.round(data[i] / 16) * 16;
    const g = Math.round(data[i + 1] / 16) * 16;
    const b = Math.round(data[i + 2] / 16) * 16;
    const key = `${r},${g},${b}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const candidates = [...counts.entries()]
    .map(([key, count]) => {
      const [r, g, b] = key.split(',').map(Number);
      return { hex: rgbToHex(r, g, b), count, ...rgbToHsl(r, g, b) };
    })
    .filter(
      (c) => c.h >= hueRange[0] && c.h <= hueRange[1] && c.s >= minSat && c.l >= lightnessRange[0] && c.l <= lightnessRange[1]
    )
    .sort((a, b) => b.count - a.count);
  return candidates[0]?.hex ?? null;
}

async function main() {
  const sampled = {};
  for (const [role, region] of Object.entries(REGIONS)) {
    sampled[role] = { hex: await averageRegion(region), source: `${region.file} — ${region.note}` };
  }
  for (const [role, spec] of Object.entries(HISTOGRAM_ROLES)) {
    sampled[role] = { hex: await bestHistogramMatch(spec), source: `${spec.file} — ${spec.note}` };
  }

  // Contrast-driven adjustments (ADR-less, see docs/design-tokens.md):
  // ink must read at >=7:1 on both paper and surface; surface is the harder
  // (lower-luminance) of the two, so solving for it also clears paper.
  const finalInk = darkenForContrast(sampled.ink.hex, sampled.surface.hex, 7.05);
  // accent must read at >=4.5:1 as link text on paper, with a small margin.
  const finalAccent = darkenForContrast(sampled.accent.hex, sampled.paper.hex, 4.6);

  const final = {
    ...Object.fromEntries(Object.entries(sampled).map(([role, { hex }]) => [role, hex])),
    ink: finalInk,
    accent: finalAccent,
  };

  console.log('role        sampled   final     source');
  for (const [role, { hex, source }] of Object.entries(sampled)) {
    console.log(`${role.padEnd(11)} ${hex}   ${final[role]}   ${source}`);
  }

  console.log('\nContrast ratios:');
  console.log(`  ink on paper:      ${contrastRatio(final.ink, final.paper).toFixed(2)}:1`);
  console.log(`  ink on surface:    ${contrastRatio(final.ink, final.surface).toFixed(2)}:1`);
  console.log(`  accent on paper:   ${contrastRatio(final.accent, final.paper).toFixed(2)}:1`);
  console.log(`  accent on surface: ${contrastRatio(final.accent, final.surface).toFixed(2)}:1 (focus ring)`);
}

main();
