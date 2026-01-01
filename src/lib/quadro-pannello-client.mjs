// Fills the details panel of "Vedi" (QuadroPannello.astro) for one painting:
// "I miei quadri" (0.3-T7) and, since 0.6-T8, the white wall. The painting's
// own content comes from its `<template data-quadro-dettagli>` in the page.
import { emailValida, componi } from './account.mjs';
import { tokenAccesso, utenteNoto } from './account-client.mjs';
import { mostraCuori } from './cuori-client.mjs';
import { aggiornaDisponibilita, segnaDisponibilita, statoQuadro } from './disponibilita-client.mjs';
import { formatPrezzo } from './quadro-dettagli.mjs';

const TIMEOUT_MS = 15_000;

/**
 * "Avvisami se torna in vendita" (0.7-T13, D297): only while the painting is
 * reserved by an answer of Marina's. The panel is redrawn often: what was typed
 * and the outcome stay until another painting opens.
 */
function riempiAvviso(dialog, slug, riservato) {
  const form = dialog.querySelector('[data-zoom-avviso]');
  const esito = dialog.querySelector('[data-avviso-esito]');
  const d = dialog.dataset;
  const chi = utenteNoto();
  if (form.dataset.slug !== slug || !riservato) {
    form.dataset.slug = slug;
    delete form.dataset.fatto;
    esito.textContent = '';
    form.elements.email.removeAttribute('aria-invalid');
  }
  form.hidden = !riservato || form.dataset.fatto === 'si';
  for (const campo of form.querySelectorAll('[data-avviso-campo]')) campo.hidden = chi !== null;
  form.querySelector('[data-avviso-nota]').textContent = chi ? componi(d.avvisoNotaAccount, chi) : d.avvisoNota;

  form.elements.email.oninput = () => {
    esito.textContent = '';
    form.elements.email.removeAttribute('aria-invalid');
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    const pulsante = form.querySelector('button');
    if (pulsante.disabled) return;
    const campo = form.elements.email;
    const dire = (testo) => {
      if (form.dataset.slug === slug) esito.textContent = testo;
    };
    dire('');
    campo.removeAttribute('aria-invalid');
    const email = utenteNoto()?.email ?? campo.value.trim();
    if (!emailValida(email)) {
      campo.setAttribute('aria-invalid', 'true');
      campo.focus();
      return dire(d.avvisoEmail);
    }
    pulsante.disabled = true;
    try {
      const token = await tokenAccesso();
      const risposta = await fetch('/api/avviso', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ quadro: slug, email }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const corpo = await risposta.json().catch(() => ({}));
      if (form.dataset.slug !== slug) return;
      if (risposta.ok) {
        form.dataset.fatto = 'si';
        form.hidden = true;
        dire(corpo.esito === 'tuo' ? d.avvisoTuo : d.avvisoFatto);
        esito.focus();
      } else if (risposta.status === 409) {
        // It changed meanwhile: the page shows it, and the words follow the redraw.
        if (corpo.stato === 'venduto') segnaDisponibilita({ [slug]: 'venduto' });
        else {
          await aggiornaDisponibilita();
          dire(d.avvisoLibero);
          esito.focus();
        }
      } else dire(risposta.status === 429 ? d.avvisoTroppi : d.avvisoErrore);
    } catch {
      dire(d.avvisoErrore);
    } finally {
      pulsante.disabled = false;
    }
  };
}

/**
 * @param {{
 *   root: Element, dialog: HTMLElement, slug: string, titolo: string,
 *   prefs: ReturnType<typeof import('./quadri-preferenze.mjs').createPreferenze>,
 *   prezzo?: boolean, suCarrello?: () => void,
 * }} opzioni `dialog`: the element around the panel, with its texts; `prezzo`:
 *   false where the price is already in view (the wall's price card, D108);
 *   `suCarrello`: after the visitor's own change of the cart
 * @returns {() => void} redraws ♡ and the cart from the stored lists
 */
export function riempiPannello({ root, dialog, slug, titolo, prefs, prezzo = true, suCarrello = () => {} }) {
  const tpl = root.querySelector(`template[data-quadro-dettagli="${CSS.escape(slug)}"]`)?.content;
  const d = dialog.dataset;
  dialog.setAttribute('aria-label', (d.labelTemplate ?? '{titolo}').replace('{titolo}', titolo));
  dialog.querySelector('[data-zoom-titolo]').textContent = titolo;
  dialog.querySelector('[data-zoom-meta]').textContent = tpl?.querySelector('[data-meta]')?.textContent.trim() ?? '';
  const storia = tpl?.querySelector('[data-storia]');
  const storiaBox = dialog.querySelector('[data-zoom-storia]');
  storiaBox.replaceChildren(...(storia ? [...storia.cloneNode(true).childNodes] : []));
  dialog.querySelector('[data-zoom-storia-wrap]').hidden = !storia;
  // 0.9-T2: the diary leads back to this painting, also from the white wall, whose address does not follow the walk.
  dialog.querySelector('[data-zoom-firma]').dataset.diarioN = root.querySelector(`[data-posizione][data-slug="${CSS.escape(slug)}"]`)?.dataset.posizione ?? '';

  const like = dialog.querySelector('[data-zoom-piace]');
  const cuori = mostraCuori({ dove: dialog.querySelector('[data-zoom-cuori]'), slug, testo: d.labelCuori });
  let syncCart = null;
  const syncLike = () => {
    const on = prefs.piace(slug);
    like.setAttribute('aria-pressed', on ? 'true' : 'false');
    like.title = on ? d.labelNonMiPiace : d.labelMiPiace;
  };
  like.onclick = () => {
    cuori.premuto(prefs.togglePiace(slug));
    syncLike();
  };
  syncLike();

  const sale = tpl?.querySelector('[data-sale]');
  const area = dialog.querySelector('[data-zoom-vendita]');
  const price = dialog.querySelector('[data-zoom-prezzo]');
  const cart = dialog.querySelector('[data-zoom-carrello]');
  const status = dialog.querySelector('[data-zoom-stato]');
  const spiega = dialog.querySelector('[data-zoom-spiega]');
  // Reserved or sold since the page was built (0.7-T3, D216).
  const tipo = sale ? (statoQuadro(slug) ?? sale.dataset.sale) : null;
  spiega.hidden = tipo === null || tipo === 'carrello';
  area.hidden = !sale;
  price.hidden = cart.hidden = status.hidden = true;
  if (tipo === 'carrello') {
    cart.hidden = false;
    if (prezzo && sale.dataset.prezzo) {
      price.hidden = false;
      price.textContent = formatPrezzo(Number(sale.dataset.prezzo), d.prezzoTemplate);
    }
    syncCart = () => {
      const on = prefs.nelCarrello(slug);
      cart.setAttribute('aria-pressed', on ? 'true' : 'false');
      cart.setAttribute('aria-label', on ? d.labelNelCarrello : d.labelAggiungi);
      cart.querySelector('[data-carrello-parole]').textContent = on ? d.labelNelCarrello : d.labelAggiungiBreve;
    };
    cart.onclick = () => {
      prefs.toggleCarrello(slug);
      syncCart();
      suCarrello();
    };
    syncCart();
  } else if (sale) {
    status.hidden = false;
    const venduto = tipo === 'venduto';
    status.textContent = venduto ? d.labelVenduto : d.labelRiservato;
    spiega.textContent = venduto ? d.testoVenduto : d.testoRiservato;
  }
  riempiAvviso(dialog, slug, statoQuadro(slug) === 'riservato');
  return () => {
    syncLike();
    syncCart?.();
  };
}
