import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCopy } from './copy-parse.mjs';
import { STATI_MOSTRATI, inMovimento, statoMostrato } from './pubblicazione.mjs';

const sha = 'a'.repeat(40);
const pubblicata = { stato: 'pubblicata', commit_sha: sha, aggiornata_il: '2026-12-22T03:10:05Z' };

test('the states before the push', () => {
  assert.equal(statoMostrato({ stato: 'in-attesa' }), 'attesa');
  assert.equal(statoMostrato({ stato: 'in-corso' }), 'corso');
  assert.equal(statoMostrato({ stato: 'rifiutata' }), 'rifiutata');
});

test('a published change is online only in a build that contains it', () => {
  assert.equal(statoMostrato(pubblicata, { sha: 'b'.repeat(40), data: '2026-12-22T04:00:00+01:00' }), 'costruzione', 'an earlier build, in another time zone');
  assert.equal(statoMostrato(pubblicata, { sha, data: '2026-12-22T04:10:00+01:00' }), 'online', 'its own commit');
  assert.equal(statoMostrato(pubblicata, { sha: 'b'.repeat(40), data: '2026-12-22T04:20:00+01:00' }), 'online', 'a later commit');
  assert.equal(statoMostrato(pubblicata, { sha: null, data: null }), 'costruzione');
});

test('every state has a label, and only the open ones move', () => {
  const testi = parseCopy(readFileSync('docs/copy-it.md', 'utf8'));
  for (const stato of STATI_MOSTRATI) assert.ok(testi[`area.pubblica.stato.${stato}`], stato);
  assert.deepEqual(STATI_MOSTRATI.filter(inMovimento), ['attesa', 'corso', 'costruzione']);
});
