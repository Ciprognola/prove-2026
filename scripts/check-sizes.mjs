#!/usr/bin/env node
// Guards against files large enough to break GitHub or Cloudflare (ADR-008, D30).
// Read-only: never modifies, moves or recompresses anything.
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { misureWarning } from './process-uploads.mjs';

export const ASSETS_LIMIT_BYTES = 50 * 1024 * 1024; // 50 MiB
export const DIST_LIMIT_BYTES = 25 * 1024 * 1024; // 25 MiB
export const HALLWAY_LIMIT_BYTES = 1024 * 1024; // 1 MiB, D81
export const ALTA_QUALITA_LIMIT_BYTES = 15 * 1024 * 1024; // 15 MiB, D196 (the archive keeps up to 25 MiB, D191)
export const REPO_SIZE_WARNING_KIB = 1024 * 1024; // 1 GiB, in KiB (git count-objects units)

function walk(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function sized(files) {
  return files.map((file) => ({ file, size: statSync(file).size }));
}

export function findOversizeFiles(dir, limitBytes) {
  return sized(walk(dir)).filter(({ size }) => size > limitBytes);
}

export function topFilesBySize(dir, count = 5) {
  return sized(walk(dir))
    .sort((a, b) => b.size - a.size)
    .slice(0, count);
}

export function totalSize(dir) {
  return sized(walk(dir)).reduce((sum, { size }) => sum + size, 0);
}

/** Every painting's `originale.*` over 1 MiB (D81, D85, check a). */
export function findOversizeHallwayOriginals(quadriDir, limitBytes = HALLWAY_LIMIT_BYTES) {
  if (!existsSync(quadriDir)) return [];
  const out = [];
  for (const entry of readdirSync(quadriDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(quadriDir, entry.name);
    const indexPath = join(dir, 'index.md');
    if (!existsSync(indexPath)) continue;
    for (const file of readdirSync(dir)) {
      if (!/^originale\./.test(file)) continue;
      const size = statSync(join(dir, file)).size;
      if (size > limitBytes) out.push({ file: join(dir, file), size, limitBytes, root: 'quadri' });
    }
  }
  return out;
}

/**
 * `alta-qualita.*` files that must go: in a folder whose painting is not for
 * sale (D87, check b), or over 15 MiB (D196, check c). Each result carries `message`.
 */
export function findBadAltaQualita(quadriDir, limitBytes = ALTA_QUALITA_LIMIT_BYTES) {
  if (!existsSync(quadriDir)) return [];
  const out = [];
  for (const entry of readdirSync(quadriDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(quadriDir, entry.name);
    const indexPath = join(dir, 'index.md');
    const forSale = existsSync(indexPath) && /^in_vendita:\s*true\s*$/m.test(readFileSync(indexPath, 'utf8'));
    for (const file of readdirSync(dir)) {
      if (!/^alta-qualita\./.test(file)) continue;
      const size = statSync(join(dir, file)).size;
      if (!forSale) {
        out.push({ file: join(dir, file), size, limitBytes: 0, root: 'quadri', message: `rimuovi alta-qualita da ${entry.name} (D87)` });
      } else if (size > limitBytes) {
        out.push({ file: join(dir, file), size, limitBytes, root: 'quadri' });
      }
    }
  }
  return out;
}

/**
 * Built `originale*` files the hallway page references (src, srcset,
 * data-*srcset) that are over the limit (D81, check b).
 */
export function findOversizeHallwayServed(distDir, pagePath, limitBytes = HALLWAY_LIMIT_BYTES) {
  if (!existsSync(pagePath)) return [];
  const html = readFileSync(pagePath, 'utf8');
  const seen = new Set();
  const out = [];
  for (const [, value] of html.matchAll(/\s(?:src|srcset|data-[\w-]*src|data-[\w-]*srcset)="([^"]*)"/g)) {
    for (const part of value.split(',')) {
      const url = part.trim().split(/\s+/)[0]?.split(/[?#]/)[0];
      if (!url || !basename(url).startsWith('originale') || seen.has(url)) continue;
      seen.add(url);
      const file = join(distDir, url.replace(/^\/+/, ''));
      if (!existsSync(file)) continue;
      const size = statSync(file).size;
      if (size > limitBytes) out.push({ file, size, limitBytes, root: 'dist/i-miei-quadri' });
    }
  }
  return out;
}

/**
 * D105: one warning (never a failure) per painting whose stated size does not
 * match its `originale.*`, in the words of the upload Action.
 */
export async function findProporzioni(quadriDir = join('content', 'quadri')) {
  if (!existsSync(quadriDir)) return [];
  const out = [];
  for (const entry of readdirSync(quadriDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(quadriDir, entry.name);
    const indexPath = join(dir, 'index.md');
    const original = existsSync(dir) ? readdirSync(dir).find((f) => /^originale\./.test(f)) : undefined;
    if (!original || !existsSync(indexPath)) continue;
    const text = readFileSync(indexPath, 'utf8');
    const l = /^\s+larghezza:\s*([\d.]+)\s*$/m.exec(text);
    const a = /^\s+altezza:\s*([\d.]+)\s*$/m.exec(text);
    if (!l || !a) continue;
    const titolo = /^titolo:\s*["']?(.*?)["']?\s*$/m.exec(text)?.[1] ?? entry.name;
    const forma = /^forma:\s*(\w+)/m.exec(text)?.[1];
    const meta = await sharp(join(dir, original)).metadata();
    const message = misureWarning(titolo, { larghezza: Number(l[1]), altezza: Number(a[1]) }, meta.width, meta.height, forma);
    if (message) out.push({ folder: entry.name, message });
  }
  return out;
}

export function checkSizes({
  assetsDir = 'assets',
  distDir = 'dist',
  approvedDir = join('assets', 'approved'),
  assetsLimitBytes = ASSETS_LIMIT_BYTES,
  distLimitBytes = DIST_LIMIT_BYTES,
  quadriDir = join('content', 'quadri'),
  hallwayPage = join(distDir, 'i-miei-quadri', 'index.html'),
  hallwayLimitBytes = HALLWAY_LIMIT_BYTES,
  altaQualitaLimitBytes = ALTA_QUALITA_LIMIT_BYTES,
} = {}) {
  const distSkipped = !existsSync(distDir);
  const violations = [
    ...findOversizeFiles(assetsDir, assetsLimitBytes).map((v) => ({ ...v, limitBytes: assetsLimitBytes, root: 'assets' })),
    ...(distSkipped
      ? []
      : findOversizeFiles(distDir, distLimitBytes).map((v) => ({ ...v, limitBytes: distLimitBytes, root: 'dist' }))),
    ...findOversizeHallwayOriginals(quadriDir, hallwayLimitBytes),
    ...findBadAltaQualita(quadriDir, altaQualitaLimitBytes),
    ...(distSkipped ? [] : findOversizeHallwayServed(distDir, hallwayPage, hallwayLimitBytes)),
  ];

  return {
    violations,
    distSkipped,
    approvedTotalBytes: totalSize(approvedDir),
    approvedTopFiles: topFilesBySize(approvedDir, 5),
  };
}

function formatMiB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function formatMiBFromKiB(kib) {
  return `${(kib / 1024).toFixed(1)} MiB`;
}

// Parses the `size-pack` line (in KiB) out of `git count-objects -v` output.
export function parseSizePackKiB(countObjectsOutput) {
  const match = /^size-pack:\s*(\d+)\s*$/m.exec(countObjectsOutput);
  if (!match) {
    throw new Error('Could not find a "size-pack" line in `git count-objects -v` output.');
  }
  return Number(match[1]);
}

export function evaluateRepoSize(countObjectsOutput, warningThresholdKiB = REPO_SIZE_WARNING_KIB) {
  const sizePackKiB = parseSizePackKiB(countObjectsOutput);
  return { sizePackKiB, overWarningThreshold: sizePackKiB > warningThresholdKiB };
}

function reportRepoSize() {
  let output;
  try {
    output = execSync('git count-objects -v', { encoding: 'utf8' });
  } catch (err) {
    console.log(`Could not run \`git count-objects -v\`, skipping the repo size report: ${err.message}`);
    return;
  }

  let evaluation;
  try {
    evaluation = evaluateRepoSize(output);
  } catch (err) {
    console.log(`Could not parse the repo size: ${err.message}`);
    return;
  }

  console.log(`Repo size (size-pack, full history): ${formatMiBFromKiB(evaluation.sizePackKiB)}`);
  if (evaluation.overWarningThreshold) {
    console.log(
      `::warning::Repo size is ${formatMiBFromKiB(evaluation.sizePackKiB)}, over the 1 GiB watch threshold (ADR-008, D30)`
    );
  }
}

async function main() {
  const result = checkSizes();

  console.log(`assets/approved/ total: ${formatMiB(result.approvedTotalBytes)}`);
  if (result.approvedTopFiles.length) {
    console.log('Largest files in assets/approved/:');
    for (const { file, size } of result.approvedTopFiles) {
      console.log(`  ${formatMiB(size)}  ${file}`);
    }
  }

  if (result.distSkipped) {
    console.log('dist/ not found, skipping its size check.');
  }

  reportRepoSize();

  const proporzioni = await findProporzioni();
  if (proporzioni.length > 0) {
    console.log('\nMisure da controllare (D105; the painting is shown whole anyway):');
    for (const { message } of proporzioni) {
      console.log(`  ${message}`);
      console.log(`::warning::${message}`);
    }
  }

  if (result.violations.length > 0) {
    console.error('\nFiles over the size limit:');
    for (const { file, size, limitBytes, message } of result.violations) {
      console.error(message ? `  ${file}: ${message}` : `  ${file} is ${formatMiB(size)}, over the ${formatMiB(limitBytes)} limit`);
    }
    process.exitCode = 1;
    return;
  }

  console.log('\nAll files are within size limits.');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await main();
}
