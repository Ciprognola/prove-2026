// The email about a shipment (0.8-T2, D307): pure, plain text, Italian. Marina's
// inbox prepares it, she edits it, and it leaves as it is, like her answers (D290).
// It never holds the delivery address (D343).
import { componi } from './account.mjs';
import { nomeCorriere, paginaCorriere } from './spedizioni.mjs';

/** The step in the copy keys: "ready" is said differently for a pick-up and a delivery by hand. */
export const chiavePasso = (modo, stato) => (stato === 'pronta' ? `pronta.${modo}` : stato);

/** The steps that normally tell the buyer; the others only if she asks for it. */
export const conEmail = (stato) => stato === 'spedita' || stato === 'pronta';

/**
 * @param {{ modo: string, stato: string, corriere?: string | null, codice?: string | null, link?: string | null }} spedizione
 * @param {{ nome: string, titoli: string[], link?: string | null }} richiesta `titoli`: empty for a commission; `link`: the request in the buyer's profile
 * @param {Record<string, string>} testi
 * @returns {{ oggetto: string, corpo: string }}
 */
export function componiSpedizione(spedizione, { nome, titoli, link = null }, testi) {
  const tx = (chiave, valori) => componi(testi[`email.${chiave}`], valori);
  const passo = chiavePasso(spedizione.modo, spedizione.stato);
  const tuo = tx(titoli.length > 1 ? 'spedizione.tuoi' : 'spedizione.tuo');
  const blocchi = [tx('risposta.saluto', { nome }), tx(`spedizione.testo.${passo}`, { cosa: titoli.length > 0 ? titoli.map((t) => `«${t}»`).join(', ') : tuo })];
  if (spedizione.stato === 'spedita') {
    const righe = [];
    if (spedizione.corriere) righe.push(tx('spedizione.corriere', { corriere: nomeCorriere(spedizione.corriere) }));
    if (spedizione.codice) righe.push(tx('spedizione.codice', { codice: spedizione.codice }));
    const pagina = paginaCorriere(spedizione);
    if (pagina) righe.push(tx('spedizione.segui', { link: pagina }));
    if (righe.length > 0) blocchi.push(righe.join('\n'));
  }
  blocchi.push(link ? tx('spedizione.profilo', { link }) : tx('risposta.rispondi'), tx('risposta.firma'));
  return { oggetto: tx(`spedizione.oggetto.${passo}`, { cosa: tuo }), corpo: blocchi.join('\n\n') };
}
