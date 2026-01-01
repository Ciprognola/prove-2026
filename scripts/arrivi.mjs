#!/usr/bin/env node
// The branch `arrivi` (0.5.6-T5, D194): uploads go to uploads/inbox/ there, so
// original photos never enter the history of `dev` and `main`. The upload
// Action (.github/workflows/upload-quadri.yml) lists the files a run left
// over in a hidden marker at the end of the pull request body; when the PR is
// merged, the Action recreates `arrivi` from `dev` and puts those files back.
// The workflow only calls the commands below.
//   node scripts/arrivi.mjs carry --body-file <pr body> --from <old inbox> --to <new inbox>
//   node scripts/arrivi.mjs has-files --dir <inbox>
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const MARKER_RE = /<!--\s*upload-quadri:rimasti\s+(\[[\s\S]*?\])\s*-->/;

/** The hidden marker for the PR body: the inbox files this run left over. */
export function renderMarker(files) {
  // `<` and `>` are escaped so a file name can never close the HTML comment.
  const json = JSON.stringify(files).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  return `<!-- upload-quadri:rimasti ${json} -->`;
}

/** The file names in the marker of a PR body; null when there is no valid marker. */
export function parseMarker(body) {
  const m = String(body ?? '').match(MARKER_RE);
  if (!m) return null;
  try {
    const files = JSON.parse(m[1]);
    return Array.isArray(files) && files.every((f) => typeof f === 'string') ? files : null;
  } catch {
    return null;
  }
}

/** A plain file name: no folder, no `.` or `..`. */
const isPlainName = (name) => name !== '' && name !== '.' && name !== '..' && !/[\\/\0]/.test(name);

/** Inbox files, without the `.gitkeep` placeholder. */
export function inboxFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name !== '.gitkeep')
    .map((e) => e.name);
}

/**
 * The files to carry over: those in the marker that are still in the old inbox.
 * Anything else the old branch holds (photos already processed, files uploaded
 * after the run) is not carried.
 */
export function chooseLeftovers(marked, available) {
  const present = new Set(available);
  return [...new Set(marked)].filter((name) => isPlainName(name) && present.has(name));
}

/** Copies the leftovers of `body`'s marker from the old inbox to the new one. Returns their names. */
export function carryLeftovers({ body, fromDir, toDir }) {
  const marked = parseMarker(body);
  if (!marked) return [];
  const chosen = chooseLeftovers(marked, inboxFiles(fromDir));
  if (chosen.length) mkdirSync(toDir, { recursive: true });
  for (const name of chosen) copyFileSync(join(fromDir, name), join(toDir, name));
  return chosen;
}

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 ? process.argv[i + 1] : undefined;
}

function main() {
  const command = process.argv[2];
  if (command === 'carry') {
    const body = existsSync(arg('body-file') ?? '') ? readFileSync(arg('body-file'), 'utf8') : '';
    const carried = carryLeftovers({ body, fromDir: arg('from'), toDir: arg('to') });
    console.log(`Carried ${carried.length} file(s) back to the inbox.`);
    for (const name of carried) console.log(`  ${name}`);
  } else if (command === 'has-marker') {
    const body = existsSync(arg('body-file') ?? '') ? readFileSync(arg('body-file'), 'utf8') : '';
    process.exit(parseMarker(body) ? 0 : 1);
  } else if (command === 'has-files') {
    process.exit(inboxFiles(arg('dir') ?? 'uploads/inbox').length > 0 ? 0 : 1);
  } else {
    console.error('Usage: arrivi.mjs carry|has-marker|has-files');
    process.exit(2);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
