import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, closeSync, openSync, ftruncateSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { ALTA_QUALITA_LIMIT_BYTES, findProporzioni, checkSizes, parseSizePackKiB, evaluateRepoSize, REPO_SIZE_WARNING_KIB } from './check-sizes.mjs';

const NORMAL_COUNT_OBJECTS_OUTPUT = `count: 12
size: 48
in-pack: 340
packs: 1
size-pack: 37888
prune-packable: 0
garbage: 0
size-garbage: 0
`;

const OVER_THRESHOLD_COUNT_OBJECTS_OUTPUT = `count: 0
size: 0
in-pack: 50000
packs: 3
size-pack: 1200000
prune-packable: 0
garbage: 0
size-garbage: 0
`;

function makeFile(path, sizeBytes) {
  const fd = openSync(path, 'w');
  ftruncateSync(fd, sizeBytes);
  closeSync(fd);
}

function withTempDirs(fn) {
  const root = mkdtempSync(join(tmpdir(), 'check-sizes-'));
  const assetsDir = join(root, 'assets');
  const approvedDir = join(assetsDir, 'approved');
  const distDir = join(root, 'dist');
  mkdirSync(approvedDir, { recursive: true });
  try {
    return fn({ root, assetsDir, approvedDir, distDir });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('a file under the assets limit passes', () => {
  withTempDirs(({ assetsDir, approvedDir, distDir }) => {
    makeFile(join(approvedDir, 'under.png'), 1000);
    const result = checkSizes({ assetsDir, distDir, approvedDir, assetsLimitBytes: 2000, distLimitBytes: 2000 });
    assert.deepEqual(result.violations, []);
  });
});

test('a file over the assets limit fails', () => {
  withTempDirs(({ assetsDir, approvedDir, distDir }) => {
    makeFile(join(approvedDir, 'over.png'), 3000);
    const result = checkSizes({ assetsDir, distDir, approvedDir, assetsLimitBytes: 2000, distLimitBytes: 2000 });
    assert.equal(result.violations.length, 1);
    assert.equal(result.violations[0].root, 'assets');
    assert.ok(result.violations[0].file.endsWith('over.png'));
  });
});

test('a file under the dist limit passes and a file over it fails', () => {
  withTempDirs(({ assetsDir, approvedDir, distDir }) => {
    mkdirSync(distDir, { recursive: true });
    makeFile(join(distDir, 'under.js'), 500);
    makeFile(join(distDir, 'over.js'), 5000);
    const result = checkSizes({ assetsDir, distDir, approvedDir, assetsLimitBytes: 2000, distLimitBytes: 2000 });
    assert.equal(result.distSkipped, false);
    assert.equal(result.violations.length, 1);
    assert.equal(result.violations[0].root, 'dist');
    assert.ok(result.violations[0].file.endsWith('over.js'));
  });
});

test('a missing dist/ is skipped, not a failure', () => {
  withTempDirs(({ assetsDir, approvedDir, distDir }) => {
    const result = checkSizes({ assetsDir, distDir, approvedDir, assetsLimitBytes: 2000, distLimitBytes: 2000 });
    assert.equal(result.distSkipped, true);
    assert.deepEqual(result.violations, []);
  });
});

test('reports the total size and the largest files in assets/approved/', () => {
  withTempDirs(({ assetsDir, approvedDir, distDir }) => {
    makeFile(join(approvedDir, 'a.png'), 100);
    makeFile(join(approvedDir, 'b.png'), 300);
    makeFile(join(approvedDir, 'c.png'), 200);
    const result = checkSizes({ assetsDir, distDir, approvedDir, assetsLimitBytes: 100000, distLimitBytes: 100000 });
    assert.equal(result.approvedTotalBytes, 600);
    assert.equal(result.approvedTopFiles[0].size, 300);
    assert.equal(result.approvedTopFiles[1].size, 200);
    assert.equal(result.approvedTopFiles[2].size, 100);
  });
});

test('parses size-pack (KiB) from normal `git count-objects -v` output', () => {
  assert.equal(parseSizePackKiB(NORMAL_COUNT_OBJECTS_OUTPUT), 37888);
});

test('parses a size-pack above the warning threshold and flags it', () => {
  const evaluation = evaluateRepoSize(OVER_THRESHOLD_COUNT_OBJECTS_OUTPUT);
  assert.equal(evaluation.sizePackKiB, 1200000);
  assert.ok(evaluation.sizePackKiB > REPO_SIZE_WARNING_KIB);
  assert.equal(evaluation.overWarningThreshold, true);
});

test('a size-pack under the warning threshold is not flagged', () => {
  const evaluation = evaluateRepoSize(NORMAL_COUNT_OBJECTS_OUTPUT);
  assert.equal(evaluation.overWarningThreshold, false);
});

test('malformed `git count-objects -v` output throws a clear error', () => {
  assert.throws(() => parseSizePackKiB('not git count-objects output at all'), /size-pack/);
});

test('every original over 1 MiB fails, for sale or not (D81, D85)', () => {
  withTempDirs(({ root, assetsDir, approvedDir, distDir }) => {
    const quadriDir = join(root, 'quadri');
    for (const [folder, inVendita, size] of [['01-a', false, 3000], ['02-b', true, 3000], ['03-c', false, 500]]) {
      mkdirSync(join(quadriDir, folder), { recursive: true });
      writeFileSync(join(quadriDir, folder, 'index.md'), `---\nin_vendita: ${inVendita}\n---\n`);
      makeFile(join(quadriDir, folder, 'originale.jpg'), size);
    }
    const result = checkSizes({ assetsDir, distDir, approvedDir, quadriDir, hallwayLimitBytes: 2000 });
    assert.deepEqual(result.violations.map((v) => v.file.includes('01-a') || v.file.includes('02-b')), [true, true]);
  });
});

test('alta-qualita in a painting not for sale fails with the folder name; one for sale passes; over the limit fails (D87)', () => {
  withTempDirs(({ root, assetsDir, approvedDir, distDir }) => {
    const quadriDir = join(root, 'quadri');
    for (const [folder, inVendita, hq] of [['01-a', false, 100], ['02-b', true, 100], ['03-c', true, 9000]]) {
      mkdirSync(join(quadriDir, folder), { recursive: true });
      writeFileSync(join(quadriDir, folder, 'index.md'), `---\nin_vendita: ${inVendita}\n---\n`);
      makeFile(join(quadriDir, folder, 'alta-qualita.jpg'), hq);
    }
    const result = checkSizes({ assetsDir, distDir, approvedDir, quadriDir, altaQualitaLimitBytes: 5000 });
    assert.equal(result.violations.length, 2);
    assert.equal(result.violations[0].message, 'rimuovi alta-qualita da 01-a (D87)');
    assert.ok(result.violations[1].file.includes('03-c'));
  });
});

test('the default zoom-photo limit is 15 MiB: 15 MiB passes, one byte more fails (D196)', () => {
  assert.equal(ALTA_QUALITA_LIMIT_BYTES, 15 * 1024 * 1024);
  withTempDirs(({ root, assetsDir, approvedDir, distDir }) => {
    const quadriDir = join(root, 'quadri');
    for (const [folder, size] of [['01-a', ALTA_QUALITA_LIMIT_BYTES], ['02-b', ALTA_QUALITA_LIMIT_BYTES + 1]]) {
      mkdirSync(join(quadriDir, folder), { recursive: true });
      writeFileSync(join(quadriDir, folder, 'index.md'), '---\nin_vendita: true\n---\n');
      makeFile(join(quadriDir, folder, 'alta-qualita.jpg'), size);
    }
    const result = checkSizes({ assetsDir, distDir, approvedDir, quadriDir });
    assert.deepEqual(result.violations.map((v) => v.file.includes('02-b')), [true]);
  });
});

test('hallway page: a referenced originale* file over 1 MiB fails, unreferenced or other names do not (D81)', () => {
  withTempDirs(({ root, assetsDir, approvedDir, distDir }) => {
    mkdirSync(join(distDir, '_astro'), { recursive: true });
    mkdirSync(join(distDir, 'i-miei-quadri'), { recursive: true });
    makeFile(join(distDir, '_astro', 'originale.aaa_1.webp'), 3000);
    makeFile(join(distDir, '_astro', 'originale.bbb_2.webp'), 500);
    makeFile(join(distDir, '_astro', 'originale.ccc_3.webp'), 3000); // not referenced
    makeFile(join(distDir, '_astro', 'sfondo.webp'), 3000); // other name
    writeFileSync(
      join(distDir, 'i-miei-quadri', 'index.html'),
      '<img src="/_astro/originale.bbb_2.webp" srcset="/_astro/originale.bbb_2.webp 640w, /_astro/originale.aaa_1.webp 1920w">' +
        '<img src="/_astro/sfondo.webp" data-zoom-srcset="/_astro/originale.aaa_1.webp 2560w">',
    );
    const result = checkSizes({ assetsDir, distDir, approvedDir, quadriDir: join(root, 'nessuno'), hallwayLimitBytes: 2000, assetsLimitBytes: 99999, distLimitBytes: 99999 });
    assert.equal(result.violations.length, 1);
    assert.equal(result.violations[0].root, 'dist/i-miei-quadri');
    assert.ok(result.violations[0].file.endsWith('originale.aaa_1.webp'));
  });
});

test('findProporzioni: one warning per painting whose size does not match its photo, never a failure (D105)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'proporzioni-'));
  const make = async (folder, w, h, l, a, extra = '') => {
    mkdirSync(join(root, folder));
    await sharp({ create: { width: w, height: h, channels: 3, background: '#888' } }).jpeg().toFile(join(root, folder, 'originale.jpg'));
    writeFileSync(join(root, folder, 'index.md'), `---
titolo: ${folder}
${extra}dimensioni_cm:
  larghezza: ${l}
  altezza: ${a}
---
`);
  };
  await make('ok', 400, 300, 40, 30);
  await make('girato', 400, 300, 30, 40);
  await make('diverso', 400, 300, 100, 80);
  await make('tondo', 400, 300, 50, 50, 'forma: tondo\n');
  const found = await findProporzioni(root);
  assert.deepEqual(found.map((f) => f.folder), ['diverso', 'girato']);
  assert.match(found[1].message, /forse 40 x 30 cm[?]$/);
  assert.match(found[0].message, /non corrispondono alle misure 100 x 80 cm/);
  rmSync(root, { recursive: true, force: true });
});
