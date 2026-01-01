// Drives the home reveal and the "Entra" zoom-and-mist transition (0.2-T10).
// The reveal (0.8-T7c, D346) is a hand sketch: pencil strokes found in the
// painting when the site is built (scripts/generate-reveal-stages.mjs) are drawn
// one over the other in time, the house first, and the colour spreads under them
// like a wash before the last ones are finished; then the pencil fades.
// Three layers do it cheaply: the painting itself (an <img>), over it a tiny
// paper-white canvas, stretched by CSS, in which the wash opens soft holes, and
// on top a canvas that only ever gets the few new bits of stroke of each frame.
// Progressive enhancement: the markup it attaches to already shows the
// finished frame and an active "Entra" link by default, so a visitor with
// JavaScript disabled sees a working page regardless of anything in this
// module.
import gsap from 'gsap';
import { forgetReveal, hasSeenReveal, markRevealSeen } from './reveal-storage.mjs';
import { shouldSkipReveal, shouldSkipTransition } from './reveal-motion.mjs';
import { computeCoverPlacement } from './draw-cover.mjs';
import { QUOTE_FASI } from './home-reveal-fasi.mjs';
import { avanzamento, macchie, preparaTratti, pressione } from './schizzo.mjs';
import { hashSeed } from './strokes.mjs';
import { HOME_REVEAL } from './home-reveal-config.mjs';
import { runFadeTransition, runZoomTransition, defaultNavigate, watchBackNavigation } from './scene-transition.mjs';

function prefersReducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const MAX_DPR = 2; // a pencil line gains nothing beyond this, and a phone pays for it
const VELO_LATO = 160; // the long side of the wash's canvas, in pixels

export function initHomeReveal(root) {
  const canvas = root.querySelector('[data-reveal-canvas]');
  const velo = root.querySelector('[data-reveal-velo]');
  const skipButton = root.querySelector('[data-reveal-skip]');
  const entraLink = root.querySelector('[data-entra-link]');
  const mist = root.querySelector('[data-entra-mist]');
  const rivedi = root.querySelector('[data-reveal-rivedi]');
  const strati = root.querySelectorAll('[data-reveal-gechi], [data-reveal-farfalle]');
  const finalImg = root.querySelector('[data-reveal-final]');

  if (!canvas || !velo || !skipButton || !entraLink || !finalImg) {
    document.documentElement.classList.remove('reveal-pending');
    return;
  }

  const { focal, crop } = HOME_REVEAL;
  const reduced = prefersReducedMotion();
  const seenAlready = hasSeenReveal();

  wireEntra();
  // 0.9.2-T1: the opening again. The page starts over as on a first visit, so there is one way
  // to play it. Not offered to whoever asks for less motion: it is all movement.
  rivedi?.addEventListener('click', () => {
    forgetReveal();
    location.reload();
  });

  // 0.2-T14: back/forward-cache restore after the Entra zoom leaves the
  // final frame scaled, brightened and mist-covered — reset it to idle.
  watchBackNavigation({ gsap, target: finalImg, mist, root, onReset: () => mostraAnimali(true) });

  if (shouldSkipReveal({ prefersReducedMotion: reduced, hasSeenReveal: seenAlready })) {
    skipButton.hidden = true;
    activateEntra();
    return;
  }

  // The page's inline script gave up waiting for this one, or "Salta" was already
  // pressed, and the finished frame shows (0.8-T7b): a drawing now would take the house away again.
  if (!document.documentElement.classList.contains('reveal-pending')) {
    skipButton.hidden = true;
    activateEntra();
    return;
  }
  document.documentElement.dataset.reveal = 'avviato';

  disableEntra();

  // revealing/timeline/skip/finish live here, not inside playReveal(), so
  // "Salta" and a tap on the scene work immediately — even while the strokes
  // are still loading, before the paint timeline exists.
  let revealing = true;
  let timeline = null;
  let fermaColore = null;
  let coloraAnimali = () => {};

  skipButton.addEventListener('click', (event) => {
    event.stopPropagation();
    skip();
  });
  root.addEventListener('click', () => {
    if (revealing) skip();
  });

  function skip() {
    if (!revealing) return;
    if (timeline) timeline.kill();
    if (fermaColore) fermaColore();
    finish();
  }

  function finish() {
    if (!revealing) return;
    revealing = false;
    coloraAnimali();
    gsap.to([canvas, velo], {
      opacity: 0,
      duration: 0.3,
      onComplete: () => {
        for (const c of [canvas, velo]) {
          c.style.display = 'none';
          c.width = c.height = 0;
        }
      },
    });
    skipButton.hidden = true;
    activateEntra();
    markRevealSeen();
  }

  playReveal();

  async function playReveal() {
    // The drawing starts as soon as its strokes are here; the painting, a
    // larger file, is needed only when the colour comes in.
    const dipinto = decode(finalImg);
    dipinto.catch(() => {});
    const animali = import('./home-animali-client.mjs')
      .then((m) => {
        const a = m.createHomeAnimali(root);
        coloraAnimali = a.colora;
        return a;
      })
      .catch(() => null);
    let dati;
    try {
      const risposta = await fetch(canvas.dataset.revealCanvas);
      if (!risposta.ok) throw new Error(String(risposta.status));
      dati = await risposta.json();
    } catch {
      // The strokes failed to load: skip straight to the finished frame.
      finish();
      return;
    }

    // The visitor already hit "Salta" or tapped the scene while the strokes were
    // still loading: don't start a reveal that's already over.
    if (!revealing) return;

    const rect = root.getBoundingClientRect();
    const larghezza = Math.max(1, rect.width);
    const altezza = Math.max(1, rect.height);
    const unit = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const { sourceSize, matita, tempi } = HOME_REVEAL;
    const posto = computeCoverPlacement(sourceSize.width, sourceSize.height, larghezza, altezza, crop.x, crop.y);
    const tratti = preparaTratti(dati, posto, { larghezza, altezza, secondi: tempi.linee, quote: QUOTE_FASI, centro: HOME_REVEAL.casa });

    // The wash: paper with soft holes growing in it. At rest it is all paper, so the painting can be put under it.
    const scala = VELO_LATO / Math.max(larghezza, altezza);
    velo.width = Math.max(1, Math.round(larghezza * scala));
    velo.height = Math.max(1, Math.round(altezza * scala));
    const veloCtx = velo.getContext('2d');
    const centro = {
      x: Math.min(0.8, Math.max(0.2, (posto.x + HOME_REVEAL.casa.x * posto.width) / larghezza)),
      y: (posto.y + HOME_REVEAL.casa.y * posto.height) / altezza,
    };
    const bagnato = macchie(hashSeed(HOME_REVEAL.seed), larghezza, altezza, centro);
    const sfumatura = veloCtx.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (let i = 0; i <= 8; i++) sfumatura.addColorStop(i / 8, `rgba(0,0,0,${(0.5 + Math.cos((Math.PI * i) / 8) / 2).toFixed(3)})`);
    function stendi(p) {
      veloCtx.setTransform(1, 0, 0, 1, 0, 0);
      veloCtx.globalCompositeOperation = 'copy';
      // What no patch has reached thins out by itself towards the end.
      const resto = Math.min(1, Math.max(0, (1 - p) / 0.55));
      veloCtx.fillStyle = `rgba(255,255,255,${resto * resto * (3 - 2 * resto)})`;
      veloCtx.fillRect(0, 0, velo.width, velo.height);
      veloCtx.globalCompositeOperation = 'destination-out';
      veloCtx.fillStyle = sfumatura;
      for (const m of bagnato) {
        const q = Math.min(1, Math.max(0, (p - m.da) / 0.5));
        if (q <= 0) continue;
        const r = m.raggio * VELO_LATO * (0.35 + 0.65 * Math.sqrt(q));
        veloCtx.globalAlpha = q * q * (3 - 2 * q);
        veloCtx.setTransform(r, 0, 0, r, m.x * velo.width, m.y * velo.height);
        veloCtx.fillRect(-1, -1, 2, 2);
      }
      veloCtx.globalAlpha = 1;
    }
    stendi(0);
    velo.style.opacity = '1';

    canvas.width = Math.round(larghezza * unit);
    canvas.height = Math.round(altezza * unit);
    canvas.style.opacity = '1';
    const ctx = canvas.getContext('2d');
    ctx.scale(unit, unit);
    ctx.strokeStyle = matita.colore;
    ctx.lineCap = 'round';
    const spessore = Math.min(matita.massimo, Math.max(matita.minimo, posto.width * matita.quota));
    const inCorso = []; // { tratto, fatto: the last point reached }
    let prossimo = 0;
    function disegna(secondi) {
      while (prossimo < tratti.length && tratti[prossimo].da <= secondi) inCorso.push({ tratto: tratti[prossimo++], fatto: 0 });
      for (let i = inCorso.length - 1; i >= 0; i--) {
        const { tratto, fatto } = inCorso[i];
        const { punti } = tratto;
        const ultimo = punti.length / 2 - 1;
        const fino = avanzamento(tratto, secondi) * ultimo;
        let x = punti[Math.floor(fatto) * 2] + (punti[Math.min(ultimo, Math.floor(fatto) + 1) * 2] - punti[Math.floor(fatto) * 2]) * (fatto % 1);
        let y = punti[Math.floor(fatto) * 2 + 1] + (punti[Math.min(ultimo, Math.floor(fatto) + 1) * 2 + 1] - punti[Math.floor(fatto) * 2 + 1]) * (fatto % 1);
        for (let a = fatto; a < fino; ) {
          const b = Math.min(fino, Math.floor(a) + 1);
          const j = Math.min(ultimo - 1, Math.floor(a));
          const f = b - j;
          const nx = punti[j * 2] + (punti[j * 2 + 2] - punti[j * 2]) * f;
          const ny = punti[j * 2 + 1] + (punti[j * 2 + 3] - punti[j * 2 + 1]) * f;
          ctx.lineWidth = spessore * pressione(b / ultimo);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(nx, ny);
          ctx.stroke();
          x = nx;
          y = ny;
          a = b;
        }
        inCorso[i].fatto = fino;
        if (fino >= ultimo) inCorso.splice(i, 1);
      }
    }

    // The painting goes under the paper as soon as it is decoded, so it is ready when the first patch opens.
    let pronto = false;
    const sotto = dipinto.then(() => {
      if (!revealing) return;
      root.classList.add('home-reveal--sotto');
      pronto = true;
    });
    sotto.catch(() => finish()); // the frame itself failed to load: "Entra" must still work

    const orologio = { secondi: 0, colore: 0 };
    timeline = gsap.timeline();
    timeline.to(orologio, { secondi: tempi.linee, duration: tempi.linee, ease: 'none', onUpdate: () => disegna(orologio.secondi) }, 0);
    // On a slow connection the colour waits for the painting while the pencil goes on.
    const colore = gsap.timeline({ paused: true });
    colore.to(orologio, { colore: 1, duration: tempi.colore, ease: 'none', onUpdate: () => stendi(orologio.colore) }, 0);
    colore.to(canvas, { opacity: 0, duration: tempi.sfuma, ease: 'sine.inOut' }, tempi.colore - tempi.sfuma);
    timeline.call(() => {
      const via = () => revealing && colore.play();
      if (pronto) via();
      else sotto.then(via, () => {});
    }, undefined, tempi.coloreDa);
    // The geckos and butterflies (D350) are sketched with the house; without them the
    // drawing is the same. One at a time, so that no single frame has to make them all.
    const { gechiDa, percorsi } = HOME_REVEAL.animali;
    const conAnimali = (fai) => () => animali.then((a) => revealing && a && fai(a));
    timeline.call(conAnimali((a) => a.farfalle()), undefined, 0.1);
    for (const i of percorsi.orizzontale.keys()) timeline.call(conAnimali((a) => a.geco(i)), undefined, gechiDa[i]);
    colore.call(() => coloraAnimali(), undefined, HOME_REVEAL.animali.colorateDa);
    // The pencil is always done first (`coloreDa` + `colore` > `linee`): the end of the colour is the end.
    colore.eventCallback('onComplete', finish);
    fermaColore = () => colore.kill();
  }

  /** They leave at once when "Entra" is pressed: the zoom moves the painting, not them. */
  function mostraAnimali(si) {
    for (const s of strati) s.style.opacity = si ? '' : '0';
  }

  function disableEntra() {
    entraLink.setAttribute('aria-disabled', 'true');
    entraLink.setAttribute('tabindex', '-1');
    entraLink.classList.add('is-disabled');
  }

  function activateEntra() {
    entraLink.removeAttribute('aria-disabled');
    entraLink.removeAttribute('tabindex');
    entraLink.classList.remove('is-disabled');
    entraLink.classList.add('is-active');
    document.documentElement.classList.remove('reveal-pending');
    if (rivedi) rivedi.hidden = prefersReducedMotion();
  }

  function wireEntra() {
    entraLink.addEventListener('click', (event) => {
      if (entraLink.getAttribute('aria-disabled') === 'true') {
        event.preventDefault();
        return;
      }
      event.preventDefault();
      mostraAnimali(false);
      const destination = entraLink.getAttribute('href') ?? '/ingresso';
      if (shouldSkipTransition({ prefersReducedMotion: prefersReducedMotion() })) {
        runFadeTransition({ gsap, root, durationSeconds: 0.3, destination, navigate: defaultNavigate });
      } else {
        runZoomTransition({
          gsap,
          target: finalImg,
          mist,
          focal,
          durationSeconds: HOME_REVEAL.transitionSeconds,
          brightnessTo: HOME_REVEAL.zoomBrightness,
          destination,
          navigate: defaultNavigate,
        });
      }
    });
  }

  function decode(img) {
    if (!img) return Promise.resolve();
    if (typeof img.decode === 'function') return img.decode();
    if (img.complete) return Promise.resolve();
    return new Promise((resolve, reject) => {
      img.addEventListener('load', () => resolve(), { once: true });
      img.addEventListener('error', () => reject(new Error('image failed to load')), { once: true });
    });
  }
}
