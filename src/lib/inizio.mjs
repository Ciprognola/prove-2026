// What waits for Marina, for the artist area's home (0.8-T11, D347, D348), from
// the answer of GET /api/artista/posta. Pure: no DOM, no network.

/** Why a request waits for an answer, or null; each word is an `area.inizio.perche.*` text. */
function perche(v) {
  if (v.emailFerma) return 'email_ferma';
  if (v.domande > 0) return 'domanda';
  if (v.scritto && v.posta === 'da-rispondere') return 'scritto';
  if (v.posta === 'nuova' || v.posta === 'aggiornata') return v.tipo;
  if (v.posta === 'da-rispondere') return 'rispondi';
  // A payment to check has its own group: with only that left, no answer is missing.
  return v.posta === 'da-completare' && !v.pagamento ? 'completa' : null;
}

/** Already on its way, or ready for the buyer: nothing to prepare. */
const inViaggio = (cosa) => cosa.stato === 'spedita' || cosa.stato === 'pronta';

/**
 * @param {{ voci: object[], consegne: object[] }} posta
 * @returns {{ rispondi: object[], pagamenti: object[], consegne: object[], inViaggio: number }}
 *   lines `{ tipo, id, nome, sintesi, perche? }` in the inbox's order; `inViaggio`: how many paintings are travelling
 */
export function daFare({ voci, consegne }) {
  const riga = (v) => ({ tipo: v.tipo, id: v.id, nome: v.nome, sintesi: v.sintesi });
  return {
    rispondi: voci.filter(perche).map((v) => ({ ...riga(v), perche: perche(v) })),
    pagamenti: voci.filter((v) => v.pagamento).map(riga),
    consegne: consegne
      .map((c) => ({ ...riga(c), cose: c.cose.filter((o) => !inViaggio(o)) }))
      .filter((c) => c.cose.length > 0)
      .map(({ cose, ...c }) => ({ ...c, sintesi: cose.map((o) => o.titolo).filter(Boolean).join(', ') })),
    inViaggio: consegne.flatMap((c) => c.cose).filter(inViaggio).length,
  };
}

/**
 * How the paintings for sale stand: as published, corrected by who holds them now (GET /api/disponibilita).
 * @param {Record<string, 'disponibile' | 'riservato' | 'venduto'>} pubblicati
 * @param {Record<string, 'riservato' | 'venduto'>} adesso
 */
export function statoVendite(pubblicati, adesso) {
  const conta = { disponibile: 0, riservato: 0, venduto: 0 };
  for (const [slug, stato] of Object.entries(pubblicati)) conta[stato === 'disponibile' ? (adesso[slug] ?? stato) : stato]++;
  return conta;
}

/** The paintings with the most ♡, at most `quanti`. */
export const piuAmati = (cuori, quanti) =>
  Object.entries(cuori)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, quanti)
    .map(([slug, n]) => ({ slug, n }));

/** What the campaigns brought together: visits, their part of all of them, requests. */
export function totalePubblicita({ visite, campagne }) {
  const n = campagne.reduce((s, c) => s + c.n, 0);
  return { visite: n, percento: visite > 0 ? Math.round((n / visite) * 100) : 0, richieste: campagne.reduce((s, c) => s + c.richieste, 0) };
}
