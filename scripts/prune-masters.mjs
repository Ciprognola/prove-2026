// 0.6-T4 (D153): the pages import the approved master PNGs (an eager
// import.meta.glob) to hand them to getImage()/<Picture>, and Astro emits
// every imported original into dist/_astro/ although no page links to it.
// pruneMasters() deletes those unreferenced originals after the build, and
// assertAstroUrls() fails the build if any /_astro/ URL in a built text file
// points at a file that is not in dist/.
// 0.6-T10 (D226): the paintings' originals (`originale`, `alta-qualita` in
// content/quadri/) follow the same rule.
import fs from 'node:fs';
import path from 'node:path';

const TEXT_EXT = /\.(html|css|js|mjs|json|xml|txt|webmanifest)$/;
const ASTRO_URL = /\/_astro\/[A-Za-z0-9._~%@+-]+/g;

function walk(folder, out = []) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const rel = (root, file) => path.relative(root, file).split(path.sep).join('/');

// Map of every /_astro/ URL found in built text files to the files citing it.
export function astroReferences(distDir) {
  const refs = new Map();
  for (const file of walk(distDir)) {
    if (!TEXT_EXT.test(file)) continue;
    for (const url of new Set(fs.readFileSync(file, 'utf-8').match(ASTRO_URL) ?? [])) {
      if (!refs.has(url)) refs.set(url, []);
      refs.get(url).push(rel(distDir, file));
    }
  }
  return refs;
}

// The file names the upload Action gives a painting's photos.
const PAINTING_ORIGINAL = /^(originale|alta-qualita)\.[A-Za-z0-9_-]{8}\.(jpe?g|png|webp)$/;

// "<stem>.<hash>.png" where <stem> is the name of an approved master, or a
// painting's original. The hash of a painting's original is 8 characters long,
// so its generated variants ("<stem>.<hash>_<hash>.<ext>") never match.
function isOriginal(fileName, stems) {
  if (PAINTING_ORIGINAL.test(fileName)) return true;
  const match = /^(.+)\.[A-Za-z0-9_-]+\.png$/.exec(fileName);
  return Boolean(match && stems.has(match[1]));
}

export function pruneMasters({ distDir, approvedDir, log = console }) {
  const stems = new Set(
    fs.readdirSync(approvedDir).filter((name) => name.endsWith('.png')).map((name) => name.slice(0, -4)),
  );
  const astroDir = path.join(distDir, '_astro');
  if (!fs.existsSync(astroDir)) return { removed: [], kept: [], saved: 0 };

  const refs = astroReferences(distDir);
  const removed = [];
  const kept = [];
  for (const file of walk(astroDir)) {
    const name = path.basename(file);
    if (!isOriginal(name, stems)) continue;
    const users = refs.get(`/_astro/${name}`);
    if (users) {
      kept.push({ file: rel(distDir, file), referencedBy: users });
      log.warn(`[prune-masters] kept ${rel(distDir, file)}, referenced by ${users.join(', ')}`);
      continue;
    }
    const bytes = fs.statSync(file).size;
    fs.rmSync(file);
    removed.push({ file: rel(distDir, file), bytes });
  }
  const saved = removed.reduce((sum, item) => sum + item.bytes, 0);
  for (const item of removed) log.info(`[prune-masters] removed ${item.file} (${item.bytes} bytes)`);
  log.info(`[prune-masters] ${removed.length} original(s) removed, ${saved} bytes saved`);
  return { removed, kept, saved };
}

export function assertAstroUrls(distDir) {
  const missing = [];
  for (const [url, users] of astroReferences(distDir)) {
    if (!fs.existsSync(path.join(distDir, url.slice(1)))) missing.push(`${url} (referenced by ${users.join(', ')})`);
  }
  if (missing.length > 0) throw new Error(`Missing /_astro/ files in dist/: ${missing.join('; ')}`);
}
