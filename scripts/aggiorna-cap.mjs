#!/usr/bin/env node
// Refreshes the CAP dataset behind POST /api/consegna (0.5-T3b, D120, D134,
// D145). Downloads GeoNames' Italian postal codes (CC BY 4.0), reads `IT.txt`
// out of the zip with Node built-ins only, and writes `src/data/cap-it.json`:
// one entry per CAP, `[comune, latitude, longitude]`. GeoNames' own names are
// often a frazione, so each place is assigned to the ISTAT comune whose boundary
// contains it (openpolis/geojson-italy, CC BY 4.0, downloaded, never committed).
// Run by the manual "aggiorna-cap" GitHub Action; also safe to run by hand:
//
//   node scripts/aggiorna-cap.mjs [--zip IT.zip] [--comuni limits.geojson] [--out src/data/cap-it.json]
//
// `--zip` and `--comuni` read a file already on disk instead of downloading it.
// The coordinates are still the mean of the CAP's GeoNames places. When the CAPs
// are unchanged the file is left untouched, `aggiornato` included, so the
// Action only opens a PR when something really changed.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { GEOJSON_BASE, KM_LAT, KM_LON, distanzaSegmento } from './genera-confine.mjs';

export const GEONAMES_URL = 'https://download.geonames.org/export/zip/IT.zip';
export const COMUNI_URL = `${GEOJSON_BASE}limits_IT_municipalities.geojson`;
export const FONTE =
  'GeoNames postal codes, Italy (https://www.geonames.org/, CC BY 4.0); comuni from ISTAT municipal limits via openpolis/geojson-italy (https://github.com/openpolis/geojson-italy, CC BY 4.0)';
// A place just outside every polygon (coastline, simplified limits) still goes to the nearest comune within this.
export const RAGGIO_VICINO_KM = 2;
// Italy has 7,896 comuni; a truncated download must not be used.
export const MIN_COMUNI = 7000;
const OUT_FILE = 'src/data/cap-it.json';
// A partial download must never replace the dataset: Italy has about 4,700 CAPs.
export const MIN_CAP = 4000;

/**
 * Reads one file out of a zip held in memory (stored or deflated), going by
 * the central directory so entries written with a data descriptor work too.
 * @param {Buffer} zip
 * @param {string} name
 * @returns {Buffer}
 */
export function leggiVoceZip(zip, name) {
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i -= 1) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip file (no end-of-central-directory record)');
  const entries = zip.readUInt16LE(eocd + 10);
  let pos = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < entries; n += 1) {
    if (zip.readUInt32LE(pos) !== 0x02014b50) throw new Error('corrupt zip central directory');
    const method = zip.readUInt16LE(pos + 10);
    const compressedSize = zip.readUInt32LE(pos + 20);
    const nameLength = zip.readUInt16LE(pos + 28);
    const extraLength = zip.readUInt16LE(pos + 30);
    const commentLength = zip.readUInt16LE(pos + 32);
    const localOffset = zip.readUInt32LE(pos + 42);
    const entryName = zip.toString('utf8', pos + 46, pos + 46 + nameLength);
    if (entryName === name) {
      if (zip.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('corrupt zip local header');
      const start = localOffset + 30 + zip.readUInt16LE(localOffset + 26) + zip.readUInt16LE(localOffset + 28);
      const data = zip.subarray(start, start + compressedSize);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return inflateRawSync(data);
      throw new Error(`unsupported zip compression method ${method}`);
    }
    pos += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error(`${name} not found in the zip`);
}

/**
 * One row per well-formed line of GeoNames' tab-separated file: country,
 * postal code, place name, admin1 (region) name+code, admin2 (province)
 * name+code, admin3 name+code, latitude, longitude, accuracy. Each row keeps
 * both names; `comune` is the pre-D145 guess (admin3 where GeoNames fills it,
 * the place name, often a frazione, everywhere else). Malformed lines are
 * skipped.
 * @param {string} text
 * @returns {{ cap: string, admin3: string, luogo: string, comune: string, lat: number, lon: number }[]}
 */
export function parseGeoNames(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const f = line.split('\t');
    if (f.length < 11 || f[0] !== 'IT' || !/^\d{5}$/.test(f[1])) continue;
    const admin3 = f[7].trim();
    const luogo = f[2].trim();
    const comune = admin3 || luogo;
    const lat = f[9].trim() === '' ? NaN : Number(f[9]);
    const lon = f[10].trim() === '' ? NaN : Number(f[10]);
    if (!comune || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    rows.push({ cap: f[1], admin3, luogo, comune, lat, lon });
  }
  return rows;
}

const round3 = (value) => Math.round(value * 1000) / 1000;

/** Each polygon of each comune with the bounding box of its outer ring, from a GeoJSON FeatureCollection. */
function preparaComuni(geojson) {
  const parti = [];
  for (const feature of geojson?.features ?? []) {
    const nome = feature?.properties?.name;
    const { type, coordinates } = feature?.geometry ?? {};
    if (!nome || !coordinates) continue;
    const poligoni = type === 'Polygon' ? [coordinates] : type === 'MultiPolygon' ? coordinates : [];
    for (const anelli of poligoni) {
      if (!anelli[0]?.length) continue;
      let minLon = Infinity;
      let maxLon = -Infinity;
      let minLat = Infinity;
      let maxLat = -Infinity;
      for (const [lon, lat] of anelli[0]) {
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
      parti.push({ nome, anelli, minLon, maxLon, minLat, maxLat });
    }
  }
  return parti;
}

/** Even-odd test over every ring of the polygon: a ring inside another is a hole. */
function dentro(anelli, lon, lat) {
  let inside = false;
  for (const anello of anelli) {
    for (let i = 0, j = anello.length - 1; i < anello.length; j = i, i += 1) {
      const [xi, yi] = anello[i];
      const [xj, yj] = anello[j];
      if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** Distance in km from the point to the nearest segment of the polygon's rings, in a flat km plane around the point. */
function distanzaKm(anelli, lon, lat, kmLon) {
  let minimo = Infinity;
  for (const anello of anelli) {
    for (let i = 1; i < anello.length; i += 1) {
      const a = [(anello[i - 1][0] - lon) * kmLon, (anello[i - 1][1] - lat) * KM_LAT];
      const b = [(anello[i][0] - lon) * kmLon, (anello[i][1] - lat) * KM_LAT];
      const d = distanzaSegmento([0, 0], a, b);
      if (d < minimo) minimo = d;
    }
  }
  return minimo;
}

/**
 * Gives every row the comune it votes for and where that came from (D145):
 * 'confine' the ISTAT comune whose boundary contains the point (every part of a
 * MultiPolygon, holes respected); 'vicino' the nearest boundary within
 * RAGGIO_VICINO_KM; 'admin3' GeoNames' own comune name; otherwise no vote.
 * @param {{ lat: number, lon: number, admin3?: string }[]} rows
 * @param {object} comuni GeoJSON FeatureCollection; `properties.name` is the comune
 * @returns {object[]} the rows plus `voto` (string | null) and `origine`
 */
export function assegnaComune(rows, comuni) {
  const parti = preparaComuni(comuni);
  return rows.map((row) => {
    const { lat, lon } = row;
    for (const parte of parti) {
      if (lon < parte.minLon || lon > parte.maxLon || lat < parte.minLat || lat > parte.maxLat) continue;
      if (dentro(parte.anelli, lon, lat)) return { ...row, voto: parte.nome, origine: 'confine' };
    }
    const kmLon = KM_LON * Math.cos((lat * Math.PI) / 180);
    const margineLat = RAGGIO_VICINO_KM / KM_LAT;
    const margineLon = RAGGIO_VICINO_KM / kmLon;
    let vicino = null;
    let minimo = RAGGIO_VICINO_KM;
    for (const parte of parti) {
      if (lon < parte.minLon - margineLon || lon > parte.maxLon + margineLon || lat < parte.minLat - margineLat || lat > parte.maxLat + margineLat) continue;
      const d = distanzaKm(parte.anelli, lon, lat, kmLon);
      if (d <= minimo) {
        minimo = d;
        vicino = parte.nome;
      }
    }
    if (vicino) return { ...row, voto: vicino, origine: 'vicino' };
    if (row.admin3) return { ...row, voto: row.admin3, origine: 'admin3' };
    return { ...row, voto: null, origine: null };
  });
}

const ORDINE_ORIGINE = ['confine', 'vicino', 'admin3'];

/**
 * One entry per CAP: the most frequent comune among its voting rows (`voto`,
 * see assegnaComune; alphabetically first on a tie) and the mean of the
 * coordinates of ALL its rows, to 3 decimals. A CAP with no voting row keeps
 * the pre-D145 rule: each row's `comune` (admin3 or place name). If `conteggi`
 * is given, it counts the CAPs per origin of their comune (confine, vicino,
 * admin3, vecchia).
 * @param {{ cap: string, comune: string, voto?: string | null, origine?: string | null, lat: number, lon: number }[]} rows
 * @param {Record<string, number>} [conteggi]
 * @returns {Record<string, [string, number, number]>}
 */
export function aggregaCap(rows, conteggi) {
  const perCap = new Map();
  for (const { cap, comune, voto, origine, lat, lon } of rows) {
    const g = perCap.get(cap) ?? { comuni: new Map(), vecchi: new Map(), origini: new Map(), lat: 0, lon: 0, n: 0 };
    if (voto) {
      g.comuni.set(voto, (g.comuni.get(voto) ?? 0) + 1);
      g.origini.set(voto, [...(g.origini.get(voto) ?? []), origine]);
    }
    g.vecchi.set(comune, (g.vecchi.get(comune) ?? 0) + 1);
    g.lat += lat;
    g.lon += lon;
    g.n += 1;
    perCap.set(cap, g);
  }
  const out = {};
  for (const cap of perCap.keys()) {
    const g = perCap.get(cap);
    const voti = g.comuni.size > 0 ? g.comuni : g.vecchi;
    const [comune] = [...voti.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0];
    if (conteggi) {
      const origine = g.comuni.size > 0 ? ORDINE_ORIGINE.find((o) => g.origini.get(comune).includes(o)) : 'vecchia';
      conteggi[origine] = (conteggi[origine] ?? 0) + 1;
    }
    out[cap] = [comune, round3(g.lat / g.n), round3(g.lon / g.n)];
  }
  return out;
}

/** The file's text: CAPs in ascending order, one per line, so a refresh reads well as a diff. */
export function renderCapJson({ fonte, aggiornato, cap }) {
  const lines = Object.entries(cap)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `    ${JSON.stringify(key)}: ${JSON.stringify(value)}`);
  return `{\n  "fonte": ${JSON.stringify(fonte)},\n  "aggiornato": ${JSON.stringify(aggiornato)},\n  "cap": {\n${lines.join(',\n')}\n  }\n}\n`;
}

/** Builds the dataset from the text of IT.txt and, when given, the ISTAT limits (D145). */
export function buildCapData(text, aggiornato, comuni, conteggi) {
  const rows = parseGeoNames(text);
  return { fonte: FONTE, aggiornato, cap: aggregaCap(comuni ? assegnaComune(rows, comuni) : rows, conteggi) };
}

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const out = argValue('--out') ?? OUT_FILE;
  const zipPath = argValue('--zip');
  let zip;
  if (zipPath) {
    zip = readFileSync(zipPath);
  } else {
    const response = await fetch(GEONAMES_URL);
    if (!response.ok) throw new Error(`GeoNames answered ${response.status}`);
    zip = Buffer.from(await response.arrayBuffer());
  }
  const comuniPath = argValue('--comuni');
  let comuni;
  if (comuniPath) {
    comuni = JSON.parse(readFileSync(comuniPath, 'utf8'));
  } else {
    const response = await fetch(COMUNI_URL);
    if (!response.ok) throw new Error(`openpolis answered ${response.status}`);
    comuni = await response.json();
  }
  if ((comuni?.features ?? []).length < MIN_COMUNI) throw new Error(`the ISTAT limits have fewer than ${MIN_COMUNI} comuni: the file was not written`);
  const today = new Date().toISOString().slice(0, 10);
  const conteggi = {};
  const data = buildCapData(leggiVoceZip(zip, 'IT.txt').toString('utf8'), today, comuni, conteggi);
  const count = Object.keys(data.cap).length;
  if (count < MIN_CAP) throw new Error(`only ${count} CAPs found (expected at least ${MIN_CAP}): the file was not written`);
  const nomiIstat = new Set(comuni.features.map((f) => f?.properties?.name));
  const estranei = [...new Set(Object.values(data.cap).map(([nome]) => nome).filter((nome) => !nomiIstat.has(nome)))].sort();
  console.log(
    `${count} CAPs: ${conteggi.confine ?? 0} comune from a boundary, ${conteggi.vicino ?? 0} from the ${RAGGIO_VICINO_KM} km fallback, ` +
      `${conteggi.admin3 ?? 0} from admin3, ${conteggi.vecchia ?? 0} from the old rule; ` +
      `${estranei.length} output names are not an ISTAT comune name${estranei.length ? ` (e.g. ${estranei.slice(0, 10).join(', ')})` : ''}`,
  );

  if (existsSync(out)) {
    const current = readFileSync(out, 'utf8');
    if (renderCapJson({ ...data, aggiornato: JSON.parse(current).aggiornato }) === current) {
      console.log(`${out}: ${count} CAPs, unchanged`);
      return;
    }
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, renderCapJson(data));
  console.log(`${out}: ${count} CAPs written`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
