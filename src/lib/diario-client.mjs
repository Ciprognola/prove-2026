// The book of Marina's diary (0.9-T1, 0.9-T17, D242): the pages of /diario on
// the two sides of a book that lies on a table. A sheet turns by button and
// arrow keys, or follows the finger and the mouse and falls back when it is let
// go too soon. The pictures appear once their page lies still, and what has
// been read is marked. The pages are moved, never copied, but for the sheet in
// the air (diario-foglio.mjs), so the book and "Leggi tutto di seguito" hold
// the same text. The arithmetic is in diario-libro.mjs.
//
// `data-gira` on <html>: a sheet is in the air, or the book is still arriving.

import { creaFoglio } from './diario-foglio.mjs';
import { paginaIngrandita } from './swipe.mjs';
import { EVENTO_PREFERENZE, browserStorage, createPreferenze } from './quadri-preferenze.mjs';
import { ARRIVO_STUDIO, CHIAVE_DA, RITORNO_PREDEFINITO, conDuePagine, giriDi, giriMassimi, giroPerOrlo, indirizzoRitorno, margini, misuraPagina, orloDi, pagineAperte, postoDi, primaDaLeggere, siGira } from './diario-libro.mjs';

const GIRO_MS = 950;
const ARRIVO_MS = 1100;
/** A sheet in the air when the next turn is asked for: it lands within this time. */
const FRETTA_MS = 300;
/** The paper moves a little more than the finger, so a turn never needs the whole screen. */
const TIRO = 1.25;
/** On a phone the sheet that comes back is out of view on the left: it enters from here (1 to −1). */
const RIENTRO = -0.3;
/** Touches this close to the left side are the phone's "back" (CSS px). */
const LATO_TELEFONO_PX = 22;
/** A page counts as read after it has been open this long. */
const LETTURA_MS = 1500;
const riempi = (testo, valori) => testo.replace(/\{(\w+)\}/g, (_, k) => String(valori[k]));

/** @param {HTMLElement} root the `[data-diario]` element */
export function initDiario(root) {
  const trova = (nome) => /** @type {HTMLElement} */ (root.querySelector(`[data-${nome}]`));
  const testi = JSON.parse(root.dataset.testi ?? '{}');
  const [fila, tavolo, libro, velo, copertina] = ['fila', 'tavolo', 'libro', 'velo', 'copertina'].map(trova);
  const [bianca, risguardo, risguardoFine, retroCopertina] = ['bianca', 'risguardo', 'risguardo-fine', 'copertina-retro'].map(trova);
  const [indietro, avanti, conto, lette, daLeggere, modo] = ['indietro', 'avanti', 'conto', 'lette', 'da-leggere', 'modo'].map(trova);
  const segni = [...trova('segni').children];
  const articoli = /** @type {HTMLElement[]} */ ([...fila.querySelectorAll('[data-pagina]')]);
  const ids = articoli.map((a) => a.dataset.pagina ?? '');
  const ultima = articoli.length;
  const calma = matchMedia('(prefers-reduced-motion: reduce)');
  const prefs = createPreferenze(browserStorage());

  let posto = 0;
  let doppia = false;
  let inFila = false;
  let misura = { largo: 0, alto: 0 };
  /** The sheet in the air. @type {{ basso: number, verso: number, p: number, piega: number, foglio: ReturnType<typeof creaFoglio>, quadro: number, gira?: boolean, fretta?: boolean, meta?: number } | null} */
  let giro = null;
  /** Turns asked for while a sheet was in the air: forwards above 0, back below. */
  let coda = 0;
  /** The table changed height during a turn: measured when the sheet is down. */
  let daMisurare = false;
  const [ombra, taglioSx, taglioDx, piattoSx, piede, segnalibro] = ['ombra', 'taglio--sx', 'taglio--dx', 'piatto--sx', 'piede', 'segnalibro'].map((n) => /** @type {HTMLElement} */ (libro.querySelector(`.libro__${n}`)));

  /** Every article lies in a face of its own; the face goes left or right. */
  const facce = articoli.map((a) => {
    const f = document.createElement('div');
    f.className = 'faccia faccia--chiusa faccia--lontana';
    libro.insertBefore(f, velo);
    f.append(a);
    return f;
  });

  // In the book a video shows its first picture and a button. The browser's own
  // controls cannot be copied into a sheet: they would vanish and come back.
  /** @type {Map<HTMLVideoElement, HTMLImageElement>} */
  const locandine = new Map();
  for (const v of root.querySelectorAll('video')) {
    const guarda = document.createElement('button');
    guarda.type = 'button';
    guarda.className = 'pagina-diario__guarda';
    guarda.setAttribute('aria-label', testi['video.guarda']);
    guarda.addEventListener('click', () => {
      v.controls = true;
      v.focus({ preventScroll: true });
      v.play().catch(() => {}); // the browser's controls are there to try again
    });
    v.controls = false;
    v.after(guarda);
    locandine.set(v, new Image());
  }

  /** What the sheet draws in place of a video: where it was stopped, else its first picture. */
  const figuraDi = (v) => (v.currentTime > 0 && v.readyState > 1 ? v : locandine.get(v));

  ritorno();

  function ritorno() {
    let da = null;
    try {
      da = sessionStorage.getItem(CHIAVE_DA);
    } catch {
      // No storage: the hall.
    }
    const indirizzo = indirizzoRitorno(da);
    trova('ritorno').setAttribute('href', indirizzo);
    if (indirizzo !== RITORNO_PREDEFINITO) trova('ritorno-testo').textContent = testi.ritorno;
  }

  // --- What has been read ---------------------------------------------------

  /** @type {Map<string, ReturnType<typeof setTimeout>>} */
  const attese = new Map();

  function aspettaLettura(id) {
    if (attese.has(id) || prefs.state.diario.includes(id)) return;
    attese.set(id, setTimeout(() => {
      attese.delete(id);
      if (document.hidden) return; // starts again when the visitor is back
      prefs.segnaPagine(id);
    }, LETTURA_MS));
  }

  function smettiLettura(id) {
    clearTimeout(attese.get(id));
    attese.delete(id);
  }

  const giri = () => giriDi(posto, doppia);
  const aperte = () => pagineAperte(giri(), ultima, doppia);
  const idAperti = () => aperte().filter((n) => n > 0).map((n) => ids[n - 1]);

  function leggiAperte() {
    if (inFila) return;
    const ora = idAperti();
    for (const id of attese.keys()) if (!ora.includes(id)) smettiLettura(id);
    ora.forEach(aspettaLettura);
  }

  // On one page: a page is read when its last lines have been in view.
  const inVista = new Set();
  const fineVista = new IntersectionObserver((voci) => {
    for (const { target, isIntersecting } of voci) {
      const id = /** @type {HTMLElement} */ (target.closest('[data-pagina]'))?.dataset.pagina ?? '';
      if (isIntersecting) {
        inVista.add(id);
        aspettaLettura(id);
      } else {
        inVista.delete(id);
        smettiLettura(id);
      }
    }
  });

  function scriviLette() {
    const fatte = prefs.state.diario;
    const quante = ids.filter((id) => fatte.includes(id)).length;
    const ora = aperte();
    segni.forEach((s, i) => {
      s.classList.toggle('letta', fatte.includes(ids[i]));
      s.classList.toggle('aperta', !inFila && ora.includes(i + 1));
    });
    lette.textContent = quante === ids.length ? testi['lette.tutte'] : riempi(testi.lette, { n: quante, totale: ids.length });
    // Someone who left some behind is taken there from the cover or from the end.
    const agliEstremi = posto === 0 || ora.includes(ultima);
    const salto = quante > 0 && agliEstremi && primaDaLeggere(ids, fatte, idAperti()) >= 0;
    if (!salto && document.activeElement === daLeggere) avanti.focus();
    daLeggere.hidden = !salto;
    lette.hidden = salto;
  }

  // --- Pictures that appear -------------------------------------------------

  const scopri = new IntersectionObserver((voci) => {
    let turno = 0;
    for (const { target, isIntersecting } of voci) {
      if (!isIntersecting) continue;
      /** @type {HTMLElement} */ (target).style.setProperty('--turno', String(turno++));
      target.classList.add('scoperta');
      scopri.unobserve(target);
    }
  }, { threshold: 0.2 });

  const guardaFoto = (pagina) => pagina.querySelectorAll('[data-scopri]:not(.scoperta)').forEach((f) => scopri.observe(f));

  // --- The book -------------------------------------------------------------

  /** Lowers the pictures of a page until it fits, down to a third of the page. When it has to scroll all the same they stay large. */
  function adatta(pagina) {
    const chiave = `${misura.largo}x${misura.alto}`;
    if (pagina.dataset.adattata === chiave || pagina.clientHeight === 0) return;
    pagina.dataset.adattata = chiave;
    const foto = (q) => pagina.style.setProperty('--foto', `${Math.round(misura.alto * q)}px`);
    const ciSta = () => pagina.scrollHeight <= pagina.clientHeight || !pagina.querySelector('[data-scopri]');
    let q = 0.56;
    for (foto(q); !ciSta() && q >= 0.34; foto(q)) q -= 0.04;
    if (!ciSta()) foto(0.48);
    continua(pagina);
  }

  function continua(pagina) {
    if (inFila) return;
    const lunga = pagina.scrollHeight > pagina.clientHeight + 1;
    if (lunga) pagina.tabIndex = 0;
    else pagina.removeAttribute('tabindex');
    pagina.parentElement?.classList.toggle('faccia--continua', lunga && pagina.scrollTop + pagina.clientHeight < pagina.scrollHeight - 4);
  }

  /** What lies on each side after `g` turns. */
  function lati(g) {
    if (g === 0) return { sinistra: null, destra: copertina };
    if (!doppia) return { sinistra: g === 1 ? risguardo : bianca, destra: facce[g - 1] };
    return { sinistra: g === 1 ? risguardo : facce[2 * g - 3], destra: facce[2 * g - 2] ?? risguardoFine };
  }

  /** Lays these two faces down, hides every other. */
  function stendi(sinistra, destra) {
    for (const f of [bianca, risguardo, risguardoFine, copertina, ...facce]) {
      f.classList.toggle('faccia--chiusa', f !== sinistra && f !== destra);
    }
    for (const [f, si] of [[sinistra, true], [destra, false]]) {
      if (!f || f === copertina) continue;
      f.classList.remove('faccia--lontana');
      f.classList.toggle('faccia--sinistra', si);
      f.classList.toggle('faccia--destra', !si);
    }
  }

  /** Where the book lies: closed, only its right half is there, in the middle. `quanto`: 0 closed, 1 open. */
  function centra(quanto) {
    const { x, sopra, sotto } = margini(tavolo.clientWidth);
    const mezzo = tavolo.clientWidth / 2;
    const aperto = doppia ? mezzo - misura.largo : (tavolo.clientWidth - misura.largo) / 2 - misura.largo;
    const chiuso = mezzo - misura.largo * 1.5;
    const y = sopra + (tavolo.clientHeight - sopra - sotto - misura.alto) / 2;
    libro.style.translate = `${(chiuso + (aperto - chiuso) * quanto).toFixed(1)}px ${y.toFixed(1)}px`;
    libro.style.setProperty('--margine', `${x}px`);
  }

  /** The edges of the pages, more of them on the left as the reading goes on. */
  function segnaLetto(g) {
    const letto = (g / giriMassimi(ultima, doppia)).toFixed(4);
    for (const t of [taglioSx, taglioDx]) t.style.setProperty('--letto', letto);
  }

  /**
   * What the open book has and the closed one has not. It comes in while the
   * cover goes down on the left: the shadow first, then what lies under the
   * cover, once that hides it. `quanto`: 0 the cover is up or closed, 1 it is down.
   */
  function apertura(quanto) {
    ombra.style.left = `calc(${(50 * (1 - quanto)).toFixed(2)}% - var(--bordo) * ${quanto.toFixed(3)})`;
    const sotto = Math.max(0, (quanto - 0.92) / 0.08).toFixed(3);
    for (const el of [taglioSx, piattoSx, piede, segnalibro]) el.style.opacity = sotto;
  }

  /** The book lying still at `posto`. */
  function posa() {
    const g = giri();
    const ora = aperte();
    const { sinistra, destra } = lati(g);
    stendi(sinistra, destra);
    libro.classList.toggle('libro--chiuso', g === 0);
    segnaLetto(g);
    apertura(g === 0 ? 0 : 1);
    facce.forEach((f, i) => {
      const n = i + 1;
      const pagina = articoli[i];
      // The neighbours are laid out, so their pictures are there in time; the far ones download nothing.
      f.classList.toggle('faccia--lontana', Math.abs(giriDi(n, doppia) - g) > 1);
      if (!f.classList.contains('faccia--sinistra') && !f.classList.contains('faccia--destra')) f.classList.add(doppia && n % 2 === 0 ? 'faccia--sinistra' : 'faccia--destra');
      const aperta = ora.includes(n);
      if (aperta && pagina.inert) pagina.scrollTop = 0;
      pagina.inert = !aperta;
      adatta(pagina);
      if (Math.abs(giriDi(n, doppia) - g) <= 1) pagina.querySelectorAll('video').forEach(caricaLocandina);
      if (aperta) guardaFoto(pagina);
    });
    copertina.inert = g !== 0;
    velo.style.opacity = '0';
    centra(g === 0 ? 0 : 1);
    leggiAperte();
  }

  /** The picture of a video, ready before its page is turned. */
  function caricaLocandina(v) {
    const img = locandine.get(v);
    if (img && !img.src) img.src = v.poster;
  }

  function scriviPosto() {
    const ora = aperte();
    const totale = ultima;
    conto.textContent = posto === 0 ? testi.copertina : ora.length === 2 ? riempi(testi.pagine, { n: ora[0], m: ora[1], totale }) : riempi(testi.pagina, { n: ora[0], totale });
    indietro.setAttribute('aria-disabled', String(giri() === 0));
    avanti.setAttribute('aria-disabled', String(giri() === giriMassimi(ultima, doppia)));
    scriviLette();
  }

  /** The address follows the page, so a reload or the browser's back button finds it again. */
  function scriviIndirizzo() {
    const hash = posto > 0 ? `#diario-${ids[posto - 1]}` : '';
    if (location.hash !== hash) history.replaceState(history.state, '', location.pathname + location.search + hash);
  }

  function fermaMedia() {
    root.querySelectorAll('video, audio').forEach((m) => /** @type {HTMLMediaElement} */ (m).pause());
    for (const v of locandine.keys()) v.controls = inFila;
  }

  const segnaGiro = (si) => document.documentElement.toggleAttribute('data-gira', si);

  // --- A sheet in the air ---------------------------------------------------

  /** Lifts the sheet towards the next (1) or the previous (−1) pages; false at either end. */
  function alza(verso) {
    concludi();
    const g = giri();
    const basso = Math.min(g, g + verso);
    if (inFila || basso < 0 || basso >= giriMassimi(ultima, doppia)) return false;
    fermaMedia();
    segnaGiro(true);
    const rigido = basso === 0;
    const sotto = lati(basso);
    const sopra = lati(basso + 1);
    // Both are in place before they are copied: the page that comes was hidden until now.
    stendi(sopra.sinistra, sopra.destra);
    const bordo = rigido ? parseFloat(getComputedStyle(libro).getPropertyValue('--bordo')) : 0;
    const { largo, alto } = misura;
    const foglio = creaFoglio({
      libro,
      posto: { sinistra: largo, alto: -bordo, largo: largo + bordo, altezza: alto + 2 * bordo },
      fronte: sotto.destra,
      retro: rigido ? retroCopertina : doppia ? sopra.sinistra : null,
      strisce: largo > 420 ? 16 : 10,
      rigido,
      figuraDi,
    });
    stendi(rigido ? null : sotto.sinistra, sopra.destra);
    libro.classList.toggle('libro--chiuso', rigido);
    giro = { basso, verso, p: verso > 0 ? 0 : 1, piega: 0, foglio, quadro: 0 };
    muovi(giro.p);
    return true;
  }

  function muovi(p, piega = 0) {
    if (!giro) return;
    giro.p = p;
    giro.piega = piega;
    const orlo = giro.foglio.imposta(p, giro.verso, piega);
    // Nothing at the spine, or the shade would jump from one page to the other.
    const lontano = Math.abs(orlo);
    const largo = Math.min(1, lontano + 0.2 * Math.min(1, 2 * lontano));
    velo.style.transform = `scaleX(${(orlo < 0 ? -largo : largo).toFixed(3)})`;
    velo.style.opacity = (0.75 * Math.min(1, 7 * p, 7 * (1 - p))).toFixed(3);
    segnaLetto(giro.basso + p);
    if (giro.basso === 0) {
      centra(p);
      apertura(Math.max(0, -orlo));
    }
  }

  /** The sheet comes to rest where `giro` was going, or where it came from. */
  function deponi(gira) {
    if (!giro) return;
    const { basso, verso, foglio, quadro } = giro;
    cancelAnimationFrame(quadro);
    giro = null;
    const g = gira === verso > 0 ? basso + 1 : basso;
    if (g !== giri()) arrivaA(g);
    posa();
    foglio.togli();
    segnaGiro(false);
    if (daMisurare) misuraTavolo();
  }

  function arrivaA(g) {
    posto = postoDi(g, doppia);
    scriviIndirizzo();
    scriviPosto();
  }

  /** Moves the sheet by itself to the end of its turn, or back. */
  function porta(va, ms, dolce) {
    if (!giro) return;
    cancelAnimationFrame(giro.quadro);
    const { p: da, piega, verso } = giro;
    const fine = va === verso > 0 ? 1 : 0;
    let inizio = 0;
    giro.gira = va;
    const passo = (ora) => {
      if (!giro) return;
      inizio ||= ora;
      const t = Math.min(1, (ora - inizio) / ms);
      const e = dolce(t);
      muovi(da + (fine - da) * e, piega * (1 - e));
      if (t < 1) giro.quadro = requestAnimationFrame(passo);
      else {
        const resto = coda;
        deponi(va);
        coda = resto; // measuring the table forgets it
        prosegui();
      }
    };
    giro.quadro = requestAnimationFrame(passo);
  }

  /** What moves by itself, sheet or book, gets there sooner. */
  function affretta() {
    arrivo?.updatePlaybackRate(3);
    if (!giro || giro.gira === undefined || giro.fretta) return;
    giro.fretta = true;
    const manca = giro.gira === giro.verso > 0 ? 1 - giro.p : giro.p;
    // The more turns are waiting, the quicker each.
    porta(giro.gira, Math.max(120, (100 + (FRETTA_MS - 100) * manca) / Math.max(1, Math.abs(coda))), frena);
  }

  /** The next of the turns asked for in the meantime. */
  function prosegui() {
    const verso = Math.sign(coda);
    const resto = coda - verso;
    coda = 0;
    if (verso === 0) return;
    gira(verso);
    if (!giro || resto === 0) return;
    coda = resto;
    affretta();
  }

  /** Whatever is moving ends now. */
  function concludi() {
    coda = 0;
    arrivo?.finish();
    arrivo = null;
    if (giro) deponi(giro.gira ?? false);
  }

  const lento = (t) => (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);
  const frena = (t) => 1 - (1 - t) ** 3;

  function gira(verso) {
    if (mano?.preso && giro) return; // that sheet is in the visitor's hand
    const g = giri() + coda + verso;
    if (inFila || g < 0 || g > giriMassimi(ultima, doppia)) return;
    if (giro || arrivo) {
      // Never cut short: it lands, quickly, and then the next one turns.
      coda += verso;
      affretta();
      return;
    }
    if (calma.matches) {
      fermaMedia();
      arrivaA(g);
      posa();
      return;
    }
    if (!alza(verso)) return;
    arrivaA(g);
    porta(true, GIRO_MS, lento);
  }

  /** Opens the book at page `n`; only a step to the next or previous sheet turns. */
  function apri(n) {
    const passi = giriDi(n, doppia) - giri() - coda;
    if (Math.abs(passi) === 1) return gira(passi);
    if (passi === 0) return;
    concludi();
    fermaMedia();
    arrivaA(giriDi(n, doppia));
    posa();
  }

  // --- The finger and the mouse ---------------------------------------------

  const occupata = () => document.querySelector('dialog[open]') !== null;
  /** @type {{ id: number, x: number, y: number, preso: boolean, attende: number, orlo: number, tracce: [number, number][] } | null} */
  let mano = null;

  tavolo.addEventListener('pointerdown', (e) => {
    if (mano?.preso) return;
    mano = null;
    if (!e.isPrimary || e.button !== 0 || inFila || occupata() || paginaIngrandita() || !(e.target instanceof Element)) return;
    if (e.target.closest('button, a, input, video, audio, summary')) return;
    if (e.pointerType !== 'mouse' && e.clientX < LATO_TELEFONO_PX) return;
    mano = { id: e.pointerId, x: e.clientX, y: e.clientY, preso: false, attende: 0, orlo: 0, tracce: [] };
  });

  tavolo.addEventListener('pointermove', (e) => {
    if (!mano || mano.id !== e.pointerId) return;
    const dx = e.clientX - mano.x;
    const dy = e.clientY - mano.y;
    if (!mano.preso) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) mano = null;
      if (Math.abs(dx) < 7 || Math.abs(dx) < Math.abs(dy) * 1.2 || !mano) return;
      const verso = dx < 0 ? 1 : -1;
      if (giro || arrivo) {
        // The sheet before this one has to land first; the finger takes the next one then.
        mano.attende = verso;
        affretta();
        return;
      }
      if (calma.matches || !alza(verso)) {
        if (calma.matches) gira(verso);
        mano = null;
        return;
      }
      mano.preso = true;
      mano.x = e.clientX; // the paper starts from where it lies, with no jump
      tavolo.setPointerCapture(e.pointerId);
    }
    if (!giro) return;
    mano.tracce = [...mano.tracce.filter(([t]) => e.timeStamp - t < 90), [e.timeStamp, e.clientX]];
    const partenza = giro.verso > 0 ? 1 : doppia ? -1 : RIENTRO;
    mano.orlo = Math.max(-1, Math.min(1, partenza + ((e.clientX - mano.x) * TIRO) / misura.largo));
    const opzioni = { verso: giro.verso, rigido: giro.basso === 0 };
    const p = giroPerOrlo(mano.orlo, opzioni);
    const piega = Math.max(-1, Math.min(1, dy / (misura.alto * 0.5)));
    cancelAnimationFrame(giro.quadro);
    giro.quadro = requestAnimationFrame(() => muovi(p, piega));
    giro.meta = p;
  });

  function lascia(e, annullata) {
    if (!mano || mano.id !== e.pointerId) return;
    const { preso, attende, orlo, tracce } = mano;
    mano = null;
    if (!preso && attende && !annullata) gira(attende);
    if (!preso || !giro) return;
    cancelAnimationFrame(giro.quadro);
    const { verso } = giro;
    muovi(giro.meta ?? giro.p, giro.piega);
    const [prima, dopo] = [tracce[0], tracce[tracce.length - 1]];
    const ms = prima && dopo ? dopo[0] - prima[0] : 0;
    const fermo = dopo ? e.timeStamp - dopo[0] > 80 : true;
    const spinta = ms > 0 && !fermo ? ((prima[1] - dopo[1]) / misura.largo / ms) * 1000 * verso : 0;
    const fatto = verso > 0 ? (1 - orlo) / (doppia ? 2 : 1.3) : doppia ? (orlo + 1) / 2 : (orlo - RIENTRO) / 1.3;
    const va = !annullata && siGira(fatto, spinta);
    const manca = va === verso > 0 ? 1 - giro.p : giro.p;
    if (va) arrivaA(giri() + verso);
    porta(va, 220 + 620 * manca, frena);
  }
  tavolo.addEventListener('pointerup', (e) => lascia(e, false));
  tavolo.addEventListener('pointercancel', (e) => lascia(e, true));
  // The mouse must not drag a picture or a text away instead.
  tavolo.addEventListener('dragstart', (e) => e.preventDefault());

  // --- The table's size and the arrival -------------------------------------

  let larghezza = 0;

  function misuraTavolo() {
    // A video that fills the screen changes the table's size: leave the book alone.
    if (inFila || document.fullscreenElement) return;
    const { x, sopra, sotto } = margini(tavolo.clientWidth);
    const largo = tavolo.clientWidth - x;
    const alto = tavolo.clientHeight - sopra - sotto;
    if (largo <= 0 || alto <= 0) return;
    // Only the height, by a little (the phone's address bar): the turn goes on.
    daMisurare = giro !== null && tavolo.clientWidth === larghezza;
    if (daMisurare) return;
    larghezza = tavolo.clientWidth;
    concludi();
    doppia = conDuePagine(largo, alto);
    posto = postoDi(giri(), doppia);
    misura = misuraPagina(largo, alto, doppia);
    libro.style.width = `${misura.largo * 2}px`;
    libro.style.height = `${misura.alto}px`;
    libro.style.perspectiveOrigin = doppia ? '50% 40%' : '75% 40%';
    for (const f of facce) f.classList.remove('faccia--sinistra', 'faccia--destra');
    posa();
    scriviPosto();
  }

  /** The book as one comes up to it: seen from the chair first, then from above. @type {Animation | null} */
  let arrivo = null;

  function arriva() {
    if (calma.matches || posto > 0 || !libro.animate) return;
    segnaGiro(true);
    libro.style.transformOrigin = '75% 60%';
    arrivo = libro.animate(
      { transform: ['perspective(1300px) translateY(16%) rotateX(52deg) scale(0.62)', 'perspective(1300px) translateY(0) rotateX(0deg) scale(1)'], opacity: [0, 1, 1, 1] },
      { duration: ARRIVO_MS, easing: 'cubic-bezier(.3,.1,.2,1)' },
    );
    arrivo.onfinish = () => {
      if (!arrivo) return; // cut short: something else is moving by now
      arrivo = null;
      segnaGiro(false);
      prosegui();
    };
  }

  // --- Everything on one page -----------------------------------------------

  function mettiInFila(si) {
    // The page being read, asked before the layout changes.
    const alta = si ? 0 : articoli.findIndex((a) => a.getBoundingClientRect().bottom > innerHeight / 3);
    const inCima = scrollY < 80;
    concludi();
    inFila = si;
    fermaMedia();
    root.classList.toggle('diario--fila', si);
    modo.textContent = si ? testi.sfoglia : testi.leggi;
    for (const id of attese.keys()) smettiLettura(id);
    if (si) {
      articoli.forEach((a) => {
        a.inert = false;
        a.removeAttribute('tabindex');
        a.style.removeProperty('--foto');
        delete a.dataset.adattata;
        fila.append(a);
        guardaFoto(a);
        if (a.lastElementChild) fineVista.observe(a.lastElementChild);
      });
      scriviLette();
      if (posto > 0) articoli[posto - 1].scrollIntoView();
      else scrollTo(0, 0);
    } else {
      // The book opens at the page that was being read.
      posto = inCima ? 0 : alta < 0 ? ultima : alta + 1;
      fineVista.disconnect();
      inVista.clear();
      articoli.forEach((a, i) => {
        a.inert = true;
        facce[i].append(a);
      });
      scrollTo(0, 0);
      misuraTavolo();
      scriviIndirizzo();
    }
  }

  // --- The visitor ----------------------------------------------------------

  /** The page the address names; 0, the cover, for any other. */
  const daIndirizzo = () => ids.indexOf(location.hash.replace(/^#diario-/, '')) + 1;

  function vaiAllIndirizzo() {
    const n = daIndirizzo();
    if (n > 0 && !inFila) apri(n);
  }

  indietro.addEventListener('click', () => gira(-1));
  avanti.addEventListener('click', () => gira(1));
  trova('apri').addEventListener('click', () => {
    gira(1);
    avanti.focus({ preventScroll: true }); // the cover's own button is gone
  });
  daLeggere.addEventListener('click', () => apri(primaDaLeggere(ids, prefs.state.diario, idAperti()) + 1));
  modo.addEventListener('click', () => mettiInFila(!inFila));

  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || occupata()) return;
    if (e.target instanceof Element && e.target.closest('input, textarea, select, video, audio, [contenteditable]')) return;
    if (e.key === 'ArrowRight') gira(1);
    else if (e.key === 'ArrowLeft') gira(-1);
  });

  for (const a of articoli) {
    a.addEventListener('scroll', () => continua(a), { passive: true });
    a.querySelector('details')?.addEventListener('toggle', () => continua(a));
  }

  addEventListener('hashchange', vaiAllIndirizzo);
  addEventListener(EVENTO_PREFERENZE, scriviLette);
  addEventListener('storage', scriviLette);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (inFila) inVista.forEach(aspettaLettura);
    else leggiAperte();
  });

  const daStudio = location.hash === ARRIVO_STUDIO;
  posto = daStudio ? 1 : daIndirizzo();
  for (const a of articoli) a.inert = true;
  misuraTavolo();
  if (daStudio) scriviIndirizzo();
  root.dataset.pronto = '';
  arriva();
  new ResizeObserver(misuraTavolo).observe(tavolo);
  // The handwriting changes how much fits on a page.
  document.fonts?.ready.then(() => {
    for (const a of articoli) delete a.dataset.adattata;
    if (!inFila && !giro && !arrivo) posa();
  });
}
