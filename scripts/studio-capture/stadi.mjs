// Contact sheet of the painting engine (0.5-T3c): a photo painted in the four
// techniques, stages 1-5, in one picture. It calls `paintAll` from
// src/lib/dipinto-tecniche.mjs directly (the engine is browser-free), so it
// needs no build, no server and no browser. Decoding and encoding use `sharp`,
// already a dev dependency.
//
//   node scripts/studio-capture/stadi.mjs <photo> [<photo> ...] [options]
//
//   --out <dir>       where the sheets go (default docs/screenshots/0.5-T3c)
//   --prima <file>    an older copy of the engine: each row then shows that
//                     engine's stages, a gap, and the current engine's stages
//                     (the "before / after" sheet). The old file imports
//                     './strokes.mjs', so keep it next to a copy of that.
//   --stadi <a-b>     the stages to show, 1..9 (default 1-5)
//   --lato <px>       the long side a photo is painted at (default 1024, the
//                     site's own)
//   --cella <px>      the long side of a cell in the sheet (default 300)
//
// A photo is cropped to the 4:3 of a "Piccola orizzontale" canvas, as the
// journey crops it. Rows: acquerello, tempera, acrilico, olio. Columns: the
// stages. One JPEG per photo: <name>-stadi.jpg (<name>-prima-dopo.jpg with
// --prima); <name> is the file's, or its folder's for an "originale.jpg".

import { mkdir } from 'node:fs/promises';
import { basename, dirname, extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const args = process.argv.slice(2);
const photos = [];
const options = { out: 'docs/screenshots/0.5-T3c', prima: null, stadi: '1-5', lato: 1024, cella: 300 };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--out') options.out = args[++i];
  else if (a === '--prima') options.prima = args[++i];
  else if (a === '--stadi') options.stadi = args[++i];
  else if (a === '--lato') options.lato = Number(args[++i]);
  else if (a === '--cella') options.cella = Number(args[++i]);
  else if (a.startsWith('--')) throw new Error(`Unknown option ${a}`);
  else photos.push(a);
}
if (photos.length === 0) {
  console.error('Usage: node scripts/studio-capture/stadi.mjs <photo> [<photo> ...] [--out dir] [--prima old-engine.mjs] [--stadi 1-5] [--lato 1024] [--cella 300]');
  process.exit(1);
}
const [first, last] = options.stadi.split('-').map(Number);
const TECNICHE = ['acquerello', 'tempera', 'acrilico', 'olio'];
const GAP = 24;
const ASPECT = 4 / 3;

const engine = await import(pathToFileURL(resolve('src/lib/dipinto-tecniche.mjs')).href);
const older = options.prima ? await import(pathToFileURL(resolve(options.prima)).href) : null;

/** The photo cropped to 4:3 around its centre and scaled to `lato` px on its long side. */
async function prepare(file) {
  const { width, height } = await sharp(file).rotate().metadata();
  const w = Math.min(width, Math.round(height * ASPECT));
  const h = Math.min(height, Math.round(width / ASPECT));
  const crop = { left: Math.round((width - w) / 2), top: Math.round((height - h) / 2), width: w, height: h };
  const size = engine.workingSize(w, h, options.lato);
  const { data, info } = await sharp(file).rotate().extract(crop).resize(size.width, size.height).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8ClampedArray(data) };
}

async function cell(picture) {
  const side = options.cella;
  const k = Math.min(1, side / Math.max(picture.width, picture.height));
  const w = Math.round(picture.width * k);
  const h = Math.round(picture.height * k);
  const buffer = await sharp(Buffer.from(picture.data.buffer), { raw: { width: picture.width, height: picture.height, channels: 4 } })
    .resize(w, h)
    .removeAlpha()
    .raw()
    .toBuffer();
  return { buffer, width: w, height: h };
}

for (const file of photos) {
  // content/quadri/<slug>/originale.jpg is named after its folder.
  const stem = basename(file, extname(file));
  const name = stem === 'originale' ? basename(dirname(resolve(file))) : stem;
  const src = await prepare(file);
  const engines = older ? [older, engine] : [engine];
  const rows = [];
  for (const id of TECNICHE) {
    const blocks = [];
    for (const e of engines) {
      const t0 = performance.now();
      const stages = e.paintAll(src, id, name);
      console.log(`${name} ${id}${older ? (e === older ? ' (prima)' : ' (dopo)') : ''}: ${Math.round(performance.now() - t0)} ms`);
      blocks.push(await Promise.all(stages.slice(first - 1, last).map(cell)));
    }
    rows.push(blocks);
  }
  const cw = rows[0][0][0].width;
  const ch = rows[0][0][0].height;
  const columns = last - first + 1;
  const blockW = columns * cw;
  const sheetW = engines.length * blockW + (engines.length - 1) * GAP;
  const sheetH = TECNICHE.length * ch;
  const composites = [];
  rows.forEach((blocks, r) => {
    blocks.forEach((cells, b) => {
      cells.forEach((c, i) => {
        composites.push({ input: c.buffer, raw: { width: c.width, height: c.height, channels: 3 }, left: b * (blockW + GAP) + i * cw, top: r * ch });
      });
    });
  });
  await mkdir(options.out, { recursive: true });
  const target = resolve(options.out, `${name}-${older ? 'prima-dopo' : 'stadi'}.jpg`);
  await sharp({ create: { width: sheetW, height: sheetH, channels: 3, background: '#ffffff' } }).composite(composites).jpeg({ quality: 86 }).toFile(target);
  console.log(`→ ${target}`);
}
