// The list of journeys as the PO's review page reads it (0.9.6-T3). On an invented list: the
// public test copy (ADR-022) has no docs. The real one is checked when its data are made.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { erroriElenco, leggiViaggi } from './viaggi/elenco.mjs';

const lista = (righe) => `# Every journey

## Expected behaviour to confirm

1. **First answer.** What happens. Change in 0.9.7.

# 0.9.6 · Visiting

## A. The opening

A sentence.

| ID | What one does | What should happen |
|---|---|---|
${righe}`;
const buone = '| A1 | Open the site | The house **appears** |\n| A2 | Press "Entra" | The hall |';

test('the journeys are read release by release, each with its expected behaviour', () => {
  const [conferma, rilascio] = leggiViaggi(lista(buone));
  assert.deepEqual(conferma.gruppi[0].voci, [{ id: 'OK1', cosa: 'First answer', atteso: 'What happens. Change in 0.9.7.' }]);
  assert.equal(rilascio.nome, '0.9.6');
  assert.deepEqual(rilascio.gruppi[0], {
    id: 'A', titolo: 'The opening', testo: 'A sentence.', altro: [],
    voci: [{ id: 'A1', cosa: 'Open the site', atteso: 'The house appears' }, { id: 'A2', cosa: 'Press "Entra"', atteso: 'The hall' }],
  });
  assert.deepEqual(erroriElenco([conferma, rilascio]), []);
});

test('a name used twice, a missing behaviour and an empty release are found', () => {
  assert.deepEqual(erroriElenco(leggiViaggi(lista(`${buone}\n| A1 | Again | The same |`))), ['A1: twice']);
  assert.deepEqual(erroriElenco([{ nome: '0.9.6', gruppi: [{ voci: [{ id: 'A1', cosa: 'x', atteso: '' }] }] }, { nome: '0.9.7', gruppi: [] }]), ['A1: no expected behaviour', '0.9.7: no journeys']);
});
