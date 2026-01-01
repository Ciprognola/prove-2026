// What the gestore's home works out (0.9.5-T1): how each campaign is doing, what
// came in and went out, and what to do next. Pure: no DOM, no network.
//
// `gestione` is the answer of GET /api/artista/gestione:
//   { campagne: [{ codice, nome, pagina, canale, a_pagamento, creata_il }],   the links he made, newest first
//     spese:    [{ id, giorno, importo_eur, codice, voce }],   `codice` null: not for a campaign
//     vendite:  [{ giorno, titolo, importo_eur, codice }] }   paid paintings, without the shipping;
//       `titolo` null: a commission; `codice` null: the site cannot tell
// Everything ever, not only the period: a cost is asked once.

import { codiceCampagna, giornoValido } from './visite.mjs';

/** The pages a link can open; it can also open a painting, `quadri/<slug>`. */
export const DESTINAZIONI = ['home', 'in-vendita', 'i-miei-quadri', 'dimmi-il-tuo-quadro'];
/** Where a link can be put; the words are `area.gestisci.canale.*`. */
export const CANALI = ['instagram', 'facebook', 'google', 'newsletter', 'volantino', 'altro'];
const NOME_MAX = 60;
/** Under these a number says nothing yet, so no line is made of it. */
export const SOGLIE = { giorniLinkFermo: 3, visiteSenzaRichieste: 100, richiesteMigliore: 3, giorniNewsletter: 30 };

const MS_GIORNO = 86_400_000;
const nelPeriodo = ({ da, a }) => (r) => r.giorno >= da && r.giorno <= a;
const somma = (righe) => Math.round(righe.reduce((s, r) => s + r.importo_eur, 0) * 100) / 100;
const giorniDa = (quando, ora) => Math.floor((ora - Date.parse(quando)) / MS_GIORNO);

/**
 * One line per campaign, the one with the most requests first: his links, also
 * those nobody opened yet, and the codes that arrived from links made elsewhere.
 * @param {{ chiave: string, n: number, richieste: number }[]} contate riepilogo().campagne of the same period
 */
export function campagneCon({ campagne, spese, vendite }, contate, periodo) {
  const dentro = nelPeriodo(periodo);
  const sue = new Map(campagne.map((c) => [c.codice, c]));
  for (const { chiave } of contate) if (!sue.has(chiave)) sue.set(chiave, { codice: chiave, nome: chiave, pagina: null, canale: null, a_pagamento: false, creata_il: null });
  return [...sue.values()]
    .map((c) => {
      const conto = contate.find((v) => v.chiave === c.codice);
      const mie = (r) => r.codice === c.codice;
      const vendute = vendite.filter(dentro).filter(mie);
      const costi = spese.filter(mie);
      const visite = conto?.n ?? 0;
      const richieste = conto?.richieste ?? 0;
      return {
        ...c,
        visite,
        richieste,
        ogni: richieste > 0 && visite >= richieste ? Math.round(visite / richieste) : null,
        vendite: vendute.length,
        ricavi: somma(vendute),
        spesa: somma(costi.filter(dentro)),
        /** What each request cost, in the period. */
        costoRichiesta: richieste > 0 && somma(costi.filter(dentro)) > 0 ? Math.round((somma(costi.filter(dentro)) / richieste) * 100) / 100 : null,
        /** He pays for it and never said how much. A free post needs no cost. */
        spesaManca: c.a_pagamento && costi.length === 0,
      };
    })
    .sort((a, b) => b.richieste - a.richieste || b.ricavi - a.ricavi || b.visite - a.visite || a.nome.localeCompare(b.nome));
}

/** What came in, what went out and what is left; `sciolte`: the sales no campaign can be named for. */
export function conti({ spese, vendite }, periodo) {
  const dentro = nelPeriodo(periodo);
  const vendute = vendite.filter(dentro);
  const ricavi = somma(vendute);
  const uscite = somma(spese.filter(dentro));
  const sciolte = vendute.filter((v) => v.codice === null);
  return { ricavi, spese: uscite, restano: somma([{ importo_eur: ricavi }, { importo_eur: -uscite }]), vendite: vendute.length, sciolte: { n: sciolte.length, ricavi: somma(sciolte) } };
}

/**
 * What to do next, the most urgent first. Each line is a fact of his numbers of
 * the last 30 days and one button; `cosa` is an `area.gestisci.fare.*` text.
 * @param {{ campagne: object[], newsletter: { iscritti: number, ultima: string | null } | null, ora: number }} dati
 *   `campagne`: campagneCon() of the last 30 days
 */
export function cosaFare({ campagne, newsletter, ora }) {
  const fare = [];
  const usate = campagne.filter((c) => c.visite > 0);
  for (const c of usate) if (c.spesaManca) fare.push({ cosa: 'spesa', campagna: c });
  for (const c of campagne) {
    if (c.creata_il && c.visite === 0 && giorniDa(c.creata_il, ora) >= SOGLIE.giorniLinkFermo) fare.push({ cosa: 'fermo', campagna: c, giorni: giorniDa(c.creata_il, ora) });
  }
  for (const c of usate) if (c.richieste === 0 && c.spesa > 0 && c.visite >= SOGLIE.visiteSenzaRichieste) fare.push({ cosa: 'senza', campagna: c });
  const [prima, seconda] = campagne;
  if (prima && prima.richieste >= SOGLIE.richiesteMigliore && prima.richieste > (seconda?.richieste ?? 0)) {
    fare.push({ cosa: 'migliore', campagna: prima, n: prima.richieste, tutte: campagne.reduce((s, c) => s + c.richieste, 0) });
  }
  if (campagne.length === 0) fare.push({ cosa: 'primo' });
  if (newsletter && newsletter.iscritti > 0 && newsletter.ultima && giorniDa(newsletter.ultima, ora) > SOGLIE.giorniNewsletter) {
    fare.push({ cosa: 'newsletter', n: newsletter.iscritti, giorni: giorniDa(newsletter.ultima, ora) });
  }
  return fare;
}

/** True when a new link cannot be stored as it is. @param {Record<string, unknown>} quadri the published paintings by slug */
export function erroreLink({ codice, nome, pagina, canale, a_pagamento }, quadri) {
  const testo = typeof nome === 'string' ? nome.trim() : '';
  const slug = typeof pagina === 'string' && pagina.startsWith('quadri/') ? pagina.slice(7) : null;
  return !codiceCampagna(codice) || testo.length < 1 || testo.length > NOME_MAX || !(slug === null ? DESTINAZIONI.includes(pagina) : Object.hasOwn(quadri, slug)) || !CANALI.includes(canale) || typeof a_pagamento !== 'boolean';
}

/** True when a cost cannot be stored as it is: it is for a campaign or for one thing he names, and never in the future. */
export function erroreSpesa({ giorno, importo_eur, codice, voce }, oggi) {
  const testo = typeof voce === 'string' ? voce.trim() : '';
  const per = voce === null ? codiceCampagna(codice) !== null : codice === null && testo.length >= 1 && testo.length <= NOME_MAX;
  return !per || !giornoValido(giorno) || giorno > oggi || typeof importo_eur !== 'number' || !(importo_eur >= 0 && importo_eur < 1e6);
}

/** What he types as a price ("45", "45,50", "1.200 €") → euro, or null. Zero is good: it was free. */
export function euroDaTesto(testo) {
  const pulito = testo.replace(/[\s€]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(pulito)) return null;
  return Number(pulito);
}
