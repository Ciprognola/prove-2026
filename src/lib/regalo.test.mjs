import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coriandoli, regaloDelQuadro, regaloDi, salto } from './regalo.mjs';

test('the box follows the delivery: none before it leaves, closed until it arrives, then opened once', () => {
  const cosa = (passo, altro) => ({ stato: 'pagata', regalo_aperto_il: null, spedizioni: passo && { stato: passo }, ...altro });
  for (const tipo of ['acquisto', 'commissione']) {
    assert.deepEqual([null, 'preparazione', 'spedita', 'pronta', 'consegnata'].map((passo) => regaloDi(tipo, cosa(passo))), [null, null, 'viaggio', 'viaggio', 'chiuso']);
    assert.equal(regaloDi(tipo, cosa('consegnata', { regalo_aperto_il: '2026-12-23T10:00:00Z' })), 'aperto');
    assert.equal(regaloDi(tipo, cosa('spedita', { regalo_aperto_il: '2026-12-23T10:00:00Z' })), 'viaggio', 'opened before 0.9.2, when it was paid');
    assert.equal(regaloDi(tipo, { stato: 'accettata' }), null);
  }
  assert.equal(regaloDi('messaggio', cosa('consegnata')), null);
});

test('the painting starts hidden behind the front of the box and jumps above its rim, whatever its shape', () => {
  const scatola = { l: 240, a: 240, y: 100 };
  const orlo = 0.4;
  const rim = scatola.y + scatola.a * orlo;
  for (const [l, a] of [[300, 400], [300, 150], [320, 320], [60, 420]]) {
    const quadro = { l, a, y: 20 };
    const { dentro, fuori } = salto({ quadro, scatola }, orlo);
    const cima = (p) => quadro.y + a / 2 + p.y - (a * p.scala) / 2;
    const fondo = (p) => cima(p) + a * p.scala;
    assert.ok(cima(dentro) > rim && fondo(dentro) < scatola.y + scatola.a && l * dentro.scala < scatola.l, `inside: ${l}×${a}`);
    assert.ok(cima(fuori) > -20 && fondo(fuori) < rim + 30 && fuori.scala >= dentro.scala && l * fuori.scala < scatola.l, `out: ${l}×${a}`);
  }
});

test('the paper bits fly to both sides, the same for the same seed', () => {
  const pezzi = coriandoli(20, 3);
  assert.deepEqual(pezzi, coriandoli(20, 3));
  assert.equal(pezzi.length, 20);
  assert.ok(pezzi.some((p) => p.x < -0.5) && pezzi.some((p) => p.x > 0.5));
});

test('a saved painting has a parcel only when its own commission has arrived and is not opened', () => {
  const record = { stato: 'inviato', richiesta: 'b1', utente: 'anna' };
  const r = { id: 'k1', tipo: 'commissione', id_browser: 'b1', regalo: 'chiuso' };
  assert.equal(regaloDelQuadro(record, [{ ...r, id_browser: 'b0' }, r], 'anna'), r);
  assert.equal(regaloDelQuadro({ ...record, utente: undefined }, [r], 'anna'), r);
  for (const [rec, righe, chi] of [[null, [r], 'anna'], [{ ...record, stato: 'bozza' }, [r], 'anna'], [{ ...record, richiesta: undefined }, [{ ...r, id_browser: undefined }], 'anna'], [record, [r], 'bruno'], [record, [r], null], [record, [{ ...r, regalo: 'aperto' }], 'anna'], [record, [{ ...r, regalo: null }], 'anna'], [record, [{ ...r, regalo: 'viaggio' }], 'anna'], [record, null, 'anna']]) assert.equal(regaloDelQuadro(rec, righe, chi), null);
});
