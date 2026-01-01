import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_BYTES, costruisciConfine, estraiAnelli, renderConfineJson, semplificaAnello, urlGeojson } from './genera-confine.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const configuratore = JSON.parse(readFileSync(join(ROOT, 'src/data/dimmi-configuratore.json'), 'utf8'));
const ISTAT = configuratore.consegnaComuneIstat;

// Roughly a 10 km × 10 km square at 42.4°N whose bottom side has 200 wobbling
// points (±20 m, well under the 0.1 km tolerance) and whose other sides are bare.
function anelloRumoroso() {
  const punti = [];
  for (let i = 0; i <= 200; i += 1) punti.push([12.0 + (i / 200) * 0.12, 42.4 + (i % 2 === 0 ? 0 : 0.0002)]);
  punti.push([12.12, 42.49], [12.0, 42.49]);
  punti.push([...punti[0]]);
  return punti;
}

const feature = (istat, geometry) => ({ type: 'Feature', properties: { com_istat_code: istat, name: 'X' }, geometry });
const collezione = (...features) => ({ type: 'FeatureCollection', features });

test('the file is the province\'s: the first three digits of the ISTAT code, as an integer', () => {
  assert.equal(urlGeojson('056059'), 'https://raw.githubusercontent.com/openpolis/geojson-italy/master/geojson/limits_P_56_municipalities.geojson');
  assert.equal(urlGeojson('001272'), 'https://raw.githubusercontent.com/openpolis/geojson-italy/master/geojson/limits_P_1_municipalities.geojson');
  assert.equal(urlGeojson('108001'), 'https://raw.githubusercontent.com/openpolis/geojson-italy/master/geojson/limits_P_108_municipalities.geojson');
  assert.throws(() => urlGeojson('56059'), /six-digit/);
});

test('every ring of every polygon is taken; the right feature only', () => {
  const quadrato = [[12, 42], [12.1, 42], [12.1, 42.1], [12, 42.1], [12, 42]];
  const buco = [[12.04, 42.04], [12.06, 42.04], [12.06, 42.06], [12.04, 42.06], [12.04, 42.04]];
  const isola = [[12.5, 42], [12.6, 42], [12.6, 42.1], [12.5, 42.1], [12.5, 42]];
  const geo = collezione(
    feature('056001', { type: 'Polygon', coordinates: [isola] }),
    feature(ISTAT, { type: 'MultiPolygon', coordinates: [[quadrato, buco], [isola]] }),
  );
  assert.equal(estraiAnelli(geo, ISTAT).length, 3);
  assert.equal(estraiAnelli(collezione(feature(ISTAT, { type: 'Polygon', coordinates: [quadrato] })), ISTAT).length, 1);
  assert.throws(() => estraiAnelli(geo, '056999'), /found 0/);
  assert.throws(() => estraiAnelli(collezione(feature(ISTAT, { type: 'Polygon', coordinates: [quadrato] }), feature(ISTAT, { type: 'Polygon', coordinates: [quadrato] })), ISTAT), /found 2/);
  assert.throws(() => estraiAnelli(collezione(feature(ISTAT, { type: 'Point', coordinates: [12, 42] })), ISTAT), /geometry/);
});

test('simplifying drops the points within the tolerance, keeps the corners, rounds to 3 decimals and closes the ring', () => {
  const anello = anelloRumoroso();
  const semplice = semplificaAnello(anello, 0.1);
  assert.ok(semplice.length <= 8, `a square needs few points, got ${semplice.length}`);
  assert.deepEqual(semplice[0], semplice.at(-1));
  for (const [lon, lat] of semplice) {
    assert.equal(lon, Math.round(lon * 1000) / 1000);
    assert.equal(lat, Math.round(lat * 1000) / 1000);
  }
  for (const corner of [[12.12, 42.49], [12.0, 42.49]]) {
    assert.ok(semplice.some(([lon, lat]) => lon === corner[0] && lat === corner[1]), `corner ${corner} kept`);
  }
  // The wobble (0.0002° ≈ 22 m) is below 0.1 km. With a 1 m tolerance the points stay
  // (those that round to the same 3-decimal point still merge: 201 points land on ~120).
  assert.ok(semplificaAnello(anello, 0.001).length > 100);
});

test('an open ring is closed; a speck collapses to null', () => {
  const aperto = semplificaAnello([[12, 42], [12.1, 42], [12.1, 42.1], [12, 42.1]], 0.1);
  assert.deepEqual(aperto[0], aperto.at(-1));
  assert.equal(aperto.length, 5);
  assert.equal(semplificaAnello([[12, 42], [12.0001, 42], [12, 42.0001], [12, 42]], 0.1), null);
});

test('the same data always renders to the same text; one ring per line', () => {
  const geo = collezione(feature(ISTAT, { type: 'Polygon', coordinates: [anelloRumoroso()] }));
  const a = renderConfineJson(costruisciConfine(geo, ISTAT, '2026-10-21'));
  const b = renderConfineJson(costruisciConfine(geo, ISTAT, '2026-10-21'));
  assert.equal(a, b);
  const letto = JSON.parse(a);
  assert.deepEqual(Object.keys(letto), ['fonte', 'aggiornato', 'comuneIstat', 'parti']);
  assert.match(letto.fonte, /^ISTAT via openpolis\/geojson-italy \(CC BY 4\.0/);
  assert.equal(letto.comuneIstat, ISTAT);
  assert.equal(a.split('\n').length, 5 + letto.parti.length + 3, 'five header lines, one per ring, two closing lines, the final newline');
});

test('a boundary with no usable ring is an error', () => {
  const geo = collezione(feature(ISTAT, { type: 'Polygon', coordinates: [[[12, 42], [12.0001, 42], [12, 42.0001], [12, 42]]] }));
  assert.throws(() => costruisciConfine(geo, ISTAT, '2026-10-21'), /no usable ring/);
});

test('the script writes the file, leaves it byte-identical on a second run, and refuses a file over the limit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'confine-'));
  const geojson = join(dir, 'm.geojson');
  const out = join(dir, 'confine.json');
  writeFileSync(geojson, JSON.stringify(collezione(feature(ISTAT, { type: 'Polygon', coordinates: [anelloRumoroso()] }))));
  const run = (...args) => spawnSync(process.execPath, [join(ROOT, 'scripts/genera-confine.mjs'), '--geojson', geojson, '--out', out, ...args], { cwd: ROOT, encoding: 'utf8' });

  const first = run();
  assert.equal(first.status, 0, first.stderr);
  const text = readFileSync(out, 'utf8');
  assert.ok(Buffer.byteLength(text) < MAX_BYTES);

  // Another day, same data: nothing changes, `aggiornato` included.
  const stale = JSON.parse(text);
  stale.aggiornato = '2020-01-01';
  writeFileSync(out, renderConfineJson(stale));
  const before = readFileSync(out, 'utf8');
  const second = run();
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /unchanged/);
  assert.equal(readFileSync(out, 'utf8'), before);

  // The same file with CRLF line ends (a Windows checkout) is also unchanged.
  const conCrlf = before.replace(/\n/g, '\r\n');
  writeFileSync(out, conCrlf);
  const crlfRun = run();
  assert.equal(crlfRun.status, 0, crlfRun.stderr);
  assert.match(crlfRun.stdout, /unchanged/);
  assert.equal(readFileSync(out, 'utf8'), conCrlf);

  // A boundary that does not fit in 5 KB is not written.
  const enorme = [];
  // A jagged coast: every other point is 1 km out, so none of the 600 points can be dropped.
  for (let i = 0; i < 600; i += 1) {
    const raggio = i % 2 === 0 ? 0.1 : 0.11;
    enorme.push([12 + raggio * Math.cos((i / 600) * 2 * Math.PI), 42 + raggio * Math.sin((i / 600) * 2 * Math.PI)]);
  }
  enorme.push([...enorme[0]]);
  writeFileSync(geojson, JSON.stringify(collezione(feature(ISTAT, { type: 'Polygon', coordinates: [enorme] }))));
  const troppo = run();
  assert.notEqual(troppo.status, 0);
  assert.match(troppo.stderr, /limit/);
});

test("the committed boundary is under the size limit and in the script's own format", () => {
  const committed = JSON.parse(readFileSync(join(ROOT, 'src/data/consegna-confine.json'), 'utf8'));
  assert.equal(committed.comuneIstat, ISTAT);
  assert.ok(Buffer.byteLength(readFileSync(join(ROOT, 'src/data/consegna-confine.json'))) < MAX_BYTES);
  // A Windows checkout may hold CRLF line ends.
  const testo = readFileSync(join(ROOT, 'src/data/consegna-confine.json'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(renderConfineJson(committed), testo, "the committed text is the script's format");
});
