import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertAstroUrls, pruneMasters } from './prune-masters.mjs';

const quiet = { info() {}, warn() {} };

function fixture(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prune-masters-'));
  const approvedDir = path.join(root, 'approved');
  const distDir = path.join(root, 'dist');
  fs.mkdirSync(approvedDir);
  fs.writeFileSync(path.join(approvedDir, 'A-0.1-01-ingresso.png'), 'x');
  fs.writeFileSync(path.join(approvedDir, 'A-0.1-01-ingresso-verticale.png'), 'x');
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(distDir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return { approvedDir, distDir };
}

test('removes an unreferenced master original and counts the bytes', () => {
  const { approvedDir, distDir } = fixture({
    '_astro/A-0.1-01-ingresso.AAA111.png': '12345',
    '_astro/A-0.1-01-ingresso-verticale.BBB222.png': '123',
    'ingresso.html': '<img src="/_astro/A-0.1-01-ingresso.AAA111.webp">',
    '_astro/A-0.1-01-ingresso.AAA111.webp': 'w',
  });
  const result = pruneMasters({ distDir, approvedDir, log: quiet });
  assert.equal(result.removed.length, 2);
  assert.equal(result.saved, 8);
  assert.equal(fs.existsSync(path.join(distDir, '_astro/A-0.1-01-ingresso.AAA111.png')), false);
  assert.equal(fs.existsSync(path.join(distDir, '_astro/A-0.1-01-ingresso.AAA111.webp')), true);
});

test('keeps a referenced master and warns with the referencing file', () => {
  const { approvedDir, distDir } = fixture({
    '_astro/A-0.1-01-ingresso.AAA111.png': '12345',
    'home.html': '<img src="/_astro/A-0.1-01-ingresso.AAA111.png">',
  });
  const warnings = [];
  const result = pruneMasters({ distDir, approvedDir, log: { info() {}, warn: (m) => warnings.push(m) } });
  assert.equal(result.removed.length, 0);
  assert.deepEqual(result.kept, [{ file: '_astro/A-0.1-01-ingresso.AAA111.png', referencedBy: ['home.html'] }]);
  assert.match(warnings[0], /home\.html/);
  assert.equal(fs.existsSync(path.join(distDir, '_astro/A-0.1-01-ingresso.AAA111.png')), true);
});

test('removes unreferenced painting originals and keeps the referenced ones (D226)', () => {
  const { approvedDir, distDir } = fixture({
    '_astro/originale.AAA11122.jpg': '1234',
    '_astro/alta-qualita.BBB22233.jpg': '12',
    '_astro/originale.CCC33344.jpg': '1',
    '_astro/originale.AAA11122_x1.webp': 'w',
    '_astro/originale.AAA11122_y2.webp': 'w',
    '_astro/altro.DDD44455.jpg': '1',
    'quadri.html': '<img src="/_astro/originale.AAA11122_x1.webp"><a href="/_astro/originale.CCC33344.jpg">',
  });
  const result = pruneMasters({ distDir, approvedDir, log: quiet });
  assert.deepEqual(result.removed.map((r) => r.file).sort(), ['_astro/alta-qualita.BBB22233.jpg', '_astro/originale.AAA11122.jpg']);
  assert.deepEqual(fs.readdirSync(path.join(distDir, '_astro')).sort(), ['altro.DDD44455.jpg', 'originale.AAA11122_x1.webp', 'originale.AAA11122_y2.webp', 'originale.CCC33344.jpg']);
});

test('leaves non-master PNGs and every non-PNG file untouched', () => {
  const names = [
    '_astro/other.CCC333.png',
    '_astro/A-0.1-01-ingresso.AAA111.jpg',
    '_astro/A-0.1-01-ingresso.AAA111.webp',
    'img/A-0.1-01-ingresso.png',
    'index.html',
  ];
  const { approvedDir, distDir } = fixture(Object.fromEntries(names.map((name) => [name, 'x'])));
  const result = pruneMasters({ distDir, approvedDir, log: quiet });
  assert.equal(result.removed.length, 0);
  for (const name of names) assert.equal(fs.existsSync(path.join(distDir, name)), true, name);
});

test('assertAstroUrls passes when every referenced file exists', () => {
  const { distDir } = fixture({
    'a.html': '<img srcset="/_astro/x.1.webp 480w, /_astro/x.2.webp 768w">',
    '_astro/x.1.webp': '1',
    '_astro/x.2.webp': '2',
  });
  assert.doesNotThrow(() => assertAstroUrls(distDir));
});

test('assertAstroUrls fails on a missing /_astro/ file, naming URL and referrer', () => {
  const { distDir } = fixture({
    'a.html': '<link rel="stylesheet" href="/_astro/gone.ZZZ.css">',
    '_astro/x.1.webp': '1',
  });
  assert.throws(() => assertAstroUrls(distDir), /\/_astro\/gone\.ZZZ\.css.*a\.html/);
});
