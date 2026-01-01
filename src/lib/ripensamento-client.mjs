// The few seconds to think again (0.9.1-T8, D397): one press of Marina's updates the
// site and emails the customer, so it waits a moment with "Annulla" in its place.
// Nothing has left until then. Leaving the page, or opening another request, does it
// at once: what she pressed is never lost.

export const ATTESA_MS = 8000;

/** @param {{ el: Function, tx: (chiave: string) => string, attesa?: number }} aiuti */
export function creaRipensamento({ el, tx, attesa = ATTESA_MS }) {
  let sospeso = null;

  /**
   * @param {{ posto: HTMLElement, parole: string, esegui: () => Promise<string | null>, sbaglio: (testo: string) => void }} cosa
   *   `posto`: what the wait takes the place of; `esegui`: does it, and answers null, or
   *   what went wrong in words; `sbaglio`: shows them, once `posto` is back
   */
  function avvia({ posto, parole, esegui, sbaglio }) {
    if (sospeso) return;
    const ferma = el('button', { type: 'button', class: 'posta__pulsante posta__pulsante--secondario', onclick: () => annulla() }, tx('sospeso.annulla'));
    const testo = el('p', { role: 'status' }, el('strong', {}, parole));
    const nodo = el('div', { class: 'posta__sospeso' }, testo, el('span', { class: 'posta__conto', style: `animation-duration:${attesa}ms`, 'aria-hidden': 'true' }), ferma);
    posto.hidden = true;
    posto.after(nodo);
    ferma.focus({ preventScroll: true });
    sospeso = { posto, nodo, ferma, testo, esegui, sbaglio, timer: setTimeout(() => subito(), attesa) };
  }

  function chiudi({ posto, nodo, timer }) {
    clearTimeout(timer);
    nodo.remove();
    posto.hidden = false;
  }

  /** Stopped: everything is as before the press. */
  function annulla({ focus = true } = {}) {
    if (!sospeso) return;
    const cosa = sospeso;
    sospeso = null;
    chiudi(cosa);
    if (focus) cosa.posto.querySelector('button:not(:disabled)')?.focus();
  }

  /** Does it now, without the rest of the wait. */
  async function subito() {
    if (!sospeso) return;
    const cosa = sospeso;
    sospeso = null;
    clearTimeout(cosa.timer);
    cosa.ferma.remove();
    cosa.nodo.querySelector('.posta__conto').remove();
    cosa.testo.textContent = tx('invio');
    const errore = await cosa.esegui();
    if (errore === null) return;
    chiudi(cosa);
    cosa.sbaglio(errore);
  }

  return { avvia, annulla, subito, inCorso: () => sospeso !== null };
}
