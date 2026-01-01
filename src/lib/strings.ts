import fs from 'node:fs';
import path from 'node:path';
import { parseCopy } from './copy-parse.mjs';

// Single source of truth for every visitor-facing string: docs/copy-it.md.
// Parsed at build time so the site can never drift from that file.
// Resolved against the CWD (the project root for `astro dev`/`astro build`)
// rather than this file's own URL, since bundling relocates this module.
const COPY_PATH = path.join(process.cwd(), 'docs', 'copy-it.md');

const STRINGS = parseCopy(fs.readFileSync(COPY_PATH, 'utf-8'));

export function t(key: string): string {
  const value = STRINGS[key];
  if (value === undefined) {
    throw new Error(`Missing Italian copy for key "${key}" in docs/copy-it.md`);
  }
  return value;
}

/** Every string whose key starts with `prefix`, for the scripts that need them in the browser. */
export function tPrefisso(prefix: string): Record<string, string> {
  return Object.fromEntries(Object.entries(STRINGS).filter(([key]) => key.startsWith(prefix)));
}

export function hasKey(key: string): boolean {
  return key in STRINGS;
}
