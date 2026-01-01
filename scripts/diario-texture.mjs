#!/usr/bin/env node
// Draws the materials of Marina's diary (0.9-T17): the table, the leather, the
// paper and the marbled endpaper, as placeholders until the image review (D237).
// Always the same picture for the same numbers. Usage: node scripts/diario-texture.mjs
import path from 'node:path';
import sharp from 'sharp';

const CARTELLA = path.resolve(process.argv[2] ?? 'assets/placeholders');

/** Smooth value noise, 0 to 1, from a seeded lattice. */
function rumore(seme) {
  const N = 256;
  const tab = new Float32Array(N * N);
  let s = seme >>> 0;
  for (let i = 0; i < tab.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    tab[i] = s / 2 ** 32;
  }
  const liscio = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = liscio(x - xi);
    const fy = liscio(y - yi);
    const a = tab[(yi & 255) * N + (xi & 255)];
    const b = tab[(yi & 255) * N + ((xi + 1) & 255)];
    const c = tab[((yi + 1) & 255) * N + (xi & 255)];
    const d = tab[((yi + 1) & 255) * N + ((xi + 1) & 255)];
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
  };
}
const ottave = (n, x, y, quante = 4) => {
  let v = 0;
  let a = 0.5;
  let somma = 0;
  for (let i = 0; i < quante; i++) {
    v += a * n(x + i * 17.3, y + i * 9.1);
    somma += a;
    a /= 2;
    x *= 2;
    y *= 2;
  }
  return v / somma;
};
const tra = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mischia = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const scala = (c, k) => c.map((v) => v * k);

async function dipingi(nome, w, h, colore, qualita) {
  const buf = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = colore(x, y, w, h);
      const i = (y * w + x) * 3;
      for (let k = 0; k < 3; k++) buf[i + k] = Math.min(255, Math.max(0, c[k]));
    }
  }
  const file = path.join(CARTELLA, nome);
  const { size } = await sharp(buf, { raw: { width: w, height: h, channels: 3 } }).webp({ quality: qualita }).toFile(file);
  console.log(`${nome} ${w}×${h} ${Math.round(size / 1024)} KB`);
}

// The studio's table from above: long boards, brush-like grain, the window's light across them.
const n1 = rumore(11);
const n2 = rumore(47);
const LUCE = [1, 0.86, 0.62];
function tavolo(x, y, w, h) {
  const asse = h / 5.2;
  const quale = Math.floor((y + 34) / asse);
  const dentro = ((y + 34) % asse) / asse;
  const tono = n2(quale * 7.7, 3.3);
  const onda = (ottave(n1, x / 420 + quale * 9, y / 120, 3) - 0.5) * 34;
  const vena = ottave(n1, x / 260 + quale * 31, (y + onda) / 7.5, 4);
  const pennellata = ottave(n2, x / 95, (y + onda) / 20 + quale * 5, 3);
  let c = mischia([92, 50, 36], [168, 108, 76], 0.12 + tono * 0.34 + (vena - 0.5) * 0.75 + (pennellata - 0.5) * 0.55);
  // The joint between two boards, with its lit edge.
  const orlo = Math.min(dentro, 1 - dentro) * asse;
  c = scala(c, 0.35 + 0.65 * tra(0.5, 4.5, orlo));
  if (dentro * asse > 4 && dentro * asse < 8) c = scala(c, 1.13);
  // Panes of light, leaning, with soft sides.
  const u = (x + y * 0.55) / w;
  const v = y / h;
  const vetro = (a, b) => tra(a - 0.02, a + 0.02, u) * (1 - tra(b - 0.02, b + 0.02, u));
  const righe = tra(-0.1, 0, v) * (1 - 0.8 * (tra(0.45, 0.475, v) * (1 - tra(0.505, 0.53, v)))) * (1 - tra(0.86, 1, v));
  const sole = (vetro(0.13, 0.42) + vetro(0.47, 0.78)) * righe * (0.75 + 0.4 * ottave(n2, x / 300, y / 300, 2));
  c = c.map((k, i) => k * (0.8 + 0.5 * sole * LUCE[i]));
  const bordo = Math.hypot((x / w - 0.47) * 1.15, (y / h - 0.45) * 1.05);
  return scala(c, 1.06 - 0.75 * tra(0.32, 0.85, bordo));
}

// Old leather, worn lighter at the edges.
const n3 = rumore(5);
function cuoio(x, y, w, h) {
  const grana = ottave(n3, x / 3.2, y / 3.2, 2);
  const crepe = Math.abs(ottave(n3, x / 26, y / 26, 4) - 0.5) * 2;
  const macchie = ottave(n3, x / 150 + 40, y / 150, 3);
  const lato = Math.min(x, y, w - x, h - y);
  const usura = (1 - tra(0, 26, lato + (macchie - 0.5) * 30)) * 0.5;
  const c = mischia([78, 24, 22], [136, 50, 42], 0.1 + macchie * 0.62 + (grana - 0.5) * 0.42);
  return mischia(scala(c, 0.82 + 0.18 * tra(0, 0.16, crepe)), [176, 104, 74], usura);
}

// Paper that has been leafed through: foxing, fibres, darker near its edges.
const n4 = rumore(23);
function carta(x, y, w, h) {
  const nuvola = ottave(n4, x / 170, y / 170, 4);
  const fibra = ottave(n4, x / 2.4, y / 5, 2);
  const lato = Math.min(x, y, w - x, h - y) + (ottave(n4, x / 40, y / 40, 3) - 0.5) * 46;
  let c = mischia([240, 224, 192], [252, 243, 222], nuvola * 1.3 - 0.15);
  c = mischia(c, [206, 172, 122], (1 - tra(-8, 74, lato)) * 0.62);
  const punto = tra(0.79, 0.86, ottave(n4, x / 15 + 90, y / 15, 2));
  return scala(mischia(c, [196, 156, 108], punto * 0.3), 0.985 + (fibra - 0.5) * 0.05);
}

// Marbled endpaper: inks drawn out with a comb.
const n5 = rumore(71);
const INCHIOSTRI = [[44, 84, 88], [228, 206, 164], [140, 52, 44], [202, 150, 74], [36, 58, 66], [236, 220, 186]];
function marmo(x, y) {
  x *= 1.5;
  y *= 1.5;
  const a = ottave(n5, x / 150, y / 150, 3) * 5;
  const pettine = Math.sin(x / 21 + a * 0.7) * 15;
  const f = ottave(n5, x / 210 + a * 0.35, (y + pettine) / 58 + a * 0.5, 3) * 13;
  const i = Math.floor(f);
  const c = mischia(INCHIOSTRI[i % 6], INCHIOSTRI[(i + 1) % 6], tra(0.82, 1, f - i));
  return scala(mischia(c, [140, 108, 76], 0.64), 0.94 + 0.1 * ottave(n5, x / 4, y / 4, 2));
}

await Promise.all([
  dipingi('diario-tavolo.webp', 1600, 1100, tavolo, 62),
  dipingi('diario-cuoio.webp', 640, 800, cuoio, 60),
  dipingi('diario-carta.webp', 640, 800, carta, 62),
  dipingi('diario-marmo.webp', 640, 800, marmo, 58),
]);
