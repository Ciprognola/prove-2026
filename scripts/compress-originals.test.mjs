import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { compressOriginals } from './compress-originals.mjs';
import { HALLWAY_MAX_BYTES } from './process-uploads.mjs';

async function noisy(width, height) {
  const raw = Buffer.alloc(width * height * 3);
  let x = 12345;
  for (let i = 0; i < raw.length; i += 1) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    raw[i] = x >> 16;
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).blur(2);
}

function index(immagine, inVendita) {
  return `---\nnumero: 1\ntitolo: "X"\nslug: "x"\nforma: rettangolare\nimmagine: "./${immagine}"\nalt: "x"\nfoto_provvisoria: false\nin_vendita: ${inVendita}\nstato: disponibile\npubblicato_il: 2026-10-14\npubblicato: true\n---\n`;
}

test('compressOriginals shrinks every big original (sale included), converts non-JPEGs, leaves alta-qualita, and is idempotent', async () => {
  const root = mkdtempSync(join(tmpdir(), 'compress-'));
  for (const f of ['01-grande', '02-png', '03-vendita', '04-piccolo']) mkdirSync(join(root, f));
  await (await noisy(3000, 2000)).jpeg({ quality: 97 }).toFile(join(root, '01-grande', 'originale.jpg'));
  writeFileSync(join(root, '01-grande', 'index.md'), index('originale.jpg', false));
  await sharp({ create: { width: 300, height: 200, channels: 3, background: '#a08060' } }).png().toFile(join(root, '02-png', 'originale.png'));
  writeFileSync(join(root, '02-png', 'index.md'), index('originale.png', false));
  await (await noisy(3000, 2000)).jpeg({ quality: 97 }).toFile(join(root, '03-vendita', 'originale.jpg'));
  writeFileSync(join(root, '03-vendita', 'index.md'), index('originale.jpg', true));
  await (await noisy(3000, 2000)).jpeg({ quality: 97 }).toFile(join(root, '03-vendita', 'alta-qualita.jpg'));
  await sharp({ create: { width: 300, height: 200, channels: 3, background: '#a08060' } }).jpeg().toFile(join(root, '04-piccolo', 'originale.jpg'));
  writeFileSync(join(root, '04-piccolo', 'index.md'), index('originale.jpg', false));

  const hqBefore = statSync(join(root, '03-vendita', 'alta-qualita.jpg')).size;
  const smallBefore = readFileSync(join(root, '04-piccolo', 'originale.jpg'));
  const rows = await compressOriginals(root);

  assert.deepEqual(rows.map((r) => r.folder), ['01-grande', '02-png', '03-vendita']);
  assert.ok(rows[0].before > HALLWAY_MAX_BYTES && rows[0].after <= HALLWAY_MAX_BYTES);
  assert.ok(existsSync(join(root, '02-png', 'originale.jpg')));
  assert.ok(!existsSync(join(root, '02-png', 'originale.png')));
  assert.match(readFileSync(join(root, '02-png', 'index.md'), 'utf8'), /immagine: "\.\/originale\.jpg"/);
  assert.ok(statSync(join(root, '03-vendita', 'originale.jpg')).size <= HALLWAY_MAX_BYTES);
  assert.equal(statSync(join(root, '03-vendita', 'alta-qualita.jpg')).size, hqBefore);
  assert.deepEqual(readFileSync(join(root, '04-piccolo', 'originale.jpg')), smallBefore);

  assert.deepEqual(await compressOriginals(root), []);
});
