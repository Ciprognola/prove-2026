import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ALTEZZA_CAVALLETTO_CM, STUDIO, indirizzoDelQuadro, piazzaQuadro, puntoNelPoligono, scatolaTocca, validateCavalletto } from './ingresso-cavalletto.mjs';

const dati = (nome) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'data', nome), 'utf-8'));
const cavalletto = dati('ingresso-cavalletto.json');
const uscite = dati('ingresso-uscite.json');
const scena = dati('studio-scena.json');
const tele = dati('prova/dimmi-configuratore.json').tele;
// The hall images (A-0.1-01-ingresso*.png): only their proportion matters.
const HALL = { orizzontale: { larghezza: 5504, altezza: 3072 }, verticale: { larghezza: 3072, altezza: 5504 } };
const tela = (forma, misura) => tele.find((t) => t.forma === forma && t.misura === misura);
const vicino = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);
// A canvas's proportion as the hall image shows it: width / height in pixels.
const proporzione = (q, hall) => (q.width * hall.larghezza) / (q.height * hall.altezza);

test('the real easel config is valid', () => {
  assert.deepEqual(validateCavalletto(cavalletto), []);
});

test('an invalid config is reported', () => {
  const rotto = structuredClone(cavalletto);
  rotto.sprite.ledgeTop = 1;
  delete rotto.piazzamento.verticale;
  assert.ok(validateCavalletto(rotto).length >= 2);
});

for (const orientamento of ['orizzontale', 'verticale']) {
  const p = cavalletto.piazzamento[orientamento];
  const hall = HALL[orientamento];
  const sprite = cavalletto.sprite;

  test(`${orientamento}: the feet are at "piedi", centred on "cx", and the sprite is "altezza" tall`, () => {
    const { cavalletto: c, piedi } = piazzaQuadro(sprite, p, tela('orizzontale', 'media'), hall);
    vicino(c.left + c.width / 2, p.cx);
    vicino(c.top + sprite.easelBottom * c.height, p.piedi);
    vicino(c.height, p.altezza);
    vicino(proporzione(c, hall), sprite.larghezza / sprite.altezza);
    assert.deepEqual(piedi, { x: p.cx, y: p.piedi });
  });

  test(`${orientamento}: the painting is centred on the mast with its bottom on the ledge`, () => {
    const { cavalletto: c, quadro } = piazzaQuadro(sprite, p, tela('orizzontale', 'piccola'), hall);
    vicino(quadro.left + quadro.width / 2, c.left + sprite.mastCentre * c.width);
    vicino(quadro.top + quadro.height, c.top + sprite.ledgeTop * c.height);
    assert.equal(quadro.scala, 1);
  });

  test(`${orientamento}: the cm scale is the studio's (the sprite's easel is ${ALTEZZA_CAVALLETTO_CM} cm)`, () => {
    assert.equal(ALTEZZA_CAVALLETTO_CM, scena.easelHeightCm);
    const piccola = piazzaQuadro(sprite, p, { forma: 'orizzontale', larghezzaCm: 40, altezzaCm: 30 }, hall).quadro;
    const doppia = piazzaQuadro(sprite, p, { forma: 'orizzontale', larghezzaCm: 80, altezzaCm: 60 }, hall).quadro;
    vicino(doppia.height, piccola.height * 2);
    // 190 cm of canvas would be exactly as tall as the sprite's easel (if the roof did not cap it).
    const alto = piazzaQuadro(sprite, { ...p, tettoMin: 0 }, { forma: 'orizzontale', larghezzaCm: 10, altezzaCm: 190 }, hall).quadro;
    vicino(alto.height, (sprite.easelBottom - sprite.easelTop) * p.altezza);
    vicino(proporzione(piccola, hall), 40 / 30, 1e-6);
  });

  test(`${orientamento}: no canvas rises above "tettoMin", and each keeps its proportions`, () => {
    for (const t of tele) {
      const { quadro } = piazzaQuadro(sprite, p, t, hall);
      assert.ok(quadro.top >= p.tettoMin - 1e-9, `${t.forma} ${t.misura} reaches ${quadro.top}`);
      vicino(proporzione(quadro, hall), t.larghezzaCm / t.altezzaCm, 1e-6);
    }
  });

  test(`${orientamento}: a cap that bites scales the painting down and keeps its bottom on the ledge`, () => {
    const basso = { ...p, tettoMin: p.piedi - p.altezza * 0.6 };
    const { cavalletto: c, quadro } = piazzaQuadro(sprite, basso, { forma: 'orizzontale', larghezzaCm: 100, altezzaCm: 80 }, hall);
    vicino(quadro.top, basso.tettoMin);
    assert.ok(quadro.scala < 1);
    vicino(quadro.top + quadro.height, c.top + sprite.ledgeTop * c.height);
  });

  test(`${orientamento}: a tondo keeps its round size`, () => {
    const tondi = tele.filter((x) => x.forma === 'tondo');
    assert.ok(tondi.length > 0);
    for (const t of tondi) {
      const { quadro } = piazzaQuadro(sprite, p, t, hall);
      assert.equal(quadro.tondo, true);
      vicino(proporzione(quadro, hall), 1, 1e-6);
    }
  });

  test(`${orientamento}: the easel and every painting stand inside the studio's opening`, () => {
    const [da, a] = p.apertura;
    for (const t of tele) {
      const { cavalletto: c, quadro } = piazzaQuadro(sprite, p, t, hall);
      for (const box of [c, quadro]) {
        assert.ok(box.left >= da - 1e-9 && box.left + box.width <= a + 1e-9, `${t.forma} ${t.misura} passes the door leaves`);
      }
    }
    const { cavalletto: c } = piazzaQuadro(sprite, p, tela('orizzontale', 'media'), hall);
    const box = { left: c.left * 100, top: c.top * 100, width: c.width * 100, height: c.height * 100 };
    for (const uscita of uscite) assert.equal(scatolaTocca(box, uscita.frames[orientamento]), uscita.id === 'dimmi', uscita.id);
  });

  test(`${orientamento}: a painting wider than the opening is shown smaller, still on the ledge`, () => {
    const { cavalletto: c, quadro } = piazzaQuadro(sprite, p, { forma: 'orizzontale', larghezzaCm: 200, altezzaCm: 60 }, hall);
    assert.ok(quadro.scala < 1);
    assert.ok(quadro.left >= p.apertura[0] - 1e-9 && quadro.left + quadro.width <= p.apertura[1] + 1e-9);
    vicino(quadro.top + quadro.height, c.top + sprite.ledgeTop * c.height);
    vicino(proporzione(quadro, hall), 200 / 60, 1e-6);
  });

  test(`${orientamento}: "Togli il quadro" stands below the doorway`, () => {
    const porta = uscite.find((u) => u.id === 'dimmi').frames[orientamento];
    assert.ok(p.togli * 100 > Math.max(...porta.map(([, y]) => y)));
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
