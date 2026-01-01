import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { esempiTecniche, telaOffertaVicina, togliNonOfferte } from './offerta-dimmi.mjs';
import { validaRisposte } from './commissione-validation.mjs';
import { vistaDomanda } from './percorso.mjs';
import { stimaPrezzo } from './prezzo.mjs';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf-8'));
const domande = read('../data/dimmi-domande.json');
const altre = read('../data/prova/tecniche-altre.json').tecniche;
const domanda = (id) => domande.domande.find((d) => d.id === id);
/** The settings with these canvases ("tondo", "verticale grande") and techniques off. */
const senza = (...nomi) => {
  const c = read('../data/prova/dimmi-configuratore.json');
  for (const t of c.tele) if (nomi.includes(t.forma) || nomi.includes(`${t.forma} ${t.misura}`)) t.offerta = false;
  for (const t of c.tecniche) if (nomi.includes(t.id)) t.offerta = false;
  return c;
};
const valori = (gruppo) => gruppo.opzioni.map((o) => o.valore);

test('the journey shows only what is offered', () => {
  const config = senza('tondo', 'verticale grande', 'acrilico');
  const vista = (forma) => vistaDomanda(domanda('q1'), { testi: {}, config, forma }).gruppi;
  assert.deepEqual(valori(vista('verticale')[0]), ['orizzontale', 'verticale']);
  assert.deepEqual(valori(vista('verticale')[1]), ['piccola', 'media']);
  assert.deepEqual(valori(vista('orizzontale')[1]), ['piccola', 'media', 'grande']);
  assert.deepEqual(valori(vista('tondo')[1]), ['piccola', 'media', 'grande'], 'a shape that is off shows the first one on offer');
  assert.deepEqual(vistaDomanda(domanda('q4'), { testi: {}, config }).opzioni.map((o) => o.valore), ['acquerello', 'olio', 'decidi']);
});

test('"Decidi tu" starts from the cheapest technique on offer', () => {
  assert.equal(stimaPrezzo(senza(), { forma: 'tondo', misura: 'media', tecnica: 'decidi' }).supplemento, 0);
  assert.equal(stimaPrezzo(senza('acquerello'), { forma: 'tondo', misura: 'media', tecnica: 'decidi' }).supplemento, 40);
});

test('a page left open, or a request kept offline, is still accepted after the change', () => {
  const risposte = { forma: 'tondo', misura: 'media', soggetto: 'persona', tecnica: 'altra', tecnicaAltra: 'collage', perChi: 'me', dove: 'nonso', quando: 'nofretta', estero: true, altro: '' };
  const spente = altre.map((t) => ({ ...t, offerta: false }));
  assert.equal(validaRisposte(risposte, { domande, configuratore: senza('tondo'), tecnicheAltre: spente, luogoFacoltativo: true }).ok, true);
  assert.equal(stimaPrezzo(senza('tondo'), { forma: 'tondo', misura: 'media', tecnicaAltra: 'collage' }).totale, 350);
});

test('the easel starts on a canvas on offer', () => {
  const nome = (config, forma, misura) => { const t = telaOffertaVicina(config, forma, misura); return `${t.forma} ${t.misura}`; };
  assert.equal(nome(senza(), 'verticale'), 'verticale media');
  assert.equal(nome(senza('verticale media'), 'verticale'), 'verticale piccola');
  assert.equal(nome(senza('verticale'), 'verticale'), 'orizzontale media');
});

test('a saved draft loses only the answers no longer offered', () => {
  const bozza = (x = {}) => ({ forma: 'verticale', misura: 'grande', tecnica: 'olio', tecnicaAltra: null, dove: 'camera', ...x });
  const prova = (r, config, tecnicheAltre = altre) => [togliNonOfferte(r, { config, tecnicheAltre }), r];
  assert.deepEqual(prova(bozza(), senza()), [[], bozza()]);
  assert.deepEqual(prova(bozza(), senza('verticale grande')), [['tela'], bozza({ misura: null })]);
  assert.deepEqual(prova(bozza(), senza('verticale', 'olio')), [['tela', 'tecnica'], bozza({ forma: null, misura: null, tecnica: null })]);
  const collage = bozza({ tecnica: 'altra', tecnicaAltra: 'collage' });
  assert.deepEqual(prova({ ...collage }, senza()), [[], collage]);
  assert.deepEqual(prova({ ...collage }, senza(), altre.map((t) => ({ ...t, offerta: t.id !== 'collage' }))), [['tecnica'], bozza({ tecnica: null })]);
  assert.deepEqual(prova(bozza({ tecnica: null }), senza())[0], ['tecnica'], 'a method that left the list is asked again too');
});

test('the help line names what is really in the list', () => {
  assert.equal(esempiTecniche(altre), 'tempera, gouache o bianco e nero');
  assert.equal(esempiTecniche(altre.slice(0, 2)), 'tempera o gouache');
  assert.equal(esempiTecniche(altre.slice(0, 1)), 'tempera');
});
