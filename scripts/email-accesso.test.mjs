import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCopy } from '../src/lib/copy-parse.mjs';
import { modelli } from './email-accesso.mjs';

const testi = parseCopy(readFileSync('docs/copy-it.md', 'utf8'));

test('the templates in the repo are up to date (npm run email:accesso) and keep what Supabase fills in', () => {
  for (const progetto of ['dev', 'prod']) {
    const [conferma, password] = modelli(testi, progetto);
    for (const { file, html } of [conferma, password]) assert.equal(readFileSync(`supabase/templates/${progetto}/${file}.html`, 'utf8'), html);
    assert.match(conferma.html, /Ciao \{\{ \.Data\.nome \}\},/);
    assert.match(conferma.html, /href="\{\{ \.RedirectTo \}\}\?token_hash=\{\{ \.TokenHash \}\}&type=email"/);
    assert.match(password.html, /&type=recovery"/);
  }
});
