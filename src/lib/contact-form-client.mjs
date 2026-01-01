// Wires every `[data-contact-form]` on the page (0.2-T17): the dialog's
// form and, on /contatti, its own inline copy. Progressive enhancement —
// each form already works as a real `method="post" action="/api/contact"`
// submission; this only intercepts it for a same-page fetch instead of a
// full reload, and applies the Worker's no-JS redirect flag
// (`?inviato=1` / `?errore=1` / `?errore=limite`) once the page has
// loaded. Localized copy comes from `data-msg-*`/`data-label-*`
// attributes ContactForm.astro renders server-side (via `t()`,
// docs/copy-it.md) — this module never hardcodes Italian text.
//
// 0.6-T6 (D210): signed in, the message carries the access token, so the
// Worker stores it with the account; sent signed out, the thank-you text gets
// the invitation to sign in.
//
// 0.9.1-T3: signed in, name and email come from the account and are not asked,
// as in the cart (D298); an account without a name is asked for it, once.
//
// 0.6-T7 (D211): a message that cannot reach the site is kept in the outbox
// and sent later; the form then makes way for a line that says so.
import { attesaMinima } from './contact-spam-checks.mjs';
import { validateContact } from './contact-validation.mjs';
import { parseContactQueryStatus } from './contact-query-status.mjs';
import { componi } from './account.mjs';
import { EVENTO_NOME, mostraInvito, ricordaNome, tokenAccesso, utenteNoto } from './account-client.mjs';
import { inviaJson, nuovoId } from './posta-in-uscita.mjs';
import { EVENTO_POSTA, accoda } from './posta-in-uscita-client.mjs';
import { contaRichiesta } from './visite-client.mjs';

const submittingForms = new WeakSet();

export function initContactForms(root = document) {
  const forms = root.querySelectorAll('[data-contact-form]');
  forms.forEach((form) => {
    const startedAt = form.querySelector('[data-contact-started-at]');
    if (startedAt) startedAt.value = String(Date.now());
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      submitForm(form);
    });
  });

  const updateSenders = () => forms.forEach(updateSender);
  updateSenders();
  window.addEventListener('casa-di-marina:accesso', updateSenders);
  window.addEventListener(EVENTO_NOME, updateSenders);

  applyQueryStatus(forms);

  // 0.6-T8: the kept message arrived (the thank-you takes the line's place) or was refused (the form comes back, still filled in).
  document.addEventListener(EVENTO_POSTA, (event) => {
    const { id, esito } = event.detail;
    forms.forEach((form) => {
      if (form.dataset.inCoda !== id) return;
      delete form.dataset.inCoda;
      const success = successOf(form);
      if (!success) return;
      success.textContent = success.dataset.msgInviato;
      if (esito === 'ok') {
        form.reset();
        updateSender(form);
        mostraInvito(success);
      } else {
        success.hidden = true;
        form.hidden = false;
      }
    });
  });
}

const successOf = (form) => (form.closest('[data-contact-wrapper]') ?? form.parentElement)?.querySelector('[data-contact-success]');

/** Shows only the fields the account cannot fill in; signed out, both, empty again if they held the account's. */
function updateSender(form) {
  const chi = utenteNoto();
  const { name, email } = form.elements;
  if (form.dataset.daAccount && !chi) name.value = email.value = '';
  if (chi) {
    form.dataset.daAccount = 'si';
    if (chi.nome) name.value = chi.nome;
    email.value = chi.email;
  } else delete form.dataset.daAccount;
  form.querySelector('[data-contact-field="name"]').hidden = Boolean(chi?.nome);
  form.querySelector('[data-contact-field="email"]').hidden = chi !== null;
  const mittente = form.querySelector('[data-contact-mittente]');
  mittente.hidden = !chi?.nome;
  mittente.textContent = chi?.nome ? componi(mittente.dataset.testo, chi) : '';
}

function applyQueryStatus(forms) {
  const status = parseContactQueryStatus(window.location.search);
  if (!status) return;
  forms.forEach((form) => {
    if (status === 'success') {
      showSuccess(form);
    } else {
      setStatus(form, status === 'rate_limited' ? 'rate_limited' : 'error');
    }
  });
}

async function submitForm(form) {
  if (submittingForms.has(form)) return;
  submittingForms.add(form);

  clearFieldErrors(form);
  setStatus(form, null);
  updateSender(form); // signed in or out since the page opened, in another tab too

  const data = Object.fromEntries(new FormData(form).entries());
  const { valid, errors } = validateContact(data);
  if (!valid) {
    showFieldErrors(form, errors);
    submittingForms.delete(form);
    return;
  }

  const submitButton = form.querySelector('[data-contact-submit]');
  setSending(submitButton, true);

  try {
    // One id per press of "Invia", kept for every retry.
    const dati = { ...data, id_browser: nuovoId() };
    // A quick visitor waits a moment, or the Worker would take the message for a bot's and drop it (0.9.6-T3).
    await new Promise((r) => setTimeout(r, attesaMinima(dati.started_at)));
    const { esito, status, body } = await inviaJson(form.getAttribute('action'), dati, { token: tokenAccesso });

    if (esito === 'ok') {
      ricordaNome(data.name);
      contaRichiesta();
      showSuccess(form, body?.richiesta);
      return;
    }
    if ((esito === 'riprova' || esito === 'limite') && (await accoda({ id: dati.id_browser, tipo: 'messaggio', esito, dati }))) {
      showQueued(form, esito, dati.id_browser);
      return;
    }
    if (status === 400 && body?.errors) {
      showFieldErrors(form, body.errors);
      return;
    }
    setStatus(form, esito === 'limite' ? 'rate_limited' : 'error');
  } catch {
    setStatus(form, 'error');
  } finally {
    setSending(submitButton, false);
    submittingForms.delete(form);
  }
}

function clearFieldErrors(form) {
  form.querySelectorAll('[data-contact-error]').forEach((el) => {
    el.textContent = '';
  });
}

function showFieldErrors(form, errors) {
  for (const [field, code] of Object.entries(errors)) {
    if (!code) continue;
    const el = form.querySelector(`[data-contact-error="${field}"]`);
    if (el) el.textContent = el.dataset[`msg${capitalize(code)}`] ?? el.dataset.msgError ?? '';
  }
}

function setStatus(form, code) {
  const wrapper = form.closest('[data-contact-wrapper]') ?? form.parentElement;
  const el = wrapper?.querySelector('[data-contact-status]') ?? form.querySelector('[data-contact-status]');
  if (!el) return;
  if (!code) {
    el.textContent = '';
    el.removeAttribute('data-tone');
    return;
  }
  el.textContent = el.dataset[`msg${capitalize(code)}`] ?? '';
  el.setAttribute('data-tone', 'error');
}

/** `ticket`: the conversation just opened, for who is signed in (0.9.1-T12, D411). */
function showSuccess(form, ticket) {
  const success = successOf(form);
  form.hidden = true;
  if (!success) return;
  success.hidden = false;
  mostraInvito(success);
  if (!ticket) return;
  success.textContent = `${success.dataset.msgConversazione} `;
  const link = document.createElement('a');
  link.href = `/accedi/#richiesta=${encodeURIComponent(ticket)}`;
  link.textContent = success.dataset.msgApri;
  success.append(link);
}

/** The form makes way for the line saying the message is kept and will go (0.6-T7). */
function showQueued(form, esito, id) {
  const success = successOf(form);
  form.hidden = true;
  if (!success) return;
  form.dataset.inCoda = id;
  success.textContent = esito === 'limite' ? success.dataset.msgCodaLimite : success.dataset.msgCoda;
  success.hidden = false;
  success.focus();
}

function setSending(button, sending) {
  if (!button) return;
  button.disabled = sending;
  button.textContent = sending ? button.dataset.labelSending : button.dataset.labelSend;
}

// `data-msg-too_long` becomes `dataset.msgToo_long`: the HTML dataset spec
// only camelCases on hyphens, never on underscores, so only the first
// letter needs uppercasing here — 'too_long' -> 'Too_long'.
function capitalize(code) {
  return code.charAt(0).toUpperCase() + code.slice(1);
}
