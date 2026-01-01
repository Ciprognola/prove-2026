import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FILE_DIMMI, preparaDimmi, testoDimmi } from './pubblica-dimmi.mjs';
import { componiConfiguratore, componiTecnicheAltre, parteConfiguratore, parteTecnicheAltre } from '../src/lib/editor-dimmi.mjs';

const testo = (chiave) => readFileSync(FILE_DIMMI[chiave].replace('src/data/', 'src/data/prova/'), 'utf8');
const configuratore = JSON.parse(testo('configuratore'));
const altre = JSON.parse(testo('tecniche-altre'));
/** As Postgres gives a jsonb back: the keys in another order. */
const daJsonb = (v) => (Array.isArray(v) ? v.map(daJsonb) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1)).map(([k, x]) => [k, daJsonb(x)])) : v);
const nuovoConfiguratore = (cambia = () => {}) => {
  const parte = parteConfiguratore(configuratore);
  cambia(parte);
  return componiConfiguratore(configuratore, parte);
};

test('the committed files are in the layout the lane writes', () => {
  assert.equal(testoDimmi(configuratore), testo('configuratore'));
  assert.equal(testoDimmi(altre), testo('tecniche-altre'));
  for (const file of Object.values(FILE_DIMMI)) assert.equal(testoDimmi(JSON.parse(readFileSync(file, 'utf8'))), readFileSync(file, 'utf8'));
});

test('a price change touches the version and one line', () => {
  const dati = daJsonb(nuovoConfiguratore((p) => { p.tele[1].base = 275; }));
  const { file, testo: nuovo } = preparaDimmi({ chiave: 'configuratore', dati }, configuratore);
  assert.equal(file, 'src/data/dimmi-configuratore.json');
  const prima = testo('configuratore').split('\n');
  assert.equal(nuovo.split('\n').filter((r, i) => r !== prima[i]).length, 2);
  assert.equal(JSON.parse(nuovo).tele[1].base, 275);
});

test('a new method and one switched off are written', () => {
  const voci = parteTecnicheAltre(altre);
  voci[0].offerta = false;
  const nome = 'Olio "su" legno --- ${{ secrets.X }} $(x)';
  const dati = daJsonb(componiTecnicheAltre(altre, [...voci, { nome, aspetto: 'olio', tono: null, offerta: true }]));
  const { testo: nuovo } = preparaDimmi({ chiave: 'tecniche-altre', dati }, altre);
  const tecniche = JSON.parse(nuovo).tecniche;
  assert.equal(tecniche[0].offerta, false);
  assert.equal(tecniche.at(-1).nome, nome);
  assert.match(tecniche.at(-1).id, /^[a-z0-9-]+$/);
});

test('an old, a wrong or a wider change is refused', () => {
  const rifiuto = (dati, chiave = 'configuratore') => preparaDimmi({ chiave, dati }, chiave === 'tecniche-altre' ? altre : configuratore).rifiuto;
  assert.match(rifiuto(configuratore), /nel frattempo/i);
  assert.match(rifiuto(nuovoConfiguratore((p) => { p.tele[1].base = -1; })), /non sono valide/);
  for (const cambia of [
    (d) => { d.consegnaManoKm = 500; },
    (d) => { d.nota = 'x'; },
    (d) => { d.extra = 1; },
    (d) => { d.tele[0].extra = 1; },
    (d) => { d.tecniche[0].campione = 'https://altrove.example/x.png'; },
    (d) => { delete d.valuta; },
    (d) => { d.tele = null; },
    (d) => { d.tecniche = [null]; },
  ]) {
    const dati = nuovoConfiguratore();
    cambia(dati);
    assert.match(rifiuto(dati), /non sono valide/, cambia.toString());
  }
  assert.match(rifiuto({}), /./);
  assert.match(rifiuto({ versione: 99 }, 'tecniche-altre'), /non sono valide/);
  assert.match(rifiuto({ ...altre, versione: 99, tecniche: altre.tecniche.slice(1) }, 'tecniche-altre'), /non sono valide/);
  for (const chiave of ['../x', 'toString', 'dimmi-domande']) assert.match(preparaDimmi({ chiave, dati: {} }, {}).rifiuto, /non sono valide/);
});
