// The way from the hall into a room, on foot (ADR-024): where the visitor stands and looks at
// each moment, and what the screen shows of it. Pure functions, no DOM.
//
// Hall coordinates (sala.mjs): cm, X right, Y up, Z ahead, yaw in radians, positive to the left.
import { EASINGS } from './corridoio-geometry.mjs';

const limita = (v) => Math.min(1, Math.max(0, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const dolce = (t) => EASINGS.easeInOutSine(limita(t));
/** 0 before `da`, 1 after `a`, smooth between. */
export const tra = (t, da, a) => dolce((t - da) / (a - da));

/** A point between two, leaving along `ta` and arriving along `tb`. */
const hermite = (a, b, ta, tb, t) => {
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * a + (t3 - 2 * t2 + t) * ta + (3 * t2 - 2 * t3) * b + (t3 - t2) * tb;
};

const PASSI = 120;

/**
 * The walk through a side door: straight ahead at first, through the middle of the opening, and round to `arrivo`.
 * @param {{ porta: { x: number, z: number }, arrivo: { x: number, z: number }, versoPorta: number, sguardo: number }} o
 *   `versoPorta`: the direction in the doorway (radians from straight ahead); `sguardo`: how far the eyes turn
 * @returns {(s: number) => { x: number, y: number, z: number, yaw: number }} at a share of the distance walked
 */
export function camminata({ porta, arrivo, versoPorta, sguardo }) {
  const lato = Math.sign(porta.x);
  const prima = Math.hypot(porta.x, porta.z);
  const dopo = Math.hypot(arrivo.x - porta.x, arrivo.z - porta.z);
  const dir = [lato * Math.sin(versoPorta), Math.cos(versoPorta)];
  const punti = [];
  for (let i = 0; i <= PASSI; i++) {
    const t = i / PASSI;
    punti.push([hermite(0, porta.x, 0, dir[0] * prima, t), hermite(0, porta.z, prima, dir[1] * prima, t)]);
  }
  for (let i = 1; i <= PASSI; i++) {
    const t = i / PASSI;
    punti.push([hermite(porta.x, arrivo.x, dir[0] * dopo, 0, t), hermite(porta.z, arrivo.z, dir[1] * dopo, dopo * 0.6, t)]);
  }
  const strada = [0];
  for (let i = 1; i < punti.length; i++) strada.push(strada[i - 1] + Math.hypot(punti[i][0] - punti[i - 1][0], punti[i][1] - punti[i - 1][1]));
  const tutta = strada.at(-1);
  const soglia = strada[PASSI] / tutta;
  return Object.assign(
    (s) => {
      const m = limita(s) * tutta;
      let i = 1;
      while (i < strada.length - 1 && strada[i] < m) i++;
      const q = (m - strada[i - 1]) / (strada[i] - strada[i - 1]);
      // The eyes go to the door first, and leave it for the room once it is reached.
      const yaw = -lato * sguardo * (s < soglia ? tra(s, 0, soglia * 0.95) : 1 - tra(s, soglia * 0.95, 1));
      return { x: lerp(punti[i - 1][0], punti[i][0], q), y: 0, z: lerp(punti[i - 1][1], punti[i][1], q), yaw };
    },
    { soglia },
  );
}

/** The walk through the middle door: straight on. */
export function diritto(arrivo) {
  return Object.assign((s) => ({ x: arrivo.x * limita(s), y: 0, z: arrivo.z * limita(s), yaw: 0 }), { soglia: 0.5 });
}

/** From one view ({ f, x, y }: focal length and vanishing point in px) to another. */
export function vistaTra(a, b, t) {
  return { f: Math.exp(lerp(Math.log(a.f), Math.log(b.f), t)), x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
}

/** The hall picture's view as the page shows it. */
export function vistaSala(o, immagine) {
  return { f: o.fuoco * immagine.width, x: immagine.left + o.punto[0] * immagine.width, y: immagine.top + o.punto[1] * immagine.height };
}
