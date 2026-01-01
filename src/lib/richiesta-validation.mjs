// Shared purchase-request validation (0.4-T4, D90): used by the cart drawer
// in the browser and by `src/worker/richiesta-handler.mjs`, so the two can
// never drift. Name and email follow `validateContact` exactly (same limits,
// same email rule — `validateContact` itself is reused, not copied); the
// message is optional; `quadri` is the list of paintings, each with the offer and
// the question the visitor may add (0.7-T3). Mirrors the
// CHECKs in supabase/migrations/20261014120000_purchase_requests.sql.
//
// 0.9.1-T6, 0.9.2-T3 (D390, D446): where the buyer lives, the country or the whole address (indirizzo.mjs, whose
// error words are used as they are). `luogoFacoltativo`: a request kept by a browser from
// before may have only a part of it, or nothing.
//
// Error codes (not localized text) are returned so callers map them to
// `docs/copy-it.md` keys themselves.
import { LIMITS, validateContact } from './contact-validation.mjs';
import { controllaLuogo } from './indirizzo.mjs';
import { suPiuRighe } from './testo-visitatore.mjs';

export const MAX_QUADRI = 20;
export const SLUG_PATTERN = /^[a-z0-9-]{1,120}$/;
export const DOMANDA_MAX = 1000;
export const OFFERTA_MAX = 99_999_999;

/**
 * The amount a visitor typed (0.7-T3), in the Italian way: "1.250,50", "200",
 * "€ 200", "200 €". An empty text is null (no offer: the published price);
 * NaN when it is not an amount.
 * @param {unknown} testo
 * @returns {number | null}
 */
export function leggiImporto(testo) {
  const pulito = String(testo ?? '').replace(/euro|€|\s/gi, '');
  if (pulito === '') return null;
  // A dot followed by three digits groups thousands; any other dot is a decimal one.
  const senzaMigliaia = /^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(pulito) ? pulito.replace(/\./g, '') : pulito;
  return /^\d{1,9}([.,]\d{1,2})?$/.test(senzaMigliaia) ? Number(senzaMigliaia.replace(',', '.')) : Number.NaN;
}

const importoValido = (n) => typeof n === 'number' && n >= 0.01 && n <= OFFERTA_MAX && Math.abs(Math.round(n * 100) - n * 100) < 1e-6 * Math.max(1, n);

/**
 * One painting of the request: its slug alone, or `{ slug, offerta_eur?, domanda? }`
 * (0.7-T3, D215, D252). `errori` holds only what is wrong.
 */
function leggiQuadro(voce) {
  const oggetto = voce !== null && typeof voce === 'object' && !Array.isArray(voce);
  const slug = oggetto ? voce.slug : voce;
  if (typeof slug !== 'string' || !SLUG_PATTERN.test(slug)) return null;
  const quadro = { slug, offerta_eur: null, domanda: null };
  const errori = {};
  if (oggetto) {
    const { offerta_eur: offerta } = voce;
    if (offerta !== undefined && offerta !== null) {
      if (importoValido(offerta)) quadro.offerta_eur = Math.round(offerta * 100) / 100;
      else errori.offerta = 'invalid';
    }
    const domanda = suPiuRighe(voce.domanda);
    if (domanda.length > DOMANDA_MAX) errori.domanda = 'too_long';
    else if (domanda) quadro.domanda = domanda;
  }
  return { quadro, errori };
}

/**
 * @param {{ name?: string, email?: string, message?: string, quadri?: unknown, page?: string, paese?: string, citta?: string, via?: string, cap?: string, provincia?: string, telefono?: string, note?: string }} input
 * @param {{ luogoFacoltativo?: boolean }} [opzioni]
 * @returns {{
 *   valid: boolean,
 *   errors: Record<'name'|'email'|'message'|'quadri'|'page', string|undefined>
 *     & Partial<Record<'paese'|'citta'|'via'|'cap'|'provincia'|'telefono'|'note', string>>
 *     & { dettagli?: Record<string, { offerta?: string, domanda?: string }> },
 *   values: { name: string, email: string, message: string|null, page: string|null,
 *     luogo: ReturnType<typeof controllaLuogo>['luogo'],
 *     quadri: { slug: string, offerta_eur: number|null, domanda: string|null }[] }
 * }}
 */
export function validateRichiesta(input = {}, { luogoFacoltativo = false } = {}) {
  // Run the contact rules on the fields we share; the message is validated
  // here instead, because for a request it is optional.
  const contact = validateContact({ name: input.name, email: input.email, message: 'x', page: input.page });
  const message = suPiuRighe(input.message);

  const senzaLuogo = luogoFacoltativo && !input.paese && !input.citta;
  const { luogo, campi } = senzaLuogo ? { luogo: null, campi: {} } : controllaLuogo(input, { facoltativo: luogoFacoltativo });

  const errors = {
    name: contact.errors.name,
    email: contact.errors.email,
    message: message.length > LIMITS.message.max ? 'too_long' : undefined,
    quadri: undefined,
    page: contact.errors.page,
    ...campi,
  };

  const quadri = new Map();
  const letti = Array.isArray(input.quadri) ? input.quadri.map(leggiQuadro) : [];
  if (letti.length === 0) {
    errors.quadri = 'required';
  } else if (letti.includes(null)) {
    errors.quadri = 'invalid';
  } else {
    const dettagli = {};
    for (const { quadro, errori } of letti) {
      if (quadri.has(quadro.slug)) continue;
      quadri.set(quadro.slug, quadro);
      if (Object.keys(errori).length > 0) dettagli[quadro.slug] = errori;
    }
    if (quadri.size > MAX_QUADRI) errors.quadri = 'too_many';
    if (Object.keys(dettagli).length > 0) errors.dettagli = dettagli;
  }

  const valid = Object.values(errors).every((code) => code === undefined);

  return {
    valid,
    errors,
    values: {
      name: contact.values.name,
      email: contact.values.email,
      message: message.length > 0 ? message : null,
      quadri: errors.quadri ? [] : [...quadri.values()],
      page: contact.values.page,
      luogo,
    },
  };
}
