// The journey of a purchase in Marina's inbox (0.9.1-T5, D388, ADR-015): which of
// the steps each painting is at, who moves next, and the one thing to do.
// It stores nothing: every step is read from the offer's or the commission's
// state, the payment the buyer declared and the shipment. Pure: no DOM, no network.
import { modoDi } from './indirizzo.mjs';
import { domandaAperta, pagamentoDaControllare, statoOfferta } from './offerte.mjs';
import { totaleDi } from './spedizioni.mjs';

export const TAPPE = ['richiesta', 'risposta', 'pagamento', 'spedizione', 'consegna'];
/** A commission is painted between the payment and the delivery (0.9.5-T6, D512). */
const TAPPE_COMMISSIONE = ['richiesta', 'risposta', 'pagamento', 'dipinto', 'spedizione', 'consegna'];
export const tappeDi = (tipo) => (tipo === 'commissione' ? TAPPE_COMMISSIONE : TAPPE);

/**
 * What can come next, the most urgent first → who moves. `null`: nobody, it is over.
 * Each has its words in docs/copy-it.md, `area.posta.prossimo.*`.
 */
export const PROSSIMI = {
  pagamento: 'te',
  scaduta_pagata: 'te',
  rispondi: 'te',
  scritto: 'te',
  domanda: 'te',
  email_ferma: 'te',
  prepara: 'te',
  spedisci: 'te',
  inizia: 'te',
  dipingi: 'te',
  viaggio: 'cliente',
  attesa: 'cliente',
  consegnato: null,
  rinunciata: null,
  superata: null,
  scaduta: null,
  rifiutata: null,
};
const ORDINE = Object.keys(PROSSIMI);
const primo = (parole) => parole.reduce((a, b) => (ORDINE.indexOf(b) < ORDINE.indexOf(a) ? b : a));
/** Closed without a sale: no step to draw. */
const SENZA_VENDITA = ['superata', 'scaduta', 'rifiutata', 'rinunciata'];

/**
 * One painting, or a commission, as the list and the open request describe it.
 * @typedef {{ titolo: string | null, stato: string, importo_eur?: number | null, pagamento_il?: string | null, pagamento_metodo?: string | null, pagabile_fino?: string | null,
 *   domanda?: boolean, modo: string, passo: string | null, daDipingere?: boolean }} Cosa `importo_eur`: all they pay, the shipping too (D401); `passo`: the shipment's step; `pagabile_fino`: only an offer has it; `daDipingere`: a commission, which has its own steps
 */

/** What a stored request buys, as `Cosa`s: for Posta and for the customer's page (tappe-cliente.mjs). */
export function coseDi(tipo, riga) {
  const cosa = (c, titolo, importo, altro) => ({ titolo, stato: c.stato, importo_eur: totaleDi({ importo_eur: importo, spedizione_eur: c.spedizione_eur }), pagamento_il: c.pagamento_il ?? null, pagamento_metodo: c.pagamento_metodo ?? null, modo: modoDi(c), passo: c.spedizioni?.stato ?? null, ...altro });
  if (tipo === 'commissione') return [cosa({ ...riga, stato: riga.stato ?? 'inviata' }, null, riga.importo_eur ?? riga.stima_eur, { daDipingere: true })];
  return (riga.offerte ?? []).map((o) => cosa(o, o.titolo, o.importo_eur ?? o.offerta_eur ?? o.prezzo_eur, { pagabile_fino: o.pagabile_fino ?? null, domanda: domandaAperta(o) }));
}

/** Where one painting is: `tappa` is the step under way in its `tappeDi`, their number when all are done. */
export function tappaDi(cosa, ora) {
  // A commission has no 14 days: only an offer runs out.
  const stato = cosa.pagabile_fino ? statoOfferta(cosa, ora) : cosa.stato;
  if (stato === 'inviata') return { tappa: 1, cosa: 'rispondi' };
  if (stato === 'scaduta' && pagamentoDaControllare(cosa)) return { tappa: 2, cosa: 'scaduta_pagata' };
  if (SENZA_VENDITA.includes(stato)) return { tappa: null, cosa: stato };
  if (stato !== 'pagata') return { tappa: 2, cosa: pagamentoDaControllare(cosa) ? 'pagamento' : 'attesa' };
  const consegna = cosa.daDipingere ? 4 : 3;
  if (cosa.passo === 'consegnata') return { tappa: consegna + 2, cosa: 'consegnato' };
  if (cosa.passo === 'spedita' || cosa.passo === 'pronta') return { tappa: consegna + 1, cosa: 'viaggio' };
  if (cosa.passo === 'preparazione') return { tappa: consegna, cosa: 'spedisci' };
  if (cosa.daDipingere) return { tappa: 3, cosa: cosa.passo === 'pittura' ? 'dipingi' : 'inizia' };
  return { tappa: consegna, cosa: 'prepara' };
}

/**
 * The journey of one request.
 * @param {{ cose: Cosa[], scritto?: boolean, emailFerma?: boolean }} richiesta
 *   `scritto`: the last word is the customer's
 * @returns {{ gruppi: object[], chiusi: { titolo: string | null, cosa: string }[], prossimo: { cosa: string, chi: 'te' | 'cliente' | null, modo: string, fino: string | null }, sezione: 'te' | 'cliente' | 'conclusi' }}
 *   `gruppi`: the paintings at the same point together, the most urgent first; `chiusi`: those that ended without a sale
 */
export function percorsoAcquisto({ cose, scritto = false, emailFerma = false }, ora) {
  const punti = cose.map((c) => ({ ...tappaDi(c, ora), modo: c.modo, metodo: c.pagamento_metodo ?? null, titolo: c.titolo, importo: Number(c.importo_eur) || 0, fino: c.pagabile_fino ?? null }));
  const gruppi = new Map();
  for (const p of punti.filter((x) => x.tappa !== null)) {
    const chiave = `${p.cosa}/${p.modo}`;
    const g = gruppi.get(chiave) ?? { tappa: p.tappa, cosa: p.cosa, chi: PROSSIMI[p.cosa], modo: p.modo, metodo: p.metodo, titoli: [], importo: 0, fino: p.fino };
    // Paid one with a transfer and one with PayPal: neither time is the right one.
    if (p.metodo !== g.metodo) g.metodo = null;
    if (p.titolo) g.titoli.push(p.titolo);
    g.importo += p.importo;
    if (p.fino && new Date(p.fino) < new Date(g.fino)) g.fino = p.fino;
    gruppi.set(chiave, g);
  }
  const inFila = [...gruppi.values()].sort((a, b) => ORDINE.indexOf(a.cosa) - ORDINE.indexOf(b.cosa));
  const parole = [
    ...punti.map((p) => p.cosa),
    ...(scritto ? ['scritto'] : []),
    ...(cose.some((c) => c.domanda) ? ['domanda'] : []),
    ...(emailFerma ? ['email_ferma'] : []),
  ];
  const cosa = parole.length > 0 ? primo(parole) : 'rifiutata';
  const suo = inFila.find((g) => g.cosa === cosa) ?? inFila[0];
  const chi = PROSSIMI[cosa];
  return {
    gruppi: inFila,
    chiusi: punti.filter((p) => p.tappa === null).map(({ titolo, cosa: come }) => ({ titolo, cosa: come })),
    prossimo: { cosa, chi, modo: suo?.modo ?? 'spedizione', fino: cosa === 'attesa' ? (suo?.fino ?? null) : null },
    sezione: chi ?? 'conclusi',
  };
}

/** Something paid and not delivered whose request is filed away (D316): the same card, from `consegne`. */
export const voceDaConsegna = (c) => ({
  tipo: c.tipo,
  id: c.id,
  nome: c.nome,
  data: c.dal,
  sintesi: c.cose.map((o) => o.titolo).filter(Boolean).join(', '),
  posta: 'archiviata',
  cose: c.cose.map((o) => ({ titolo: o.titolo, stato: 'pagata', modo: o.modo, passo: o.stato, daDipingere: c.tipo === 'commissione' })),
});

/**
 * The purchases of the inbox, each with its `percorso`, under who has to move:
 * payments to check first, then the newest. What is filed away but not delivered joins them.
 * @param {{ voci: object[], consegne?: object[] }} posta
 */
export function acquistiInOrdine({ voci, consegne = [] }, ora) {
  const presenti = new Set(voci.map((v) => v.id));
  const tutte = [...voci.filter((v) => v.tipo !== 'messaggio'), ...consegne.filter((c) => !presenti.has(c.id)).map(voceDaConsegna)]
    .map((v) => ({ ...v, percorso: percorsoAcquisto(v, ora) }));
  const urgente = (v) => (['pagamento', 'scaduta_pagata'].includes(v.percorso.prossimo.cosa) ? 0 : 1);
  tutte.sort((a, b) => urgente(a) - urgente(b) || new Date(b.data).getTime() - new Date(a.data).getTime());
  const sezione = (nome) => tutte.filter((v) => v.percorso.sezione === nome);
  return { te: sezione('te'), cliente: sezione('cliente'), conclusi: sezione('conclusi') };
}

/** The words of a next step in `area.posta.prossimo.*`: leaving and travelling are said by how it travels. */
export const chiaveProssimo = ({ cosa, modo }) => (cosa === 'viaggio' || cosa === 'spedisci' ? `${cosa}.${modo}` : cosa);

/** The name of a step: a painting that is not shipped gets ready instead. */
export const chiaveTappa = (tappa, modo) => (tappa === 'spedizione' && modo !== 'spedizione' ? 'pronto' : tappa);
