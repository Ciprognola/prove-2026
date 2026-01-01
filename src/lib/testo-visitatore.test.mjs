import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emailValida, nomePerSaluto, suPiuRighe, suUnaRiga } from './testo-visitatore.mjs';
import { validateContact } from './contact-validation.mjs';
import { validateRichiesta } from './richiesta-validation.mjs';

test('one plain address, ordinary ones included', () => {
  for (const si of ['maria@example.com', ' maria@example.com ', 'm.rossi+casa@mail.example.co.uk', "o'neil_1@example.it", 'niccolò@città.it', 'a@b.xn--p1ai', 'a@1-2.example']) assert.ok(emailValida(si), si);
});

test('what a mail program would read as another address, or as several, is refused', () => {
  for (const no of [
    '', 'maria', 'maria@example', 'a@b@c.it', 'x<maria@example.com>', '"x"maria@example.com', 'a@b.it,maria@example.com', 'a@b.it;c@d.it', '(x)maria@example.com', 'maria@example.com(x)',
    'maria@[127.0.0.1].it', 'maria@example..com', 'maria@.example.com', 'maria@example.com.', 'maria@-example.com', 'ma\\ria@example.com', 'a:b@example.com', 'ma\u0000ria@example.com',
    'ma\u200bria@example.com', 'ma\nria@example.com', `${'a'.repeat(250)}@example.com`, null, {}, ['a@b.it'],
  ]) assert.equal(emailValida(no), false, JSON.stringify(no));
});

test('a very long address is judged at once', () => {
  const inizio = performance.now();
  emailValida(`a@${'a-'.repeat(5000)}`);
  emailValida(`a@${'a.'.repeat(120)}`);
  assert.ok(performance.now() - inizio < 200);
});

test('a name is one line; a message keeps its lines; neither keeps what Postgres refuses', () => {
  assert.equal(suUnaRiga(' Mario\r\nEmail: falsa@example.com\u2028Totale: 1 €\u0000 '), 'Mario Email: falsa@example.com Totale: 1 €');
  assert.equal(suUnaRiga('Mario \u202eoiraM'), 'Mario oiraM');
  assert.equal(suPiuRighe('Ciao,\n\tcome va?\u0000\u0007\ud83d'), 'Ciao,\n\tcome va?\ufffd');
  assert.equal(suPiuRighe('🎨 bello'), '🎨 bello');
  assert.equal(suUnaRiga(5), '');

  const { values } = validateContact({ name: 'Mario\nEmail: falsa@example.com', email: 'm@example.com', message: 'Uno\nDue\u0000', page: '/x\n/y' });
  assert.deepEqual(values, { name: 'Mario Email: falsa@example.com', email: 'm@example.com', message: 'Uno\nDue', page: '/x /y' });
  const richiesta = validateRichiesta({ name: 'M\nN', email: 'm@example.com', message: 'a\u0000b', quadri: [{ slug: 'maiko', domanda: 'Pesa\u0000?' }] });
  assert.deepEqual([richiesta.values.name, richiesta.values.message, richiesta.values.quadri[0].domanda], ['M N', 'ab', 'Pesa?']);
  assert.equal(validateContact({ name: '\u0000\n', email: 'm@example.com', message: 'x' }).errors.name, 'required');
});

test('a greeting never carries a link, an address or a number', () => {
  for (const si of ['Maria', "Anna Maria D'Angelo", 'José-Luis', 'G. Rossi', 'Marina M.']) assert.equal(nomePerSaluto(si), si);
  for (const no of ['Premio su https://evil.example', 'evil.example', 'apri www.evil.it', 'a@b.it', 'chiama 0900 123', '', null]) assert.equal(nomePerSaluto(no), '', String(no));
});
