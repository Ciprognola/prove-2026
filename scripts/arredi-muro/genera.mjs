// What stands along the white wall of "In vendita" (0.9.3-T3, ADR-025): makes src/assets/muro/arredi.webp, one
// see-through sheet, and writes where each piece is on it into src/data/muro-arredi.json.
//   node scripts/arredi-muro/genera.mjs
// The potted plant is the corridor's and the vase is cut out of the approved hall picture (vaso.png); the cat, the
// robin and the ivy are drawn by us (the .svg files), like the site's geckos.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { strati } from '../../src/lib/muro-arredi.mjs';

const QUI = dirname(fileURLToPath(import.meta.url));
const RADICE = join(QUI, '../..');
const DATI = join(RADICE, 'src/data/muro-arredi.json');
const PX_CM = 4.8;
/** Room around a piece for its shadow, cm. */
const ARIA = 7;
const LATO = 1024;
const OMBRA = { r: 70, g: 42, b: 28 };
/** One layer of a drawing (src/lib/muro-arredi.mjs reads them too), on the whole sheet. */
const soloStrato = (svg, nome) => `${svg.split('</defs>')[0]}</defs>${strati(svg)[nome]}</svg>`;
/** cm: `alto` of the piece alone, `vivo`: it moves, so the page draws it and the sheet has only its shadow; `terra`: it stands on the floor. */
const PEZZI = {
  pianta: { da: async () => sharp(join(RADICE, 'src/assets/corridoio/arredi.webp')).extract({ left: 450, top: 655, width: 222, height: 345 }), alto: 96, terra: true },
  vaso: { da: async () => sharp(join(QUI, 'vaso.png')), alto: 82, terra: true },
  gatto: { da: async () => sharp(join(QUI, 'gatto.svg'), { density: 300 }), alto: 50, vivo: true },
  // It hops: only its shelf's shadow keeps still.
  pettirosso: { da: async () => sharp(Buffer.from(soloStrato(readFileSync(join(QUI, 'pettirosso.svg'), 'utf8'), 'mensola')), { density: 300 }), alto: 35, vivo: true },
  edera: { da: async () => sharp(join(QUI, 'edera.svg'), { density: 300 }), alto: 88 },
};

const tinta = async (alfa, w, h, forza, sfoca) => {
  const a = await sharp(alfa, { raw: { width: w, height: h, channels: 1 } }).blur(sfoca).linear(forza, 0).toColourspace('b-w').raw().toBuffer();
  return sharp({ create: { width: w, height: h, channels: 3, background: OMBRA } }).joinChannel(a, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer();
};

const dati = JSON.parse(readFileSync(DATI, 'utf8'));
const fogli = [];
let [x, y, riga] = [0, 0, 0];
for (const [nome, { da, alto, terra = false, vivo = false }] of Object.entries(PEZZI)) {
  const intero = await (await da()).ensureAlpha().png().toBuffer();
  const pezzo = vivo ? intero : await sharp(intero).trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 1 }).png().toBuffer();
  const { data, info } = await sharp(pezzo).resize({ height: Math.round(alto * PX_CM) }).png().toBuffer({ resolveWithObject: true });
  const aria = Math.round(ARIA * PX_CM);
  const [w, h] = [info.width + 2 * aria, info.height + 2 * aria];
  const steso = (dx, dy) => sharp({ create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: data, left: aria + dx, top: aria + dy }]).png().toBuffer();
  const sagoma = await sharp(await steso(14, 10)).extractChannel(3).raw().toBuffer();
  const livelli = [{ input: await tinta(sagoma, w, h, 0.26, 9) }];
  if (terra) {
    const macchia = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><ellipse cx="${w / 2 + 6}" cy="${h - aria - 5}" rx="${Math.min(info.width * 0.42, 105)}" ry="11" fill="#fff"/></svg>`);
    livelli.push({ input: await tinta(await sharp(macchia).extractChannel(3).raw().toBuffer(), w, h, 0.5, 7) });
  }
  if (!vivo) livelli.push({ input: await steso(0, 0) });
  if (x + w > LATO) [x, y, riga] = [0, y + riga, 0];
  fogli.push({ input: await sharp({ create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(livelli).png().toBuffer(), left: x, top: y });
  dati.pezzi[nome] = { ...dati.pezzi[nome], foglio: [x, y, w, h].map((v) => v / LATO), largo: w / PX_CM, alto: h / PX_CM, aria: aria / PX_CM };
  x += w;
  riga = Math.max(riga, h);
}
if (y + riga > LATO) throw new Error(`the sheet is too small: ${y + riga} px`);
mkdirSync(join(RADICE, 'src/assets/muro'), { recursive: true });
await sharp({ create: { width: LATO, height: LATO, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(fogli).webp({ quality: 86, alphaQuality: 90 }).toFile(join(RADICE, 'src/assets/muro/arredi.webp'));
writeFileSync(DATI, `${JSON.stringify(dati, null, 2)}\n`);
