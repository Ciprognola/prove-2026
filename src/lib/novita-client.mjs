// The newsletter in the visitor's browser (0.8-T6, D311): the form, in the popup
// opened by the footer's "Newsletter" and on /newsletter/, and what the emails' links open
// on that page: `#ferma=` stops at once, so it takes one tap.
import { emailValida } from './account.mjs';
import { inviaJson } from './posta-in-uscita.mjs';
import { leggiLinkNovita } from './novita-email.mjs';
import { EVENTO_SCONTI, iscrittaNewsletter, primaNewsletter } from './sconti-client.mjs';

function initModulo(form) {
  const q = (nome) => form.querySelector(`[data-novita-${nome}]`);
  const tx = JSON.parse(form.dataset.testi);
  const [campo, errore, pulsante] = [form.elements.namedItem('email'), q('errore'), q('invia')];
  const fatto = form.parentElement.querySelector('[data-novita-fatto]');
  const inizio = Date.now();
  // The 5% of a first sign-up (0.9-T4, D354) is promised only while this browser does not know of one.
  const regalo = q('regalo');
  const aggiornaRegalo = () => {
    regalo.hidden = !primaNewsletter();
  };
  aggiornaRegalo();
  document.addEventListener(EVENTO_SCONTI, aggiornaRegalo);

  function mostraErrore(chiave, delCampo = false) {
    errore.textContent = chiave ? tx[chiave] : '';
    campo.removeAttribute('aria-invalid');
    if (delCampo) {
      campo.setAttribute('aria-invalid', 'true');
      campo.focus();
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (pulsante.disabled) return;
    if (!emailValida(campo.value)) return mostraErrore('novita.errore.email', true);
    mostraErrore(null);
    pulsante.disabled = true;
    pulsante.textContent = tx['novita.invio'];
    const { status, body } = await inviaJson('/api/novita', { email: campo.value.trim(), website: form.elements.namedItem('website').value, started_at: inizio });
    pulsante.disabled = false;
    pulsante.textContent = tx['novita.iscrivi'];
    if (status === 201) {
      form.reset();
      form.hidden = true;
      fatto.textContent = tx[regalo.hidden ? 'novita.inviata' : 'sconti.newsletter.inviata'];
      fatto.hidden = false;
      fatto.focus();
      iscrittaNewsletter();
    } else if (status === 400) mostraErrore('novita.errore.email', true);
    else if (status === 429) mostraErrore(body?.errore === 'oggi' ? 'novita.errore.oggi' : 'novita.errore.troppi');
    else mostraErrore('novita.errore.rete');
  });
}

function initPopup(dialog) {
  let tornaA = null;
  for (const link of document.querySelectorAll('a[href="/newsletter"]')) {
    link.addEventListener('click', (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      tornaA = link;
      dialog.showModal();
    });
  }
  dialog.addEventListener('close', () => tornaA?.focus());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog || event.target.closest('[data-novita-chiudi]')) dialog.close();
  });
}

function initPagina(pagina) {
  const viste = [...pagina.querySelectorAll('[data-novita-vista]')];
  const messaggio = pagina.querySelector('[data-novita-messaggio]');
  const testi = JSON.parse(pagina.dataset.testi);
  const mostra = (nome) => {
    for (const vista of viste) vista.hidden = vista.dataset.novitaVista !== nome;
  };
  const avvisa = (chiave) => {
    messaggio.textContent = chiave ? testi[chiave] : '';
    if (chiave) messaggio.focus();
  };

  let gettone = null;
  async function ferma() {
    const questo = gettone;
    mostra('attesa');
    avvisa(null);
    const status = (await inviaJson('/api/novita/ferma', { gettone: questo })).status;
    if (gettone !== questo) return;
    mostra(status === 200 ? 'nessuna' : 'riprova');
    avvisa(status === 200 ? 'novita.ferma.fatto' : 'novita.ferma.errore');
  }

  function apri() {
    gettone = leggiLinkNovita(location.href);
    avvisa(null);
    if (!gettone) return mostra('modulo');
    // The secret leaves the address, so it is not in the history or in a shared link.
    history.replaceState(null, '', location.pathname);
    if (gettone !== 'prova') return ferma();
    mostra('modulo');
    return avvisa('novita.prova');
  }

  pagina.querySelector('[data-novita-riprova]').addEventListener('click', ferma);
  window.addEventListener('hashchange', () => leggiLinkNovita(location.href) && apri());
  apri();
}

export function initNovita() {
  document.querySelectorAll('[data-novita-form]').forEach(initModulo);
  const dialog = document.querySelector('[data-novita-dialog]');
  if (dialog) initPopup(dialog);
  const pagina = document.querySelector('[data-novita-pagina]');
  if (pagina) initPagina(pagina);
}
