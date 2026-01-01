// The popup that gives a guest the 5% they earned (0.9-T16, D375), and the button in the
// header that opens it again. An email without an account gets one, with the discount in
// it; a known email signs in, and the sync brings what was seen here into that account.
//
// It listens to the lists of quadri-preferenze.mjs, so the diary and the corridor do not
// know about it.
import { chiediAccesso, sessioneSalvata } from './account-client.mjs';
import { leggi, leggiDi, scrivi, segnaAccount } from './account-dispositivo.mjs';
import { componi, emailValida, validaCampi } from './account.mjs';
import { inviaJson } from './posta-in-uscita.mjs';
import { EVENTO_PREFERENZE, browserStorage, readPreferenze } from './quadri-preferenze.mjs';
import { raccontaSconti } from './sconti-client.mjs';
import { APRE_DA_SOLO, daPrendere, statoOspite } from './sconti-ospite.mjs';

const CHIAVE = 'casa-di-marina.sconti-ospite';
/** The page has stopped turning, or the painting is reached. */
const RITARDO_MS = 1200;

/** @param {HTMLDialogElement} dialog @param {HTMLButtonElement} apri the header's button */
function initScontiOspite(dialog, apri) {
  const { testi: tx, pubblicati } = JSON.parse(dialog.dataset.scontiOspite);
  const q = (nome) => dialog.querySelector(`[data-ospite-${nome}]`);
  const [form, fatto, errore, invia] = ['form', 'fatto', 'errore', 'invia'].map(q);
  const [campoNome, campo] = ['nome', 'email'].map((nome) => form.elements.namedItem(nome));
  let timer = 0;
  /** What the open popup is about. @type {string[]} */
  let tipi = [];
  // Without storage the popup must still not open again and again.
  let stato = statoOspite(leggi(browserStorage(), CHIAVE));

  const segna = (campi) => {
    stato = { ...stato, ...campi };
    scrivi(browserStorage(), CHIAVE, JSON.stringify(stato));
  };

  function attesi() {
    const storage = browserStorage();
    const salvato = leggi(storage, CHIAVE);
    if (salvato) stato = statoOspite(salvato); // another tab may have taken it
    if (sessioneSalvata()) return [];
    return daPrendere({ liste: readPreferenze(storage), di: leggiDi(storage), presi: stato.presi }, pubblicati);
  }

  function aggiorna() {
    const ora = attesi();
    apri.hidden = ora.length === 0;
    apri.textContent = componi(tx['sconti.ospite.apri'], { percento: ora.length * 5 });
    return ora;
  }

  function mostra() {
    tipi = aggiorna();
    if (tipi.length === 0 || dialog.open) return;
    q('titolo').textContent = componi(tx['sconti.ospite.titolo'], { percento: tipi.length * 5 });
    q('perche').textContent = tipi.map((tipo) => tx[`sconti.ospite.${tipo}`]).join(' ');
    form.hidden = false;
    fatto.hidden = true;
    mostraErrore(null);
    segna({ offerti: [...new Set([...stato.offerti, ...tipi])] });
    dialog.showModal();
  }

  /** Opens by itself once for each discount, when nothing else is open or moving. */
  function proponi() {
    clearTimeout(timer);
    if (!aggiorna().some((tipo) => APRE_DA_SOLO.includes(tipo) && !stato.offerti.includes(tipo))) return;
    timer = setTimeout(() => {
      // `data-gira`: a page of the diary is turning.
      if (document.hidden || document.fullscreenElement || document.documentElement.hasAttribute('data-gira') || document.querySelector('dialog[open]')) return proponi();
      mostra();
    }, RITARDO_MS);
  }

  /** `sbagliato`: the field the error is about. */
  function mostraErrore(chiave, sbagliato = null) {
    errore.textContent = chiave ? tx[chiave] : '';
    for (const input of [campoNome, campo]) input.removeAttribute('aria-invalid');
    sbagliato?.setAttribute('aria-invalid', 'true');
    sbagliato?.focus();
  }

  async function accedi(email) {
    segnaAccount(browserStorage());
    dialog.close();
    raccontaSconti(tipi);
    if (!(await chiediAccesso({ avviso: 'sconti.ospite.accedi', email }))) raccontaSconti(null);
    aggiorna();
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (invia.disabled) return;
    const nome = campoNome.value.trim();
    const email = campo.value.trim();
    // Asked before the account is made: its owner is not asked again (0.9.1-T3).
    if (validaCampi({ nome }).nome) return mostraErrore('sconti.ospite.errore.nome', campoNome);
    if (!emailValida(email)) return mostraErrore('sconti.ospite.errore.email', campo);
    mostraErrore(null);
    invia.disabled = true;
    invia.textContent = tx['sconti.ospite.invio'];
    const { visti, diario } = readPreferenze(browserStorage());
    const { status, body } = await inviaJson('/api/account/sconti-ospite', { nome, email, visti, diario, website: form.elements.namedItem('website').value });
    invia.disabled = false;
    invia.textContent = tx['sconti.ospite.invia'];
    if (status === 201) {
      segnaAccount(browserStorage());
      segna({ presi: [...new Set([...stato.presi, ...tipi])] });
      aggiorna();
      form.hidden = true;
      fatto.textContent = componi(tx['sconti.ospite.fatto'], { email });
      fatto.hidden = false;
      fatto.focus();
    } else if (status === 409) await accedi(email);
    else if (status === 400) mostraErrore(...(body?.errore === 'nome' ? ['sconti.ospite.errore.nome', campoNome] : ['sconti.ospite.errore.email', campo]));
    else if (status === 429) mostraErrore(body?.errore === 'oggi' ? 'sconti.ospite.errore.oggi' : 'sconti.ospite.errore.troppi');
    else mostraErrore('sconti.ospite.errore.rete');
  });

  apri.addEventListener('click', mostra);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog || event.target.closest('[data-ospite-chiudi]')) dialog.close();
  });
  window.addEventListener(EVENTO_PREFERENZE, proponi);
  window.addEventListener('casa-di-marina:accesso', aggiorna);

  aggiorna();
  // Read to the end before this popup existed, or left in the last second.
  if (location.pathname.startsWith('/diario')) proponi();
}

const dialogo = document.querySelector('[data-sconti-ospite]');
if (dialogo) initScontiOspite(dialogo, document.querySelector('[data-sconti-ospite-apri]'));
