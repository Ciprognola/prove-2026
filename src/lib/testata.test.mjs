import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('"Casa di Marina" in the header opens the hall, not the opening page (D488)', () => {
  const layout = readFileSync(new URL('../layouts/BaseLayout.astro', import.meta.url), 'utf8');
  const [link] = /<a [^>]*class="brand"[^>]*>/.exec(layout);
  assert.match(link, /href="\/ingresso"/);
});
