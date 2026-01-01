// The same journey as Posta's (tappe.mjs, D388), as the customer reads it in their
// request (0.9.1-T7, D393). The Worker works it out from the same rows with the same
// function, so the two never disagree; this file only leaves out what is Marina's
// (her 14 days, an email that did not leave) and says whose turn it is for the
// customer. Pure: no DOM, no network.
import { chiaveProssimo, coseDi, percorsoAcquisto } from './tappe.mjs';

/**
 * Where each thing of a request is, what waits for the customer first; empty for a message, and
 * when all of it ended without a sale.
 * @param {string} tipo
 * @param {object} riga the stored request, with `offerte`, `spedizioni`, `indirizzi`, `inviate` and `scritti`
 * @returns {{ tappa: number, cosa: string, modo: string, titoli: string[], importo: number }[]}
 */
export function percorsoCliente(tipo, riga, ora) {
  if (tipo === 'messaggio') return [];
  const indirizzo = Boolean(riga.indirizzi);
  const sue = (riga.inviate ?? []).filter((r) => r.tipo !== 'superata');
  const risposto = sue.length > 0;
  // Their last yes or no, unless she has answered since. A no is only possible while one thing waits (D377).
  const scelta = (riga.scritti ?? []).filter((s) => s.scelta).reduce((a, b) => (a && dopo(a, b) ? a : b), null);
  const rinunciato = scelta?.scelta === 'rinuncia' && !sue.some((r) => dopo(r, scelta));
  return percorsoAcquisto({ cose: coseDi(tipo, riga), indirizzo }, ora)
    .gruppi.map(({ tappa, cosa, modo, titoli, importo }) => ({ tappa, cosa: perCliente(cosa, { modo, indirizzo, risposto, rinunciato }), modo, titoli, importo }))
    .sort((a, b) => Number(toccaAlCliente(b)) - Number(toccaAlCliente(a)));
}

const dopo = (a, b) => new Date(a.creato_il) > new Date(b.creato_il);

function perCliente(cosa, { modo, indirizzo, risposto, rinunciato }) {
  // She wrote without deciding yet: there is something to read.
  if (cosa === 'rispondi' && risposto) return 'risposto';
  // They gave up: until she closes it, the site must not ask them to pay (they still can).
  if (cosa === 'attesa' && rinunciato) return 'rinunciato';
  // Her 14 days are her own business: they said they paid, and she still has to look.
  if (cosa === 'scaduta_pagata') return 'pagamento';
  // She sees it when the parcel is ready; the customer can write it as soon as they have paid.
  if (cosa === 'prepara' && modo === 'spedizione' && !indirizzo) return 'indirizzo';
  return cosa;
}

/** Everything `percorsoCliente` can answer. Each has its words in docs/copy-it.md, `account.percorso.adesso.*` and `.poi.*`. */
export const COSE_CLIENTE = ['rispondi', 'risposto', 'attesa', 'rinunciato', 'pagamento', 'indirizzo', 'prepara', 'spedisci', 'viaggio', 'consegnato'];
export const chiaveCosa = chiaveProssimo;

/** True when the next move is the customer's. */
export const toccaAlCliente = ({ cosa, modo }) => ['risposto', 'attesa', 'indirizzo'].includes(cosa) || (cosa === 'viaggio' && modo === 'ritiro');
