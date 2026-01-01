// The corridors' geckos and butterflies on the first screen (0.8-T7, D350).
// The same clients and drawings as on the walls of the two galleries
// (gechi-client.mjs, farfalle-passaggio-client.mjs), with the first screen's own
// places: the butterflies cross from left to right, the geckos climb the house
// on routes measured on the painting. Each also has a pencil copy of itself, so
// it is sketched while the house is, and coloured when the house is. Loaded
// while the drawing plays, and only then: never under reduced motion, nor on a
// visit without the drawing.
import scena from '../data/corridoio-scena.json';
import { mulberry32, randomSeed } from './animali.mjs';
import { computeCoverPlacement } from './draw-cover.mjs';
import { createPassaggio } from './farfalle-passaggio-client.mjs';
import { createGechi } from './gechi-client.mjs';
import { gechiSulDipinto, pianoFarfalle, ritaglio, vistaDipinto } from './home-animali.mjs';
import { HOME_REVEAL } from './home-reveal-config.mjs';

const CHIARO = '#fffdf8'; // the paper inside a sketched outline

/** Adds to each drawing of `el` its pencil copy: outlines that draw themselves, no colours. */
function schizza(el) {
  const { colore } = HOME_REVEAL.matita;
  for (const svg of el.querySelectorAll('svg')) {
    const copia = svg.cloneNode(true);
    copia.classList.add('schizzo');
    copia.querySelector('defs')?.remove();
    for (const forma of copia.querySelectorAll('path')) {
      const zampa = forma.getAttribute('fill') === 'none';
      if (!zampa) forma.setAttribute('fill', CHIARO);
      forma.setAttribute('stroke', colore);
      forma.setAttribute('stroke-width', zampa ? '2.6' : '2.2');
      forma.setAttribute('pathLength', '1');
    }
    for (const forma of copia.querySelectorAll('circle, ellipse')) {
      // The soft spots on the skin and the wings are colour, not line.
      if (Number(forma.getAttribute('opacity') ?? 1) < 0.5) forma.remove();
      else forma.setAttribute('fill', colore);
    }
    svg.after(copia);
  }
}

export function createHomeAnimali(root, { seed = randomSeed() } = {}) {
  const parete = root.querySelector('[data-reveal-gechi]');
  const cielo = root.querySelector('[data-reveal-farfalle]');
  const { sourceSize, crop, animali } = HOME_REVEAL;
  const rng = mulberry32(seed);

  let size;
  let posto;
  function misura() {
    size = { width: root.clientWidth, height: root.clientHeight };
    posto = computeCoverPlacement(sourceSize.width, sourceSize.height, size.width, size.height, crop.x, crop.y);
  }
  misura();
  // The geckos are seen only on their wall: past its edge they go under the roof or round the corner.
  const ritaglia = () => {
    parete.style.clipPath = ritaglio(posto, animali.muri[orientamento]);
  };
  // Chosen once: turning the phone does not move a gecko to another wall.
  const orientamento = size.width >= size.height ? 'orizzontale' : 'verticale';
  const dipinto = gechiSulDipinto(animali.geco, animali.percorsi[orientamento], scena.gechi.lengthCm, sourceSize);

  const gechi = createGechi(parete, { config: scena.gechi, view: () => vistaDipinto(posto, size, dipinto), decora: schizza });
  const farfalle = createPassaggio(cielo, { config: animali.farfalle, frame: () => ({ W: size.width, H: size.height }), decora: schizza });
  new ResizeObserver(() => {
    misura();
    ritaglia();
    gechi.redraw();
  }).observe(root);

  ritaglia();

  return {
    farfalle: () => farfalle.startPlan(pianoFarfalle(animali.farfalle, scena.farfalle.colours, orientamento, size, rng)),
    geco: (i) => gechi.startRoutes(rng, [dipinto.routes[i]]),
    colora() {
      for (const strato of [parete, cielo]) strato.classList.add('home-reveal__animali--colore');
    },
  };
}
