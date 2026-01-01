// The swipe hint of the hall on a phone (0.9.2-T8, D462): one arrow leaves a room's tile, slides over
// the floor into its door and draws its tail in after it. Here is only the geometry, in pixels of the
// scene; ingresso-client.mjs says when.

/** How long one arrow takes, and how much later the next one leaves. */
export const STRISCIATA_MS = 1500;
export const STRISCIATA_PASSO_MS = 1000;
/** The arrow as reduced motion shows it: still, from the tile to the door. */
export const FERMA = { coda: 0.12, punta: 0.94, opacita: 0.85 };

const PASSI = 18;
const morbido = (q) => {
  const x = Math.min(1, Math.max(0, q));
  return x * x * (3 - 2 * x);
};

/** Where the arrow is at `q` (0 to 1): its tail and its point along the way, and how visible it is. */
export function momento(q) {
  return {
    coda: 0.92 * morbido((q - 0.38) / 0.62),
    punta: morbido(q / 0.72),
    opacita: Math.min(1, q / 0.08) * (1 - morbido((q - 0.8) / 0.2)),
  };
}

/** The way from a tile to its door: up from the tile first, then bending into the opening. */
export function via(da, a) {
  const c = { x: da.x + (a.x - da.x) * 0.15, y: da.y + (a.y - da.y) * 0.6 };
  return (t) => {
    const u = 1 - t;
    return {
      x: u * u * da.x + 2 * u * t * c.x + t * t * a.x,
      y: u * u * da.y + 2 * u * t * c.y + t * t * a.y,
      dx: 2 * u * (c.x - da.x) + 2 * t * (a.x - c.x),
      dy: 2 * u * (c.y - da.y) + 2 * t * (a.y - c.y),
    };
  };
}

/**
 * The arrow's outline between two points of its way: wide near the visitor, narrow at the door, as
 * the floor's tiles are.
 * @returns {{ d: string, coda: {x:number,y:number}, punta: {x:number,y:number} }}
 */
export function freccia(strada, { coda, punta }, { vicino = 24, lontano = 11 } = {}) {
  const largo = (t) => vicino + (lontano - vicino) * t;
  const lato = (t, meta) => {
    const p = strada(t);
    const l = Math.hypot(p.dx, p.dy) || 1;
    return `${(p.x - (p.dy / l) * meta).toFixed(1)} ${(p.y + (p.dx / l) * meta).toFixed(1)}`;
  };
  const inizio = strada(coda);
  const fine = strada(punta);
  const l = Math.hypot(fine.dx, fine.dy) || 1;
  const testa = largo(punta) * 1.5;
  const cima = { x: fine.x + (fine.dx / l) * testa, y: fine.y + (fine.dy / l) * testa };
  const sinistra = [];
  const destra = [];
  for (let i = 0; i <= PASSI; i += 1) {
    const q = i / PASSI;
    const t = coda + (punta - coda) * q;
    // The tail starts thin, like a brush stroke.
    const meta = (largo(t) / 2) * (0.35 + 0.65 * q);
    sinistra.push(lato(t, meta));
    destra.unshift(lato(t, -meta));
  }
  const punti = [...sinistra, lato(punta, testa), `${cima.x.toFixed(1)} ${cima.y.toFixed(1)}`, lato(punta, -testa), ...destra];
  return { d: `M${punti.join('L')}Z`, coda: { x: inizio.x, y: inizio.y }, punta: cima };
}
