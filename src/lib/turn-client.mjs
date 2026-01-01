// The way from the hall into a room, on foot (0.9.3-T2, ADR-024), in the browser.
//
// A fixed overlay over the hall page, which has the same box as the scene of
// the three rooms' pages. From the back:
//   1. the room, seen by the same eyes as the hall. For "I miei quadri" it is a
//      live copy of the page's own corridor (corridoio-client.mjs, embedded);
//   2. the hall as a solid room (sala-renderer.mjs), with a hole where the
//      door is. It starts as the hall picture and passes by as one walks in;
//   3. the hall's buttons, which fade as the visitor sets off.
// Where the visitor is at each moment is in cammino.mjs. What the room needs is
// loaded on the way, and the steps slow down for it. The last frame is the
// room's page at rest: the page then navigates and the new page holds that
// frame through a view transition until it shows the same.
import porte from '../data/ingresso-porte.json';
import sale from '../data/ingresso-sala.json';
import muroArredi from '../data/muro-arredi.json';
import scena from '../data/studio-scena.json';
import { camminata, diritto, dolce, tra, vistaSala, vistaTra } from './cammino.mjs';
import { arredoNelQuadro, arrediNellaStanza, filaArredi, passoArredo, sfondoArredo } from './muro-arredi.mjs';
import { paginaPronta } from './pagina-pronta.mjs';
import { altezzaScena, riposo } from './riposo.mjs';
import { creaSala } from './sala-renderer.mjs';
import { QUERY_TELEFONO } from './studio.mjs';
import { misuraMuro, stanzaBianca, studio } from './stanze.mjs';

export const ARRIVAL_KEY = 'corridoio-arrivo';
/** Read by ArrivoStanza.astro on the pages of the other two rooms. */
export const ARRIVO_STANZA_KEY = 'stanza-arrivo';
const MAX_DPR = 2;

let running = null;

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function decodeAll(root) {
  const imgs = [...root.querySelectorAll('img')].filter((img) => img.getClientRects().length > 0);
  return Promise.all(
    imgs.map((img) => {
      const loaded = img.complete
        ? Promise.resolve()
        : new Promise((resolve) => {
            img.addEventListener('load', resolve, { once: true });
            img.addEventListener('error', resolve, { once: true });
          });
      return loaded.then(() => (img.decode ? img.decode().catch(() => {}) : undefined));
    }),
  );
}

/** The hall page's buttons alone, over the walk: its picture is drawn by the solid hall. */
function copiaDeiComandi(hallPage, width, height) {
  const copy = hallPage.cloneNode(true);
  for (const el of [copy, ...copy.querySelectorAll('[id]')]) el.removeAttribute('id');
  copy.querySelectorAll('img').forEach((img) => {
    if (img.closest('[data-ingresso-frame]') && !img.closest('[data-cavalletto]')) img.style.visibility = 'hidden';
  });
  copy.querySelectorAll('[data-ingresso-luci]').forEach((el) => el.remove());
  Object.assign(copy.style, { background: 'none', position: 'absolute', left: '0px', top: '0px', width: `${width}px`, height: `${height}px`, margin: '0' });
  copy.querySelectorAll('.ingresso-frame, .ingresso-scene, [data-ingresso-scene]').forEach((el) => (el.style.background = 'none'));
  return copy;
}

function strato(W, H) {
  const el = document.createElement('div');
  Object.assign(el.style, { position: 'absolute', left: '0px', top: '0px', width: `${W}px`, height: `${H}px`, overflow: 'hidden' });
  return el;
}

/** The plain bands beside a hall picture narrower than the page: the solid hall goes on under them as they fade. */
function fasceAiLati(immagine, W, H) {
  const colore = getComputedStyle(document.body).backgroundColor;
  return [
    [0, immagine.left],
    [immagine.left + immagine.width, W],
  ]
    .filter(([a, b]) => b - a > 0.5)
    .map(([a, b]) => {
      const el = strato(b - a, H);
      Object.assign(el.style, { left: `${a}px`, background: colore });
      return el;
    });
}

/** Builds the overlay for the hall as it is laid out now, unseen, so that any door opens at once. */
export function prepareTurn({ hallPage, hallFrame }) {
  const page = hallPage.getBoundingClientRect();
  const W = page.width;
  const H = page.height;
  const imageLayer = hallFrame.querySelector('[data-ingresso-hotspots]');
  const quadro = hallFrame.querySelector('[data-ingresso-image]');
  if (!imageLayer || !quadro?.naturalWidth || W === 0 || H === 0) return null;
  const r = imageLayer.getBoundingClientRect();
  const portrait = matchMedia('(orientation: portrait)').matches;
  const orientamento = portrait ? 'verticale' : 'orizzontale';
  const hallImage = { left: r.left - page.left, top: r.top - page.top, width: r.width, height: r.height };

  const canvas = document.createElement('canvas');
  const sala = creaSala(canvas, sale[orientamento], quadro);
  if (!sala) return null;
  sala.resize(W, H, Math.min(MAX_DPR, window.devicePixelRatio || 1));

  const overlay = strato(W, H);
  overlay.className = 'turn-overlay';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.inert = true;
  // Rendered but not shown, so everything is painted before it is needed.
  Object.assign(overlay.style, { position: 'fixed', left: `${page.left}px`, top: `${page.top}px`, zIndex: '50', contain: 'strict', background: 'var(--color-ink, #2a1a14)', pointerEvents: 'none', opacity: '0.001' });
  const stanza = strato(W, H);
  Object.assign(canvas.style, { position: 'absolute', left: '0px', top: '0px', width: `${W}px`, height: `${H}px` });
  const fasce = fasceAiLati(hallImage, W, H);
  const comandi = copiaDeiComandi(hallPage, W, H);
  overlay.append(stanza, canvas, ...fasce, comandi);
  const vista = vistaSala(sale[orientamento], hallImage);
  sala.disegna({ camera: { x: 0, y: 0, z: 0, yaw: 0 }, vista, w: W, h: H, aperta: null });
  document.body.append(overlay);
  return { hallPage, hallFrame, overlay, canvas, sala, stanza, svaniscono: [...fasce, comandi], orientamento, W, H, vista, hallImage, painted: decodeAll(comandi).then(nextFrame).then(nextFrame), key: `${W}x${H}x${portrait}` };
}

/** Removes a prepared overlay that was never used (e.g. after a resize). */
export function discardTurn(prepared) {
  if (prepared && prepared !== running?.prepared) prepared.overlay.remove();
}

/** Loads the corridor page's markup and styles into `host`; resolves with its root. */
async function loadCorridor(destination, prepared, height) {
  const { stanza: host, W: width } = prepared;
  const response = await fetch(destination, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`corridor page: ${response.status}`);
  // Navigate later to the final URL: a redirect (e.g. Cloudflare's trailing
  // slash) would make the browser drop the view transition.
  host.dataset.url = response.url;
  const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
  prepared.pagina = paginaPronta(doc, response.url);
  const source = doc.querySelector('[data-corridoio]');
  if (!source) throw new Error('corridor page: no scene');

  // The corridor page's own styles (scoped to its markup, so harmless here).
  const loads = [];
  for (const el of doc.head.querySelectorAll('link[rel="stylesheet"], style')) {
    if (el.tagName === 'LINK') {
      const href = el.getAttribute('href');
      if (document.head.querySelector(`link[rel="stylesheet"][href="${CSS.escape(href)}"]`)) continue;
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      loads.push(new Promise((resolve) => {
        link.addEventListener('load', resolve, { once: true });
        link.addEventListener('error', resolve, { once: true });
      }));
      document.head.append(link);
    } else {
      document.head.append(document.importNode(el, true));
    }
  }
  await Promise.all(loads);

  const root = document.importNode(source, true);
  root.querySelectorAll('script').forEach((s) => s.remove());
  root.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  Object.assign(root.style, {
    position: 'absolute',
    left: '0px',
    top: '0px',
    width: `${width}px`,
    height: `${height}px`,
  });
  // The corridor's CSS shows its scene only with these classes (0.3-T5);
  // the turn decides when the copy is seen, so no CSS fade.
  root.style.setProperty('--reveal-ms', '0ms');
  document.documentElement.classList.add('corridoio-js', 'corridoio-revealed');
  host.append(root);
  return root;
}

/** One `svh` box measured by the browser: innerHeight changes with a phone's address bar. */
function altezzaSvh() {
  const metro = document.createElement('div');
  Object.assign(metro.style, { position: 'fixed', height: '100svh', width: '0', visibility: 'hidden' });
  document.body.append(metro);
  const { height } = metro.getBoundingClientRect();
  metro.remove();
  return height || window.innerHeight;
}

/** Swaps a WebGL canvas for a still image of its own last frame. */
async function fermaCanvas(root) {
  const canvas = root.querySelector('[data-corridoio-canvas]');
  if (!canvas) return;
  try {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve));
    if (!blob) return;
    const still = new Image();
    still.src = URL.createObjectURL(blob);
    await still.decode();
    still.className = canvas.className;
    still.setAttribute('aria-hidden', 'true');
    still.alt = '';
    // On its own layer, as the canvas was, so the text over it keeps the same anti-aliasing.
    Object.assign(still.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', display: 'block', willChange: 'transform' });
    canvas.replaceWith(still);
  } catch {
    // Keep the canvas: at worst the snapshot misses it.
  }
}

/**
 * "I miei quadri" behind its door: the page's own corridor, live. The hall's wall with the door is the corridor's
 * wall of windows.
 */
async function apriCorridoio({ destination, prepared, porta }) {
  const { H, orientamento } = prepared;
  const root = await loadCorridor(destination, prepared, altezzaScena('quadri', H));
  const { initCorridoio } = await import('./corridoio-client.mjs');
  const api = initCorridoio(root, { embedded: true });
  if (!api) throw new Error('corridor did not start');
  await api.ready;
  const { box, cameraZ, model } = api.rest;
  const comandi = [...root.querySelectorAll('[data-corridoio-indietro], [data-salta], [data-corridoio-frecce], [data-corridoio-controls]')];
  const { arrivoZ } = porte.cammino.quadri[orientamento];
  const arrivo = { x: -(porta.muro + model.d), z: arrivoZ };
  const mostra = (t) => {
    for (const el of comandi) el.style.opacity = String(tra(t, 0.8, 1));
  };
  mostra(0);
  return {
    vista: { f: box.height * model.f, x: box.left + model.vx * box.width, y: box.top + model.vy * box.height },
    arrivo,
    riposo: box,
    disegna(t, camera, vista) {
      const height = vista.f / model.f;
      const width = height * model.A;
      api.guarda({
        camera: { x: camera.x - arrivo.x, y: 0, z: camera.z - arrivo.z + cameraZ, yaw: camera.yaw },
        box: { left: vista.x - model.vx * width, top: vista.y - model.vy * height, width, height },
        fuori: 1 - tra(t, 0.85, 1),
        quadri: tra(t, 0.12, 0.4),
      });
      mostra(t);
    },
    async ferma() {
      api.guarda(null);
      mostra(1);
      // The view transition's snapshot of this page does not always include a WebGL canvas.
      await fermaCanvas(root);
    },
  };
}

/** The page's own picture of the studio or of the white wall, laid out as at rest. */
async function loadPicture(id, destination, prepared, dove) {
  const { stanza: host } = prepared;
  const response = await fetch(destination, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`${id} page: ${response.status}`);
  const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
  prepared.pagina = paginaPronta(doc, response.url);
  const source = doc.querySelector(id === 'vendita' ? '[data-sfondo] picture' : 'picture.studio__fondo');
  if (!source) throw new Error(`${id} page: no picture`);
  host.dataset.url = response.url;
  const box = document.createElement('div');
  Object.assign(box.style, { position: 'absolute', left: `${dove.left}px`, top: `${dove.top}px`, width: `${dove.width}px`, height: `${dove.height}px` });
  const picture = document.importNode(source, true);
  picture.removeAttribute('class');
  const img = picture.querySelector('img');
  img.removeAttribute('class');
  img.loading = 'eager';
  Object.assign(img.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', maxWidth: 'none', display: 'block' });
  box.append(picture);
  host.append(box);
  await decodeAll(box);
  if (img.naturalWidth === 0) throw new Error(`${id} page: the picture did not load`);
  return { box, img, doc };
}

/** Where the page of `id` shows its picture once one is there. */
function aRiposo(id, { orientamento, W, H }) {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return riposo(id, orientamento, { W, H, telefono: matchMedia(QUERY_TELEFONO).matches, svh: altezzaSvh(), rem });
}

async function immagine(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

/** How far the white wall goes on to the right of painting 1. */
const MURO_CM = 2600;

/** "I miei quadri in vendita": the room at whose end the white wall is. */
async function apriMuro({ destination, prepared, porta }) {
  const { sala, W, orientamento, hallPage } = prepared;
  const dove = aRiposo('vendita', prepared);
  const [{ box, img, doc, davanti }, pavimento, arredi] = await Promise.all([
    loadPicture('vendita', destination, prepared, dove).then(async (pagina) => {
      const src = pagina.doc.querySelector('[data-arredi-src]')?.dataset.arrediSrc;
      return { ...pagina, davanti: src && (await immagine(src).catch(() => null)) };
    }),
    immagine(hallPage.dataset.pavimentoSrc),
    immagine(hallPage.dataset.arrediSrc),
  ]);
  const c = porte.vendita[orientamento].muro;
  const m = misuraMuro(c);
  const proporzione = dove.width / dove.height;
  const vista = { f: c.fuoco * dove.height, x: dove.left + dove.width / 2, y: dove.top + dove.height / 2 };
  // Far enough into the room for the wall with the door to be out of sight.
  const sinistra = Math.max(130, (vista.x / vista.f) * m.distanza + 12);
  const destra = Math.max(((W - vista.x) / vista.f) * m.distanza + 12, MURO_CM);
  const posto = { x: porta.muro + sinistra, z: porte.cammino.vendita[orientamento].arrivoZ };
  const quanti = doc.querySelectorAll('[data-item]').length;
  const quota = muroArredi.quota[orientamento];
  const pezzi = davanti ? arrediNellaStanza({ dati: muroArredi, quanti, quota, larga: W / dove.height, m, posto, destra }) : [];
  // The two beside painting 1 again, on the still picture the walk ends on.
  if (davanti) {
    filaArredi(muroArredi.fila, quanti)
      .slice(0, 2)
      .forEach(({ nome, specchio }, i) => {
        const pezzo = muroArredi.pezzi[nome];
        const q = arredoNelQuadro(pezzo, m);
        const { posizione, misura } = sfondoArredo(pezzo.foglio);
        const el = document.createElement('span');
        Object.assign(el.style, {
          position: 'absolute',
          left: `${vista.x - dove.left + passoArredo(i, quota) * W}px`,
          top: `${q.cima * dove.height}px`,
          width: `${q.larghezza * dove.height}px`,
          height: `${q.altezza * dove.height}px`,
          transform: `translateX(-50%)${specchio ? ' scaleX(-1)' : ''}`,
          background: `url(${JSON.stringify(davanti.src)}) ${posizione} / ${misura} no-repeat`,
        });
        box.append(el);
      });
  }
  sala.metti({
    facce: stanzaBianca({ m, proporzione, posto, sinistra, destra, trave: c.trave, pezzi }),
    posto: [posto.x, posto.z, c.fuoco / proporzione, c.fuoco],
    quadro: img,
    pavimento,
    arredi,
    davanti,
    // The wall with the door, from the hall.
    nascoste: (faccia, camera) => faccia.porta && camera.x <= porta.muro,
  });
  return { vista, arrivo: posto, riposo: dove, disegna() {}, ferma() {} };
}

/**
 * The studio's picture in two: without its easel, and the easel alone. Behind the easel there are only wall and tiles:
 * those beside it, mirrored on each side of its post.
 */
function smonta(img, sagoma, misure, quadro) {
  const foglio = () => {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    return [c, c.getContext('2d')];
  };
  const { mastX, easel } = misure;
  const { cima, piedi, montante } = porte.dimmi.cavalletto;
  const [sola, g] = foglio();
  const [L, A] = [sola.width, sola.height];
  g.drawImage(img, 0, 0, L, A);
  const h = ((easel.bottom - easel.top) / (piedi - cima)) * A;
  const w = (h * sagoma.naturalWidth) / sagoma.naturalHeight;
  const mezza = Math.min((w / 2) * 1.04, (Math.min(mastX, 1 - mastX) * L) / 2);
  const centro = mastX * L;
  // From the sheet and not from the picture, whose own px may not be the ones it says (srcset).
  const specchia = (su, asse, da, largo) => {
    su.save();
    su.translate(2 * asse, 0);
    su.scale(-1, 1);
    su.drawImage(sola, da, 0, largo, A, da, 0, largo, A);
    su.restore();
  };
  for (const lato of [-1, 1]) specchia(g, centro + lato * mezza, lato < 0 ? centro - 2 * mezza : centro + mezza, mezza);
  // The light is not the same on the two sides: they blend over the middle.
  const [velo, v] = foglio();
  specchia(v, centro, centro - mezza, 2 * mezza);
  const sfuma = v.createLinearGradient(centro - mezza, 0, centro + mezza, 0);
  sfuma.addColorStop(0, 'transparent');
  sfuma.addColorStop(0.5, 'rgb(0 0 0 / 0.5)');
  sfuma.addColorStop(1, 'transparent');
  v.globalCompositeOperation = 'destination-in';
  v.fillStyle = sfuma;
  v.fillRect(centro - mezza, 0, 2 * mezza, A);
  g.drawImage(velo, 0, 0);
  const [solo, k] = foglio();
  k.drawImage(sagoma, centro - montante * w, easel.top * A - cima * h, w, h);
  quadro?.sopra(k);
  return { sola, foglio: solo };
}

/** "Dimmi il tuo quadro": the studio, straight ahead, with the visitor's own painting on its easel (D455). */
async function apriStudio({ destination, prepared }) {
  const { overlay, sala, W, H, orientamento, hallPage } = prepared;
  const dove = aRiposo('dimmi', prepared);
  const [{ box, img }, sagoma] = await Promise.all([loadPicture('dimmi', destination, prepared, dove), immagine(hallPage.dataset.cavallettoSrc)]);
  const o = sale[orientamento];
  const proporzione = dove.width / dove.height;
  const { studio: s } = porte.dimmi[orientamento];
  const posto = { x: (o.porte.dimmi.x[0] + o.porte.dimmi.x[1]) / 2, z: porte.cammino.dimmi[orientamento].arrivoZ };
  const { facce, foglio } = studio({ s, proporzione, posto, soglia: o.fondo });
  const quadro = quadroDelVisitatore(prepared, foglio);
  const pezzi = smonta(img, sagoma, scena.orientations[orientamento], quadro);
  if (quadro) box.append(quadro.img);
  sala.metti({ facce, posto: [posto.x, posto.z, s.fuoco / proporzione, s.fuoco], quadro: img, ...pezzi });
  let scheda = null;
  if (dove.fine < H - 1) {
    scheda = strato(W, H - dove.fine);
    Object.assign(scheda.style, { top: `${dove.fine}px`, overflow: 'visible', background: 'var(--color-paper)', boxShadow: '0 -3px 10px rgb(40 25 15 / 0.25)', willChange: 'transform' });
    overlay.append(scheda);
  }
  const mostra = (t) => {
    if (scheda) scheda.style.transform = `translateY(${(1 - tra(t, 0.75, 1)) * 110}%)`;
  };
  mostra(0);
  return {
    vista: { f: s.fuoco * dove.height, x: dove.left + dove.width / 2, y: dove.top + dove.height / 2 },
    arrivo: posto,
    riposo: dove,
    disegna: mostra,
    ferma() {},
  };
}

/** The visitor's painting, copied from the hall's easel to the same place of the studio's own picture; null without one. */
function quadroDelVisitatore({ hallFrame, hallImage, orientamento }, s) {
  const el = hallFrame.querySelector('.ingresso-cavalletto--visibile .ingresso-cavalletto__quadro');
  const hall = hallFrame.querySelector('[data-ingresso-hotspots]')?.getBoundingClientRect();
  if (!el || !hall) return null;
  const o = sale[orientamento];
  const q = el.getBoundingClientRect();
  // From the screen to the studio's picture, both seen from the first position.
  const f = o.fuoco * hallImage.width;
  const u = (px) => (((px - hall.left - o.punto[0] * hall.width) * s.z) / f - s.x) / s.larghezza;
  const v = (px) => (s.y + ((px - hall.top - o.punto[1] * hall.height) * s.z) / f) / s.altezza;
  const r = { left: u(q.left), top: v(q.top), right: u(q.right), bottom: v(q.bottom) };
  const raggio = getComputedStyle(el).borderRadius;
  const img = new Image();
  img.alt = '';
  img.src = el.currentSrc || el.src;
  Object.assign(img.style, {
    position: 'absolute',
    left: `${r.left * 100}%`,
    top: `${r.top * 100}%`,
    width: `${(r.right - r.left) * 100}%`,
    height: `${(r.bottom - r.top) * 100}%`,
    maxWidth: 'none',
    objectFit: 'cover',
    borderRadius: raggio,
  });
  return {
    img,
    /** Paints it where it stands, on a sheet as large as the studio's picture. */
    sopra(g) {
      const { width: L, height: A } = g.canvas;
      const [x, y, w, h] = [r.left * L, r.top * A, (r.right - r.left) * L, (r.bottom - r.top) * A];
      g.beginPath();
      if (raggio.includes('%') && parseFloat(raggio) > 0) g.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      else g.rect(x, y, w, h);
      g.clip();
      const k = Math.max(w / el.naturalWidth, h / el.naturalHeight);
      g.drawImage(el, x + (w - el.naturalWidth * k) / 2, y + (h - el.naturalHeight * k) / 2, el.naturalWidth * k, el.naturalHeight * k);
    },
  };
}

const APRI = { quadri: apriCorridoio, vendita: apriMuro, dimmi: apriStudio };

/**
 * Goes through the door `id` and navigates to `destination`. `prepared` comes
 * from prepareTurn() (built now if missing or stale). `hallPage`: the hall's
 * `.ingresso-page`; `hallFrame`: the visible `.ingresso-frame`. Returns null, and does nothing, where the hall can't
 * be drawn as a solid room (no WebGL).
 */
export function runTurn({ id, hallPage, hallFrame, destination, navigate, prepared: given }) {
  if (running) return running;
  const portrait = matchMedia('(orientation: portrait)').matches;
  const rect = hallPage.getBoundingClientRect();
  const fresh = given && given.key === `${rect.width}x${rect.height}x${portrait}` && given.overlay.isConnected;
  if (given && !fresh) given.overlay.remove();
  const prepared = fresh ? given : prepareTurn({ hallPage, hallFrame });
  if (!prepared) return null;
  const { overlay, canvas, sala, stanza, svaniscono, orientamento, W, H, vista: vistaPrima } = prepared;
  const { cammino } = porte;
  const o = sale[orientamento];
  const lato = { quadri: -1, dimmi: 0, vendita: 1 }[id];
  const { z = [0, 0], spessore = 0 } = o.porte[id];
  const porta = { x: lato * (o.mezzaLarghezza + spessore / 2), z: (z[0] + z[1]) / 2, muro: o.mezzaLarghezza + spessore };
  overlay.style.pointerEvents = 'auto';

  const state = { prepared, overlay, t: 0, skip: false, aperta: null, pronta: false, failed: false, done: false };
  running = state;
  // Read by the capture scripts.
  window.__turn = state;
  const startedAt = performance.now();
  let strada = null;

  const onKeydown = (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    state.skip = true;
  };
  const onClick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    state.skip = true;
  };
  window.addEventListener('keydown', onKeydown, true);
  document.addEventListener('click', onClick, true);

  const { versoPorta, sguardo, arrivoZ } = cammino[id][orientamento];
  // Until the room is there its own size is a guess, good enough for the first steps.
  const traccia = (arrivo) => (lato === 0 ? diritto(arrivo) : camminata({ porta, arrivo, versoPorta, sguardo }));
  strada = traccia({ x: lato * (porta.muro + 178), z: arrivoZ });
  APRI[id]({ destination, prepared, porta }).then(
    (aperta) => {
      state.aperta = aperta;
      strada = traccia(aperta.arrivo);
      prepared.pagina.then(() => (state.pronta = true));
    },
    (errore) => {
      console.warn(errore);
      state.failed = true;
    },
  );

  function apply(t) {
    const s = dolce(t);
    const camera = strada(s);
    const { aperta } = state;
    const vista = aperta ? vistaTra(vistaPrima, aperta.vista, tra(s, strada.soglia * 0.6, 1)) : vistaPrima;
    aperta?.disegna(t, camera, vista);
    sala.disegna({ camera, vista, w: W, h: H, aperta: aperta ? id : null, intera: tra(t, 0.85, 1) });
    const via = 1 - tra(t, 0, cammino.nomiEntro);
    for (const el of svaniscono) el.style.opacity = String(via);
    Object.assign(state, { t, camera, vista });
  }

  async function finish(arrived) {
    if (state.done) return;
    state.done = true;
    window.removeEventListener('keydown', onKeydown, true);
    document.removeEventListener('click', onClick, true);
    if (arrived) {
      canvas.remove();
      await state.aperta.ferma();
      await nextFrame();
      await nextFrame();
      state.final = true;
      await nextFrame();
      try {
        sessionStorage.setItem(id === 'quadri' ? ARRIVAL_KEY : ARRIVO_STANZA_KEY, String(Date.now()));
      } catch {
        // No storage: the room's page simply opens as on a direct visit.
      }
    }
    window.__turnNavigating = arrived;
    // The address the page was served from (a redirect would drop the view transition), with this link's own query.
    let arrivo = destination;
    if (arrived && stanza.dataset.url) {
      const url = new URL(stanza.dataset.url);
      url.search = new URL(destination, location.href).search;
      arrivo = url.href;
    }
    navigate(arrivo);
  }

  let prima = null;
  let ritardo = 0;
  function loop(now) {
    if (state.done) return;
    const dt = prima === null ? 0 : Math.min(100, now - prima);
    prima = now;
    const manca = !state.aperta;
    if (state.failed || (manca && now - startedAt > cammino.attesaMs)) {
      finish(false);
      return;
    }
    if (!manca && !state.pronta) ritardo += dt;
    // Not all there yet: the steps slow down, first before the room would show, then before its page would.
    const fermata = manca ? cammino.aspettaA : state.pronta || ritardo > cammino.attesaPaginaMs ? Infinity : cammino.fineA;
    const passo = limitaPasso((fermata - state.t) / 0.15);
    const t = state.skip && !manca ? 1 : Math.min(1, state.t + (dt * passo) / cammino.durataMs[id]);
    apply(t);
    if (t >= 1) {
      finish(true);
      return;
    }
    requestAnimationFrame(loop);
  }

  prepared.painted.then(() => {
    overlay.style.opacity = '';
    requestAnimationFrame(loop);
  });
  return state;
}

const limitaPasso = (v) => Math.min(1, Math.max(0, v));

/** Back/forward cache: the hall comes back exactly as the turn left it. */
export function resetTurn() {
  if (!running) return;
  running.overlay.remove();
  document.documentElement.classList.remove('corridoio-js', 'corridoio-revealed');
  window.__turnNavigating = false;
  running = null;
}
