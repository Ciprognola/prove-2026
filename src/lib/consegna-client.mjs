// Delivery in the journey's Q8 (0.5-T3, D119, D120): the CAP check and the
// options the visitor is offered. The check is `POST /api/consegna` (built in
// 0.5-T3b); the Worker answers only the comune and whether it is within the
// hand-delivery limit, never a distance, and the page never shows one either.
// Pure apart from `fetch` and timers, which are injected, so it runs under
// node --test.

export const CAP_TIMEOUT_MS = 5000;

/** Five digits, nothing else. */
export function capValido(cap) {
  return typeof cap === 'string' && /^\d{5}$/.test(cap);
}

/**
 * Asks the Worker about a CAP.
 * - `{ stato: 'ok', comune, entro }`: a known CAP; `entro`: within the hand-delivery limit
 * - `{ stato: 'sconosciuto' }`: the Worker does not know this CAP (400 `cap`)
 * - `{ stato: 'nondisponibile' }`: anything else (404, other status, network error, timeout, bad reply)
 * @param {string} cap
 * @param {{ fetch?: typeof fetch, timeoutMs?: number, url?: string }} [options]
 */
export async function verificaCap(cap, { fetch: doFetch = globalThis.fetch, timeoutMs = CAP_TIMEOUT_MS, url = '/api/consegna' } = {}) {
  if (!capValido(cap)) return { stato: 'sconosciuto' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cap }),
      signal: controller.signal,
    });
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (response.status === 200 && body?.ok === true && typeof body.comune === 'string' && body.comune && typeof body.entro === 'boolean') {
      return { stato: 'ok', comune: body.comune, entro: body.entro };
    }
    if (response.status === 400 && body?.ok === false && body.errore === 'cap') return { stato: 'sconosciuto' };
    return { stato: 'nondisponibile' };
  } catch {
    return { stato: 'nondisponibile' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What Q8 offers. `etichetta` and `riga` are string keys of docs/copy-it.md.
 * @param {{ stato: string, entro?: boolean } | null} verifica the CAP check's result, null before one
 * @param {boolean} estero the visitor lives outside Italy
 * @returns {{ opzioni: { valore: string, etichetta: string, riga?: string }[], riga?: string }}
 *   `riga`: a line to show for the whole set (abroad)
 */
export function opzioniConsegna(verifica, estero) {
  if (estero) return { opzioni: [], riga: 'dimmi.q8.estero.testo' };
  if (!verifica || (verifica.stato !== 'ok' && verifica.stato !== 'nondisponibile')) return { opzioni: [] };
  const comuni = [
    { valore: 'spedizione', etichetta: 'dimmi.q8.spedizione' },
    { valore: 'ritiro', etichetta: 'dimmi.q8.ritiro' },
  ];
  if (verifica.stato === 'nondisponibile') {
    return { opzioni: [...comuni, { valore: 'mano-straordinaria', etichetta: 'dimmi.q8.mano.chiedi2', riga: 'dimmi.q8.mano.nondisp' }] };
  }
  if (verifica.entro) {
    return { opzioni: [...comuni, { valore: 'mano', etichetta: 'dimmi.q8.mano', riga: 'dimmi.q8.mano.entro' }] };
  }
  return { opzioni: [...comuni, { valore: 'mano-straordinaria', etichetta: 'dimmi.q8.mano.chiedi', riga: 'dimmi.q8.mano.oltre' }] };
}
