#!/usr/bin/env node
// Builds the hand-delivery boundary behind POST /api/consegna (0.5-T3d, D137).
// Downloads the municipal limits of ISTAT as republished by openpolis
// (https://github.com/openpolis/geojson-italy, CC BY 4.0), takes the comune
// `consegnaComuneIstat` of src/data/dimmi-configuratore.json (the whole area of
// the CAP `consegnaCap`), simplifies every ring to 0.1 km and writes
// `src/data/consegna-confine.json`. Node built-ins only. Run by the manual
// "aggiorna-cap" GitHub Action after aggiorna-cap.mjs; also safe to run by hand:
//
//   node scripts/genera-confine.mjs [--geojson file.geojson] [--out src/data/consegna-confine.json]
//
// `--geojson` reads a file already on disk instead of downloading it. When the
// boundary is unchanged the file is left untouched, `aggiornato` included.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

export const GEOJSON_BASE = 'https://raw.githubusercontent.com/openpolis/geojson-italy/master/geojson/';
// openpolis' LICENSE is CC BY 4.0; its README: "The administrative limits are
// copyrighted by ISTAT and released under CC-BY". The credit is shown in Q8.
export const FONTE = 'ISTAT via openpolis/geojson-italy (CC BY 4.0, https://github.com/openpolis/geojson-italy)';
export const TOLLERANZA_KM = 0.1;
export const MAX_BYTES = 5 * 1024;
const OUT_FILE = 'src/data/consegna-confine.json';
const CONFIG_FILE = 'src/data/dimmi-configuratore.json';
// The same km per degree as the Worker's distance (consegna-handler.mjs).
export const KM_LAT = 110.57;
export const KM_LON = 111.32;

/** The file of the province: the first three digits of the ISTAT code, as an integer. */
export function urlGeojson(istat) {
  if (!/^\d{6}$/.test(istat)) throw new Error(`"${istat}" is not a six-digit ISTAT code`);
  return `${GEOJSON_BASE}limits_P_${Number.parseInt(istat.slice(0, 3), 10)}_municipalities.geojson`;
}

/**
 * Every ring of every polygon of the comune, as [lon, lat] points. Holes are
 * rings too: the Worker's even-odd test treats them as holes.
 * @returns {number[][][]}
 */
export function estraiAnelli(geojson, istat) {
  const features = (geojson?.features ?? []).filter((f) => String(f?.properties?.com_istat_code) === istat);
  if (features.length !== 1) throw new Error(`expected one feature with com_istat_code ${istat}, found ${features.length}`);
  const { type, coordinates } = features[0].geometry ?? {};
  if (type === 'Polygon') return coordinates.map((ring) => ring.map(([lon, lat]) => [lon, lat]));
  if (type === 'MultiPolygon') return coordinates.flatMap((polygon) => polygon.map((ring) => ring.map(([lon, lat]) => [lon, lat])));
  throw new Error(`unexpected geometry "${type}"`);
}

/** Distance in km from point `p` to the segment `a`–`b`, all in the same flat km plane. */
export function distanzaSegmento(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Douglas–Peucker on an open path; returns the indexes kept. */
function semplificaPercorso(punti, tolleranza) {
  const tieni = new Array(punti.length).fill(false);
  tieni[0] = true;
  tieni[punti.length - 1] = true;
  const pila = [[0, punti.length - 1]];
  while (pila.length > 0) {
    const [da, a] = pila.pop();
    let massimo = 0;
    let indice = -1;
    for (let i = da + 1; i < a; i += 1) {
      const d = distanzaSegmento(punti[i], punti[da], punti[a]);
      if (d > massimo) {
        massimo = d;
        indice = i;
      }
    }
    if (indice >= 0 && massimo > tolleranza) {
      tieni[indice] = true;
      pila.push([da, indice], [indice, a]);
    }
  }
  return tieni.flatMap((k, i) => (k ? [i] : []));
}

const round3 = (value) => Math.round(value * 1000) / 1000;

/**
 * One ring simplified with Douglas–Peucker at `tolleranzaKm`, computed in a
 * local km projection, then rounded to 3 decimals and closed. A closed ring has
 * no ends to anchor on, so it is cut at its farthest point from the first one.
 * Returns null when fewer than three distinct points remain (a speck).
 * @param {number[][]} anello [lon, lat] points, closed or not
 * @returns {number[][] | null}
 */
export function semplificaAnello(anello, tolleranzaKm = TOLLERANZA_KM) {
  const aperto = anello.length > 1 && anello[0][0] === anello.at(-1)[0] && anello[0][1] === anello.at(-1)[1] ? anello.slice(0, -1) : anello.slice();
  if (aperto.length < 3) return null;
  const lat0 = aperto.reduce((s, p) => s + p[1], 0) / aperto.length;
  const lon0 = aperto[0][0];
  const kmLon = KM_LON * Math.cos((lat0 * Math.PI) / 180);
  const piano = aperto.map(([lon, lat]) => [(lon - lon0) * kmLon, (lat - aperto[0][1]) * KM_LAT]);
  let lontano = 0;
  let massimo = -1;
  piano.forEach((p, i) => {
    const d = Math.hypot(p[0] - piano[0][0], p[1] - piano[0][1]);
    if (d > massimo) {
      massimo = d;
      lontano = i;
    }
  });
  const prima = semplificaPercorso(piano.slice(0, lontano + 1), tolleranzaKm);
  const seconda = semplificaPercorso([...piano.slice(lontano), piano[0]], tolleranzaKm).map((i) => i + lontano);
  const indici = [...prima, ...seconda.slice(1, -1)];
  const punti = [];
  for (const i of indici) {
    const p = [round3(aperto[i][0]), round3(aperto[i][1])];
    const ultimo = punti.at(-1);
    if (!ultimo || ultimo[0] !== p[0] || ultimo[1] !== p[1]) punti.push(p);
  }
  if (punti.length > 1 && punti[0][0] === punti.at(-1)[0] && punti[0][1] === punti.at(-1)[1]) punti.pop();
  if (punti.length < 3) return null;
  return [...punti, punti[0]];
}

/** The committed data from a GeoJSON FeatureCollection. */
export function costruisciConfine(geojson, istat, aggiornato) {
  const parti = estraiAnelli(geojson, istat)
    .map((anello) => semplificaAnello(anello))
    .filter(Boolean);
  if (parti.length === 0) throw new Error(`the boundary of ${istat} has no usable ring`);
  return { fonte: FONTE, aggiornato, comuneIstat: istat, parti };
}

/** The file's text: one ring per line, so a refresh reads well as a diff. */
export function renderConfineJson({ fonte, aggiornato, comuneIstat, parti }) {
  const righe = parti.map((anello) => `    ${JSON.stringify(anello)}`);
  return `{\n  "fonte": ${JSON.stringify(fonte)},\n  "aggiornato": ${JSON.stringify(aggiornato)},\n  "comuneIstat": ${JSON.stringify(comuneIstat)},\n  "parti": [\n${righe.join(',\n')}\n  ]\n}\n`;
}

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const out = argValue('--out') ?? OUT_FILE;
  const geojsonPath = argValue('--geojson');
  const istat = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')).consegnaComuneIstat;
  let testo;
  if (geojsonPath) {
    testo = readFileSync(geojsonPath, 'utf8');
  } else {
    const response = await fetch(urlGeojson(istat));
    if (!response.ok) throw new Error(`openpolis answered ${response.status}`);
    testo = await response.text();
  }
  const today = new Date().toISOString().slice(0, 10);
  const data = costruisciConfine(JSON.parse(testo), istat, today);
  const render = (d) => renderConfineJson(d);
  const bytes = Buffer.byteLength(render(data));
  if (bytes > MAX_BYTES) throw new Error(`the boundary is ${bytes} bytes (limit ${MAX_BYTES}): the file was not written`);

  if (existsSync(out)) {
    // A Windows checkout may have turned the line ends into CRLF: that is not a change.
    const current = readFileSync(out, 'utf8').replace(/\r\n/g, '\n');
    if (render({ ...data, aggiornato: JSON.parse(current).aggiornato }) === current) {
      console.log(`${out}: ${bytes} bytes, unchanged`);
      return;
    }
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, render(data));
  console.log(`${out}: ${data.parti.length} rings, ${data.parti.reduce((n, p) => n + p.length, 0)} points, ${bytes} bytes written`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
