import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FATTURA, componiEmail, daAvvisare, giro, indirizzi, livello, minutiLavori, misuraBuild, misuraGithub, misuraResend, misuraRichieste, misuraSupabase, riga } from './limiti-gratuiti.mjs';

const ORA = '2026-12-22T18:00:00.000Z';
const risposta = (corpo, { status = 200, headers = {} } = {}) => new Response(JSON.stringify(corpo), { status, headers });

test('levels: nothing under 80%, then 80 and 95', () => {
  assert.equal(livello({ id: 'github-minuti', usato: 1599 }), 0);
  assert.equal(livello({ id: 'github-minuti', usato: 1600 }), 80);
  assert.equal(livello({ id: 'github-minuti', usato: 1900 }), 95);
});

test('each level is told once a month', () => {
  const m = [{ id: 'github-minuti', usato: 1700 }];
  const stato = { 'github-minuti': { mese: '2026-12', livello: 80 } };
  assert.equal(daAvvisare(m, {}, '2026-12').length, 1);
  assert.equal(daAvvisare(m, stato, '2026-12').length, 0);
  assert.equal(daAvvisare([{ id: 'github-minuti', usato: 1950 }], stato, '2026-12').length, 1);
  assert.equal(daAvvisare(m, stato, '2027-01').length, 1);
});

test('jobs count by the started minute, skipped ones do not', () => {
  const lavoro = (da, a, conclusion = 'success') => ({ started_at: `2026-12-22T10:${da}Z`, completed_at: a && `2026-12-22T10:${a}Z`, conclusion });
  assert.equal(minutiLavori([lavoro('00:00', '00:05'), lavoro('00:00', '02:01'), lavoro('00:00', '00:00', 'skipped')], ORA), 4);
  assert.equal(minutiLavori([lavoro('00:00', null, null)], '2026-12-22T10:03:30Z'), 4);
});

test('GitHub: the minutes of the month and the artifacts still kept', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('/jobs')) return risposta({ jobs: [{ started_at: ORA, completed_at: '2026-12-22T18:01:30Z', conclusion: 'success' }] });
    if (url.includes('/artifacts')) return risposta({ artifacts: [{ size_in_bytes: 1048576, expired: false }, { size_in_bytes: 9e9, expired: true }] });
    assert.match(url, /created=%3E%3D2026-12-01/);
    return risposta({ total_count: 2, workflow_runs: [{ id: 1 }, { id: 2 }] });
  };
  assert.deepEqual(await misuraGithub({ token: 't', repo: 'a/b', ora: ORA, fetchImpl }), [{ id: 'github-minuti', usato: FATTURA * 4 }, { id: 'github-file', usato: 1 }]);
});

test("Cloudflare: the busier of the two days, and only this month's builds", async () => {
  const cf = { token: 't', account: 'a', ora: ORA };
  const gruppi = [['2026-12-21', 10], ['2026-12-22', 7], ['2026-12-22', 8]].map(([date, requests]) => ({ sum: { requests }, dimensions: { date } }));
  const richieste = async () => risposta({ data: { viewer: { accounts: [{ workersInvocationsAdaptive: gruppi }] } } });
  assert.deepEqual(await misuraRichieste({ ...cf, fetchImpl: richieste }), [{ id: 'cloudflare-richieste', usato: 15 }]);
  await assert.rejects(misuraRichieste({ ...cf, fetchImpl: async () => risposta({ errors: [{ message: 'not authorized' }] }) }), /not authorized/);
  const build = [
    { created_on: '2026-12-02T10:00:00Z', initializing_on: '2026-12-02T10:00:00Z', stopped_on: '2026-12-02T10:03:00Z' },
    { created_on: '2026-11-30T10:00:00Z', initializing_on: '2026-11-30T10:00:00Z', stopped_on: '2026-11-30T11:00:00Z' },
  ];
  assert.deepEqual(await misuraBuild({ ...cf, fetchImpl: async (url) => risposta({ result: url.endsWith('/scripts') ? [{ tag: 'x' }] : build }) }), [{ id: 'cloudflare-build', usato: 3 }]);
});

test('Resend: read from the answer to an email to its test address', async () => {
  let corpo;
  const fetchImpl = async (_, o) => {
    corpo = JSON.parse(o.body);
    return risposta({ id: 'x' }, { headers: { 'x-resend-daily-quota': '12', 'x-resend-monthly-quota': '340' } });
  };
  assert.deepEqual(await misuraResend({ chiave: 'k', fetchImpl }), [{ id: 'resend-giorno', usato: 12 }, { id: 'resend-mese', usato: 340 }]);
  assert.deepEqual(corpo.to, ['delivered@resend.dev']);
  await assert.rejects(misuraResend({ chiave: 'k', fetchImpl: async () => risposta({}, { status: 401 }) }), /401/);
});

test('Supabase: the databases apart, photos and people together', () => {
  const mb = 1048576;
  const m = misuraSupabase({ dev: 'd', prod: 'p' }, (u) => (u === 'd' ? [10 * mb, mb, 3] : [20 * mb, 2 * mb, 4]));
  assert.deepEqual(m.map((x) => x.usato), [10, 20, 3, 7]);
});

const misure = [{ id: 'github-minuti', usato: 1700 }, { id: 'supabase-foto', usato: 3.25 }];
const base = { fonti: { a: () => misure }, stato: {}, mese: '2026-12' };

test('a run warns once and remembers it', async () => {
  const mandate = [];
  const manda = async (e) => mandate.push(e);
  const primo = await giro({ ...base, manda });
  assert.equal(primo.inviata, true);
  assert.equal(mandate[0].subject, 'GitHub, minuti dei controlli automatici: siamo al 85% del piano gratuito');
  assert.match(mandate[0].text, /1\.700 su 2\.000 minuti questo mese \(85%\)/);
  assert.match(mandate[0].text, /- Supabase, spazio delle foto inviate: 3,3 su 1\.024 MB \(0%\)/);
  await giro({ ...base, stato: primo.stato, manda });
  assert.equal(mandate.length, 1);
});

test('an email that did not leave is a problem, and is tried again', async () => {
  const r = await giro({ ...base, manda: async () => { throw new Error('429'); } });
  assert.equal(r.problemi.length, 1);
  assert.deepEqual(r.stato, {});
});

test('a source that fails does not stop the others', async () => {
  const r = await giro({ ...base, fonti: { rotta: () => { throw new Error('no'); }, ...base.fonti }, manda: async () => {} });
  assert.deepEqual(r.problemi, ['rotta: non misurato (no)']);
  assert.equal(r.inviata, true);
});

test('a trial sends the fullest limit, is marked, and is not remembered', async () => {
  const mandate = [];
  const r = await giro({ ...base, fonti: { a: () => [{ id: 'supabase-foto', usato: 3 }, { id: 'resend-giorno', usato: 9 }] }, prova: true, manda: async (e) => mandate.push(e) });
  assert.match(mandate[0].subject, /^\[PROVA\] Resend/);
  assert.deepEqual(r.stato, {});
});

test('addresses, numbers, several limits in one email', () => {
  assert.deepEqual(indirizzi('a@b.it, c@d.it;x'), ['a@b.it', 'c@d.it']);
  assert.match(riga({ id: 'cloudflare-richieste', usato: 1234.4 }), /1\.234 su 100\.000 in un giorno \(1%\)$/);
  assert.match(componiEmail(misure, misure).subject, /^2 servizi/);
});
