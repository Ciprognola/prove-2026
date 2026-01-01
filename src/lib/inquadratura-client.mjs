// Framing the photo on the canvas (0.5-T3e, D144), the DOM side: the canvas
// that shows the photo itself (never the painter) while the visitor moves and
// enlarges it. The maths is in inquadratura.mjs; the studio (studio-client.mjs)
// owns the framing and the photo, this file only reads and writes them through
// the `host` it is given. Everything is bound while framing is on (`attiva`) and
// released after (`disattiva`), so the canvas's drag, pinch and wheel never take
// the page's own scrolling anywhere else.
import { COLORE_TELA, ingrandisciIntorno, parteVisibile, predefinita, pxPerFoto, sposta, spostaDiFrazione } from './inquadratura.mjs';

const MAX_BACKING_SIDE = 1600;
export const PASSO_FRECCIA = 0.02; // of the window
export const PASSO_FRECCIA_SHIFT = 0.1;
export const PASSO_ZOOM = 1.12;
// How much a wheel turn zooms: a notch (100 px) ≈ ×1.17; a trackpad's pinch sends ctrl+wheel with small deltas.
const WHEEL_K = 0.0015;
const WHEEL_K_PINCH = 0.01;
const DIM = 'rgba(32, 20, 14, 0.58)';

/**
 * @typedef {{ cx: number, cy: number, scala: number }} Inq
 * @typedef {object} Host
 * @property {() => { sorgente: CanvasImageSource & { width: number }, fotoW: number, fotoH: number, aspect: number, tondo: boolean }} contesto
 *   `sorgente`: the photo, at most 2048 px on its long side; `fotoW`, `fotoH`: the photo's own size
 * @property {() => Inq} leggi the framing now (already clamped for the canvas)
 * @property {(inq: Inq) => void} scrivi the framing the visitor made
 */

/** Draws the framed photo on the canvas, at its size on screen. */
export function disegnaInquadratura(canvas, host) {
  const ctx = canvas.getContext('2d');
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const k = Math.min(dpr, MAX_BACKING_SIDE / Math.max(rect.width, rect.height));
  const w = Math.max(1, Math.round(rect.width * k));
  const h = Math.max(1, Math.round(rect.height * k));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const { sorgente, fotoW, fotoH, aspect, tondo } = host.contesto();
  // The part of the photo inside the window, and where it lands: bare canvas around it when the photo is smaller than the canvas (D162).
  const { src, dest } = parteVisibile(fotoW, fotoH, aspect, host.leggi());
  const s = sorgente.width / fotoW; // photo px → source px
  ctx.fillStyle = COLORE_TELA;
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  // The source copy is rounded to whole pixels: keep the rectangle inside it (Safari draws nothing otherwise).
  const sx = Math.min(sorgente.width - 1, src.x * s);
  const sy = Math.min(sorgente.height - 1, src.y * s);
  const sw = Math.max(1, Math.min(sorgente.width - sx, src.w * s));
  const sh = Math.max(1, Math.min(sorgente.height - sy, src.h * s));
  ctx.drawImage(sorgente, sx, sy, sw, sh, dest.x * w, dest.y * h, dest.w * w, dest.h * h);
  if (tondo) {
    // The round canvas shows through; the rest of the square window is dimmed.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.arc(w / 2, h / 2, Math.min(w, h) / 2, 0, Math.PI * 2, true);
    ctx.fillStyle = DIM;
    ctx.fill('evenodd');
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, Math.min(w, h) / 2 - 1, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(1, k);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * @param {HTMLCanvasElement} canvas the focusable framing canvas, sized by CSS to the canvas on the easel
 * @param {Host} host
 */
export function creaInquadratore(canvas, host) {
  let attivo = false;
  let frame = 0;
  const punti = new Map(); // pointerId → { x, y }
  let osservatore = null;

  // --- Drawing --------------------------------------------------------------

  function disegna() {
    frame = 0;
    if (attivo) disegnaInquadratura(canvas, host);
  }

  /** Draws on the next animation frame (once, however many changes come before it). */
  function ridisegna() {
    if (!attivo || frame) return;
    frame = requestAnimationFrame(disegna);
  }

  // --- Changes --------------------------------------------------------------

  const misure = () => {
    const rect = canvas.getBoundingClientRect();
    const { fotoW, fotoH, aspect } = host.contesto();
    return { rect, fotoW, fotoH, aspect };
  };

  /** Applies `cambia(inq, m)` to the framing and draws. */
  function cambia(cambiamento) {
    const m = misure();
    if (m.rect.width < 1) return;
    host.scrivi(cambiamento(host.leggi(), m));
    ridisegna();
  }

  const zoomaIntorno = (inq, { rect, fotoW, fotoH, aspect }, x, y, fattore) =>
    ingrandisciIntorno(inq, { u: (x - rect.left) / rect.width, v: (y - rect.top) / rect.height }, fattore, fotoW, fotoH, aspect);

  // --- Pointer: one finger drags, two pinch ---------------------------------

  function alPuntatoreGiu(event) {
    if (!attivo || (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.preventDefault();
    punti.set(event.pointerId, { x: event.clientX, y: event.clientY });
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // The pointer is already gone.
    }
    canvas.classList.add('studio__inquadra--prende');
    // Focus by hand: preventDefault above stops the browser's own.
    canvas.focus({ preventScroll: true });
  }

  function alPuntatoreMuove(event) {
    const prima = punti.get(event.pointerId);
    if (!attivo || !prima) return;
    event.preventDefault();
    const dopo = { x: event.clientX, y: event.clientY };
    if (punti.size === 1) {
      cambia((inq, m) => sposta(inq, dopo.x - prima.x, dopo.y - prima.y, pxPerFoto(m.fotoW, m.fotoH, m.aspect, inq, m.rect.width), m.fotoW, m.fotoH, m.aspect));
    } else if (punti.size === 2) {
      const [a, b] = [...punti.values()];
      const altro = [...punti.entries()].find(([id]) => id !== event.pointerId)[1];
      const centroPrima = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const distanzaPrima = Math.hypot(a.x - b.x, a.y - b.y);
      const centroDopo = { x: (dopo.x + altro.x) / 2, y: (dopo.y + altro.y) / 2 };
      const distanzaDopo = Math.hypot(dopo.x - altro.x, dopo.y - altro.y);
      cambia((inq, m) => {
        const fattore = distanzaPrima > 0 ? distanzaDopo / distanzaPrima : 1;
        const ingrandita = zoomaIntorno(inq, m, centroPrima.x, centroPrima.y, fattore);
        return sposta(ingrandita, centroDopo.x - centroPrima.x, centroDopo.y - centroPrima.y, pxPerFoto(m.fotoW, m.fotoH, m.aspect, ingrandita, m.rect.width), m.fotoW, m.fotoH, m.aspect);
      });
    }
    punti.set(event.pointerId, dopo);
  }

  function alPuntatoreSu(event) {
    if (!punti.delete(event.pointerId)) return;
    if (punti.size === 0) canvas.classList.remove('studio__inquadra--prende');
  }

  // --- Wheel and keyboard -----------------------------------------------------

  function allaRotella(event) {
    if (!attivo) return;
    // Over the canvas the wheel zooms; the page does not scroll under it.
    event.preventDefault();
    const righe = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
    const fattore = Math.exp(-event.deltaY * righe * (event.ctrlKey ? WHEEL_K_PINCH : WHEEL_K));
    cambia((inq, m) => zoomaIntorno(inq, m, event.clientX, event.clientY, fattore));
  }

  function allaTastiera(event) {
    if (!attivo || event.ctrlKey || event.metaKey || event.altKey) return;
    const passo = event.shiftKey ? PASSO_FRECCIA_SHIFT : PASSO_FRECCIA;
    const frecce = { ArrowLeft: [-passo, 0], ArrowRight: [passo, 0], ArrowUp: [0, -passo], ArrowDown: [0, passo] };
    let fatto = true;
    if (event.key in frecce) {
      const [fx, fy] = frecce[event.key];
      cambia((inq, m) => spostaDiFrazione(inq, fx, fy, m.fotoW, m.fotoH, m.aspect));
    } else if (['+', '=', 'Add'].includes(event.key)) {
      cambia((inq, m) => ingrandisciIntorno(inq, { u: 0.5, v: 0.5 }, PASSO_ZOOM, m.fotoW, m.fotoH, m.aspect));
    } else if (['-', '_', 'Subtract'].includes(event.key)) {
      cambia((inq, m) => ingrandisciIntorno(inq, { u: 0.5, v: 0.5 }, 1 / PASSO_ZOOM, m.fotoW, m.fotoH, m.aspect));
    } else if (event.key === '0') {
      cambia(() => predefinita());
    } else {
      fatto = false;
    }
    if (fatto) event.preventDefault();
  }

  const ascoltatori = [
    ['pointerdown', alPuntatoreGiu],
    ['pointermove', alPuntatoreMuove],
    ['pointerup', alPuntatoreSu],
    ['pointercancel', alPuntatoreSu],
    ['lostpointercapture', alPuntatoreSu],
    ['keydown', allaTastiera],
  ];

  return {
    /** Starts listening and draws. Call after the canvas is shown. */
    attiva() {
      if (attivo) return;
      attivo = true;
      for (const [nome, fn] of ascoltatori) canvas.addEventListener(nome, fn);
      canvas.addEventListener('wheel', allaRotella, { passive: false });
      if (typeof ResizeObserver === 'function') {
        osservatore = new ResizeObserver(ridisegna);
        osservatore.observe(canvas);
      }
      disegna();
    },
    /** Stops listening. */
    disattiva() {
      if (!attivo) return;
      attivo = false;
      cancelAnimationFrame(frame);
      frame = 0;
      for (const [nome, fn] of ascoltatori) canvas.removeEventListener(nome, fn);
      canvas.removeEventListener('wheel', allaRotella);
      osservatore?.disconnect();
      osservatore = null;
      punti.clear();
      canvas.classList.remove('studio__inquadra--prende');
    },
    /** The framing or the photo changed from outside (the slider, a new shape): draw again. */
    ridisegna,
  };
}
