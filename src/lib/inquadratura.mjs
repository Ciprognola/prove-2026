// How the visitor's photo sits on the canvas (0.5-T3e, D144; 0.5.5-T2, D162), without a DOM.
//
// A framing is `{ cx, cy, scala }`:
//   cx, cy  the centre of the visible window, as fractions of the upright
//           photo's width and height (0.5, 0.5 is the middle of the photo);
//   scala   1 is the cover fit (the smallest window that still fills the
//           canvas); larger values enlarge the photo, up to SCALA_MAX; smaller
//           ones make it smaller than the canvas, down to the contain fit
//           (`scalaMinima`), where the whole photo is visible and the canvas
//           shows bare ground around it.
// The window is what the canvas shows, in photo pixels. Where it is larger
// than the photo (scala below the cover fit) the photo sits in the middle of
// the canvas on that axis and the rest is bare canvas; `parteVisibile` says
// which part of the photo is drawn and where. A tondo passes a canvas aspect
// of 1 (the square window); the round mask is the caller's. Nothing here
// touches the photo's pixels.

/** The smallest `scala` any framing may have, whatever the photo (a sanity bound for extreme panoramas, and what the Worker accepts). */
export const SCALA_MIN_VALIDA = 0.1;
export const SCALA_MAX = 4;
/** The colour of the primed canvas: what shows where the photo does not reach (also the studio's empty canvas). */
export const COLORE_TELA = '#f1ebe0';

/** The centre crop the painting used before the visitor could frame the photo. */
export function predefinita() {
  return { cx: 0.5, cy: 0.5, scala: 1 };
}

const finito = (n, ripiego) => (Number.isFinite(n) ? n : ripiego);
const tra = (n, min, max) => Math.min(max, Math.max(min, n));

/**
 * The smallest `scala` for this photo and canvas: the contain fit, where the whole photo is visible
 * (1 when the photo has the canvas's own proportions), never below SCALA_MIN_VALIDA.
 */
export function scalaMinima(fotoW, fotoH, telaAspect) {
  const foto = fotoW / fotoH;
  const contain = Math.min(foto / telaAspect, telaAspect / foto);
  return Math.max(SCALA_MIN_VALIDA, Number.isFinite(contain) && contain > 0 ? Math.min(1, contain) : 1);
}

/** The window's size in photo pixels at `scala` (the cover fit divided by it). */
function dimensioniFinestra(fotoW, fotoH, telaAspect, scala) {
  const coverW = Math.min(fotoW, fotoH * telaAspect);
  return { w: coverW / scala, h: coverW / telaAspect / scala };
}

/**
 * Clamps `scala` and moves the centre so the window stays on the photo: in an axis where the window is
 * smaller than the photo it cannot leave it; in one where it is larger the photo stays in the middle.
 * @returns {{ cx: number, cy: number, scala: number }} a new object
 */
export function limita(inq, fotoW, fotoH, telaAspect) {
  const scala = tra(finito(inq.scala, 1), scalaMinima(fotoW, fotoH, telaAspect), SCALA_MAX);
  const { w, h } = dimensioniFinestra(fotoW, fotoH, telaAspect, scala);
  // Half the window as a fraction of the photo; from 0.5 up the window is at least as large as the photo.
  const asse = (centro, parte, tutto) => {
    const meta = parte / tutto / 2;
    return meta >= 0.5 ? 0.5 : tra(finito(centro, 0.5), meta, 1 - meta);
  };
  return { cx: asse(inq.cx, w, fotoW), cy: asse(inq.cy, h, fotoH), scala };
}

/**
 * The window, in photo pixels (clamped first). It can reach beyond the photo when the photo is smaller
 * than the canvas: draw with `parteVisibile`, never with this.
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function finestra(fotoW, fotoH, telaAspect, inq) {
  const { cx, cy, scala } = limita(inq, fotoW, fotoH, telaAspect);
  const { w, h } = dimensioniFinestra(fotoW, fotoH, telaAspect, scala);
  return { x: cx * fotoW - w / 2, y: cy * fotoH - h / 2, w, h };
}

/**
 * What the canvas shows of the photo: the part of the photo inside the window and where it lands.
 * @returns {{ src: { x: number, y: number, w: number, h: number }, dest: { x: number, y: number, w: number, h: number }, copre: boolean }}
 *   `src`: a rectangle in photo pixels, always inside the photo (a `drawImage` source);
 *   `dest`: where it lands, as fractions of the canvas's width and height;
 *   `copre`: the photo covers the whole canvas (`dest` is then exactly 0, 0, 1, 1)
 */
export function parteVisibile(fotoW, fotoH, telaAspect, inq) {
  const f = finestra(fotoW, fotoH, telaAspect, inq);
  const x0 = Math.max(0, f.x);
  const y0 = Math.max(0, f.y);
  const x1 = Math.min(fotoW, f.x + f.w);
  const y1 = Math.min(fotoH, f.y + f.h);
  const src = { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
  // A window that sits exactly on the photo's edge differs from it by rounding noise only.
  const frazione = (da, a, origine, lato) => {
    const inizio = (da - origine) / lato;
    const fine = (a - origine) / lato;
    return [Math.abs(inizio) < 1e-9 ? 0 : inizio, Math.abs(fine - 1) < 1e-9 ? 1 : fine];
  };
  const [dx0, dx1] = frazione(x0, x1, f.x, f.w);
  const [dy0, dy1] = frazione(y0, y1, f.y, f.h);
  const dest = { x: dx0, y: dy0, w: dx1 - dx0, h: dy1 - dy0 };
  const copre = dest.x === 0 && dest.y === 0 && dest.w === 1 && dest.h === 1;
  return { src, dest, copre };
}

/**
 * The sizes the painting works at for a framing (0.5.5-T2, D162): the whole canvas (`telaW` × `telaH`, its
 * long side at most `maxSide`, never more pixels than the photo has) and the part of it the photo covers
 * (`parteW` × `parteH`, at the pixel size it has on that canvas, so the brushes keep their size).
 * @returns {{ telaW: number, telaH: number, parteW: number, parteH: number, parte: ReturnType<typeof parteVisibile> }}
 */
export function misureDipinto(fotoW, fotoH, telaAspect, inq, maxSide = 1024) {
  const parte = parteVisibile(fotoW, fotoH, telaAspect, inq);
  const { src, dest } = parte;
  const fattore = (lato) => Math.min(1, maxSide / lato);
  if (parte.copre) {
    // The photo fills the canvas: the canvas is the crop, as it always was.
    const k = fattore(Math.max(src.w, src.h));
    const w = Math.max(1, Math.round(src.w * k));
    const h = Math.max(1, Math.round(src.h * k));
    return { telaW: w, telaH: h, parteW: w, parteH: h, parte };
  }
  const lungoW = telaAspect >= 1 ? maxSide : maxSide * telaAspect;
  const lungoH = telaAspect >= 1 ? maxSide / telaAspect : maxSide;
  // Shrink the canvas if the photo's pixels would have to be enlarged to fill their share of it.
  const k = Math.min(1, src.w / (dest.w * lungoW), src.h / (dest.h * lungoH));
  const telaW = Math.max(1, Math.round(lungoW * k));
  const telaH = Math.max(1, Math.round(lungoH * k));
  return {
    telaW,
    telaH,
    parteW: Math.max(1, Math.round(dest.w * telaW)),
    parteH: Math.max(1, Math.round(dest.h * telaH)),
    parte,
  };
}

/** Screen pixels per photo pixel when the window fills a canvas `telaPx` wide. */
export function pxPerFoto(fotoW, fotoH, telaAspect, inq, telaPx) {
  return telaPx / finestra(fotoW, fotoH, telaAspect, inq).w;
}

/**
 * Pans by a screen distance: dragging the photo right by `dxSchermo` moves the
 * window left. `pxPerFoto`: screen pixels per photo pixel (see above).
 */
export function sposta(inq, dxSchermo, dySchermo, pxPerFotoValore, fotoW, fotoH, telaAspect) {
  const k = pxPerFotoValore;
  return limita({ ...inq, cx: inq.cx - dxSchermo / k / fotoW, cy: inq.cy - dySchermo / k / fotoH }, fotoW, fotoH, telaAspect);
}

/** Pans by a fraction of the window (the keyboard): `fx`, `fy` of its width and height, to the right and down. */
export function spostaDiFrazione(inq, fx, fy, fotoW, fotoH, telaAspect) {
  const { w, h } = finestra(fotoW, fotoH, telaAspect, inq);
  return limita({ ...inq, cx: inq.cx + (fx * w) / fotoW, cy: inq.cy + (fy * h) / fotoH }, fotoW, fotoH, telaAspect);
}

/**
 * Zooms by `fattore` (above 1 enlarges), keeping the photo point under `punto`
 * where it is on the canvas. `punto`: `{ u, v }`, the pointer or the pinch
 * centre as fractions of the canvas's width and height. At the edges of the
 * photo the window cannot move any further, so the point then gives way.
 */
export function ingrandisciIntorno(inq, punto, fattore, fotoW, fotoH, telaAspect) {
  const prima = finestra(fotoW, fotoH, telaAspect, inq);
  const scala = tra(limita(inq, fotoW, fotoH, telaAspect).scala * fattore, scalaMinima(fotoW, fotoH, telaAspect), SCALA_MAX);
  const { w, h } = dimensioniFinestra(fotoW, fotoH, telaAspect, scala);
  const fotoX = prima.x + punto.u * prima.w;
  const fotoY = prima.y + punto.v * prima.h;
  return limita({ cx: (fotoX - punto.u * w + w / 2) / fotoW, cy: (fotoY - punto.v * h + h / 2) / fotoH, scala }, fotoW, fotoH, telaAspect);
}

// --- The zoom slider (D162) ----------------------------------------------------------------

/**
 * Where the cover fit (scala 1) sits on the slider, 0 to 1: at the far left when the photo already has the
 * canvas's proportions (`minima` 0.99 or more), at ¼ when the whole photo is less than 1.5 times smaller
 * than the cover fit, at ½ otherwise.
 */
export function posizioneCover(minima) {
  if (minima >= 0.99) return 0;
  return minima > 1 / 1.5 ? 0.25 : 0.5;
}

/** The scale at a slider position: from the minimum to 1 geometrically up to the cover fit, from 1 to SCALA_MAX after it. */
export function scalaDaPosizione(posizione, minima) {
  const p = tra(finito(posizione, 0), 0, 1);
  const p0 = posizioneCover(minima);
  if (p0 > 0 && p < p0) return minima * (1 / minima) ** (p / p0);
  return SCALA_MAX ** ((p - p0) / (1 - p0));
}

/** The slider position of a scale; the inverse of `scalaDaPosizione`. */
export function posizioneDaScala(scala, minima) {
  const s = tra(finito(scala, 1), minima, SCALA_MAX);
  const p0 = posizioneCover(minima);
  if (p0 > 0 && s < 1) return (p0 * Math.log(s / minima)) / Math.log(1 / minima);
  return p0 + ((1 - p0) * Math.log(s)) / Math.log(SCALA_MAX);
}

/** Four decimals, as the answers carry it. */
export function arrotonda(inq) {
  const r = (n) => Math.round(n * 10000) / 10000;
  return { cx: r(inq.cx), cy: r(inq.cy), scala: r(inq.scala) };
}

/** A key that is the same for framings that crop the same pixels (to 4 decimals). */
export function chiaveInquadratura(inq) {
  const { cx, cy, scala } = arrotonda(inq);
  return `${cx}:${cy}:${scala}`;
}
