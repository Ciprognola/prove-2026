// The visitor's painting on the studio's easel, seen from the hall through the
// open doors (0.5-T5, D148; inside the room since 0.9-T13). Called once
// per hall frame by ingresso-client.mjs. With no saved painting nothing here
// touches the page: the layer stays hidden and the easel sprite is never
// requested. The preview was saved by "Salva ed esci" (quadro-salvato.mjs) and never
// leaves the browser; the painting is a link back to the saved journey (D159); the numbers of where the easel stands are in
// src/data/ingresso-cavalletto.json and the geometry in ingresso-cavalletto.mjs.
import cavalletto from '../data/ingresso-cavalletto.json';
import { indirizzoDelQuadro, piazzaQuadro } from './ingresso-cavalletto.mjs';
import { EVENTO_QUADRO, eliminaQuadro, leggiQuadro } from './quadro-salvato.mjs';

const FADE_MS = 400;

const prefersReducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const pct = (v) => `${(v * 100).toFixed(4)}%`;
const place = (el, box) => {
  el.style.left = pct(box.left);
  el.style.top = pct(box.top);
  el.style.width = pct(box.width);
  el.style.height = pct(box.height);
};

// The saved painting is read once and shared by the two frames (landscape and portrait).
const condiviso = { lettura: null, url: null, record: null, frames: new Set() };

function leggi() {
  condiviso.lettura ??= leggiQuadro().then((record) => {
    condiviso.record = record;
    if (record) condiviso.url = URL.createObjectURL(record.immagine);
    return record;
  });
  return condiviso.lettura;
}

/** Fades the easel out of both frames and lets the picture go. */
function svuota() {
  for (const frame of condiviso.frames) frame.nascondi();
  if (condiviso.url) {
    const url = condiviso.url;
    condiviso.url = null;
    setTimeout(() => URL.revokeObjectURL(url), FADE_MS + 100);
  }
  condiviso.record = null;
}

function img(src, { srcset, sizes } = {}) {
  const el = document.createElement('img');
  el.alt = '';
  el.decoding = 'async';
  el.draggable = false;
  if (srcset) {
    el.srcset = srcset;
    if (sizes) el.sizes = sizes;
  }
  el.src = src;
  return el;
}

if (typeof window !== 'undefined') {
  window.addEventListener(EVENTO_QUADRO, () => {
    svuota();
    condiviso.lettura = null;
    // Once the old easel has faded out.
    setTimeout(() => {
      for (const frame of condiviso.frames) frame.riparti();
    }, FADE_MS + 100);
  });
}

/**
 * @param {HTMLElement} frame an `.ingresso-frame`
 * @param {{ onChange?: () => void, onApri?: (event: MouseEvent, indirizzo: string) => void }} [options] `onChange`: the easel appeared or went (the turn's overlay is rebuilt)
 * `onApri`: the painting was chosen; it gets the click and plays the way into the studio
 * @returns {{ layer: HTMLElement | null }} the layer the frame's zoom moves with the picture
 */
export function initCavalletto(frame, { onChange = () => {}, onApri = () => {} } = {}) {
  const layer = frame.querySelector('[data-cavalletto]');
  if (!layer) return { layer: null };
  const orientamento = layer.dataset.orientamento === 'verticale' ? 'verticale' : 'orizzontale';
  const hall = { larghezza: Number(layer.dataset.hallW), altezza: Number(layer.dataset.hallH) };
  if (!(hall.larghezza > 0 && hall.altezza > 0)) return { layer };

  let figura = null;
  let togli = null;

  function costruisci(record) {
    const p = piazzaQuadro(cavalletto.sprite, cavalletto.piazzamento[orientamento], record, hall);

    figura = document.createElement('div');
    figura.className = 'ingresso-cavalletto__figura';
    figura.setAttribute('role', 'img');
    figura.setAttribute('aria-label', layer.dataset.alt ?? '');

    // Covers the easel painted in the hall image: the visitor's stands in its place.
    const toppa = img(layer.dataset.toppaSrc);
    toppa.className = 'ingresso-cavalletto__toppa';
    place(toppa, cavalletto.toppa[orientamento]);

    const ombra = document.createElement('div');
    ombra.className = 'ingresso-cavalletto__ombra';
    place(ombra, p.ombra);

    const sprite = img(layer.dataset.spriteSrc, { srcset: layer.dataset.spriteSrcset, sizes: layer.dataset.spriteSizes });
    sprite.className = 'ingresso-cavalletto__sprite';
    place(sprite, p.cavalletto);

    // The painting is a link to the saved journey; the easel is not.
    const apri = document.createElement('a');
    apri.className = 'ingresso-cavalletto__apri';
    apri.href = indirizzoDelQuadro(record);
    apri.setAttribute('aria-label', layer.dataset.apri ?? '');
    apri.addEventListener('click', (event) => {
      if (!event.metaKey && !event.ctrlKey && !event.shiftKey) onApri(event, apri.href);
    });
    const quadro = img(condiviso.url);
    quadro.className = 'ingresso-cavalletto__quadro';
    if (p.quadro.tondo) apri.classList.add('ingresso-cavalletto__apri--tondo');
    place(apri, p.quadro);
    apri.append(quadro);

    figura.append(toppa, ombra, sprite, apri);

    togli = document.createElement('button');
    togli.type = 'button';
    togli.className = 'ingresso-cavalletto__togli';
    togli.dataset.cavallettoTogli = '';
    togli.setAttribute('aria-label', layer.dataset.togli ?? '');
    togli.title = layer.dataset.togli ?? '';
    togli.innerHTML = '<span><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" focusable="false"><path d="M5 5l14 14M19 5L5 19"/></svg></span>';
    // On the painting's top right corner; on a round one, where its edge passes there.
    const rientro = p.quadro.tondo ? 0.5 - Math.SQRT1_2 / 2 : 0;
    togli.style.left = pct(p.quadro.left + p.quadro.width * (1 - rientro));
    togli.style.top = pct(p.quadro.top + p.quadro.height * rientro);
    togli.addEventListener('click', () => chiediConferma(togli));

    layer.replaceChildren(figura, togli);
    return [toppa, sprite, quadro];
  }

  async function mostra(record) {
    const immagini = costruisci(record);
    layer.hidden = false;
    // Fade in once the easel is drawn: no half-loaded easel on the hall.
    await Promise.allSettled(immagini.map((el) => el.decode?.()));
    if (!figura) return; // taken off meanwhile
    layer.getBoundingClientRect();
    layer.classList.add('ingresso-cavalletto--visibile');
    onChange();
  }

  function nascondi() {
    layer.classList.remove('ingresso-cavalletto--visibile');
    const fine = () => {
      if (layer.classList.contains('ingresso-cavalletto--visibile')) return;
      layer.replaceChildren();
      layer.hidden = true;
      figura = null;
      togli = null;
      onChange();
    };
    if (prefersReducedMotion()) fine();
    else setTimeout(fine, FADE_MS);
  }

  /**
   * The X ("Togli il quadro") asks first (D159): a native dialog with "No, lascialo" focused. Only "Sì, toglilo" removes the
   * painting; Escape, "No" and a click outside leave it. Without the dialog nothing is removed.
   */
  function chiediConferma(bottone) {
    const dialog = document.querySelector('[data-togli-dialog]');
    if (!(dialog instanceof HTMLDialogElement) || typeof dialog.showModal !== 'function') return;
    const inviato = condiviso.record?.stato === 'inviato';
    const testo = dialog.querySelector('[data-togli-testo]');
    if (testo) testo.textContent = (inviato ? dialog.dataset.confermaInviato : dialog.dataset.conferma) ?? '';
    dialog.returnValue = '';
    dialog.addEventListener(
      'close',
      () => {
        if (dialog.returnValue === 'si') rimuovi();
        else if (bottone.isConnected) bottone.focus();
      },
      { once: true },
    );
    dialog.showModal();
    dialog.querySelector('[data-togli-no]')?.focus();
  }

  /** Deletes the record, fades the easel out everywhere, puts the focus on the first exit. */
  async function rimuovi() {
    await eliminaQuadro();
    const primaUscita = frame.querySelector('[data-ingresso-hotspot]');
    svuota();
    condiviso.lettura = Promise.resolve(null);
    primaUscita?.focus();
  }


  // Only the frame that is on screen builds its easel (the other one would load the sprite for nothing);
  // turning the device builds the other one then.
  const èVisibile = () => frame.getBoundingClientRect().width > 0;
  let avviato = false;
  const avvia = () => {
    if (avviato || !èVisibile()) return;
    avviato = true;
    removeEventListener('resize', avvia);
    removeEventListener('orientationchange', avvia);
    return leggi().then((record) => {
      if (record && condiviso.url) return mostra(record);
    });
  };
  // Another account signed in here (0.7-T9): its own painting takes the place of the one shown, or none does.
  const riparti = () => {
    avviato = false;
    addEventListener('resize', avvia);
    addEventListener('orientationchange', avvia);
    return avvia();
  };
  condiviso.frames.add({ nascondi, riparti });

  // After the hall is drawn, off the critical path.
  const quandoLibero = typeof requestIdleCallback === 'function' ? (fn) => requestIdleCallback(fn, { timeout: 1500 }) : (fn) => setTimeout(fn, 200);
  const partenza = () => quandoLibero(avvia);
  if (document.readyState === 'complete') partenza();
  else addEventListener('load', partenza, { once: true });
  addEventListener('resize', avvia);
  addEventListener('orientationchange', avvia);

  return { layer };
}
