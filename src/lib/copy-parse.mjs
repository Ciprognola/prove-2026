// The one parser for docs/copy-it.md rows (`| `key` | text | draft|ok |`), shared by
// src/lib/strings.ts (the site) and scripts/generate-worker-testi.mjs (the Worker).
const ROW_PATTERN = /^\|\s*`([a-z0-9_.]+)`\s*\|\s*(.+?)\s*\|\s*(draft|ok)\s*\|$/gim;

/** @param {string} markdown @returns {Record<string, string>} */
export function parseCopy(markdown) {
  /** @type {Record<string, string>} */
  const strings = {};
  for (const match of markdown.matchAll(ROW_PATTERN)) {
    const [, key, text] = match;
    strings[key] = text.trim();
  }
  return strings;
}
