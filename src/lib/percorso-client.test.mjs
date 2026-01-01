// The journey's card with a studio that never finishes drawing and a page made of the few DOM calls the card uses
// (0.9-T19, D379): a complete answer makes "Avanti" ready at once, and every button acts at the first tap.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

class Nodo extends EventTarget {
  constructor(tag = 'div') {
    super();
    Object.assign(this, { tag, attrs: {}, figli: [], padre: null, dataset: {}, style: {}, className: '', value: '', checked: false, testo: '' });
    this.classList = { toggle() {}, add() {}, remove() {}, contains: () => false };
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
    if (k === 'value') this.value = v;
  }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  get disabled() { return 'disabled' in this.attrs; }
  set disabled(si) { if (si) this.attrs.disabled = ''; else delete this.attrs.disabled; }
  get hidden() { return 'hidden' in this.attrs; }
  set hidden(si) { if (si) this.attrs.hidden = ''; else delete this.attrs.hidden; }
  get textContent() { return this.testo + this.figli.map((f) => f.textContent).join(''); }
  set textContent(v) { this.figli = []; this.testo = v; }
  get childNodes() { return this.figli; }
  get isConnected() { return true; }
  append(...nodi) { for (const n of nodi) this.figli.push(typeof n === 'string' ? Object.assign(new Nodo('#testo'), { testo: n }) : Object.assign(n, { padre: this })); }
  replaceChildren(...nodi) { this.figli = []; this.testo = ''; this.append(...nodi); }
  replaceWith(n) { this.padre.figli[this.padre.figli.indexOf(this)] = Object.assign(n, { padre: this.padre }); }
  *tutti() { for (const f of this.figli) { yield f; yield* f.tutti(); } }
  /** `.class`, `[attribute]` or a tag. */
  querySelector(s) {
    const va = s.startsWith('.') ? (n) => n.className.split(' ').includes(s.slice(1)) : s.startsWith('[') ? (n) => s.slice(1, -1) in n.attrs : (n) => n.tag === s;
    for (const n of this.tutti()) if (va(n)) return n;
    return null;
  }
  querySelectorAll() { return []; }
  matches() { return false; }
  focus() {}
}

const globali = ['document', 'window', 'matchMedia'];
const prima = Object.fromEntries(globali.map((k) => [k, globalThis[k]]));
after(() => Object.assign(globalThis, prima));
let conMouse = false;
globalThis.document = Object.assign(new Nodo(), { createElement: (tag) => new Nodo(tag) });
globalThis.window = new EventTarget();
globalThis.matchMedia = (q) => ({ matches: q.includes('hover') ? conMouse : q.includes('portrait') });

const { initPercorso } = await import('./percorso-client.mjs');
const leggi = (f) => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url), 'utf8'));

function apri({ record = null, avvio, fotoLeggibile = true } = {}) {
  const root = new Nodo();
  const card = Object.assign(new Nodo(), { attrs: { 'data-card': '' } });
  for (const nome of ['data-progresso', 'data-corpo', 'data-piede']) card.append(Object.assign(new Nodo(), { attrs: { [nome]: '' } }));
  root.append(card);
  const muto = () => {};
  const studio = {
    // The easel is still drawing, for ever: what a slow phone looks like.
    staDisegnando: () => true,
    attesaMs: 3000,
    attendiDipinto: () => new Promise(muto),
    hasPhoto: () => true,
    campione: async () => null,
    inquadratura: () => null,
  };
  for (const nome of ['setTela', 'setTecnica', 'setFase', 'zooma', 'setDropAttivo', 'chiudiAvviso', 'setAvviso', 'chiudiInquadratura', 'relayout', 'inInquadratura', 'bianco']) studio[nome] = muto;
  // What the easel was told, in order (0.9.4-T1).
  const fatti = [];
  Object.assign(studio, {
    mostraAnteprima: async (immagine) => void fatti.push(['anteprima', immagine]),
    togliAnteprima: () => fatti.push(['via']),
    takePhoto: async () => (fatti.push(['foto']), fotoLeggibile),
    impostaInquadratura: muto,
  });
  const percorso = initPercorso(root, { record, avvio, quadroPronto: () => fatti.push(['pronto']), domande: leggi('dimmi-domande'), config: leggi('dimmi-configuratore'), testi: {}, studio });
  const piede = card.figli[2];
  const bottone = (testo) => [...piede.tutti()].find((n) => n.tag === 'button' && n.textContent === testo);
  /** What a finger or a mouse does: nothing at all on a disabled button. */
  const tocca = (testo) => {
    const b = bottone(testo);
    assert.ok(b && !b.disabled, `${testo} can be pressed at ${percorso.passo()}`);
    b.dispatchEvent(Object.assign(new Event('click'), { detail: 1 }));
  };
  const scegli = (valore) => {
    const input = [...card.tutti()].find((n) => n.attrs.type === 'radio' && n.value === valore);
    input.checked = true;
    input.dispatchEvent(new Event('change'));
  };
  return { percorso, card, bottone, tocca, scegli, fatti };
}

const pronto = (b) => !b.disabled && b.getAttribute('aria-disabled') === null;

test('"Avanti" is ready the moment the answer is given and acts at the first tap, while the easel still draws', () => {
  const { percorso, bottone, tocca, scegli } = apri();
  percorso.vai('q1');
  assert.ok(bottone('dimmi.avanti').disabled, 'no answer yet');
  scegli('verticale');
  assert.ok(bottone('dimmi.avanti').disabled, 'half an answer');
  scegli('media');
  assert.ok(pronto(bottone('dimmi.avanti')));
  tocca('dimmi.avanti');
  assert.equal(percorso.passo(), 'q2');
  assert.ok(bottone('dimmi.avanti').disabled, 'no photo yet');
  for (const [passo, valore] of [['q3', 'animale'], ['q5', 'me'], ['q6', 'camera'], ['q7', 'nofretta']]) {
    percorso.vai(passo);
    assert.ok(bottone('dimmi.avanti').disabled, `${passo} needs an answer`);
    scegli(valore);
    assert.ok(pronto(bottone('dimmi.avanti')), `${passo} is ready at once`);
    tocca('dimmi.avanti');
    assert.equal(percorso.passo(), `q${Number(passo.slice(1)) + 1}`);
  }
  percorso.vai('q9');
  assert.ok(pronto(bottone('dimmi.avanti')));
  tocca('dimmi.avanti');
  tocca('dimmi.avanti');
  assert.equal(percorso.passo(), 'fine');
});

for (const mouse of [false, true]) {
  const come = mouse ? 'mouse' : 'touch';
  test(`one press on "Mandami il quadro" opens the form (${come})`, () => {
    conMouse = mouse;
    const { percorso, card, tocca } = apri();
    percorso.vai('fine');
    tocca('dimmi.fine.manda');
    const campi = [...card.tutti()].filter((n) => n.tag === 'input').map((n) => n.attrs.name);
    assert.ok(campi.includes('name'));
  });

  test(`one press on "Cambia qualcosa" goes back (${come})`, () => {
    conMouse = mouse;
    const { percorso, tocca } = apri();
    percorso.vai('fine');
    tocca('dimmi.fine.cambia');
    assert.equal(percorso.passo(), 'q10');
  });
}

// --- A painting already on the easel (0.9.4-T1) ---

const bozza = {
  versione: 2,
  stato: 'bozza',
  immagine: 'saved picture',
  forma: 'orizzontale',
  larghezzaCm: 70,
  altezzaCm: 50,
  salvatoIl: '2026-12-24T03:00:00.000Z',
  percorso: { risposte: { forma: 'orizzontale', misura: 'media', foto: true, soggetto: 'animale', tecnica: 'acrilico', perChi: 'me', dove: 'camera', quando: 'nofretta' }, foto: 'photo', seme: 7 },
};
const calma = () => new Promise((fine) => setTimeout(fine, 5));

test('a saved painting opens on its last step, seen before anything is painted again', async () => {
  const { percorso, card, bottone, fatti } = apri({ record: bozza, avvio: 'riprendi' });
  await calma();
  assert.equal(percorso.passo(), 'fine');
  assert.equal(card.hidden, false);
  assert.ok(bottone('dimmi.fine.manda'));
  assert.deepEqual(fatti, [['anteprima', 'saved picture'], ['pronto'], ['foto']]);
});

test('a saved painting whose photo cannot be opened falls back to the choice, with nothing left on the easel', async () => {
  const { percorso, bottone, fatti } = apri({ record: bozza, avvio: 'riprendi', fotoLeggibile: false });
  await calma();
  assert.equal(percorso.passo(), 'scelta');
  assert.ok(bottone('dimmi.scelta.nuovo'));
  assert.deepEqual(fatti.at(-1), ['via']);
});

test('with nothing saved the studio starts empty and says at once that it is ready', () => {
  const { percorso, bottone, fatti } = apri();
  assert.equal(percorso.passo(), 'scelta');
  assert.ok(bottone('dimmi.scelta.continua'));
  assert.deepEqual(fatti, [['pronto']]);
});

test('back to a page the browser had kept: it opens again only when the painting on the easel has changed', async () => {
  const finestra = globalThis.window;
  try {
    // There is no IndexedDB here: the easel is empty now.
    for (const [record, ricariche] of [[bozza, 1], [null, 0]]) {
      let n = 0;
      globalThis.window = Object.assign(new EventTarget(), { location: { reload: () => (n += 1) } });
      apri({ record });
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }));
      await calma();
      assert.equal(n, 0, 'a page just loaded has read the easel itself');
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
      await calma();
      assert.equal(n, ricariche);
    }
  } finally {
    globalThis.window = finestra;
  }
});
