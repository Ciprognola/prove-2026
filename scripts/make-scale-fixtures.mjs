#!/usr/bin/env node
// Synthetic painting uploads for the scale check (0.5.6-T4, D79). Never run in
// CI and never committed to uploads/inbox/: it writes `--n` phone-sized photos
// (4000 × 3000 or 3000 × 4000, about 3-4 MB each, noise added so they do not
// compress to nothing) into `--out`, named in the D73 format, with a details
// file for some. Deterministic: the same arguments give the same bytes.
//
//   node scripts/make-scale-fixtures.mjs --out ../fixtures --n 120
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const TECNICHE = [
  'Olio su tela',
  'Acrilico su tela',
  'Acquerello su carta',
  'Tempera su tavola',
  'Olio ed acrilico su tela',
  'Carboncino su carta',
];
// Same proportions as the 4:3 photo; the long side picks Piccolo (≤ 40), Medio (≤ 70) or Grande (> 70).
const MISURE = [
  [[40, 30], [32, 24]],
  [[64, 48], [52, 39]],
  [[100, 75], [80, 60]],
];
const SOGGETTI = ['Mare', 'Collina', 'Sera', 'Bosco', 'Lago', 'Strada', 'Finestra', 'Giardino', 'Neve', 'Porto', 'Campo', 'Ponte'];
const ETICHETTE = [['mare', 'paesaggio'], ['sera', 'luce'], ['bosco', 'verde', 'silenzio'], ['città', 'notte'], ['fiori']];

/** Small seeded PRNG (mulberry32), so a run is reproducible. */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A smooth colour field with a few soft blobs, plus per-pixel noise. */
function pixels(width, height, rand, noise) {
  const buf = Buffer.allocUnsafe(width * height * 3);
  const corners = Array.from({ length: 4 }, () => [rand() * 255, rand() * 255, rand() * 255]);
  const blobs = Array.from({ length: 5 }, () => ({
    x: rand() * width,
    y: rand() * height,
    r: (0.1 + rand() * 0.25) * width,
    c: [rand() * 255, rand() * 255, rand() * 255],
  }));
  let state = Math.floor(rand() * 0xffffffff) | 1;
  let o = 0;
  for (let y = 0; y < height; y += 1) {
    const fy = y / height;
    for (let x = 0; x < width; x += 1) {
      const fx = x / width;
      for (let k = 0; k < 3; k += 1) {
        let v = (corners[0][k] * (1 - fx) + corners[1][k] * fx) * (1 - fy) + (corners[2][k] * (1 - fx) + corners[3][k] * fx) * fy;
        for (const b of blobs) {
          const d = Math.hypot(x - b.x, y - b.y) / b.r;
          if (d < 1) v += (b.c[k] - v) * (1 - d) * (1 - d);
        }
        // xorshift32 noise
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        v += ((state >>> 0) / 4294967296 - 0.5) * noise;
        buf[o] = v < 0 ? 0 : v > 255 ? 255 : v;
        o += 1;
      }
    }
  }
  return buf;
}

export async function makeFixtures({ out, n = 120, seed = 1, noise = 34, quality = 90 }) {
  mkdirSync(out, { recursive: true });
  const rand = prng(seed);
  const made = [];
  for (let i = 0; i < n; i += 1) {
    const portrait = i % 3 === 0;
    const [w, h] = portrait ? [3000, 4000] : [4000, 3000];
    const taglia = i % 3; // Piccolo, Medio, Grande in turn
    const tondo = i % 17 === 5;
    const [long, short] = MISURE[taglia][i % 2];
    const misure = tondo ? `tondo${[30, 50, 80][taglia]}` : portrait ? `${short}x${long}` : `${long}x${short}`;
    const inVendita = i % 10 === 2 || i % 10 === 5 || i % 10 === 8; // 30 %
    const prezzo = 100 + ((i * 37) % 40) * 10;
    const titolo = `Scala ${String(i + 1).padStart(3, '0')} ${SOGGETTI[i % SOGGETTI.length]}`;
    const base = [titolo.replace(/ /g, '_'), TECNICHE[i % TECNICHE.length].replace(/ /g, '_'), misure, ...(inVendita ? ['In_vendita', `${prezzo}EUR`] : [])].join('-');
    const raw = pixels(w, h, rand, noise);
    const jpg = await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality }).toBuffer();
    writeFileSync(join(out, `${base}.jpg`), jpg);
    if (i % 4 === 0) {
      const tags = ETICHETTE[(i / 4) % ETICHETTE.length].join(', ');
      writeFileSync(join(out, `${base}.txt`), `anno: ${2015 + (i % 11)}\netichette: ${tags}\n`);
    }
    made.push({ base, bytes: jpg.length });
  }
  return made;
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = arg('out');
  if (!out) {
    console.error('Usage: node scripts/make-scale-fixtures.mjs --out <dir> [--n 120] [--seed 1] [--noise 34] [--quality 90]');
    process.exit(2);
  }
  const made = await makeFixtures({ out, n: Number(arg('n', '120')), seed: Number(arg('seed', '1')), noise: Number(arg('noise', '34')), quality: Number(arg('quality', '90')) });
  const total = made.reduce((sum, m) => sum + m.bytes, 0);
  console.log(`${made.length} photos, ${(total / 1024 / 1024).toFixed(1)} MiB, ${(total / made.length / 1024 / 1024).toFixed(2)} MiB each`);
}
