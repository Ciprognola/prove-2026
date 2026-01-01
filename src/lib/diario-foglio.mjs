// One sheet of the diary while it turns (0.9-T17): the paper is cut into
// upright strips, each a little more turned than the one before, so it bends.
// Both faces are copies of the real pages, which stay where they are; nothing
// in a copy can be reached or read aloud.
import { angoli } from './diario-libro.mjs';

const RAD = Math.PI / 180;
/** Light from the window, upper left: how much darker a face is at this angle. */
const ombraFronte = (a) => Math.min(0.5, Math.max(0, (0.89 - 0.45 * Math.sin(a * RAD) - 0.89 * Math.cos(a * RAD)) * 0.62));
const ombraRetro = (a) => Math.min(0.5, Math.max(0, (0.89 + 0.45 * Math.sin(a * RAD) + 0.89 * Math.cos(a * RAD)) * 0.42));

const div = (classe) => {
  const el = document.createElement('div');
  el.className = classe;
  return el;
};

/** A still copy of a face, ready to be cut into strips. */
function copia(faccia) {
  const c = /** @type {HTMLElement} */ (faccia.cloneNode(true));
  c.classList.remove('faccia--chiusa', 'faccia--lontana');
  c.inert = false; // the sheet itself is
  c.hidden = false;
  for (const el of c.querySelectorAll('[id]')) el.removeAttribute('id');
  for (const img of c.querySelectorAll('img')) {
    img.loading = 'eager';
    img.decoding = 'sync';
  }
  for (const v of c.querySelectorAll('video')) {
    const tela = document.createElement('canvas');
    tela.width = v.width;
    tela.height = v.height;
    v.replaceWith(tela);
  }
  return c;
}

/** What a copy loses: a canvas its drawing, a picture that is still appearing the point it had reached. */
function completa(originale, copie, figuraDi) {
  const figure = [...originale.querySelectorAll('video')].map(figuraDi);
  const scelta = '[data-scopri], [data-scopri] img';
  const moti = [...originale.querySelectorAll(scelta)].map((el) => el.getAnimations());
  for (const c of copie) {
    c.querySelectorAll('canvas').forEach((tela, i) => disegna(tela, figure[i]));
    if (!moti.some((m) => m.length)) continue;
    c.querySelectorAll(scelta).forEach((el, i) => {
      for (const m of moti[i] ?? []) {
        const effetto = /** @type {KeyframeEffect} */ (m.effect);
        el.animate(effetto.getKeyframes(), { ...effetto.getTiming(), fill: 'both' }).currentTime = m.currentTime;
      }
    });
  }
}

/** A picture or the frame of a video, whole, in the middle of the canvas. */
function disegna(tela, figura) {
  const [w, h] = figura instanceof HTMLVideoElement ? [figura.videoWidth, figura.videoHeight] : [figura?.naturalWidth, figura?.naturalHeight];
  if (!w || !h) return; // not here yet
  const q = Math.min(tela.width / w, tela.height / h);
  tela.getContext('2d')?.drawImage(figura, (tela.width - w * q) / 2, (tela.height - h * q) / 2, w * q, h * q);
}

/**
 * @param {object} o
 * @param {HTMLElement} o.libro what the sheet is put into; its left side is the spine
 * @param {{ sinistra: number, alto: number, largo: number, altezza: number }} o.posto CSS px
 * @param {HTMLElement} o.fronte the page on its right-hand face
 * @param {HTMLElement | null} o.retro the page behind it; null lets the front show through, as on thin paper
 * @param {number} o.strisce
 * @param {boolean} [o.rigido]
 * @param {(v: HTMLVideoElement) => CanvasImageSource | undefined} o.figuraDi what is drawn in place of a video
 */
export function creaFoglio({ libro, posto, fronte, retro, strisce, rigido = false, figuraDi }) {
  const n = rigido ? 1 : strisce;
  const passo = posto.largo / n;
  const el = div('foglio');
  el.setAttribute('aria-hidden', 'true');
  el.inert = true;
  Object.assign(el.style, { left: `${posto.sinistra}px`, top: `${posto.alto}px`, height: `${posto.altezza}px` });

  const davanti = copia(fronte);
  const dietro = div('foglio__retro');
  if (retro) dietro.append(copia(retro));
  else {
    const traspare = copia(fronte);
    traspare.classList.add('faccia--traspare');
    dietro.append(div('faccia faccia--sinistra'), traspare);
  }

  const parti = Array.from({ length: n }, (_, i) => {
    const striscia = div('striscia');
    striscia.style.width = `${passo}px`;
    const lati = [davanti, dietro].map((pagina, l) => {
      const lato = div(l ? 'striscia__lato striscia__lato--retro' : 'striscia__lato');
      // Half a pixel more than its share, so no line shows between two strips.
      lato.style.width = `${passo + (n > 1 ? 0.6 : 0)}px`;
      const dentro = div('striscia__pagina');
      Object.assign(dentro.style, { width: `${posto.largo}px`, left: `${-i * passo}px` });
      // The face behind is mirrored inside its strip: Chrome cuts off part of a strip's side that is itself turned.
      if (l) dentro.style.transform = 'scaleX(-1)';
      dentro.append(i === n - 1 ? pagina : pagina.cloneNode(true));
      const ombra = div('striscia__ombra');
      lato.append(dentro, ombra);
      striscia.append(lato);
      return { lato, ombra };
    });
    el.append(striscia);
    return { striscia, lati };
  });
  libro.append(el);

  completa(fronte, el.querySelectorAll('.striscia__lato:not(.striscia__lato--retro), .faccia--traspare'), figuraDi);
  if (retro) completa(retro, el.querySelectorAll('.striscia__lato--retro'), figuraDi);

  // Which face of a strip is seen is worked out here: `backface-visibility`
  // leaves holes in the sheet in Chrome when the eye is off to one side.
  const vista = getComputedStyle(libro);
  const occhio = { x: parseFloat(vista.perspectiveOrigin) - posto.sinistra, z: parseFloat(vista.perspective) || 1900 };
  const mostra = (lato, si) => {
    const v = si ? '' : 'hidden';
    if (lato.style.visibility !== v) lato.style.visibility = v;
  };

  // A page that was scrolled is copied as it was.
  for (const [origine, classe] of [[fronte, '.striscia__lato:not(.striscia__lato--retro)'], [retro, '.striscia__lato--retro']]) {
    const su = /** @type {HTMLElement | null} */ (origine)?.querySelector('.pagina-diario')?.scrollTop;
    if (su) el.querySelectorAll(`${classe} .pagina-diario`).forEach((p) => (p.scrollTop = su));
  }

  return {
    /** Lays the sheet at `p`: 0 on the right, 1 on the left. `piega`: a corner pulled up or down, −1 to 1. */
    imposta(p, verso = 1, piega = 0) {
      let x = 0;
      let z = 0;
      const inclinazioni = angoli(p, n, { verso, rigido });
      // The shade runs smoothly from one strip into the next.
      const tra = (i) => (inclinazioni[Math.max(0, i - 1)] + inclinazioni[Math.min(n - 1, i)]) / 2;
      const velatura = (da, a) => `linear-gradient(90deg, rgb(30 10 3 / ${da.toFixed(3)}), rgb(30 10 3 / ${a.toFixed(3)}))`;
      inclinazioni.forEach((a, i) => {
        const { striscia, lati } = parti[i];
        striscia.style.transform = `translate3d(${x.toFixed(2)}px,0,${z.toFixed(2)}px) rotateY(${(-a).toFixed(2)}deg)`;
        const fronteInVista = Math.cos(a * RAD) * (occhio.z - z) - Math.sin(a * RAD) * (occhio.x - x) > 0;
        mostra(lati[0].lato, fronteInVista);
        mostra(lati[1].lato, !fronteInVista);
        lati[0].ombra.style.background = velatura(ombraFronte(tra(i)), ombraFronte(tra(i + 1)));
        lati[1].ombra.style.background = velatura(ombraRetro(tra(i)), ombraRetro(tra(i + 1)));
        x += passo * Math.cos(a * RAD);
        z += passo * Math.sin(a * RAD);
      });
      el.style.transform = `skewY(${(piega * 3.2 * Math.sin(p * Math.PI)).toFixed(2)}deg)`;
      return x / posto.largo;
    },
    togli: () => el.remove(),
  };
}
