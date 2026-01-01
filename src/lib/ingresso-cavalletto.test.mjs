import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { STUDIO, indirizzoDelQuadro, piazzaQuadro, puntoNelPoligono, scatolaTocca, studioNellaSala } from './ingresso-cavalletto.mjs';
import { canvasRect } from './studio.mjs';

const dati = (nome) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'data', nome), 'utf-8'));
const { dimmi } = dati('ingresso-porte.json');
const uscite = dati('ingresso-uscite.json');
const scena = dati('studio-scena.json');
const tele = dati('prova/dimmi-configuratore.json').tele;
// The hall images (A-0.1-01-ingresso*.png): only their proportion matters.
const HALL = { orizzontale: { larghezza: 5504, altezza: 3072 }, verticale: { larghezza: 3072, altezza: 5504 } };
const vicino = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);
// A canvas's proportion as the hall image shows it: width / height in pixels.
const proporzione = (q, hall) => (q.width * hall.larghezza) / (q.height * hall.altezza);

for (const orientamento of ['orizzontale', 'verticale']) {
  const hall = HALL[orientamento];
  const piazza = (t) => piazzaQuadro(dimmi, orientamento, scena, t, hall);
  const s = studioNellaSala(dimmi, orientamento, scena, hall);
  const { vano } = dimmi[orientamento];
  const appoggio = (t) => {
    const r = canvasRect(scena, orientamento, t);
    return { x: s.left + (r.left + r.width / 2) * s.width, y: s.top + (r.top + r.height) * s.height };
  };

  test(`${orientamento}: the studio behind the door keeps its picture's proportions`, () => {
    const { image } = scena.orientations[orientamento];
    vicino(proporzione(s, hall), image.width / image.height, 1e-6);
  });

  test(`${orientamento}: every painting stands on the studio's easel, in its proportions, inside the opening`, () => {
    for (const t of tele) {
      const quadro = piazza(t);
      const p = appoggio(t);
      vicino(quadro.left + quadro.width / 2, p.x);
      vicino(quadro.top + quadro.height, p.y);
      vicino(proporzione(quadro, hall), t.larghezzaCm / t.altezzaCm, 1e-6);
      assert.equal(quadro.tondo, t.forma === 'tondo');
      for (const [x, y] of [[quadro.left, quadro.top], [quadro.left + quadro.width, quadro.top], [quadro.left, quadro.top + quadro.height], [quadro.left + quadro.width, quadro.top + quadro.height]]) {
        assert.ok(x >= Math.min(...vano.map((v) => v[0])) - 1e-9 && x <= Math.max(...vano.map((v) => v[0])) + 1e-9, `${t.forma} ${t.misura} passes the door leaves`);
        assert.ok(y >= vano[0][1] - 1e-9 && y <= Math.max(...vano.map((v) => v[1])) + 1e-9, `${t.forma} ${t.misura} leaves the opening at ${y}`);
      }
    }
  });

  test(`${orientamento}: the size is the studio's own, and a painting too large for the opening is shown smaller on the same ledge`, () => {
    const piccola = piazza({ forma: 'orizzontale', larghezzaCm: 20, altezzaCm: 15 });
    const doppia = piazza({ forma: 'orizzontale', larghezzaCm: 40, altezzaCm: 30 });
    assert.equal(piccola.scala, 1);
    vicino(doppia.height, piccola.height * 2);
    const enorme = { forma: 'orizzontale', larghezzaCm: 400, altezzaCm: 100 };
    const quadro = piazza(enorme);
    assert.ok(quadro.scala < 1);
    vicino(quadro.top + quadro.height, appoggio(enorme).y);
    vicino(proporzione(quadro, hall), 4, 1e-6);
  });

  test(`${orientamento}: the painting touches the studio's door and no other`, () => {
    const q = piazza(tele[0]);
    const box = { left: q.left * 100, top: q.top * 100, width: q.width * 100, height: q.height * 100 };
    for (const uscita of uscite) assert.equal(scatolaTocca(box, uscita.frames[orientamento]), uscita.id === 'dimmi', uscita.id);
  });
}

test('the overlap check itself sees a corner, a crossing and a containment', () => {
  const quadrato = [
    [10, 10],
    [20, 10],
    [20, 20],
    [10, 20],
  ];
  assert.equal(scatolaTocca({ left: 15, top: 15, width: 10, height: 10 }, quadrato), true);
  assert.equal(scatolaTocca({ left: 0, top: 14, width: 30, height: 2 }, quadrato), true);
  assert.equal(scatolaTocca({ left: 0, top: 0, width: 50, height: 50 }, quadrato), true);
  assert.equal(scatolaTocca({ left: 21, top: 0, width: 5, height: 50 }, quadrato), false);
  assert.equal(puntoNelPoligono([15, 15], quadrato), true);
  assert.equal(puntoNelPoligono([25, 15], quadrato), false);
});

test('the painting on the easel leads to the resumed journey, or to the start of the studio for an older save', () => {
  const v1 = { immagine: new Blob(['jpeg']), forma: 'orizzontale', larghezzaCm: 40, altezzaCm: 30, salvatoIl: '2026-10-21T10:00:00.000Z' };
  const v2 = { ...v1, versione: 2, stato: 'bozza', percorso: { risposte: { forma: 'orizzontale' }, foto: new Blob(['foto']) } };
  assert.equal(indirizzoDelQuadro(v2), '/dimmi-il-tuo-quadro/?riprendi');
  assert.equal(indirizzoDelQuadro({ ...v2, stato: 'inviato', inviatoIl: '2026-10-26T10:00:00.000Z' }), '/dimmi-il-tuo-quadro/?riprendi');
  assert.equal(indirizzoDelQuadro(v1), STUDIO);
  assert.equal(indirizzoDelQuadro({ ...v1, versione: 2 }), STUDIO, 'version 2 without a journey cannot be resumed');
  assert.equal(indirizzoDelQuadro(null), STUDIO);
});
