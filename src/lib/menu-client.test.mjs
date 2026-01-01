import test from 'node:test';
import assert from 'node:assert/strict';
import { initMenu } from './menu-client.mjs';

class Nodo extends EventTarget {
  attributi = { 'aria-expanded': 'false' };
  classi = new Set();
  dataset = { labelOpen: 'Menu', labelClose: 'Chiudi' };
  etichetta = { textContent: 'Menu' };
  classList = { toggle: (nome, si) => (si ? this.classi.add(nome) : this.classi.delete(nome)) };
  getAttribute(nome) {
    return this.attributi[nome];
  }
  setAttribute(nome, valore) {
    this.attributi[nome] = valore;
  }
  querySelector() {
    return this.etichetta;
  }
  closest() {
    return this.link ? this : null;
  }
}

function prepara(t) {
  const prima = { window: globalThis.window, Element: globalThis.Element };
  globalThis.window = new EventTarget();
  globalThis.Element = Nodo;
  t.after(() => Object.assign(globalThis, prima));
  const toggle = new Nodo();
  const list = new Nodo();
  initMenu(toggle, list);
  const stato = () => [toggle.getAttribute('aria-expanded'), list.classi.has('nav-list--open'), toggle.etichetta.textContent];
  return { toggle, list, stato, premi: () => toggle.dispatchEvent(new Event('click')) };
}

const APERTO = ['true', true, 'Chiudi'];
const CHIUSO = ['false', false, 'Menu'];

test('the button opens and closes the menu', (t) => {
  const { stato, premi } = prepara(t);
  premi();
  assert.deepEqual(stato(), APERTO);
  premi();
  assert.deepEqual(stato(), CHIUSO);
});

test('choosing a link closes the menu; the space around the links does not', (t) => {
  const { list, stato, premi } = prepara(t);
  premi();
  list.dispatchEvent(new Event('click'));
  assert.deepEqual(stato(), APERTO);
  list.link = true;
  list.dispatchEvent(new Event('click'));
  assert.deepEqual(stato(), CHIUSO);
  premi();
  assert.deepEqual(stato(), APERTO);
});

test('signing in closes the menu', (t) => {
  const { stato, premi } = prepara(t);
  premi();
  window.dispatchEvent(new Event('casa-di-marina:accesso'));
  assert.deepEqual(stato(), CHIUSO);
});
