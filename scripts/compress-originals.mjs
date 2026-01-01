#!/usr/bin/env node
// One-off (0.4-T2, D81; every painting since 0.4-T3, D85): applies the original's
// rule (under 1 MiB, always a JPEG) to every painting in content/quadri/, for sale
// or not. `alta-qualita.*` is never touched. Idempotent: a second run finds nothing to do.
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { encodeUnder, HALLWAY_MAX_BYTES } from './process-uploads.mjs';

/** Returns one row per painting that was rewritten. */
export async function compressOriginals(contentDir = 'content/quadri', maxBytes = HALLWAY_MAX_BYTES) {
  const rows = [];
  if (!existsSync(contentDir)) return rows;
  const folders = readdirSync(contentDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  for (const folder of folders) {
    const dir = join(contentDir, folder);
    const indexPath = join(dir, 'index.md');
    if (!existsSync(indexPath)) continue;
    const text = readFileSync(indexPath, 'utf8');
    const file = readdirSync(dir).find((f) => /^originale\./.test(f));
    if (!file) continue;
    const path = join(dir, file);
    const before = statSync(path).size;
    const ext = extname(file).toLowerCase();
    const isJpeg = ext === '.jpg' || ext === '.jpeg';
    if (before <= maxBytes && isJpeg) continue;

    const result = await encodeUnder(path, maxBytes);
    writeFileSync(join(dir, 'originale.jpg'), result.buffer);
    if (file !== 'originale.jpg') {
      rmSync(path);
      writeFileSync(indexPath, text.replace(/^immagine:.*$/m, 'immagine: "./originale.jpg"'));
    }
    rows.push({
      folder,
      before,
      after: result.buffer.length,
      from: file,
      pixels: { width: result.width, height: result.height },
      quality: result.quality,
      overLimit: result.overLimit,
    });
  }
  return rows;
}

async function main() {
  const rows = await compressOriginals(process.argv[2] ?? 'content/quadri');
  if (!rows.length) console.log('Nothing to compress.');
  for (const r of rows) {
    const kb = (n) => `${Math.round(n / 1024)} KB`;
    console.log(
      `${r.folder}: ${r.from} ${kb(r.before)} → originale.jpg ${kb(r.after)} (${r.pixels.width}×${r.pixels.height}, q${r.quality})${r.overLimit ? ' — oltre 1 MB anche a 2048 px' : ''}`,
    );
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
