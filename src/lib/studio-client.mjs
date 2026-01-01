// The studio in the browser (0.5-T2, T3): the canvas on the easel, the visitor's
// pegged photo, the nine stages of its painting, the indicative price and the
// preview notice. The journey that drives them (the questions) is in
// percorso-client.mjs, which calls the methods this returns. The geometry is in
// studio.mjs and src/data/studio-scena.json, the price in prezzo.mjs, the
// painting in dipinto-tecniche.mjs (run by dipinto-client.mjs, in a worker when
// it can). The photo never leaves the browser: nothing in this file sends
// anything. The visitor frames the photo on the canvas before the sketch starts
// (0.5-T3e, D144): the framing is kept here, drawn while it is made by
// inquadratura-client.mjs, and every painted stage and thumbnail is cut from it.
import { QUERY_TELEFONO, canvasRect, photoLayout, zoomFine } from './studio.mjs';
import { formattaPrezzo, stimaPrezzo } from './prezzo.mjs';
import { STAGE_COUNT } from './dipinto-tecniche.mjs';
import { filtroTono } from './tecniche-altre.mjs';
import { telaOffertaVicina } from './offerta-dimmi.mjs';
import { MAX_SIDE, componiSuTela, createLavagna, createPittore, leggiFoto, miniaturaFoto, ritagliaPerTela, seedDellaFoto } from './dipinto-client.mjs';
import { COLORE_TELA, chiaveInquadratura, ingrandisciIntorno, limita, misureDipinto, predefinita, scalaMinima } from './inquadratura.mjs';
import { creaInquadratore } from './inquadratura-client.mjs';
import { creaAnteprima as creaAnteprimaSalvata } from './quadro-salvato.mjs';
import { SCELTA } from './percorso.mjs';

const MARGIN_PX = 8;
// The zoom's transition lasts 0.8 s (the page's CSS); the end-zoom flag never outlives this.
const ZOOM_MAX_MS = 900;
const ASPECT_DEBOUNCE_MS = 250;
// The longest "Salva ed esci" and "Invia" wait for the last stage of the painting.
const DIPINTO_MAX_MS = 15000;
const SAMPLE_SIDE = 256;
// The copy of the photo that the framing canvas draws on every frame.
const FRAMING_SIDE = 2048;
// Under the ledge on desktop the price tag and the notice's chip hang here (px kept free below the canvas).
const SOTTO_PX = 84;
// The scene's top kept free for the page title.
const TITOLO_PX = 48;

// "Decidi tu" paints like acrilico: the same pixels, so no repaint between them.
// Another painting method (D136) paints in the engine mode it names (`altra.aspetto`).
const lookOf = (tecnica, altra = null) => (altra ? altra.aspetto : tecnica === null || tecnica === 'decidi' ? 'acrilico' : tecnica);

/**
 * @param {HTMLElement} root the `[data-studio]` section
 * @param {{ scena: object, config: object }} options
 */
export function initStudio(root, { scena, config }) {
  const $ = (selector) => root.querySelector(selector);
  const scenaEl = $('[data-scena]');
  const piano = $('[data-piano]');
  const tela = $('[data-tela]');
  const dipinto = $('[data-dipinto]');
  const avviso = $('[data-avviso]');
  const avvisoTesto = $('[data-avviso-testo]');
  const avvisoChip = $('[data-avviso-chip]');
  const nota = $('[data-nota]');
  const prezzoEl = $('[data-prezzo]');
  const fotoEl = $('[data-foto]');
  const stampa = $('[data-stampa]');
  const fotoImg = $('[data-foto-img]');
  const molletta = $('[data-molletta]');
  const card = $('[data-card]');
  const sotto = $('.studio__sotto');
  const slot = $('[data-slot]');
  const nojs = $('[data-nojs]');
  const inquadra = $('[data-inquadra]');

  const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const portraitQuery = matchMedia('(orientation: portrait)');
  // The same query as the page's CSS: on a phone the studio is a scrolling page (the scene, then the question card below it, D131), not a card on the wall.
  const phoneQuery = matchMedia(QUERY_TELEFONO);
  const reduced = () => reducedQuery.matches;
  const lavagna = createLavagna(dipinto, { ground: COLORE_TELA });
  const pittore = createPittore();
  const pittoreCampioni = createPittore();

  root.classList.add('studio--js');
  if (nojs) nojs.hidden = true;

  // What the visitor has chosen. `scelto`: the visitor has picked a shape or a
  // size; until then the easel shows a Media canvas and no price (D116).
  // `fase`: the stage the journey wants on the easel (0: the empty canvas);
  // `mostra`: what the canvas shows now, which can lag behind while a stage is
  // still being painted (the previous picture stays until the new one is ready).
  const state = {
    forma: null,
    misura: null,
    tecnica: null,
    altra: null, // another painting method: { id, aspetto, tono }, with tecnica "altra"
    scelto: false,
    fase: 0,
    foto: null, // { bitmap, seed, thumb, inq (the visitor's framing), anteprima (the photo at FRAMING_SIDE) }
    inquadro: false, // the visitor is framing the photo: the sketch waits
    stages: null, // ImageBitmap[]
    stagesKey: '',
    job: 0,
    mostra: { fase: 0, job: 0 },
    dropAttivo: false,
    avviso: 'nascosto', // 'nascosto' | 'pieno' | 'chip'
    avvisoAperto: false,
    anteprima: null, // a resumed painting's saved picture, over the canvas until the first stage is painted (0.9.4-T1)
    zoom: false, // the end card: the room is zoomed on the canvas (0.5-T5)
  };

  const orientation = () => (portraitQuery.matches ? 'verticale' : 'orizzontale');
  function telaCorrente() {
    const forma = state.forma ?? orientation();
    const misura = state.misura ?? 'media';
    // Both chosen: that canvas, also when Marina has switched it off meanwhile (a sent request reopened). Until then, one on offer (D270).
    const scelta = state.forma && state.misura ? config.tele.find((t) => t.forma === forma && t.misura === misura) : null;
    return scelta ?? telaOffertaVicina(config, forma, misura);
  }
  const aspectOf = (t) => t.larghezzaCm / t.altezzaCm;
  const setStato = (value) => {
    root.dataset.stato = value;
    tela.setAttribute('aria-busy', value === 'dipingo' ? 'true' : 'false');
  };
  setStato('vuoto');

  // --- The framing (D144) ---------------------------------------------------

  /** The visitor's framing as the canvas on the easel now shows it: kept inside the photo for this canvas's shape. */
  function inquadraturaCorrente() {
    const foto = state.foto;
    return foto ? limita(foto.inq, foto.bitmap.width, foto.bitmap.height, aspectOf(telaCorrente())) : null;
  }
  /** The smallest scale for this photo on this canvas: the whole photo visible (D162). 1 before a photo. */
  const scalaMinimaCorrente = () => (state.foto ? scalaMinima(state.foto.bitmap.width, state.foto.bitmap.height, aspectOf(telaCorrente())) : 1);
  /** Whether the photo does not cover the whole canvas, so bare canvas shows around it (D162). */
  const biancoCorrente = () => {
    const foto = state.foto;
    return foto ? !misureDipinto(foto.bitmap.width, foto.bitmap.height, aspectOf(telaCorrente()), inquadraturaCorrente(), MAX_SIDE).parte.copre : false;
  };
  const emettiInquadratura = () =>
    root.dispatchEvent(new CustomEvent('studio:inquadratura', { detail: { aperta: state.inquadro, inq: inquadraturaCorrente(), minima: scalaMinimaCorrente(), bianco: biancoCorrente() } }));

  const inquadratore = creaInquadratore(inquadra, {
    contesto: () => {
      const { bitmap, anteprima } = state.foto;
      const t = telaCorrente();
      return { sorgente: anteprima, fotoW: bitmap.width, fotoH: bitmap.height, aspect: aspectOf(t), tondo: t.forma === 'tondo' };
    },
    leggi: inquadraturaCorrente,
    scrivi: (inq) => {
      state.foto.inq = inq;
      emettiInquadratura();
    },
  });

  function creaAnteprima(bitmap) {
    const k = Math.min(1, FRAMING_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * k));
    canvas.height = Math.max(1, Math.round(bitmap.height * k));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  /** Shows the photo itself on the canvas for the visitor to move and enlarge. The painting waits for `chiudiInquadratura`. */
  function apriInquadratura() {
    if (!state.foto || state.inquadro) return;
    state.inquadro = true;
    state.foto.inq = inquadraturaCorrente();
    inquadra.hidden = false;
    root.classList.add('studio--inquadro');
    inquadratore.attiva();
    // The notice steps aside while the photo is framed (D163).
    state.avvisoAperto = false;
    updateAvviso();
    emettiInquadratura();
  }

  /** Leaves framing. A framing that differs from the one the stages were cut from repaints from stage 1. */
  function chiudiInquadratura() {
    if (!state.inquadro) return;
    state.inquadro = false;
    inquadratore.disattiva();
    inquadra.hidden = true;
    root.classList.remove('studio--inquadro');
    updateAvviso();
    if (!(state.stages && state.stagesKey === chiavePittura())) {
      state.job++;
      dropStages();
      dropCampioni();
      lavagna.show(null);
      state.mostra = { fase: 0, job: state.job };
    }
    emettiInquadratura();
    paint();
  }

  /** Sets the framing while framing is open (the slider, "Rimetti al centro"). */
  function impostaInquadratura(inq) {
    if (!state.inquadro) return;
    state.foto.inq = limita(inq, state.foto.bitmap.width, state.foto.bitmap.height, aspectOf(telaCorrente()));
    inquadratore.ridisegna();
    emettiInquadratura();
  }

  function impostaScala(scala) {
    const foto = state.foto;
    const corrente = inquadraturaCorrente();
    if (!foto || !corrente) return;
    impostaInquadratura(ingrandisciIntorno(corrente, { u: 0.5, v: 0.5 }, scala / corrente.scala, foto.bitmap.width, foto.bitmap.height, aspectOf(telaCorrente())));
  }

  // --- The canvas, the price, the photo -------------------------------------

  function placeCanvas() {
    const t = telaCorrente();
    const r = canvasRect(scena, orientation(), t);
    const pct = (v) => (v * 100).toFixed(4);
    root.style.setProperty('--tl', pct(r.left));
    root.style.setProperty('--tt', pct(r.top));
    root.style.setProperty('--tw', pct(r.width));
    root.style.setProperty('--th', pct(r.height));
    if (t.forma === 'tondo') tela.setAttribute('data-tondo', '');
    else tela.removeAttribute('data-tondo');
    return { tela: t, rect: r };
  }

  function updatePrice() {
    if (!state.scelto) {
      prezzoEl.hidden = true;
      return;
    }
    const t = telaCorrente();
    const { totale, da } = stimaPrezzo(config, { forma: t.forma, misura: t.misura, tecnica: state.tecnica, tecnicaAltra: state.altra?.id ?? null });
    const label = root.dataset.testoPrezzo;
    prezzoEl.textContent = `${label}: ${da ? `${root.dataset.testoDa} ` : ''}${formattaPrezzo(totale)}`;
    prezzoEl.hidden = false;
  }

  // The scene's size, and where the picture box lies in it, in px.
  function sceneBox() {
    const sceneRect = scenaEl.getBoundingClientRect();
    const p = piano.getBoundingClientRect();
    return { W: sceneRect.width, H: sceneRect.height, x: p.left - sceneRect.left, y: p.top - sceneRect.top, w: p.width, h: p.height };
  }

  function layoutPhoto() {
    if (!state.foto) return;
    const o = scena.orientations[orientation()];
    const box = sceneBox();
    const r = canvasRect(scena, orientation(), telaCorrente());
    const canvas = { x: box.x + r.left * box.w, y: box.y + r.top * box.h, w: r.width * box.w, h: r.height * box.h };
    // Free area: below the beams; on a desktop the card on the right wall is not
    // covered. On a phone the card is below the scene, so the whole scene is free.
    let right = box.W - MARGIN_PX;
    const bottom = box.H - MARGIN_PX;
    if (!card.hidden && !phoneQuery.matches && card.offsetParent !== null) right = Math.min(right, card.offsetLeft - MARGIN_PX);
    // The beam can be cropped off the top of a phone's scene.
    const bounds = { left: MARGIN_PX, top: Math.max(MARGIN_PX, box.y + o.beamBottom * box.h + MARGIN_PX), right, bottom };
    const ph = photoLayout(scena, { canvas, bounds, aspect: state.foto.thumb.width / state.foto.thumb.height });
    Object.assign(fotoEl.style, { left: `${ph.x}px`, top: `${ph.y}px`, width: `${ph.w}px`, height: `${ph.h}px` });
    Object.assign(stampa.style, { width: `${ph.stampa.w}px`, height: `${ph.stampa.h}px` });
    stampa.style.setProperty('--tilt', `${scena.photo.tiltDeg}deg`);
    const pegW = Math.max(14, scena.photo.pegWidthShare * ph.stampa.w);
    Object.assign(molletta.style, { left: `${ph.peg.x}px`, top: `${ph.peg.y - pegW * 0.9}px`, width: `${pegW}px` });
    fotoEl.hidden = false;
    molletta.hidden = false;
    root.dataset.fotoModo = ph.mode;
  }

  function applyChoice() {
    placeCanvas();
    updatePrice();
    layoutPhoto();
  }

  // --- The preview notice (D123, D131) ----------------------------------------
  // In full at first (Q2); then a small chip that opens to the full text on a
  // tap and closes on another. On desktop they lie under the ledge; on a phone
  // the price tag and the chip are in the card's top row and the full text is a
  // line under it, so nothing ever covers the scene.

  // A node is moved only when it changes place: re-appending the chip would
  // take the keyboard focus off it.
  function put(parent, node, { first = false } = {}) {
    if (node.parentElement === parent) return;
    if (first) parent.prepend(node);
    else parent.append(node);
  }

  function placeUnderLedge() {
    if (phoneQuery.matches) {
      put(slot, prezzoEl);
      put(slot, avvisoChip);
      put(nota, avvisoTesto);
    } else {
      put(avviso, avvisoTesto, { first: true });
      put(avviso, avvisoChip);
      put(sotto, avviso, { first: true });
      put(sotto, prezzoEl);
    }
  }

  // While the visitor frames the photo the full notice is the chip, so it covers nothing (D163).
  const modoAvviso = () => (state.inquadro && state.avviso === 'pieno' ? 'chip' : state.avviso);

  function updateAvviso() {
    placeUnderLedge();
    const modo = modoAvviso();
    const visibile = Boolean(state.foto) && modo !== 'nascosto';
    const chip = modo === 'chip';
    const testoVisibile = visibile && (!chip || state.avvisoAperto);
    avviso.hidden = !visibile;
    root.classList.toggle('studio--avviso-chip', visibile && chip);
    avvisoChip.hidden = !(visibile && chip);
    avvisoChip.setAttribute('aria-expanded', String(chip && state.avvisoAperto));
    avvisoTesto.hidden = !testoVisibile;
    nota.hidden = !(phoneQuery.matches && testoVisibile);
  }

  function chiudiAvviso() {
    if (!state.avvisoAperto) return;
    state.avvisoAperto = false;
    updateAvviso();
  }

  avvisoChip.addEventListener('click', () => {
    state.avvisoAperto = !state.avvisoAperto;
    updateAvviso();
  });
  avvisoTesto.addEventListener('click', () => {
    if (modoAvviso() === 'chip') chiudiAvviso();
  });
  for (const el of [avvisoChip, avvisoTesto]) {
    el.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && state.avvisoAperto) {
        chiudiAvviso();
        avvisoChip.focus();
      }
    });
  }

  // --- The painting ---------------------------------------------------------

  // A reveal in progress draws the stage bitmaps, so it is ended before they are closed.
  function closeStages(stages) {
    lavagna.settle();
    if (stages) for (const s of stages) s?.close?.();
  }
  function dropStages() {
    closeStages(state.stages);
    state.stages = null;
    state.stagesKey = '';
  }

  // The wanted stage may have reached the canvas, or never will: who waits for the painting looks again.
  const emettiDisegno = () => root.dispatchEvent(new CustomEvent('studio:disegno'));
  /** Whether the wanted stage has not reached the canvas yet. One still being drawn has: saving it draws it whole. */
  function manca() {
    if (!state.foto || state.inquadro || state.fase === 0 || root.dataset.stato === 'errore') return false;
    return state.mostra.fase !== state.fase || state.mostra.job !== state.job || state.stagesKey !== chiavePittura();
  }
  /** Resolves when the wanted stage is on the canvas, or after DIPINTO_MAX_MS: before the painting is saved or sent (D379). */
  function attendiDipinto() {
    if (!manca()) return Promise.resolve();
    return new Promise((resolve) => {
      let timer = 0;
      const guarda = () => manca() || fine();
      const fine = () => {
        clearTimeout(timer);
        root.removeEventListener('studio:disegno', guarda);
        resolve();
      };
      root.addEventListener('studio:disegno', guarda);
      timer = setTimeout(fine, DIPINTO_MAX_MS);
    });
  }

  /**
   * A resumed painting stands on the easel from the start (0.9.4-T1, D481): its saved picture lies over the canvas
   * while the stages are painted again underneath, and the first one to show takes its place with no drawing.
   * Resolves when it can be seen. `tela`: the canvas it was painted for.
   */
  async function mostraAnteprima(immagine, tela) {
    togliAnteprima();
    state.forma = tela.forma ?? null;
    state.misura = tela.misura ?? null;
    state.scelto = true;
    // The canvas is of this size already: it does not grow into it.
    root.style.setProperty('--canvas-ms', '0ms');
    applyChoice();
    const url = URL.createObjectURL(immagine);
    const img = Object.assign(new Image(), { alt: '', draggable: false, src: url });
    img.dataset.anteprima = '';
    state.anteprima = { img, url };
    await img.decode().catch(() => {});
    if (state.anteprima?.img !== img) return;
    dipinto.after(img);
    requestAnimationFrame(() => requestAnimationFrame(() => root.style.setProperty('--canvas-ms', `${scena.canvasMs}ms`)));
  }
  function togliAnteprima() {
    if (!state.anteprima) return;
    state.anteprima.img.remove();
    URL.revokeObjectURL(state.anteprima.url);
    state.anteprima = null;
  }

  // Brings the wanted stage onto the canvas when it is ready; until then the
  // previous picture stays (no spinner over the canvas).
  function showWanted() {
    if (!state.foto) return;
    if (state.fase === 0) {
      lavagna.show(null);
      state.mostra = { fase: 0, job: state.job };
      return;
    }
    const image = state.stages?.[state.fase - 1];
    if (!image) return;
    if (state.mostra.fase === state.fase && state.mostra.job === state.job) return;
    const forward = state.mostra.job === state.job && state.fase > state.mostra.fase;
    const first = !lavagna.filled;
    state.mostra = { fase: state.fase, job: state.job };
    emettiDisegno();
    if (reduced() || state.anteprima) {
      lavagna.show(image);
      togliAnteprima();
      return;
    }
    const bozza = state.fase === 1;
    const come = first || forward ? { mode: bozza ? 'tratto' : 'pittura', ms: bozza ? scena.bozzaMs : scena.stageMs } : { mode: 'dissolvenza', ms: scena.canvasMs };
    lavagna.reveal(image, { ...come, seed: state.foto.seed + state.fase });
  }

  // What the stages are cut and painted from: the look, the canvas's proportion, the framing.
  function chiavePittura() {
    const look = lookOf(state.tecnica, state.altra);
    return `${look}|${aspectOf(telaCorrente()).toFixed(3)}|${chiaveInquadratura(inquadraturaCorrente() ?? predefinita())}`;
  }

  async function paint() {
    // While the visitor frames the photo the sketch waits (D144).
    if (!state.foto || state.inquadro) return;
    const look = lookOf(state.tecnica, state.altra);
    const aspect = aspectOf(telaCorrente());
    const inq = inquadraturaCorrente();
    const key = chiavePittura();
    if (state.stages && state.stagesKey === key) return;
    // The painter paints the part of the canvas the photo covers; the bare canvas around it is put back after (D162).
    const misure = misureDipinto(state.foto.bitmap.width, state.foto.bitmap.height, aspect, inq, MAX_SIDE);
    const lato = misure.parte.copre ? undefined : Math.min(misure.telaW, misure.telaH);
    const job = ++state.job;
    setStato('dipingo');
    const foto = state.foto;
    dropStages();
    const stages = [];
    state.stages = stages;
    state.stagesKey = key;
    // Each stage is shown the moment it is ready, if it is the wanted one.
    const onStage = (index, bitmap) => {
      if (job !== state.job) {
        bitmap.close();
        return;
      }
      const immagine = componiSuTela(bitmap, misure);
      if (immagine !== bitmap) bitmap.close();
      if (stages[index] && stages[index] !== immagine) stages[index].close?.();
      stages[index] = immagine;
      if (index === state.fase - 1) showWanted();
    };
    let result;
    try {
      result = await pittore.dipingi(() => ritagliaPerTela(foto.bitmap, aspect, undefined, inq), look, foto.seed, onStage, lato);
    } catch {
      if (job === state.job) {
        setStato('errore');
        state.stagesKey = '';
        emettiDisegno();
      }
      return;
    }
    if (job !== state.job || state.foto !== foto) {
      for (const s of result) s?.close?.();
      return;
    }
    setStato('pronto');
    showWanted();
  }

  /** The stage the journey wants on the easel; 0 is the empty canvas. */
  function setFase(n) {
    const next = Math.min(STAGE_COUNT, Math.max(0, n));
    if (next === 0) togliAnteprima();
    if (next === state.fase) return;
    state.fase = next;
    root.dataset.fase = String(next);
    showWanted();
  }

  // --- The technique samples of Q4 (D124) --------------------------------------
  // The visitor's own photo painted in a technique, at thumbnail size, in its
  // final stage. One at a time, on their own painter, so the easel's is not held up.

  const campioni = new Map(); // key → Promise<ImageBitmap | null>
  let codaCampioni = Promise.resolve();
  function dropCampioni() {
    for (const promessa of campioni.values()) promessa.then((b) => b?.close?.());
    campioni.clear();
  }

  function campione(id) {
    const foto = state.foto;
    if (!foto) return Promise.resolve(null);
    const look = lookOf(id);
    const aspect = aspectOf(telaCorrente());
    const inq = inquadraturaCorrente();
    const key = `${foto.seed}|${aspect.toFixed(3)}|${look}|${chiaveInquadratura(inq)}`;
    const cached = campioni.get(key);
    if (cached) return cached;
    const promessa = (codaCampioni = codaCampioni.then(async () => {
      try {
        const misure = misureDipinto(foto.bitmap.width, foto.bitmap.height, aspect, inq, SAMPLE_SIDE);
        const lato = misure.parte.copre ? undefined : Math.min(misure.telaW, misure.telaH);
        const stages = await pittoreCampioni.dipingi(() => ritagliaPerTela(foto.bitmap, aspect, SAMPLE_SIDE, inq), look, foto.seed, undefined, lato);
        const ultimo = stages[STAGE_COUNT - 1] ?? null;
        for (const s of stages) if (s !== ultimo) s?.close?.();
        if (!ultimo) return null;
        // Bare canvas around a photo that does not fill it: the sample shows the canvas as it will be (D162).
        const intero = componiSuTela(ultimo, misure);
        if (intero !== ultimo) ultimo.close?.();
        return intero;
      } catch {
        return null;
      }
    }));
    campioni.set(key, promessa);
    return promessa;
  }

  // --- The end zoom (0.5-T5) ---------------------------------------------------
  // At the end card the room zooms toward the canvas so the finished painting stands large in
  // the studio. Only the room's box (`piano`) is transformed, by CSS variables: scaled about the
  // canvas's centre and moved so that centre lands in the middle of the free area (on desktop the
  // part not under the card; on a phone the whole scene, as the card is below it). How far it
  // zooms and how the move is kept inside the room's picture is studio.mjs's zoomFine, with the
  // numbers of studio-scena.json (D160). Under reduced motion it jumps there (the CSS has no transition).

  function azzeraZoom() {
    piano.style.transition = 'none';
    piano.style.setProperty('--zk', '1');
    piano.style.setProperty('--zx', '0px');
    piano.style.setProperty('--zy', '0px');
    scenaEl.getBoundingClientRect(); // the canvas is measured unzoomed
  }

  function applicaZoom({ animato = false } = {}) {
    azzeraZoom();
    const s = scenaEl.getBoundingClientRect();
    const stanza = piano.getBoundingClientRect();
    // The canvas from the scene's geometry, not from its element: the element eases to a new size (a resumed journey
    // sets the canvas and zooms in the same moment), and measuring it mid-way would centre the wrong box.
    const c = canvasRect(scena, orientation(), telaCorrente());
    const r = { left: stanza.left + c.left * stanza.width, top: stanza.top + c.top * stanza.height, width: c.width * stanza.width, height: c.height * stanza.height };
    r.right = r.left + r.width;
    r.bottom = r.top + r.height;
    const phone = phoneQuery.matches;
    const left = s.left + MARGIN_PX;
    let right = s.right - MARGIN_PX;
    if (!card.hidden && !phone && card.offsetParent !== null) right = Math.min(right, s.left + card.offsetLeft - MARGIN_PX);
    // The page title sits at the scene's top left: keep clear of it.
    const top = s.top + TITOLO_PX;
    const bottom = s.bottom - MARGIN_PX - (phone ? 0 : SOTTO_PX);
    const { k, dx, dy } = zoomFine(scena.zoomFine, {
      canvas: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
      free: { left, top, right, bottom },
      scene: { left: s.left, top: s.top, right: s.right, bottom: s.bottom },
      room: { left: stanza.left, top: stanza.top, right: stanza.right, bottom: stanza.bottom },
    });
    // A new layout while zoomed (a resize, the card changing size) moves at once; only the zoom itself animates.
    if (animato) piano.style.removeProperty('transition');
    piano.style.setProperty('--zk', k.toFixed(4));
    piano.style.setProperty('--zx', `${dx.toFixed(1)}px`);
    piano.style.setProperty('--zy', `${dy.toFixed(1)}px`);
  }

  // The zoom-in is under way (D160): a relayout meanwhile (the card changing size, a resize) must keep animating toward
  // the new target, not jump there. Cleared when the transform transition ends or, covering reduced motion where none
  // runs, after ZOOM_MAX_MS.
  let zoomInCorso = false;
  let zoomInTimer = 0;
  function fineZoomIn() {
    zoomInCorso = false;
    clearTimeout(zoomInTimer);
  }
  piano.addEventListener('transitionend', (event) => {
    if (event.target === piano && event.propertyName === 'transform') fineZoomIn();
  });

  function zooma(on) {
    if (on === state.zoom) return;
    state.zoom = on;
    root.classList.toggle('studio--fine', on);
    fineZoomIn();
    if (on) {
      lavagna.settle();
      zoomInCorso = true;
      zoomInTimer = setTimeout(fineZoomIn, ZOOM_MAX_MS);
      applicaZoom({ animato: true });
    } else {
      piano.style.removeProperty('transition');
      piano.style.setProperty('--zk', '1');
      piano.style.setProperty('--zx', '0px');
      piano.style.setProperty('--zy', '0px');
    }
  }

  /**
   * The finished painting as a JPEG for the hall's easel (0.5-T5): the canvas as the easel shows it, the
   * tone of another painting method in the pixels, the long side at most 1200 px. Resolves to null when
   * there is no finished painting yet. The image stays in the browser.
   */
  async function anteprimaFinale() {
    if (!state.foto || !lavagna.filled) return null;
    lavagna.settle();
    const t = telaCorrente();
    const immagine = await creaAnteprimaSalvata(dipinto, { aspect: aspectOf(t), tono: state.altra?.tono ?? null });
    return immagine ? { immagine, forma: t.forma, larghezzaCm: t.larghezzaCm, altezzaCm: t.altezzaCm } : null;
  }

  // --- The photo ------------------------------------------------------------

  /**
   * Takes the visitor's photo and opens the framing (D144): the sketch starts
   * when the visitor confirms it. Resolves to false when the photo could not be
   * opened (the photo already there stays). `seme`: the brush seed a saved journey was painted with
   * (a resumed painting looks as it did); by default it comes from the file.
   */
  let presa = 0; // the last photo asked for: a photo taken while another is still being opened wins (D161)
  async function takePhoto(file, { seme } = {}) {
    const mia = ++presa;
    let bitmap;
    let thumb;
    let anteprima;
    try {
      bitmap = await leggiFoto(file);
      thumb = await miniaturaFoto(bitmap);
      anteprima = creaAnteprima(bitmap);
    } catch {
      bitmap?.close?.();
      // Keep the photo that is already there (D115).
      return false;
    }
    if (mia !== presa) {
      bitmap.close();
      URL.revokeObjectURL(thumb.url);
      return false;
    }
    if (state.inquadro) {
      state.inquadro = false;
      inquadratore.disattiva();
    }
    if (state.foto) {
      state.foto.bitmap.close();
      state.foto.anteprima.width = 0;
      URL.revokeObjectURL(state.foto.thumb.url);
    }
    state.job++;
    dropStages();
    dropCampioni();
    state.foto = { bitmap, thumb, anteprima, seed: Number.isFinite(seme) ? seme : seedDellaFoto(file), inq: predefinita() };
    state.mostra = { fase: 0, job: state.job };
    lavagna.show(null);
    fotoImg.src = thumb.url;
    root.classList.add('studio--con-foto');
    updateAvviso();
    layoutPhoto();
    apriInquadratura();
    return true;
  }

  // --- Events ---------------------------------------------------------------

  // The same shape in another size can have another proportion (40×30, 70×50, 100×80): repaint once the choice settles.
  let repaintTimer = 0;
  function scheduleRepaint() {
    clearTimeout(repaintTimer);
    if (!state.foto) return;
    repaintTimer = setTimeout(() => paint(), ASPECT_DEBOUNCE_MS);
  }

  root.addEventListener('dragover', (event) => {
    if (!state.dropAttivo || !event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault();
    root.classList.add('studio--trascina');
  });
  root.addEventListener('dragleave', (event) => {
    if (event.target === root) root.classList.remove('studio--trascina');
  });
  root.addEventListener('drop', (event) => {
    root.classList.remove('studio--trascina');
    const file = event.dataTransfer?.files?.[0];
    if (!file || !state.dropAttivo) return;
    event.preventDefault();
    // The journey (percorso-client.mjs) takes it, so its Q2 card can answer.
    root.dispatchEvent(new CustomEvent('studio:foto-trascinata', { detail: { file } }));
  });

  const relayout = () => {
    updateAvviso();
    applyChoice();
    if (state.zoom) applicaZoom({ animato: zoomInCorso });
    if (state.inquadro) inquadratore.ridisegna();
  };
  addEventListener('resize', relayout);
  portraitQuery.addEventListener('change', relayout);
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(relayout);
    observer.observe(scenaEl);
    observer.observe(card);
  }

  // Marina's diary (0.9-T2): before the journey it opens here; once it has begun, in its own tab, because the
  // photo and the answers are not kept until the end card.
  const diario = $('[data-studio-diario]');
  if (diario) {
    const aggiornaDiario = () => {
      const scheda = (root.dataset.passo ?? SCELTA) !== SCELTA;
      if (scheda) diario.target = '_blank';
      else diario.removeAttribute('target');
      diario.setAttribute('aria-label', scheda ? diario.dataset.etichettaScheda : diario.dataset.etichetta);
    };
    new MutationObserver(aggiornaDiario).observe(root, { attributes: true, attributeFilter: ['data-passo'] });
    aggiornaDiario();
  }

  relayout();

  return {
    /** The canvas the visitor picked; `null` leaves the default (the screen's orientation, Media). */
    setTela({ forma = null, misura = null } = {}) {
      state.forma = forma;
      state.misura = misura;
      state.scelto = Boolean(forma || misura);
      applyChoice();
      scheduleRepaint();
    },
    /**
     * The technique the visitor picked: a card's id, or "altra" with `altra`
     * ({ id, aspetto, tono } of tecniche-altre.json, D136). The tone is a
     * filter on the canvas as it is shown, not a repaint: when the 0.5-T5
     * ending saves the finished preview, the tone must be kept with it.
     */
    setTecnica(id, altra = null) {
      state.tecnica = id ?? null;
      state.altra = id === 'altra' ? altra : null;
      const tono = state.altra?.tono ?? null;
      dipinto.style.filter = filtroTono(tono);
      root.dataset.tono = tono ?? '';
      updatePrice();
      paint();
    },
    setFase,
    mostraAnteprima,
    togliAnteprima,
    attendiDipinto,
    /** Closes the chip's open text (a step was taken). */
    chiudiAvviso,
    setAvviso(modo) {
      if (state.avviso !== modo) state.avvisoAperto = false;
      state.avviso = modo;
      updateAvviso();
    },
    /** Whether a photo dropped on the scene is taken (only at the photo question). */
    setDropAttivo(value) {
      state.dropAttivo = Boolean(value);
      if (!value) root.classList.remove('studio--trascina');
    },
    takePhoto,
    apriInquadratura() {
      togliAnteprima();
      apriInquadratura();
    },
    chiudiInquadratura,
    impostaInquadratura,
    impostaScala,
    /** The framing (`{ cx, cy, scala }`) for the canvas as it is now; `null` before a photo. */
    inquadratura: inquadraturaCorrente,
    /** The smallest scale of the photo on this canvas, where the whole photo shows (D162). */
    scalaMinima: scalaMinimaCorrente,
    /** Whether bare canvas shows around the photo on this canvas as framed (D162). */
    bianco: biancoCorrente,
    inInquadratura: () => state.inquadro,
    /** Puts the keyboard on the framing canvas (arrows, + − 0). */
    focusInquadratura: () => inquadra.focus(),
    campione,
    /** Zooms the room on the finished painting (the end card) or back out. */
    zooma,
    anteprimaFinale,
    hasPhoto: () => Boolean(state.foto),
    /** The brush seed of the photo on the easel (saved with the journey), or null. */
    seme: () => state.foto?.seed ?? null,
    /** Call when the card appears, changes size or hides: the photo keeps clear of it. */
    relayout,
    state: () => ({ forma: state.forma, misura: state.misura, tecnica: state.tecnica, tecnicaAltra: state.altra?.id ?? null, tono: state.altra?.tono ?? null, fase: state.fase, stato: root.dataset.stato, inquadro: state.inquadro }),
    get inWorker() {
      return pittore.inWorker;
    },
  };
}
