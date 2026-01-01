#!/usr/bin/env node
// Generates the 8 placeholder paintings of 0.3 (D49) as upload-Action input:
// images + details files in uploads/inbox/ (or the folder given with --out).
// Abstract painted-looking compositions in the house palette, no text.
// Deterministic: running it twice produces the same files.
//
// Usage: node scripts/make-placeholder-uploads.mjs [--out uploads/inbox]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const LONG_SIDE = 1600;
const PALETTE = {
  crema: '#f1e6cf',
  cotto: '#b8553a',
  marrone: '#4a3224',
  oliva: '#6f7a3e',
  cielo: '#86b3d1',
  rosso: '#c4302b',
  ocra: '#d9a441',
};

/** Seeded PRNG (mulberry32) so the set is reproducible. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const SET = [
  {
    file: '01-segnaposto-collina.jpg', w: 70, h: 50, forma: 'rettangolare', gps: true,
    colors: ['cielo', 'crema', 'oliva', 'cotto', 'ocra'], horizon: 0.45,
    titolo: 'Segnaposto · Collina al mattino', anno: 2021, tecnica: 'Acrilico su tela',
    alt: 'Dipinto astratto segnaposto: colline verdi sotto un cielo azzurro, con macchie color terracotta',
    storia: 'Questo è un testo segnaposto: la vera storia di questo quadro arriverà più avanti. Serve solo a provare come si legge la scheda.',
  },
  {
    file: '02-segnaposto-ulivi.jpg', w: 40, h: 60, forma: 'rettangolare',
    colors: ['oliva', 'crema', 'marrone', 'cielo', 'ocra'], horizon: 0.55,
    titolo: 'Segnaposto · Ulivi nel vento', anno: 2020, tecnica: 'Olio su tela',
    alt: 'Dipinto astratto segnaposto: pennellate verdi e marroni verticali su fondo chiaro',
    storia: 'Testo segnaposto, scritto solo per la prova. Qui andrà il racconto vero del quadro, con le parole di Marina.',
  },
  {
    file: '03-segnaposto-mare.png', w: 100, h: 70, forma: 'rettangolare', noGrain: true,
    colors: ['cielo', 'crema', 'marrone', 'oliva', 'rosso'], horizon: 0.4,
    titolo: 'Segnaposto · Mare di settembre', anno: 2022, tecnica: 'Acrilico su tela',
    alt: 'Dipinto astratto segnaposto: onde azzurre e creme sotto un cielo chiaro, con un piccolo tocco rosso',
    storia: 'Questo testo è un segnaposto. Più avanti qui ci sarà la storia vera del quadro; per ora serve a vedere come sta il testo sulla pagina.',
  },
  {
    file: '04-segnaposto-fiori.jpg', w: 40, h: 40, forma: 'tondo',
    colors: ['rosso', 'ocra', 'oliva', 'crema', 'cotto'], horizon: 0.6,
    titolo: 'Segnaposto · Fiori rossi', anno: 2019, tecnica: 'Acrilico su tavola rotonda',
    alt: 'Dipinto astratto segnaposto di forma tonda: macchie rosse e gialle su fondo verde',
    storia: 'Testo segnaposto per il quadro tondo. La storia vera verrà scritta più avanti; questa serve solo alla prova.',
  },
  {
    file: '05-segnaposto-cortile.jpg', w: 30, h: 30, forma: 'rettangolare', annoRaw: 'duemila',
    colors: ['cotto', 'crema', 'marrone', 'oliva', 'cielo'], horizon: 0.5,
    titolo: 'Segnaposto · Il cortile', tecnica: 'Olio su tela',
    alt: 'Dipinto astratto segnaposto: blocchi color terracotta e crema con una striscia verde',
    storia: 'Testo segnaposto. Questo quadro ha un anno scritto male di proposito, per provare gli avvisi. La storia vera arriverà più avanti.',
  },
  {
    file: '06-segnaposto-barca.webp', w: 50, h: 100, forma: 'rettangolare',
    colors: ['cielo', 'marrone', 'crema', 'rosso', 'oliva'], horizon: 0.65,
    titolo: 'Segnaposto · Barca sul lago', anno: 2023, tecnica: 'Acrilico su tela',
    alt: 'Dipinto astratto segnaposto in formato alto: acqua azzurra in basso e una forma scura e rossa al centro',
    storia: 'Questo è solo testo segnaposto, scritto per provare il formato alto. La storia vera di questo quadro verrà aggiunta più avanti.',
  },
  {
    file: '07-segnaposto-cielo.jpg', w: 120, h: 80, forma: 'rettangolare',
    colors: ['cielo', 'crema', 'ocra', 'cotto', 'oliva'], horizon: 0.7,
    titolo: 'Segnaposto · Cielo di sera', anno: 2018, tecnica: 'Olio su tela',
    alt: 'Dipinto astratto segnaposto in formato largo: un grande cielo azzurro e dorato sopra una striscia di campi',
    storia: 'Testo segnaposto per il quadro più grande. Qui andrà il racconto vero, scritto da Marina; per ora è solo una prova.',
  },
  {
    file: '08-segnaposto-ritratto.jpg', w: 30, h: 40, forma: 'rettangolare', noDetails: true,
    colors: ['marrone', 'crema', 'cotto', 'ocra', 'cielo'], horizon: 0.5,
  },
];

function imageSize(w, h) {
  const k = LONG_SIDE / Math.max(w, h);
  return { width: Math.round(w * k), height: Math.round(h * k) };
}

function composition(spec, seed) {
  const { width, height } = imageSize(spec.w, spec.h);
  const rand = rng(seed);
  const [c0, c1, c2, c3, c4] = spec.colors.map((n) => PALETTE[n]);
  const horizonY = Math.round(height * spec.horizon);
  const parts = [
    '<defs>',
    '<filter id="b" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="3"/></filter>',
    '<filter id="bb" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="22"/></filter>',
    `<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c0}"/><stop offset="1" stop-color="${c1}"/></linearGradient>`,
    `<linearGradient id="gnd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c2}"/><stop offset="1" stop-color="${c3}"/></linearGradient>`,
    '</defs>',
    `<rect width="${width}" height="${horizonY}" fill="url(#sky)"/>`,
    `<rect y="${horizonY}" width="${width}" height="${height - horizonY}" fill="url(#gnd)"/>`,
  ];
  const colors = [c0, c1, c2, c3, c4];
  // Large soft washes, then confident brushstrokes on top.
  for (let i = 0; i < 9; i += 1) {
    const cx = rand() * width;
    const cy = rand() * height;
    parts.push(
      `<ellipse cx="${cx.toFixed(0)}" cy="${cy.toFixed(0)}" rx="${(width * (0.12 + rand() * 0.2)).toFixed(0)}" ry="${(height * (0.06 + rand() * 0.12)).toFixed(0)}" fill="${colors[Math.floor(rand() * 5)]}" opacity="${(0.25 + rand() * 0.3).toFixed(2)}" filter="url(#bb)"/>`,
    );
  }
  const strokes = 140;
  const side = Math.min(width, height);
  for (let i = 0; i < strokes; i += 1) {
    const cx = rand() * width;
    const cy = rand() * height;
    const len = side * (0.08 + rand() * 0.22);
    const thick = side * (0.012 + rand() * 0.03);
    const angle = (rand() - 0.5) * 70 + (rand() < 0.5 ? 0 : 90);
    const fill = colors[Math.floor(rand() * 5)];
    const accent = rand() < 0.04 ? PALETTE.rosso : fill;
    parts.push(
      `<rect x="${(cx - len / 2).toFixed(0)}" y="${(cy - thick / 2).toFixed(0)}" width="${len.toFixed(0)}" height="${thick.toFixed(0)}" rx="${(thick / 2).toFixed(0)}" fill="${accent}" opacity="${(0.35 + rand() * 0.5).toFixed(2)}" transform="rotate(${angle.toFixed(0)} ${cx.toFixed(0)} ${cy.toFixed(0)})" filter="url(#b)"/>`,
    );
  }
  return {
    width,
    height,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${parts.join('')}</svg>`,
  };
}

async function render(spec, seed) {
  const { width, height, svg } = composition(spec, seed);
  let img = sharp(Buffer.from(svg)).flatten({ background: PALETTE.crema });
  if (!spec.noGrain) {
    // Light canvas grain, so the JPEG/WebP look painted rather than vector.
    const noise = await sharp({
      create: { width, height, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 14 } },
    })
      .png()
      .toBuffer();
    img = sharp(await img.png().toBuffer()).composite([{ input: noise, blend: 'soft-light' }]);
  }
  if (spec.file.endsWith('.png')) return img.png().toBuffer();
  if (spec.file.endsWith('.webp')) return img.webp({ quality: 82 }).toBuffer();
  let jpeg = img.jpeg({ quality: 84 });
  if (spec.gps) {
    jpeg = jpeg.withExif({
      IFD0: { Make: 'Segnaposto', Model: 'Prova EXIF' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '41/1 54/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '12/1 29/1 0/1' },
    });
  }
  return jpeg.toBuffer();
}

export function detailsText(spec) {
  const lines = [`titolo: ${spec.titolo}`];
  lines.push(`anno: ${spec.annoRaw ?? spec.anno}`);
  lines.push(
    `tecnica: ${spec.tecnica}`,
    `dimensioni: ${spec.w} x ${spec.h}`,
    `forma: ${spec.forma}`,
    `alt: ${spec.alt}`,
    'provvisoria: sì',
    '---',
    spec.storia,
  );
  return `${lines.join('\n')}\n`;
}

async function main() {
  const i = process.argv.indexOf('--out');
  const out = i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : 'uploads/inbox';
  mkdirSync(out, { recursive: true });
  for (const [n, spec] of SET.entries()) {
    writeFileSync(join(out, spec.file), await render(spec, 1000 + n * 17));
    if (!spec.noDetails) writeFileSync(join(out, spec.file.replace(/\.[^.]+$/, '.txt')), detailsText(spec));
    console.log(`wrote ${spec.file}${spec.noDetails ? '' : ' + details'}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
