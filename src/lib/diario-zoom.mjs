// From the open diary in the studio down into the book (0.9-T17, D242): the
// room comes closer around it, the book tips up until it is seen from above,
// and the table takes the place of the room. The book drawn here is the one of
// /diario, laid where that page will lay it, so the change of page is not seen.
import { ARRIVO_STUDIO, conDuePagine, margini, misuraPagina } from './diario-libro.mjs';

const ZOOM_MS = 1700;
/** How far back the book leans while it lies on the studio's table (degrees). */
const PIEGA = 60;

const LIBRO = `
  <div class="libro__ombra"></div>
  <div class="libro__piatto libro__piatto--sx"></div>
  <div class="libro__piatto libro__piatto--dx"></div>
  <div class="libro__piede"></div>
  <div class="libro__taglio libro__taglio--sx"></div>
  <div class="libro__taglio libro__taglio--dx"></div>
  <div class="faccia faccia--sinistra"></div>
  <div class="faccia faccia--destra"></div>`;

/** Where /diario will put its book, in this window: the same sums as diario-client.mjs. */
export function libroInArrivo({ largo, alto }) {
  const stretto = largo <= 480;
  // On a wide screen the table takes the whole height; else the two bars are above and below it.
  const [barra, comandi] = largo >= 1100 ? [0, 0] : [stretto ? 50 : 52, 72];
  const { x, sopra, sotto } = margini(largo);
  const [l, a] = [largo - x, Math.max(alto - barra - comandi, 368) - sopra - sotto];
  const doppia = conDuePagine(l, a);
  const pagina = misuraPagina(l, a, doppia);
  return {
    ...pagina,
    sinistra: doppia ? largo / 2 - pagina.largo : (largo - pagina.largo) / 2 - pagina.largo,
    sopra: barra + sopra + (a - pagina.alto) / 2,
    doppia,
  };
}

/** @param {{ link: HTMLAnchorElement, stanza: HTMLElement, scena: HTMLElement }} o the diary, the studio, what comes closer */
export function initDiarioZoom({ link, stanza, scena }) {
  const calma = matchMedia('(prefers-reduced-motion: reduce)');
  /** @type {{ velo: HTMLElement, mosse: Animation[] } | null} */
  let corso = null;

  // The pictures of the book are there before they are needed.
  const prepara = () => {
    const prova = document.createElement('div');
    prova.className = 'zoom-diario zoom-diario--prova tavolo-diario';
    prova.innerHTML = `<div class="libro">${LIBRO}<div class="faccia faccia--sinistra risguardo"></div></div>`;
    prova.setAttribute('aria-hidden', 'true');
    stanza.append(prova);
    setTimeout(() => prova.remove(), 4000);
  };
  if (!calma.matches) (window.requestIdleCallback ?? ((f) => setTimeout(f, 2500)))(prepara);

  function rimetti() {
    corso?.mosse.forEach((m) => m.cancel());
    corso?.velo.remove();
    corso = null;
  }

  link.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (link.target === '_blank' || calma.matches || !scena.animate) return;
    e.preventDefault();
    const vai = () => location.assign(`${link.pathname}${ARRIVO_STUDIO}`);
    if (corso) return vai(); // a second tap does not wait

    const prefetch = document.createElement('link');
    prefetch.rel = 'prefetch';
    prefetch.href = link.pathname;
    document.head.append(prefetch);

    // What /diario has under the header; the page may be scrolled here, never there.
    const testata = document.querySelector('header')?.offsetHeight ?? 0;
    const piede = document.querySelector('footer')?.offsetHeight ?? 0;
    const campo = { left: 0, top: Math.max(0, testata - scrollY) };
    const disegno = /** @type {HTMLElement} */ (link.querySelector('img')).getBoundingClientRect();
    // The book is the upper part of the drawing where it lies on a stool.
    const libroAlto = Math.min(disegno.height, disegno.width * 0.35);
    const da = { x: disegno.left + disegno.width / 2 - campo.left, y: disegno.top + libroAlto / 2 - campo.top };
    const fine = libroInArrivo({ largo: document.documentElement.clientWidth, alto: innerHeight - testata - piede });
    const centro = { x: fine.sinistra + fine.largo, y: fine.sopra + fine.alto / 2 + testata - campo.top };
    const scala = (disegno.width * 0.94) / (fine.largo * 2);

    const velo = document.createElement('div');
    velo.className = 'zoom-diario';
    velo.setAttribute('aria-hidden', 'true');
    velo.innerHTML = `<div class="zoom-diario__tavolo tavolo-diario"></div><div class="libro">${LIBRO}</div>`;
    const [tavolo, libro] = /** @type {HTMLElement[]} */ ([...velo.children]);
    if (fine.doppia) libro.querySelector('.faccia--sinistra')?.classList.add('risguardo');
    Object.assign(libro.style, { left: `${fine.sinistra}px`, top: `${centro.y - fine.alto / 2}px`, width: `${fine.largo * 2}px`, height: `${fine.alto}px` });
    // The footer stays, where it is in view.
    const sotto = document.querySelector('footer')?.getBoundingClientRect().top ?? innerHeight;
    velo.style.top = `${campo.top}px`;
    velo.style.bottom = `${Math.max(0, innerHeight - sotto)}px`;
    document.body.append(velo);

    const tempo = { duration: ZOOM_MS, easing: 'cubic-bezier(.55,0,.2,1)', fill: /** @type {const} */ ('forwards') };
    const [dx, dy] = [da.x - centro.x, da.y - centro.y];
    // Book and room keep the same point and the same pace: one camera.
    // The room keeps its own transform and origin, so its way is put right here.
    const attorno = /** @type {HTMLElement} */ (scena.offsetParent).getBoundingClientRect();
    const [ox, oy] = getComputedStyle(scena).transformOrigin.split(' ').map(parseFloat);
    const k = 1 / scala;
    const vx = -dx + (1 - k) * (da.x + campo.left - attorno.left - scena.offsetLeft - ox);
    const vy = -dy + (1 - k) * (da.y + campo.top - attorno.top - scena.offsetTop - oy);
    const mosse = [
      libro.animate({ transform: [`translate(${dx}px, ${dy}px) scale(${scala}) perspective(1500px) rotateX(${PIEGA}deg)`, 'translate(0px, 0px) scale(1) perspective(1500px) rotateX(0deg)'] }, tempo),
      scena.animate({ translate: ['0px 0px', `${vx}px ${vy}px`], scale: ['1', `${k}`] }, tempo),
      tavolo.animate({ opacity: [0, 0, 1, 1], offset: [0, 0.2, 0.62, 1] }, { ...tempo, easing: 'linear' }),
      ...[...stanza.children].filter((c) => c !== velo && !c.contains(scena) && c !== scena).map((c) => c.animate({ opacity: [1, 0] }, { duration: 350, fill: 'forwards' })),
    ];
    const nome = link.querySelector('.studio-diario__nome');
    if (nome) mosse.push(nome.animate({ opacity: [1, 0] }, { duration: 250, fill: 'forwards' }));
    corso = { velo, mosse };
    mosse[0].onfinish = vai;
  });

  // Back from the diary the browser may show this page just as it was left.
  addEventListener('pageshow', (e) => e.persisted && rimetti());
}
