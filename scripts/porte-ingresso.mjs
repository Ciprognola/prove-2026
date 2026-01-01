#!/usr/bin/env node
// Paints the real rooms behind the three doors of the hall (0.9.3-T2, ADR-024).
//
// Reads the approved hall pictures, the rooms as they are seen from the hall (src/assets/ingresso/,
// taken by scripts/porte-cattura.cjs) and the openings in src/data/ingresso-porte.json, and writes the
// hall as the site shows it into src/generated/ (git-ignored). Runs before every `astro build` (package.json).
//
//   node scripts/porte-ingresso.mjs            both hall pictures
//   node scripts/porte-ingresso.mjs --forza    also when nothing has changed
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { dentro, ORIENTAZIONI, PORTE, riquadro, validatePorte } from '../src/lib/porte.mjs';

const RADICE = join(import.meta.dirname, '..');
const USCITA = join(RADICE, 'src/generated');
const HALL = { orizzontale: 'A-0.1-01-ingresso.png', verticale: 'A-0.1-01-ingresso-verticale.png' };
const sala = (orientamento) => join(RADICE, 'assets/approved', HALL[orientamento]);
export const presa = (id, orientamento) => join(RADICE, 'src/assets/ingresso', `porta-${id}-${orientamento}.webp`);
/** The edge of an opening fades over this many px of the hall picture, like a painted edge. */
const BORDO_PX = 2;

const leggi = async (img) => {
  const { data, info } = await img.removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
};

/** The hall picture with the three rooms behind its doors, as raw RGB. */
export async function dipingi(config, orientamento) {
  const hall = await leggi(sharp(sala(orientamento)));
  for (const id of PORTE) {
    const vano = config[id][orientamento].vano;
    // The rooms are taken at half the hall's size: the same box, twice as large.
    const meta = riquadro(vano, hall.w / 2, hall.h / 2);
    const [left, top] = [meta.left * 2, meta.top * 2];
    const stanza = await leggi(sharp(presa(id, orientamento)).resize({ width: meta.width * 2, height: meta.height * 2, fit: 'fill' }));
    const punti = vano.map(([x, y]) => [x * hall.w, y * hall.h]);
    for (let y = 0; y < stanza.h; y++) {
      for (let x = 0; x < stanza.w; x++) {
        const d = dentro(punti, left + x + 0.5, top + y + 0.5);
        if (d <= 0) continue;
        // The picture's lower edge has no wall beyond it: no fade there.
        const a = top + y >= hall.h - BORDO_PX ? 1 : Math.min(1, d / BORDO_PX);
        const i = ((top + y) * hall.w + left + x) * 3;
        const j = (y * stanza.w + x) * 3;
        for (let n = 0; n < 3; n++) hall.data[i + n] = Math.round(hall.data[i + n] * (1 - a) + stanza.data[j + n] * a);
      }
    }
  }
  return hall;
}

async function main() {
  const testo = readFileSync(join(RADICE, 'src/data/ingresso-porte.json'), 'utf8');
  const config = JSON.parse(testo);
  const errori = validatePorte(config);
  if (errori.length > 0) throw new Error(`src/data/ingresso-porte.json is invalid: ${errori.join('; ')}`);
  mkdirSync(USCITA, { recursive: true });
  await Promise.all(
    ORIENTAZIONI.map(async (orientamento) => {
      const nome = `ingresso-${orientamento}`;
      const file = join(USCITA, `${nome}.png`);
      const firma = createHash('sha256').update(JSON.stringify(PORTE.map((id) => config[id][orientamento].vano)));
      const usati = [join(RADICE, 'scripts/porte-ingresso.mjs'), join(RADICE, 'src/lib/porte.mjs'), sala(orientamento), ...PORTE.map((id) => presa(id, orientamento))];
      for (const f of usati) firma.update(readFileSync(f));
      const segno = firma.digest('hex');
      const segnoFile = join(USCITA, `${nome}.txt`);
      if (!process.argv.includes('--forza') && existsSync(file) && existsSync(segnoFile) && readFileSync(segnoFile, 'utf8') === segno) {
        console.log(`${nome}: unchanged`);
        return;
      }
      const { data, w, h } = await dipingi(config, orientamento);
      await sharp(data, { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 6, adaptiveFiltering: true }).toFile(file);
      writeFileSync(segnoFile, segno);
      console.log(`${nome}: painted, ${w}x${h}`);
    }),
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
