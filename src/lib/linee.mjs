// The line drawing of "Dimmi il tuo quadro" (0.8-T7, D224; the first screen has
// its own strokes since 0.8-T7c, schizzo.mjs): follows the lines of a picture, puts them in random
// order and draws each one along its length, so the picture appears as if by
// hand. The finding and the timing are pure (tested in node); `creaDisegno`
// puts them on a canvas.
//
// Two ways of following a picture:
// - 'tratto': a drawing on plain paper. Only the inked lines are followed.
// - 'pittura': a painting. Broad strokes follow its shapes and cover it all.
//
// Lines are found on a small copy of the picture (`LATO_CAMPO` cells on the
// long side) and drawn at full size: a stroke is painted with the picture
// itself as its colour, so a frame costs a few short strokes and no mask.

import { hashSeed, mulberry32 } from './strokes.mjs';

/** The long side of the small copy the lines are found on. */
export const LATO_CAMPO = 420;

const MODI = {
  // spessore: stroke width in cells; massimo: longest stroke in cells; sfuma: how far the direction is smoothed.
  tratto: { spessore: 4, massimo: 110, sfuma: 1, soglia: 0.1, lato: LATO_CAMPO },
  pittura: { spessore: 7, massimo: 70, sfuma: 5, soglia: 0, lato: 256 },
};

/** From this progress on, whatever no line has touched fades in, so nothing pops at the end. */
const RESTO_DA = 0.88;
/** A single line takes between these shares of the whole drawing, the longest one the most. */
const DURATA_MIN = 0.05;
const DURATA_MAX = 0.2;

/** Darkness (0 paper, 1 black) of each pixel of RGBA `data`, measured from the lightest tone. */
export function inchiostroDaPixel(data) {
  const n = data.length / 4;
  const out = new Float32Array(n);
  let carta = 0;
  for (let i = 0; i < n; i++) {
    out[i] = (data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114) / 255;
    if (out[i] > carta) carta = out[i];
  }
  for (let i = 0; i < n; i++) out[i] = carta - out[i];
  return out;
}

// A box blur in both directions, in place, twice: near enough to a gaussian for a direction field.
function sfoca(piano, w, h, r) {
  const riga = new Float32Array(Math.max(w, h));
  const passata = (inizio, passo, n) => {
    let somma = 0;
    for (let i = -r; i <= r; i++) somma += piano[inizio + Math.min(n - 1, Math.max(0, i)) * passo];
    for (let i = 0; i < n; i++) {
      riga[i] = somma / (2 * r + 1);
      somma += piano[inizio + Math.min(n - 1, i + r + 1) * passo] - piano[inizio + Math.max(0, i - r) * passo];
    }
    for (let i = 0; i < n; i++) piano[inizio + i * passo] = riga[i];
  };
  for (let volta = 0; volta < 2; volta++) {
    for (let y = 0; y < h; y++) passata(y * w, 1, w);
    for (let x = 0; x < w; x++) passata(x, w, h);
  }
}

// The direction along the shapes at each cell, as unit vectors. Where the picture is flat the hand's own slant shows.
function direzioni(ink, w, h, raggio, pendenza) {
  const n = w * h;
  const xx = new Float32Array(n);
  const yy = new Float32Array(n);
  const xy = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const su = Math.max(0, y - 1) * w;
    const giu = Math.min(h - 1, y + 1) * w;
    for (let x = 0; x < w; x++) {
      const sx = Math.max(0, x - 1);
      const dx = Math.min(w - 1, x + 1);
      const gx = ink[su + dx] + 2 * ink[y * w + dx] + ink[giu + dx] - ink[su + sx] - 2 * ink[y * w + sx] - ink[giu + sx];
      const gy = ink[giu + sx] + 2 * ink[giu + x] + ink[giu + dx] - ink[su + sx] - 2 * ink[su + x] - ink[su + dx];
      const i = y * w + x;
      xx[i] = gx * gx;
      yy[i] = gy * gy;
      xy[i] = gx * gy;
    }
  }
  for (const piano of [xx, yy, xy]) sfoca(piano, w, h, raggio);
  const debole = 0.004;
  const cx = debole * Math.sin(pendenza) ** 2;
  const cy = debole * Math.cos(pendenza) ** 2;
  const cxy = -debole * Math.sin(pendenza) * Math.cos(pendenza);
  const tx = new Float32Array(n);
  const ty = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // The tangent is a right angle away from the strongest change.
    const a = 0.5 * Math.atan2(2 * (xy[i] + cxy), xx[i] + cx - yy[i] - cy) + Math.PI / 2;
    tx[i] = Math.cos(a);
    ty[i] = Math.sin(a);
  }
  return { tx, ty };
}

function mescola(lista, random) {
  for (let i = lista.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const t = lista[i];
    lista[i] = lista[j];
    lista[j] = t;
  }
  return lista;
}

/**
 * The lines of a picture, in the random order they are drawn in. The same picture and seed give the same lines.
 * @param {Float32Array} ink darkness per cell (inchiostroDaPixel)
 * @param {number} w
 * @param {number} h
 * @param {{ modo?: 'tratto' | 'pittura', seme?: number | string }} [options]
 * @returns {{ w: number, h: number, spessore: number, linee: { punti: Float32Array, da: number, a: number }[] }}
 *   `punti`: x, y pairs in cells; `da`, `a`: when the line starts and ends, as shares of the drawing
 */
export function trovaLinee(ink, w, h, { modo = 'tratto', seme = 1 } = {}) {
  const { spessore, massimo, sfuma, soglia } = MODI[modo];
  const random = mulberry32(typeof seme === 'string' ? hashSeed(seme) : seme);
  const { tx, ty } = direzioni(ink, w, h, sfuma, -Math.PI / 5 + random() * 0.3);
  const semi = [];
  for (let i = 0; i < ink.length; i++) if (soglia === 0 || ink[i] > soglia) semi.push(i);
  mescola(semi, random);

  const fatto = new Uint8Array(w * h);
  const raggio = spessore / 2 - 0.5; // what a stroke surely covers
  const r2 = raggio * raggio;
  const segna = (x, y) => {
    const x1 = Math.min(w - 1, Math.floor(x + raggio));
    const y1 = Math.min(h - 1, Math.floor(y + raggio));
    for (let cy = Math.max(0, Math.ceil(y - raggio)); cy <= y1; cy++) {
      for (let cx = Math.max(0, Math.ceil(x - raggio)); cx <= x1; cx++) {
        if ((cx - x) ** 2 + (cy - y) ** 2 <= r2) fatto[cy * w + cx] = 1;
      }
    }
  };
  const valore = (x, y) => ink[Math.min(h - 1, Math.max(0, Math.round(y))) * w + Math.min(w - 1, Math.max(0, Math.round(x)))];

  // One way along the line from (x, y): stops at the paper, at the edge, or where another line has been.
  function segui(x, y, verso, resta) {
    const punti = [];
    let i = Math.round(y) * w + Math.round(x);
    let dx = tx[i] * verso;
    let dy = ty[i] * verso;
    let vuoti = 0;
    while (punti.length / 2 < resta) {
      x += dx;
      y += dy;
      if (x < 0 || y < 0 || x > w - 1 || y > h - 1) break;
      if (modo === 'tratto') {
        // Back to the middle of the inked line, so a stroke does not drift off it.
        const lato = valore(x - dy, y + dx) - valore(x + dy, y - dx);
        const spinta = Math.max(-0.4, Math.min(0.4, lato));
        x = Math.min(w - 1, Math.max(0, x - dy * spinta));
        y = Math.min(h - 1, Math.max(0, y + dx * spinta));
      }
      i = Math.round(y) * w + Math.round(x);
      vuoti = fatto[i] || (soglia > 0 && ink[i] <= soglia) ? vuoti + 1 : 0;
      if (vuoti > 2) break;
      punti.push(x, y);
      const segno = tx[i] * dx + ty[i] * dy < 0 ? -1 : 1;
      dx = tx[i] * segno;
      dy = ty[i] * segno;
    }
    return punti;
  }

  const linee = [];
  let totale = 0;
  for (const seme0 of semi) {
    if (fatto[seme0]) continue;
    const x = seme0 % w;
    const y = (seme0 - x) / w;
    const avanti = segui(x, y, 1, massimo / 2);
    const dietro = segui(x, y, -1, massimo / 2);
    const punti = new Float32Array(avanti.length + dietro.length + 2);
    let k = 0;
    for (let j = dietro.length - 2; j >= 0; j -= 2) {
      punti[k++] = dietro[j];
      punti[k++] = dietro[j + 1];
    }
    punti[k++] = x;
    punti[k++] = y;
    for (const v of avanti) punti[k++] = v;
    for (let j = 0; j < punti.length; j += 2) segna(punti[j], punti[j + 1]);
    linee.push({ punti, da: 0, a: 1 });
    totale += punti.length / 2;
  }

  // The first lines found are the longest (later ones stop against them): shuffled again, so long and short come mixed.
  mescola(linee, random);
  // As much line in every moment: a start follows how much has been drawn before it.
  let prima = 0;
  for (const linea of linee) {
    const lunga = linea.punti.length / 2;
    const durata = DURATA_MIN + (DURATA_MAX - DURATA_MIN) * Math.min(1, lunga / massimo);
    linea.da = (prima / totale) * (1 - durata);
    linea.a = linea.da + durata;
    prima += lunga;
  }
  linee.sort((a, b) => a.da - b.da);
  return { w, h, spessore, linee };
}

/** The size of the small copy for a picture of `width` × `height`. */
export function misuraCampo(width, height, modo = 'tratto') {
  const k = Math.min(1, MODI[modo].lato / Math.max(width, height));
  return { w: Math.max(1, Math.round(width * k)), h: Math.max(1, Math.round(height * k)) };
}

/**
 * Draws `immagine` line by line on `ctx`, over what is there. The picture must be as large as the canvas.
 * @param {CanvasRenderingContext2D} ctx
 * @param {HTMLCanvasElement | ImageBitmap} immagine
 * @param {{ modo?: 'tratto' | 'pittura', seme?: number | string }} [options]
 * @returns {(progresso: number) => void} draws up to that point, 0 to 1; at 1 the picture is whole
 */
export function creaDisegno(ctx, immagine, options = {}) {
  const { width, height } = immagine;
  const campo = misuraCampo(width, height, options.modo);
  const prova = document.createElement('canvas');
  prova.width = campo.w;
  prova.height = campo.h;
  const provaCtx = prova.getContext('2d', { willReadFrequently: true });
  provaCtx.imageSmoothingQuality = 'high';
  provaCtx.drawImage(immagine, 0, 0, campo.w, campo.h);
  const ink = inchiostroDaPixel(provaCtx.getImageData(0, 0, campo.w, campo.h).data);
  const { linee, spessore } = trovaLinee(ink, campo.w, campo.h, options);
  const sx = width / campo.w;
  const sy = height / campo.h;
  const colore = ctx.createPattern(immagine, 'no-repeat');

  const inCorso = []; // { linea, fatto: how far along its points it is }
  let prossima = 0;
  let resto = 0; // how much of what no line touched is already there
  let finito = false;

  return (progresso) => {
    if (finito) return;
    if (progresso >= 1) {
      finito = true;
      ctx.drawImage(immagine, 0, 0);
      return;
    }
    while (prossima < linee.length && linee[prossima].da <= progresso) inCorso.push({ linea: linee[prossima++], fatto: 0 });
    ctx.beginPath();
    for (let i = inCorso.length - 1; i >= 0; i--) {
      const { linea, fatto } = inCorso[i];
      const { punti, da, a } = linea;
      const ultimo = punti.length / 2 - 1;
      const fino = Math.min(1, (progresso - da) / (a - da)) * ultimo;
      const a1 = Math.floor(fatto);
      ctx.moveTo((punti[a1 * 2] + 0.5) * sx, (punti[a1 * 2 + 1] + 0.5) * sy);
      for (let j = a1 + 1; j <= fino; j++) ctx.lineTo((punti[j * 2] + 0.5) * sx, (punti[j * 2 + 1] + 0.5) * sy);
      // The tip between two points; for a line of one point this is the dot itself.
      const b = Math.floor(fino);
      const c = Math.min(ultimo, b + 1);
      const f = fino - b;
      ctx.lineTo((punti[b * 2] * (1 - f) + punti[c * 2] * f + 0.5) * sx, (punti[b * 2 + 1] * (1 - f) + punti[c * 2 + 1] * f + 0.5) * sy);
      inCorso[i].fatto = fino;
      if (fino >= ultimo) inCorso.splice(i, 1);
    }
    ctx.strokeStyle = colore;
    ctx.lineWidth = spessore * Math.max(sx, sy);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    if (progresso > RESTO_DA) {
      const voluto = (progresso - RESTO_DA) / (1 - RESTO_DA);
      ctx.globalAlpha = (voluto - resto) / (1 - resto);
      ctx.drawImage(immagine, 0, 0);
      ctx.globalAlpha = 1;
      resto = voluto;
    }
  };
}
