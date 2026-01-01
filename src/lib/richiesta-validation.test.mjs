import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leggiImporto, validateRichiesta } from './richiesta-validation.mjs';

const VALID = { name: 'Mario', email: 'mario@example.com', message: 'Ciao!', quadri: ['everest'], page: '/in-vendita', paese: 'IT', citta: 'Roma', via: 'Via Roma 1', cap: '00100', provincia: 'RM' };

test('accepts a well-formed request and trims values', () => {
  const result = validateRichiesta({ ...VALID, name: '  Mario ', message: ' Ciao! ' });
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, { name: undefined, email: undefined, message: undefined, quadri: undefined, page: undefined });
  assert.deepEqual(result.values, { name: 'Mario', email: 'mario@example.com', message: 'Ciao!', quadri: [{ slug: 'everest', offerta_eur: null, domanda: null }], page: '/in-vendita', luogo: { paese: 'IT', citta: 'Roma', indirizzo: { destinatario: 'Mario', via: 'Via Roma 1', cap: '00100', citta: 'Roma', provincia: 'RM', paese: 'IT', telefono: null, note: null } } });
});

test('the message is optional: missing or blank becomes null', () => {
  assert.equal(validateRichiesta({ ...VALID, message: undefined }).values.message, null);
  const blank = validateRichiesta({ ...VALID, message: '   ' });
  assert.equal(blank.valid, true);
  assert.equal(blank.values.message, null);
});

test('a message over 4000 characters is too_long', () => {
  assert.equal(validateRichiesta({ ...VALID, message: 'x'.repeat(4000) }).valid, true);
  assert.equal(validateRichiesta({ ...VALID, message: 'x'.repeat(4001) }).errors.message, 'too_long');
});

test('name and email follow the contact rules', () => {
  assert.equal(validateRichiesta({ ...VALID, name: '' }).errors.name, 'required');
  assert.equal(validateRichiesta({ ...VALID, name: 'x'.repeat(101) }).errors.name, 'too_long');
  assert.equal(validateRichiesta({ ...VALID, email: '' }).errors.email, 'required');
  assert.equal(validateRichiesta({ ...VALID, email: 'nope' }).errors.email, 'email_invalid');
  assert.equal(validateRichiesta({ ...VALID, email: `${'a'.repeat(250)}@b.it` }).errors.email, 'too_long');
});

test('page over 200 characters is too_long, empty becomes null', () => {
  assert.equal(validateRichiesta({ ...VALID, page: 'x'.repeat(201) }).errors.page, 'too_long');
  assert.equal(validateRichiesta({ ...VALID, page: '' }).values.page, null);
});

test('quadri: required, array of slugs only', () => {
  for (const quadri of [undefined, null, [], 'everest']) {
    assert.equal(validateRichiesta({ ...VALID, quadri }).errors.quadri, 'required', JSON.stringify(quadri));
  }
  for (const quadri of [[1], ['Everest'], ['a b'], [''], ['x'.repeat(121)], [null], [{}]]) {
    assert.equal(validateRichiesta({ ...VALID, quadri }).errors.quadri, 'invalid', JSON.stringify(quadri));
  }
});

test('quadri: duplicates are collapsed, 20 allowed, 21 distinct are too_many', () => {
  const dup = validateRichiesta({ ...VALID, quadri: ['a', 'b', 'a'] });
  assert.equal(dup.valid, true);
  assert.deepEqual(dup.values.quadri.map((q) => q.slug), ['a', 'b']);
  const slugs = (n) => Array.from({ length: n }, (_, i) => `quadro-${i}`);
  assert.equal(validateRichiesta({ ...VALID, quadri: slugs(20) }).valid, true);
  assert.equal(validateRichiesta({ ...VALID, quadri: slugs(21) }).errors.quadri, 'too_many');
});

test('non-string input does not throw', () => {
  const result = validateRichiesta({ name: 5, email: null, message: {}, quadri: 'x', page: [] });
  assert.equal(result.valid, false);
  assert.equal(result.errors.name, 'required');
});

test('an offer and a question per painting; what is wrong is named by painting', () => {
  const ok = validateRichiesta({ ...VALID, quadri: [{ slug: 'a', offerta_eur: 120.5, domanda: ' Ciao? ' }, { slug: 'b', offerta_eur: null, domanda: '  ' }, 'c'] });
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.values.quadri, [
    { slug: 'a', offerta_eur: 120.5, domanda: 'Ciao?' },
    { slug: 'b', offerta_eur: null, domanda: null },
    { slug: 'c', offerta_eur: null, domanda: null },
  ]);
  const no = validateRichiesta({ ...VALID, quadri: [{ slug: 'a', offerta_eur: Number.NaN }, { slug: 'b', offerta_eur: 0.001 }, { slug: 'c', domanda: 'x'.repeat(1001) }, 'd'] });
  assert.equal(no.valid, false);
  assert.deepEqual(no.errors.dettagli, { a: { offerta: 'invalid' }, b: { offerta: 'invalid' }, c: { domanda: 'too_long' } });
});

test('leggiImporto reads amounts as Italians write them', () => {
  for (const [testo, atteso] of [['', null], ['  ', null], [undefined, null], ['200', 200], ['1.250', 1250], ['1.250,50', 1250.5], ['1250,5', 1250.5], ['150.50', 150.5], ['€ 200', 200], ['200 euro', 200], ['1.234.567', 1234567]]) {
    assert.equal(leggiImporto(testo), atteso, String(testo));
  }
  for (const testo of ['duecento', '-5', '1,234,567', '12a', '1.25.0', '10,123']) assert.ok(Number.isNaN(leggiImporto(testo)), testo);
});

test('where the painting goes: the country alone or the whole address, in Europe (D390, D400, D446)', () => {
  const prova = (campi, opzioni) => validateRichiesta({ ...VALID, ...campi }, opzioni);
  const sbagli = (campi, opzioni) => Object.fromEntries(Object.entries(prova(campi, opzioni).errors).filter(([, v]) => v));
  assert.deepEqual(sbagli({ paese: '', citta: ' ' }), { paese: 'manca', citta: 'manca' });
  assert.deepEqual(sbagli({ paese: 'US', citta: 'x'.repeat(101) }), { paese: 'sbagliato', citta: 'lungo' });
  assert.deepEqual(sbagli({ via: '', provincia: '', telefono: 'boh' }), { via: 'manca', provincia: 'manca', telefono: 'sbagliato' });
  const francia = prova({ paese: 'FR', citta: ' Lione ', cap: '', provincia: '', note: 'Citofono Rossi' });
  assert.deepEqual(francia.values.luogo, { paese: 'FR', citta: 'Lione', indirizzo: { destinatario: 'Mario', via: 'Via Roma 1', cap: null, citta: 'Lione', provincia: null, paese: 'FR', telefono: null, note: 'Citofono Rossi' } });
  assert.deepEqual(sbagli({ name: '' }), { name: 'required' });
  const niente = { via: '', cap: '', citta: '', provincia: '' };
  assert.deepEqual(prova({ ...niente, paese: 'FR' }).values.luogo, { paese: 'FR', citta: null, indirizzo: null });
  assert.deepEqual(sbagli({ ...niente, paese: 'IT', citta: 'Roma' }), { via: 'manca', cap: 'manca', provincia: 'manca' }, 'started, it is asked for whole');
  // A request a browser kept from before: nothing, or the country and the town only.
  const vecchia = { via: undefined, cap: undefined, provincia: undefined };
  assert.equal(prova({ ...vecchia, paese: undefined, citta: undefined }, { luogoFacoltativo: true }).values.luogo, null);
  assert.deepEqual(prova({ ...vecchia, paese: 'FR', citta: 'Lione' }, { luogoFacoltativo: true }).values.luogo, { paese: 'FR', citta: 'Lione', indirizzo: null });
  assert.deepEqual(sbagli({ ...vecchia, paese: 'FR', citta: '' }, { luogoFacoltativo: true }), {});
});
