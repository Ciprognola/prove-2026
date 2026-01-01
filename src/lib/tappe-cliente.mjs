// The same journey as Posta's (tappe.mjs, D388), as the customer reads it in their
// request (0.9.1-T7, D393). The Worker works it out from the same rows with the same
// function, so the two never disagree; this file only leaves out what is Marina's
// (her 14 days, an email that did not leave) and says whose turn it is for the
// customer. Pure: no DOM, no network.
import { mancaIndirizzo } from './indirizzo.mjs';
import { chiaveProssimo, coseDi, percorsoAcquisto } from './tappe.mjs';

/**
 * Where each thing of a request is, what waits for the customer first; empty for a message, and
 * when all of it ended without a sale.
 * @param {string} tipo
 * @param {object} riga the stored request, with `offerte`, `spedizioni`, `indirizzi`, `inviate` and `scritti`
 * @returns {{ tappa: number, cosa: string, modo: string, metodo: string | null, titoli: string[], importo: number }[]}
 */
export function percorsoCliente(tipo, riga, ora) {
  if (tipo === 'messaggio') return [];
  const sue = (riga.inviate ?? []).filter((r) => r.tipo !== 'superata');
  // Hers is the last word: with a chat (D410) they may have answered already.
  const risposto = sue.length > 0 && !(riga.scritti ?? []).some((s) => !sue.some((r) => dopo(r, s)));
  // Their last yes or no, unless she has answered since. Giving up a purchase ends it at once (D486): only a commission waits for her.
  const scelta = (riga.scritti ?? []).filter((s) => s.scelta).reduce((a, b) => (a && dopo(a, b) ? a : b), null);
  const rinunciato = tipo === 'commissione' && scelta?.scelta === 'rinuncia' && !sue.some((r) => dopo(r, scelta));
  const manca = mancaIndirizzo(tipo === 'commissione' ? [riga] : (riga.offerte ?? []), Boolean(riga.indirizzi));
  return percorsoAcquisto({ cose: coseDi(tipo, riga) }, ora)
    .gruppi.map(({ tappa, cosa, modo, metodo, titoli, importo }) => ({ tappa, cosa: perCliente(cosa, { risposto, rinunciato, manca: manca && modo !== 'ritiro' }), modo, metodo, titoli, importo }))
    .sort((a, b) => Number(toccaAlCliente(b)) - Number(toccaAlCliente(a)));
}

const dopo = (a, b) => new Date(a.creato_il) > new Date(b.creato_il);

function perCliente(cosa, { risposto, rinunciato, manca }) {
  // She wrote without deciding yet: there is something to read.
  if (cosa === 'rispondi' && risposto) return 'risposto';
  // They gave up: until she closes it, the site must not ask them to pay (they still can).
  if (cosa === 'attesa' && rinunciato) return 'rinunciato';
  // First where it goes, then how to pay (0.9.2-T3, D447).
  if (cosa === 'attesa' && manca) return 'indirizzo';
  // Her 14 days are her own business: they said they paid, and she still has to look.
  if (cosa === 'scaduta_pagata') return 'pagamento';
  return cosa;
}

/** Everything `percorsoCliente` can answer. Each has its words in docs/copy-it.md, `account.percorso.adesso.*` and `.poi.*`. */
export const COSE_CLIENTE = ['rispondi', 'risposto', 'indirizzo', 'attesa', 'rinunciato', 'pagamento', 'inizia', 'dipingi', 'prepara', 'spedisci', 'viaggio', 'consegnato'];
export const chiaveCosa = chiaveProssimo;
/** What comes next after a payment depends on how it was sent: a transfer takes days, PayPal hours. */
export const chiavePoi = (g) => (g.cosa === 'pagamento' && g.metodo ? `pagamento.${g.metodo}` : chiaveCosa(g));

/** True when the next move is the customer's. */
export const toccaAlCliente = ({ cosa, modo }) => ['risposto', 'indirizzo', 'attesa'].includes(cosa) || (cosa === 'viaggio' && modo === 'ritiro');
