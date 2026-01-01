import assert from 'node:assert/strict';
import { test } from 'node:test';
import { togliFotoScadute } from './foto-scadute.mjs';
import { SECRET_ENV_NAME } from './api-common.mjs';

const env = { TARGET: 'dev', PRINCIPALE: true, [SECRET_ENV_NAME.dev]: 'segreto' };
const finto = (percorsi, { storage = 200 } = {}) => {
  const chiamate = [];
  const fetchImpl = async (url, o) => {
    chiamate.push([o.method, new URL(url).pathname, JSON.parse(o.body)]);
    if (url.includes('/storage/')) return new Response('[]', { status: storage });
    return new Response(url.includes('prendi') ? JSON.stringify(percorsi) : '');
  };
  return { chiamate, fetchImpl };
};

test('deletes the listed files, then takes them off the list', async () => {
  const { chiamate, fetchImpl } = finto(['2025-01/a.jpg']);
  await togliFotoScadute(env, { fetchImpl });
  assert.deepEqual(chiamate.slice(1), [
    ['DELETE', '/storage/v1/object/foto-commissioni', { prefixes: ['2025-01/a.jpg'] }],
    ['POST', '/rest/v1/rpc/segna_foto_tolte', { p_percorsi: ['2025-01/a.jpg'] }],
  ]);
});

test('nothing listed, no secret, or a branch preview: nothing is deleted', async () => {
  const { chiamate, fetchImpl } = finto([]);
  await togliFotoScadute(env, { fetchImpl });
  assert.equal(chiamate.length, 1);
  await togliFotoScadute({ TARGET: 'dev', PRINCIPALE: true }, { fetchImpl });
  await togliFotoScadute({ ...env, PRINCIPALE: false }, { fetchImpl });
  assert.equal(chiamate.length, 1);
});

test('a file that could not be deleted stays on the list', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { chiamate, fetchImpl } = finto(['2025-01/a.jpg'], { storage: 500 });
  await togliFotoScadute(env, { fetchImpl });
  assert.equal(chiamate.length, 2);
});
