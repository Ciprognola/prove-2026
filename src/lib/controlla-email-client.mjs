// "Controlla la tua email" (0.9.2-T3, D445): what takes the form's place once an offer
// waits for the button in its email, in the cart and in "Dimmi il tuo quadro". The email
// can be sent again or corrected; when the button was pressed, also on another device,
// the page finds out as soon as it is looked at again. Built with textContent.
import { componi } from './account.mjs';

const chiama = (dove, id) =>
  fetch(`/api/account/invio/${dove}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id_browser: id }) }).then(async (r) => ({ status: r.status, dati: await r.json().catch(() => ({})) }));

/** Whether the offer has become a request; false also when it cannot be known now. */
export async function offertaPartita(id) {
  try {
    return (await chiama('stato', id)).dati.inviata === true;
  } catch {
    return false;
  }
}

/**
 * @param {{ id: string, email: string, tx: (chiave: string) => string, correggi: () => void, partita: () => void, classi?: { testo?: string, link?: string } }} opzioni
 *   `id`: the offer's `id_browser`; `tx`: a `controlla.*` text; `correggi`: back to the form, still filled in; `partita`: it is a request now
 * @returns {{ nodi: HTMLElement[], ferma: () => void }} `ferma`: nobody looks at it any more
 */
export function creaControlla({ id, email, tx, correggi, partita, classi = {} }) {
  const el = (nome, className, textContent) => Object.assign(document.createElement(nome), { className: className ?? '', textContent });
  const testo = el('p', classi.testo, componi(tx('controlla.testo'), { email }));
  const esito = el('p', classi.testo);
  esito.setAttribute('role', 'status');
  const pulsante = (chiave, azione) => {
    const b = el('button', classi.link, tx(chiave));
    b.type = 'button';
    b.addEventListener('click', azione);
    return b;
  };
  const rimanda = pulsante('controlla.rimanda', async () => {
    rimanda.disabled = true;
    esito.textContent = '';
    let chiave = 'controlla.errore';
    try {
      const { status, dati } = await chiama('rimanda', id);
      if (status === 200) chiave = 'controlla.rimandata';
      else if (status === 410) chiave = 'controlla.scaduta';
      else if (['presto', 'limite'].includes(dati.errore)) chiave = `controlla.${dati.errore}`;
    } catch {
      /* no connection */
    }
    rimanda.disabled = false;
    if (chiave === 'controlla.scaduta' && (await offertaPartita(id))) return finita();
    esito.textContent = tx(chiave);
  });

  const smetti = new AbortController();
  const ferma = () => smetti.abort();
  function finita() {
    if (smetti.signal.aborted) return;
    ferma();
    partita();
  }
  const guarda = async () => !document.hidden && !smetti.signal.aborted && (await offertaPartita(id)) && finita();
  document.addEventListener('visibilitychange', guarda, { signal: smetti.signal });
  window.addEventListener('focus', guarda, { signal: smetti.signal });
  guarda();

  return { nodi: [testo, rimanda, pulsante('controlla.correggi', () => (ferma(), correggi())), esito], ferma };
}
