import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importati } from './pagina-pronta.mjs';

test('the scripts a built script imports at once are found, those it may load later are not', () => {
  const codice = 'import{a as b}from"./uno.js";import"./due.js";import c from "/_astro/tre.js";import{d}from"./uno.js";const x=()=>import("./dopo.js");export{q}from"./quattro.js";';
  assert.deepEqual(importati(codice, 'https://x.it/_astro/pagina.js'), ['uno', 'due', 'tre', 'quattro'].map((n) => `https://x.it/_astro/${n}.js`));
});
