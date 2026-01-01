import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTesti, renderTesti } from './generate-worker-testi.mjs';

const md = [
  '| Key | Text | Status |',
  '| --- | --- | --- |',
  '| `email.firma` | Casa di Marina | ok |',
  '| `email.campo.nome` | Nome | draft |',
  '| `dimmi.q1.titolo` | Che tela immagini? | ok |',
  '| `home.titolo` | Benvenuti | ok |',
].join('\n');

test('keeps the email.* and dimmi.* rows only', () => {
  const testi = buildTesti(md, ['email.firma', 'email.campo.nome']);
  assert.deepEqual(testi, { 'email.firma': 'Casa di Marina', 'email.campo.nome': 'Nome', 'dimmi.q1.titolo': 'Che tela immagini?' });
});

test('fails naming the missing email.* keys', () => {
  assert.throws(() => buildTesti(md, ['email.firma', 'email.campo.foto']), /email\.campo\.foto/);
});

test('renders a module exporting TESTI', () => {
  assert.match(renderTesti({ a: 'b' }), /export const TESTI = \{\s+"a": "b"\s+\};/);
});
