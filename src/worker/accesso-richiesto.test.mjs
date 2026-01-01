import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accessoRichiesto } from './accesso-richiesto.mjs';

const chiedi = (esito, { clientIp = '203.0.113.1', ora = 0 } = {}) =>
  accessoRichiesto({ fetchImpl: async () => new Response(JSON.stringify(esito), { status: esito === null ? 500 : 200 }), base: 'https://x/rest/v1', secret: 's', email: 'a@b.it', clientIp, ora });

test('says whether the email has an account, five times an hour for an address over all the forms; a new email never counts', async () => {
  for (let i = 0; i < 8; i++) assert.equal(await chiedi(false), 'no');
  for (let i = 0; i < 5; i++) assert.equal(await chiedi(true), 'accesso');
  assert.equal(await chiedi(true), 'limite');
  assert.equal(await chiedi(true, { clientIp: '203.0.113.2' }), 'accesso');
  assert.equal(await chiedi(true, { ora: 60 * 60 * 1000 }), 'accesso');
});

test('throws when it cannot be known', async () => {
  await assert.rejects(chiedi(null, { clientIp: '203.0.113.3' }));
});
