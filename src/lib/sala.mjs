// The hall as a solid room (ADR-024): its approved picture, thrown back onto the walls, floor and
// ceiling it was painted from. From where the picture was "taken" it is the picture itself; from
// anywhere else it is seen as one would, walking. Pure functions, no WebGL.
//
// Centimetres; X to the right, Y up, Z into the picture, the eye at the origin.
export const OCCHIO = 141;
/** The hall goes on behind the visitor's first position. */
const DIETRO = -60;

/** The faces of the hall for one orientation of ingresso-sala.json, with the picture's proportion (width / height). */
export function facceDellaSala(o, proporzione) {
  const w = o.mezzaLarghezza;
  const giu = -OCCHIO;
  const bordo = (dist, margine) => (o.fuoco * dist) / margine;
  const alto = Math.max(...o.soffitti.map((s) => s[2]));
  const facce = [];
  const faccia = (nome, punti, normale, extra = {}) => facce.push({ nome, punti, normale, z0: 0, ...extra });

  for (const [nome, lato, margine] of [['quadri', -1, o.punto[0]], ['vendita', 1, 1 - o.punto[0]]]) {
    const { z: [a, b], alto: su, spessore } = o.porte[nome];
    const x = lato * w;
    const dietro = lato * (w + spessore);
    faccia(`parete-${nome}`, [[x, alto, DIETRO], [x, alto, o.fondo], [x, giu, o.fondo], [x, giu, DIETRO]], [-lato, 0, 0], { z0: bordo(w, margine), buco: [a, b, su] });
    // What shows of the wall's thickness: the far post, the lintel from below, the threshold.
    faccia(`stipite-${nome}`, [[x, su, b], [dietro, su, b], [dietro, giu, b], [x, giu, b]], [0, 0, -1], { sempre: true });
    faccia(`architrave-${nome}`, [[x, su, a], [x, su, b], [dietro, su, b], [dietro, su, a]], [0, -1, 0], { sempre: true });
    faccia(`soglia-${nome}`, [[x, giu, a], [x, giu, b], [dietro, giu, b], [dietro, giu, a]], [0, 1, 0], { sempre: true, z0: bordo(OCCHIO * proporzione, 1 - o.punto[1]) });
  }
  faccia('pavimento', [[-w, giu, DIETRO], [-w, giu, o.fondo], [w, giu, o.fondo], [w, giu, DIETRO]], [0, 1, 0], { z0: bordo(OCCHIO * proporzione, 1 - o.punto[1]) });
  o.soffitti.forEach(([da, b, h], i) => {
    const a = i === 0 ? DIETRO : da;
    faccia('soffitto', [[-w, h, a], [-w, h, b], [w, h, b], [w, h, a]], [0, -1, 0], { z0: Math.max(a, bordo(h * proporzione, o.punto[1])) });
    // Where a lower ceiling begins, the wall over it faces the visitor.
    if (i > 0) faccia('traversa', [[-w, o.soffitti[i - 1][2], a], [w, o.soffitti[i - 1][2], a], [w, h, a], [-w, h, a]], [0, 0, -1]);
  });
  const { x: [x0, x1], alto: su, ante } = o.porte.dimmi;
  faccia('fondo-dimmi', [[-w, alto, o.fondo], [w, alto, o.fondo], [w, giu, o.fondo], [-w, giu, o.fondo]], [0, 0, -1], { buco: [x0, x1, su], bucoX: true });
  // Its two leaves stand open towards the visitor, hinged at the opening.
  for (const [cardine, [x, z, h]] of [[x0, ante[0]], [x1, ante[1]]]) {
    const dentro = Math.sign(cardine) * (o.fondo - z);
    faccia('anta', [[cardine, su, o.fondo], [x, h, z], [x, giu, z], [cardine, giu, o.fondo]], [-dentro, 0, -Math.abs(x - cardine)], { sopra: true });
  }
  return facce;
}

/** Where a point of the hall is in its picture, in fractions of it. */
export function nelQuadro(o, proporzione, [x, y, z]) {
  return [o.punto[0] + (o.fuoco * x) / z, o.punto[1] - (o.fuoco * proporzione * y) / z];
}

/** The part of the hall picture where one sees through the door `id`: a convex polygon, clockwise, in fractions of it. */
export function vanoNelQuadro(o, proporzione, id) {
  const q = (p) => nelQuadro(o, proporzione, p);
  const giu = -OCCHIO;
  if (id === 'dimmi') {
    const { x: [x0, x1], alto } = o.porte.dimmi;
    return [q([x0, alto, o.fondo]), q([x1, alto, o.fondo]), q([x1, giu, o.fondo]), q([x0, giu, o.fondo])];
  }
  const { z: [a, b], alto, spessore } = o.porte[id];
  const lato = id === 'quadri' ? -1 : 1;
  const x = lato * (o.mezzaLarghezza + spessore);
  // The nearer post hides the far side of the wall: there one sees through from its front edge on.
  const u = o.punto[0] + (o.fuoco * lato * o.mezzaLarghezza) / a;
  const z = (o.fuoco * x) / (u - o.punto[0]);
  const vicino = [q([x, alto, z]), q([x, giu, z])];
  const lontano = [q([x, alto, b]), q([x, giu, b])];
  let punti = lato < 0 ? [vicino[0], lontano[0], lontano[1], vicino[1]] : [lontano[0], vicino[0], vicino[1], lontano[1]];
  // Cut at the picture's lower edge.
  if (vicino[1][1] > 1) {
    const t = (1 - lontano[1][1]) / (vicino[1][1] - lontano[1][1]);
    const taglio = [lontano[1][0] + (vicino[1][0] - lontano[1][0]) * t, 1];
    punti = lato < 0 ? [vicino[0], lontano[0], lontano[1], taglio, [u, 1]] : [lontano[0], vicino[0], [u, 1], taglio, lontano[1]];
  }
  return punti;
}

/** Whether `camera` ({ x, y, z }) is on the side a face is seen from. */
export function siVede({ punti, normale }, camera) {
  const p = punti[0];
  return (camera.x - p[0]) * normale[0] + (camera.y - p[1]) * normale[1] + (camera.z - p[2]) * normale[2] > 0;
}
