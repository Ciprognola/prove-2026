// What the look of the rooms behind the hall's doors is made of, as one short text: their pictures
// (scripts/porte-cattura.cjs) carry the one they were taken with, and porte.test.mjs says when
// something has changed since.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const leggi = (nome) => readFileSync(new URL(`../${nome}`, import.meta.url));
const json = (nome) => JSON.parse(leggi(`data/${nome}`));
const STANZE = ['A-0.4-01-parete-bianca', 'A-0.5-01-studio'].flatMap((nome) => [`${nome}.png`, `${nome}-verticale.png`]);

export function firmaPorte() {
  const corridoio = json('corridoio-scena.json');
  const { nota: _n, cammino, ...porte } = json('ingresso-porte.json');
  const firma = createHash('sha256');
  for (const nome of ['corridoio/muro', 'corridoio/pavimento', 'corridoio/arredi', 'muro/arredi']) firma.update(leggi(`assets/${nome}.webp`));
  for (const nome of [...STANZE, 'A-0.5-02-cavalletto.png']) firma.update(leggi(`../assets/approved/${nome}`));
  for (const nome of ['corridoio-stanza', 'stanze', 'sala', 'muro-arredi']) firma.update(leggi(`lib/${nome}.mjs`).toString().replace(/\r\n/g, '\n'));
  const viste = Object.values(corridoio.orientations).map(({ image, horizontalFovDeg, vanishingPoint, leftWall, wallHeightCm, stanza }) => ({ image, horizontalFovDeg, vanishingPoint, leftWall, wallHeightCm, stanza }));
  firma.update(JSON.stringify([corridoio.stanza, viste, porte, cammino.quadri, cammino.dimmi, cammino.vendita, json('ingresso-sala.json'), json('muro-arredi.json')]));
  return firma.digest('hex').slice(0, 16);
}
