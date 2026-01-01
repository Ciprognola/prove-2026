// In what order the house of the first screen is drawn (0.8-T7b): its roof
// and walls first, so it reads as a house at once, then its details, then the
// garden, the fences and the trees. Points are in % of the Esterno master; they
// are read off that picture, so a new master needs them measured again.

const px = (punti) => punti.map(([x, y]) => [x / 18, y / 10.04]); // measured on an 1800 × 1004 copy

/** Lines of the house, each a chain of points; `tetto` is drawn before `muri`. */
const TETTO = [
  [[655, 322], [1145, 73], [1465, 365]],
  [[750, 300], [1145, 98], [1400, 345]],
  [[190, 400], [655, 325]],
  [[270, 360], [445, 290]],
  [[415, 205], [615, 135], [950, 125], [1145, 72]],
  [[715, 320], [1395, 358]],
  [[750, 302], [1365, 338]],
].map(px);
const MURI = [
  [[655, 335], [742, 380], [745, 650]],
  [[1395, 368], [1465, 368]],
  [[1388, 400], [1390, 600]],
  [[240, 400], [237, 645]],
  [[425, 210], [450, 240], [450, 305], [650, 265]],
].map(px);
/** The rest of the house: roof tiles, gable and chimney, then the windows and the lamp. */
const DETTAGLI = [
  [[190, 400], [230, 350], [230, 262], [275, 262], [275, 350], [445, 285], [415, 200], [615, 130], [950, 115], [1145, 65], [1465, 365], [1395, 378], [745, 385], [655, 335], [240, 435]],
  [[862, 405], [998, 405], [998, 597], [862, 597]],
  [[320, 435], [425, 435], [425, 588], [320, 588]],
  [[1112, 388], [1152, 388], [1152, 422], [1112, 422]],
].map(px);

const VICINO = 0.7; // how far from a line of the house, in % of the picture's width

function distanza(x, y, [ax, ay], [bx, by], k) {
  // `k` makes a vertical % as long as a horizontal one.
  const dx = bx - ax;
  const dy = (by - ay) * k;
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * k * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - ax - t * dx, (y - ay) * k - t * dy);
}
const vicino = (linee, x, y, k) => linee.some((l) => l.slice(1).some((b, i) => distanza(x, y, l[i], b, k) < VICINO));
function dentro(poligono, x, y) {
  let si = false;
  for (let i = 0, j = poligono.length - 1; i < poligono.length; j = i++) {
    const [xi, yi] = poligono[i];
    const [xj, yj] = poligono[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) si = !si;
  }
  return si;
}

/** The share of the drawing's time in which the strokes of each phase start: roof, walls, details, surroundings. */
export const QUOTE_FASI = [0.26, 0.12, 0.2, 0.42];

/**
 * The phase of a point of the Esterno: 0 roof, 1 walls, 2 details of the house, 3 all the rest.
 * @param {number} x in % of the master's width
 * @param {number} y in % of its height
 * @param {number} k the master's height divided by its width
 */
export function faseDelPunto(x, y, k) {
  if (vicino(TETTO, x, y, k)) return 0;
  if (vicino(MURI, x, y, k)) return 1;
  return DETTAGLI.some((p) => dentro(p, x, y)) ? 2 : 3;
}
