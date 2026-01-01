import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROMEMORIA_DOPO_MS, PROMEMORIA_RIPROVA_MS, chiaveErrore, chiaveSessione, componi, dataItaliana, decidiPromemoria, emailValida, leggiLinkConferma, leggiLinkEmail, leggiLinkProvvisorio, linkConferma, linkProvvisorio, statoPromemoria, validaCampi } from './account.mjs';

test('validaCampi: a valid registration has no errors', () => {
  assert.deepEqual(validaCampi({ nome: ' Maria ', email: 'maria@example.com', password: '12345678' }), {});
});

test('validaCampi: name 1–100 after trim', () => {
  assert.equal(validaCampi({ nome: '   ' }).nome, 'account.errore.nome');
  assert.equal(validaCampi({ nome: 'a'.repeat(101) }).nome, 'account.errore.nome');
  assert.equal(validaCampi({ nome: ` ${'a'.repeat(100)} ` }).nome, undefined);
});

test('validaCampi: email like the contact form', () => {
  for (const bad of ['', 'maria', 'maria@', 'maria@example', 'ma ria@example.com', `${'a'.repeat(250)}@x.it`]) {
    assert.equal(validaCampi({ email: bad }).email, 'account.errore.email', bad);
  }
  assert.equal(emailValida(' maria@example.com '), true);
});

test('validaCampi: password at least 8 characters', () => {
  assert.equal(validaCampi({ password: '1234567' }).password, 'account.errore.password_corta');
  assert.equal(validaCampi({ password: undefined }).password, 'account.errore.password_corta');
  assert.equal(validaCampi({ password: '12345678' }).password, undefined);
});

test('validaCampi checks only the fields given', () => {
  assert.deepEqual(validaCampi({ email: 'maria@example.com' }), {});
});

test('chiaveErrore maps the Supabase codes', () => {
  const cases = [
    [{ code: 'invalid_credentials', status: 400 }, 'account.errore.credenziali'],
    [{ code: 'email_not_confirmed', status: 400 }, 'account.non_confermata.testo'],
    [{ code: 'over_email_send_rate_limit', status: 429 }, 'account.errore.troppi'],
    [{ code: 'over_request_rate_limit', status: 429 }, 'account.errore.troppi'],
    [{ status: 429 }, 'account.errore.troppi'],
    [{ code: 'weak_password', status: 422 }, 'account.errore.password_corta'],
    [{ code: 'same_password', status: 422 }, 'account.errore.password_uguale'],
    [{ code: 'otp_expired', status: 403 }, 'account.link_scaduto'],
    [{ code: 'email_address_invalid', status: 400 }, 'account.errore.email'],
    [{ code: 'unexpected_failure', status: 500 }, 'account.errore.generico'],
    [{ status: 502 }, 'account.errore.generico'],
    [null, 'account.errore.generico'],
  ];
  for (const [error, key] of cases) assert.equal(chiaveErrore(error), key, JSON.stringify(error));
});

test('chiaveErrore: an invalid token from verifyOtp is an expired link', () => {
  assert.equal(chiaveErrore({ status: 403 }, { verifica: true }), 'account.link_scaduto');
  assert.equal(chiaveErrore({ status: 400, code: 'validation_failed' }, { verifica: true }), 'account.link_scaduto');
  assert.equal(chiaveErrore({ status: 403 }), 'account.errore.generico');
});

test('chiaveErrore: network failures', () => {
  assert.equal(chiaveErrore(new TypeError('Failed to fetch')), 'account.errore.rete');
  assert.equal(chiaveErrore({ name: 'AuthRetryableFetchError', status: 0 }), 'account.errore.rete');
});

test('leggiLinkEmail reads email and recovery links only', () => {
  assert.deepEqual(leggiLinkEmail('https://x.dev/accedi/?token_hash=pkce_abc123&type=email'), { tokenHash: 'pkce_abc123', tipo: 'email' });
  assert.deepEqual(leggiLinkEmail('https://x.dev/accedi/?type=recovery&token_hash=abc'), { tokenHash: 'abc', tipo: 'recovery' });
  assert.equal(leggiLinkEmail('https://x.dev/accedi/?token_hash=abc&type=signup'), null);
  assert.equal(leggiLinkEmail('https://x.dev/accedi/?token_hash=abc&type=magiclink'), null);
  assert.equal(leggiLinkEmail('https://x.dev/accedi/?type=email'), null);
  assert.equal(leggiLinkEmail('https://x.dev/accedi/?token_hash=<script>&type=email'), null);
  assert.equal(leggiLinkEmail('https://x.dev/accedi/'), null);
  assert.equal(leggiLinkEmail('not a url'), null);
});

test('chiaveSessione is supabase-js storage key', () => {
  assert.equal(chiaveSessione('https://aaaaaaaaaaaaaaaaaaaa.supabase.co'), 'sb-aaaaaaaaaaaaaaaaaaaa-auth-token');
  assert.equal(chiaveSessione(''), null);
});

test('componi fills the placeholders', () => {
  assert.equal(componi('Ciao {nome} ({email}).', { nome: 'Maria', email: 'm@x.it' }), 'Ciao Maria (m@x.it).');
  assert.equal(componi('{altro}', {}), '{altro}');
});

// ---- 0.6-T6 ----

test('D232: the repeated password must match; checked only when the view has it', () => {
  assert.deepEqual(validaCampi({ password: 'abcdefgh', ripeti: 'abcdefgh' }), {});
  assert.deepEqual(validaCampi({ password: 'abcdefgh', ripeti: 'abcdefgH' }), { ripeti: 'account.errore.password_diverse' });
  assert.deepEqual(validaCampi({ password: 'abcdefgh', ripeti: '' }), { ripeti: 'account.errore.password_diverse' });
  assert.deepEqual(validaCampi({ password: 'abc', ripeti: 'abd' }), { password: 'account.errore.password_corta', ripeti: 'account.errore.password_diverse' });
  assert.deepEqual(validaCampi({ password: 'abcdefgh' }), {});
});

test('statoPromemoria: the stored visit, or a new one starting now', () => {
  assert.deepEqual(statoPromemoria(null, 1000), { inizio: 1000, mostrato: false });
  assert.deepEqual(statoPromemoria('rotto', 1000), { inizio: 1000, mostrato: false });
  assert.deepEqual(statoPromemoria(JSON.stringify({ inizio: 400, mostrato: true }), 1000), { inizio: 400, mostrato: true });
  assert.deepEqual(statoPromemoria(JSON.stringify({ inizio: 5000 }), 1000), { inizio: 1000, mostrato: false }); // from the future
});

test('decidiPromemoria (fake clock): after 10 minutes, once, signed out, with a ♡ or the cart, no dialog open, not in the journey', () => {
  const base = { inizio: 0, mostrato: false, dentro: false, haQuadri: true, dialogoAperto: false, viaggio: false };
  assert.deepEqual(decidiPromemoria({ ...base, ora: 0 }), { azione: 'aspetta', tra: PROMEMORIA_DOPO_MS });
  assert.deepEqual(decidiPromemoria({ ...base, ora: 9 * 60 * 1000 }), { azione: 'aspetta', tra: 60 * 1000 });
  assert.deepEqual(decidiPromemoria({ ...base, ora: PROMEMORIA_DOPO_MS }), { azione: 'mostra' });
  assert.deepEqual(decidiPromemoria({ ...base, ora: PROMEMORIA_DOPO_MS, dialogoAperto: true }), { azione: 'aspetta', tra: PROMEMORIA_RIPROVA_MS });
  assert.deepEqual(decidiPromemoria({ ...base, ora: PROMEMORIA_DOPO_MS, nascosta: true }), { azione: 'aspetta', tra: PROMEMORIA_RIPROVA_MS });
  assert.deepEqual(decidiPromemoria({ ...base, ora: PROMEMORIA_DOPO_MS, haQuadri: false }), { azione: 'aspetta', tra: PROMEMORIA_RIPROVA_MS });
  assert.deepEqual(decidiPromemoria({ ...base, ora: PROMEMORIA_DOPO_MS, mostrato: true }), { azione: 'mai' });
  assert.deepEqual(decidiPromemoria({ ...base, ora: PROMEMORIA_DOPO_MS, dentro: true }), { azione: 'mai' });
  assert.deepEqual(decidiPromemoria({ ...base, ora: PROMEMORIA_DOPO_MS, viaggio: true }), { azione: 'mai' });
});

test('dataItaliana', () => {
  assert.equal(dataItaliana('2026-12-02T12:00:00Z'), '2 dicembre 2026');
  assert.equal(dataItaliana('x'), '');
});

test('the link with a temporary password: read back as written, also with a plus in the email', () => {
  const accesso = { email: 'maria+quadri@example.com', password: 'kmtr-8362-bxqa-4759-hjkm' };
  const link = linkProvvisorio('https://sito.example', accesso);
  assert.equal(new URL(link).search, '', 'nothing a server would see');
  assert.deepEqual(leggiLinkProvvisorio(link), { tipo: 'provvisoria', ...accesso });
  assert.equal(leggiLinkProvvisorio('https://sito.example/accedi/#provvisoria=abc&email=maria+quadri@example.com').email, accesso.email);
  for (const altro of ['https://sito.example/accedi/', 'https://sito.example/accedi/#richiesta=1', 'https://sito.example/accedi/#provvisoria=abc', 'https://sito.example/accedi/#email=a@b.it', 'no']) {
    assert.equal(leggiLinkProvvisorio(altro), null);
  }
});

test('the link that confirms an email (0.9.1-T11): the token after the #, nothing else is read', () => {
  const token = 'a1'.repeat(32);
  const link = linkConferma('https://sito.example', token);
  assert.equal(link, `https://sito.example/accedi/#conferma=${token}`);
  assert.deepEqual(leggiLinkConferma(link), { tipo: 'conferma_email', token });
  for (const altro of ['https://sito.example/accedi/', `${link}0`, 'https://sito.example/accedi/#conferma=', 'x']) assert.equal(leggiLinkConferma(altro), null, altro);
});
