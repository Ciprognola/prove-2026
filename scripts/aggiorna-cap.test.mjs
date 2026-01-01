import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { aggregaCap, assegnaComune, buildCapData, leggiVoceZip, parseGeoNames, renderCapJson } from './aggiorna-cap.mjs';

// country, CAP, place, admin1 name/code, admin2 name/code, admin3 name/code, lat, lon, accuracy
const riga = (cap, luogo, admin3, lat, lon) => ['IT', cap, luogo, 'Regione', '01', 'Provincia', 'PP', admin3, '', lat, lon, '4'].join('\t');

const FIXTURE = [
  riga('06100', 'Perugia', '', '43.1122', '12.3888'),
  riga('67012', 'San Giovanni', 'Barete', '42.4642', '13.2584'),
  riga('67012', 'Cagnano Amiterno', '', '42.4574', '13.2279'),
  riga('67012', 'Cagnano Amiterno', '', '42.4000', '13.2000'),
  // a tie: one row each, alphabetical first wins
  riga('10010', 'Zeta', '', '45.0', '7.0'),
  riga('10010', 'Alfa', '', '45.2', '7.2'),
  // malformed lines
  riga('1234', 'Cap corto', '', '40', '10'),
  riga('12345', '', '', '40', '10'),
  riga('12345', 'Senza coordinate', '', '', ''),
  riga('12345', 'Coordinate sbagliate', '', 'nord', 'est'),
  riga('12345', 'Fuori dal mondo', '', '123', '10'),
  ['FR', '75001', 'Paris', '', '', '', '', '', '', '48.86', '2.34', '4'].join('\t'),
  'riga troppo corta\tsolo due campi',
  '',
].join('\n');

test('parsing keeps well-formed Italian rows only', () => {
  const rows = parseGeoNames(FIXTURE);
  assert.deepEqual(
    [...new Set(rows.map((r) => r.cap))].sort(),
    ['06100', '10010', '67012'],
  );
  assert.equal(rows.length, 6);
});

test('the comune is admin3 when GeoNames fills it, the place name otherwise', () => {
  const rows = parseGeoNames(FIXTURE);
  assert.equal(rows.find((r) => r.cap === '06100').comune, 'Perugia');
  assert.equal(rows.find((r) => r.lat === 42.4642).comune, 'Barete');
});

test('a CAP gets its most frequent comune and the mean of its coordinates, to 3 decimals', () => {
  const cap = aggregaCap(parseGeoNames(FIXTURE));
  assert.deepEqual(cap['06100'], ['Perugia', 43.112, 12.389]);
  // Cagnano Amiterno ×2 beats Barete ×1; mean of the three rows
  assert.equal(cap['67012'][0], 'Cagnano Amiterno');
  assert.equal(cap['67012'][1], Math.round(((42.4642 + 42.4574 + 42.4) / 3) * 1000) / 1000);
  assert.equal(cap['67012'][2], Math.round(((13.2584 + 13.2279 + 13.2) / 3) * 1000) / 1000);
});

test('on a tie the alphabetically first comune wins, whatever the order of the rows', () => {
  assert.equal(aggregaCap(parseGeoNames(FIXTURE))['10010'][0], 'Alfa');
  const reversed = parseGeoNames(FIXTURE).reverse();
  assert.equal(aggregaCap(reversed)['10010'][0], 'Alfa');
});

test('the file lists the CAPs in ascending order', () => {
  const text = renderCapJson(buildCapData(FIXTURE, '2026-10-21'));
  const keys = [...text.matchAll(/^ {4}"(\d{5})":/gm)].map((m) => m[1]);
  assert.deepEqual(keys, ['06100', '10010', '67012']);
});

test('the file has one CAP per line and reads back as the same data', () => {
  const data = buildCapData(FIXTURE, '2026-10-21');
  const text = renderCapJson(data);
  assert.deepEqual(JSON.parse(text), data);
  assert.equal(text.split('\n').filter((l) => l.startsWith('    "')).length, 3);
  assert.ok(text.endsWith('}\n'));
});

// A minimal zip built by hand: one local entry + central directory + end record.
function zipOf(name, content, method) {
  const nameBuf = Buffer.from(name);
  const raw = Buffer.from(content);
  const data = method === 8 ? deflateRawSync(raw) : raw;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(method, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(raw.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(method, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(raw.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + nameBuf.length, 12);
  end.writeUInt32LE(local.length + nameBuf.length + data.length, 16);
  return Buffer.concat([local, nameBuf, data, central, nameBuf, end]);
}

test('a deflated or stored zip entry is read with Node built-ins', () => {
  for (const method of [8, 0]) {
    assert.equal(leggiVoceZip(zipOf('IT.txt', FIXTURE, method), 'IT.txt').toString('utf8'), FIXTURE, `method ${method}`);
  }
});

test('a missing entry or a file that is not a zip is an error', () => {
  assert.throws(() => leggiVoceZip(zipOf('altro.txt', 'x', 8), 'IT.txt'), /not found/);
  assert.throws(() => leggiVoceZip(Buffer.from('not a zip at all, just text'), 'IT.txt'), /not a zip/);
});

// --- D145: the comune from ISTAT's limits ---------------------------------
// Around 42° N one km is about 0.0090° of latitude and 0.0121° of longitude.
const KM_LAT_DEG = 0.009;
const KM_LON_DEG = 0.0121;
const quadrato = (w, s, e, n) => [[w, s], [e, s], [e, n], [w, n], [w, s]];
const feature = (name, type, coordinates) => ({ type: 'Feature', properties: { name, com_istat_code: name }, geometry: { type, coordinates } });
const LIMITI = {
  type: 'FeatureCollection',
  features: [
    // two separate parts
    feature('Alfa', 'MultiPolygon', [[quadrato(12.0, 42.0, 12.2, 42.2)], [quadrato(13.0, 42.0, 13.1, 42.1)]]),
    // a hole, filled by Gamma
    feature('Beta', 'Polygon', [quadrato(12.2, 42.0, 12.6, 42.4), quadrato(12.3, 42.1, 12.4, 42.2)]),
    feature('Gamma', 'Polygon', [quadrato(12.3, 42.1, 12.4, 42.2)]),
  ],
};
const punto = (lon, lat, admin3 = '') => ({ cap: '00000', admin3, luogo: 'Frazione', comune: admin3 || 'Frazione', lat, lon });
const assegna = (...punti) => assegnaComune(punti, LIMITI).map((r) => [r.voto, r.origine]);

test('a point inside a comune goes to it, in any part of a MultiPolygon', () => {
  assert.deepEqual(assegna(punto(12.1, 42.1), punto(13.05, 42.05), punto(12.5, 42.3)), [
    ['Alfa', 'confine'],
    ['Alfa', 'confine'],
    ['Beta', 'confine'],
  ]);
});

test('a point in a hole goes to the comune that fills it', () => {
  assert.deepEqual(assegna(punto(12.35, 42.15)), [['Gamma', 'confine']]);
});

test('a point 1 km outside every comune goes to the nearest; 5 km outside it does not', () => {
  assert.deepEqual(assegna(punto(12.0 - KM_LON_DEG, 42.1)), [['Alfa', 'vicino']]);
  assert.deepEqual(assegna(punto(12.1, 42.2 + KM_LAT_DEG)), [['Alfa', 'vicino']]);
  assert.deepEqual(assegna(punto(12.0 - 5 * KM_LON_DEG, 42.1)), [[null, null]]);
});

test('5 km outside falls back to admin3 when GeoNames has it, otherwise the row does not vote', () => {
  const lontano = 12.0 - 5 * KM_LON_DEG;
  assert.deepEqual(assegna(punto(lontano, 42.1, 'Delta'), punto(lontano, 42.1)), [['Delta', 'admin3'], [null, null]]);
});

test('the boundary beats admin3 when they disagree', () => {
  assert.deepEqual(assegna(punto(12.1, 42.1, 'Delta')), [['Alfa', 'confine']]);
});

const voto = (cap, comune, lat, lon, v, origine = 'confine') => ({ cap, comune, voto: v, origine, lat, lon });

test('a CAP takes its most frequent voting comune; on a tie the alphabetically first', () => {
  const rows = [
    voto('1', 'Fraz', 45.0, 7.0, 'Zeta'),
    voto('1', 'Fraz', 45.0, 7.0, 'Zeta'),
    voto('1', 'Fraz', 45.0, 7.0, 'Alfa'),
    voto('2', 'Fraz', 45.0, 7.0, 'Zeta'),
    voto('2', 'Fraz', 45.0, 7.0, 'Alfa'),
  ];
  assert.equal(aggregaCap(rows)['1'][0], 'Zeta');
  assert.equal(aggregaCap(rows)['2'][0], 'Alfa');
  assert.equal(aggregaCap(rows.reverse())['2'][0], 'Alfa');
});

test('a CAP with no voting row keeps the old rule: admin3, else the place name', () => {
  const senza = (cap, comune, lat) => ({ cap, comune, voto: null, origine: null, lat, lon: 10 });
  const cap = aggregaCap([senza('1', 'Bagnaia', 42), senza('2', 'Barete', 42), senza('2', 'Barete', 42), senza('2', 'Altro', 42)]);
  assert.equal(cap['1'][0], 'Bagnaia');
  assert.equal(cap['2'][0], 'Barete');
});

test('the coordinates are the mean of all the CAP\'s rows, voting or not', () => {
  const rows = [voto('1', 'Fraz', 42.0, 12.0, 'Alfa'), { cap: '1', comune: 'Fraz', voto: null, origine: null, lat: 43.0, lon: 14.0 }];
  assert.deepEqual(aggregaCap(rows)['1'], ['Alfa', 42.5, 13]);
});

test('the counts say where each CAP\'s comune came from', () => {
  const conteggi = {};
  aggregaCap(
    [
      voto('1', 'Fraz', 42, 12, 'Alfa'),
      voto('2', 'Fraz', 42, 12, 'Alfa', 'vicino'),
      voto('3', 'Fraz', 42, 12, 'Alfa', 'admin3'),
      { cap: '4', comune: 'Fraz', voto: null, origine: null, lat: 42, lon: 12 },
    ],
    conteggi,
  );
  assert.deepEqual(conteggi, { confine: 1, vicino: 1, admin3: 1, vecchia: 1 });
});

test('buildCapData with the limits names the comune, not the place', () => {
  const testo = [riga('00001', 'Frazione', '', '42.1', '12.1'), riga('00002', 'Frazione', 'Delta', '42.1', '12.35')].join('\n');
  const data = buildCapData(testo, '2026-10-21', LIMITI);
  assert.deepEqual(data.cap['00001'], ['Alfa', 42.1, 12.1]);
  assert.deepEqual(data.cap['00002'], ['Gamma', 42.1, 12.35]);
  assert.match(data.fonte, /ISTAT/);
  assert.match(data.fonte, /GeoNames/);
});
