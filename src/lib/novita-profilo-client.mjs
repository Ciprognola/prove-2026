// The two choices of the profile in the browser (0.8-T6, D311, D312): each is saved
// as soon as it is pressed, and shows again what was stored if that fails.
import { iscrittaNewsletter } from './sconti-client.mjs';

/** @param {{ root: Element, chiama: (path: string, opzioni?: object) => Promise<any> }} opzioni `chiama`: a call to /api/account/ with the session's token */
export function creaNovitaProfilo({ root, chiama }) {
  const blocco = root.querySelector('[data-novita-profilo]');
  const testi = JSON.parse(blocco.dataset.testi);
  const esito = blocco.querySelector('[data-novita-esito]');
  const caselle = [...blocco.querySelectorAll('[data-scelta]')];
  const avvisa = (chiave) => {
    esito.textContent = chiave ? testi[`novita.profilo.${chiave}`] : '';
  };
  const abilita = (si) => {
    for (const casella of caselle) casella.disabled = !si;
  };
  const disegna = (scelte) => {
    for (const casella of caselle) casella.checked = scelte[casella.dataset.scelta] === true;
  };
  let giro = 0; // the newest account on the page wins

  /** Empty and still, for the next account. */
  function svuota() {
    giro += 1;
    disegna({});
    abilita(false);
    avvisa(null);
  }

  async function carica() {
    svuota();
    const mio = giro;
    try {
      const scelte = await chiama('novita');
      if (mio !== giro) return;
      disegna(scelte);
      abilita(true);
    } catch (sbaglio) {
      // 409: the account's email is still to confirm (0.9.1-T11).
      if (mio === giro) avvisa(sbaglio.status === 409 ? 'conferma' : 'non_letto');
    }
  }

  for (const casella of caselle) {
    casella.addEventListener('change', async () => {
      const mio = giro;
      abilita(false);
      avvisa(null);
      try {
        const scelte = await chiama('novita', { method: 'PUT', body: { [casella.dataset.scelta]: casella.checked } });
        if (mio !== giro) return;
        disegna(scelte);
        avvisa('salvata');
        if (casella.dataset.scelta === 'lettera' && scelte.lettera) iscrittaNewsletter();
      } catch {
        if (mio !== giro) return;
        casella.checked = !casella.checked;
        avvisa('errore');
      }
      abilita(true);
      casella.focus();
    });
  }

  return { carica, svuota };
}
