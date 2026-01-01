// The newsletter in the visitor's browser (0.8-T6, D311): the form, in the popup
// opened by the footer's "Newsletter" and on /newsletter/, and what the emails' links open
// on that page: `#ferma=` stops at once, so it takes one tap.
// Signed in, the form is one button: the account's email is known (0.9.1-T3).
import { componi, emailValida, validaCampi } from './account.mjs';
import { attesaMinima } from './contact-spam-checks.mjs';
import { chiamaConSessione, utenteNoto, utenteSalvato } from './account-client.mjs';
import { ridaiFuoco } from './fuoco.mjs';
import { inviaJson } from './posta-in-uscita.mjs';
import { leggiLinkNovita } from './novita-email.mjs';
import { EVENTO_SCONTI, iscrittaNewsletter, primaNewsletter } from './sconti-client.mjs';

function initModulo(form) {
  const q = (nome) => form.querySelector(`[data-novita-${nome}]`);
  const tx = JSON.parse(form.dataset.testi);
  const [campoNome, campo] = ['nome', 'email'].map((nome) => form.elements.namedItem(nome));
  const [errore, pulsante] = [q('errore'), q('invia')];
  const fatto = form.parentElement.querySelector('[data-novita-fatto]');
  const inizio = Date.now();
  // The 5% of a first sign-up (0.9-T4, D354) is promised only while this browser does not know of one.
  const regalo = q('regalo');
  const aggiornaRegalo = () => {
    regalo.hidden = !primaNewsletter();
  };
  aggiornaRegalo();
  document.addEventListener(EVENTO_SCONTI, aggiornaRegalo);

  // Signed in, the same choice as in the profile: `mostrata` is the account on show.
  let mostrata;
  function aggiornaConto() {
    const chi = utenteNoto();
    const utente = chi && utenteSalvato();
    if (utente !== mostrata) {
      form.hidden = false;
      fatto.hidden = true;
      mostraErrore(null);
      mostrata = utente;
    }
    for (const el of form.querySelectorAll('[data-novita-campo]')) el.hidden = chi !== null;
    const conto = q('conto');
    conto.hidden = chi === null;
    conto.textContent = chi ? componi(tx['novita.conto'], chi) : '';
    return chi;
  }

  /** Who already gets it reads so, instead of a button that would do nothing. */
  async function guardaIscritta() {
    if (!aggiornaConto()) return;
    const utente = mostrata;
    const scelte = await chiamaConSessione('novita').catch(() => null);
    if (!scelte || mostrata !== utente || pulsante.disabled) return;
    const conFuoco = form.contains(document.activeElement);
    form.hidden = scelte.lettera;
    fatto.hidden = !scelte.lettera; // stopped from the profile meanwhile: the button is back
    if (!scelte.lettera) return;
    fatto.textContent = componi(tx['novita.gia'], utenteNoto() ?? {});
    if (conFuoco) fatto.focus();
  }

  /** The same answer as the open form's: { status, body }. */
  async function iscriviConto() {
    try {
      const scelte = await chiamaConSessione('novita', { method: 'PUT', body: { lettera: true } });
      return { status: scelte.lettera ? 201 : 502 };
    } catch (sbaglio) {
      return { status: sbaglio.status ?? 0 };
    }
  }

  /** `sbagliato`: the field the error is about. */
  function mostraErrore(chiave, sbagliato = null) {
    errore.textContent = chiave ? tx[chiave] : '';
    for (const input of [campoNome, campo]) input.removeAttribute('aria-invalid');
    sbagliato?.setAttribute('aria-invalid', 'true');
    sbagliato?.focus();
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (pulsante.disabled) return;
    const chi = aggiornaConto(); // signed in or out meanwhile, in another tab too
    const nome = campoNome.value.trim();
    if (!chi && validaCampi({ nome }).nome) return mostraErrore('novita.errore.nome', campoNome);
    if (!chi && !emailValida(campo.value)) return mostraErrore('novita.errore.email', campo);
    mostraErrore(null);
    pulsante.disabled = true;
    pulsante.textContent = tx['novita.invio'];
    // Name and email filled in by the browser take a second: the Worker would drop them as a bot's (0.9.6-T3).
    if (!chi) await new Promise((r) => setTimeout(r, attesaMinima(inizio)));
    const { status, body } = chi ? await iscriviConto() : await inviaJson('/api/novita', { nome, email: campo.value.trim(), website: form.elements.namedItem('website').value, started_at: inizio });
    pulsante.disabled = false;
    pulsante.textContent = tx['novita.iscrivi'];
    if (status === 201) {
      form.reset();
      form.hidden = true;
      fatto.textContent = tx[chi || regalo.hidden ? 'novita.inviata' : 'sconti.newsletter.inviata'];
      fatto.hidden = false;
      fatto.focus();
      iscrittaNewsletter();
    } else if (status === 400) mostraErrore('novita.errore.email', campo);
    else if (status === 409) mostraErrore('novita.errore.conferma'); // the account's email is still to confirm (0.9.1-T11)
    else if (status === 429) mostraErrore(body?.errore === 'oggi' ? 'novita.errore.oggi' : 'novita.errore.troppi');
    else {
      mostraErrore('novita.errore.rete');
      aggiornaConto(); // the session may have turned out to be over: then the email is asked
    }
  });

  aggiornaConto();
  window.addEventListener('casa-di-marina:accesso', guardaIscritta);
  return guardaIscritta;
}

function initPopup(dialog, guardaIscritta) {
  let tornaA = null;
  for (const link of document.querySelectorAll('a[href="/newsletter"]')) {
    link.addEventListener('click', (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      tornaA = link;
      dialog.showModal();
      guardaIscritta();
    });
  }
  dialog.addEventListener('close', () => ridaiFuoco(tornaA));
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
  const guarda = new Map([...document.querySelectorAll('[data-novita-form]')].map((form) => [form, initModulo(form)]));
  const diQuesto = (el) => guarda.get(el.querySelector('[data-novita-form]'));
  const dialog = document.querySelector('[data-novita-dialog]');
  if (dialog) initPopup(dialog, diQuesto(dialog));
  const pagina = document.querySelector('[data-novita-pagina]');
  if (pagina) {
    initPagina(pagina);
    diQuesto(pagina)();
  }
}
