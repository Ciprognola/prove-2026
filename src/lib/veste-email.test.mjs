import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCopy } from './copy-parse.mjs';
import { CHIAVI_VESTE, vesti } from './veste-email.mjs';

const TESTI = parseCopy(readFileSync(new URL('../../docs/copy-it.md', import.meta.url), 'utf8'));
const SITO = 'https://marinaesempio.com';
const persona = (text, modo = {}) => vesti({ subject: 'Oggetto', text }, { sito: SITO, ferma: `${SITO}/newsletter/#ferma=prova`, ...modo }, TESTI);

test('every word of the layout is in the copy file', () => {
  assert.deepEqual(CHIAVI_VESTE.filter((k) => !TESTI[k]), []);
});

test('what a visitor wrote never becomes markup, in the body, the subject or a link', () => {
  const { html } = vesti({ subject: '<img src=x onerror=1>', text: 'Ciao <b>Marina</b> & "tutti"\n\nhttps://x.example/a"onclick=1 <script>alert(1)</script>\n\n> </blockquote><h1>' }, { per: 'artista', sito: SITO }, TESTI);
  assert.doesNotMatch(html, /<b>|<script|<img|<h1|" ?onclick/);
  assert.match(html, /Ciao &lt;b&gt;Marina&lt;\/b&gt; &amp; &quot;tutti&quot;/);
});

test('a line that ends with a link of the site is a button; others stay links, and foreign ones are shown whole', () => {
  const { html, text } = persona(`Lo trovi qui: ${SITO}/in-vendita/\n\nPuoi entrare da ${SITO}/accedi/ e basta.\n\nPer seguire il pacco: https://corriere.example/p?id=1&x=2.`);
  assert.match(html, /Lo trovi qui:<\/p>.*href="https:\/\/marinaesempio\.com\/in-vendita\/"[^>]*>Guarda i quadri in vendita</);
  assert.match(html, />marinaesempio\.com\/accedi<\/a> e basta/);
  assert.match(html, /href="https:\/\/corriere\.example\/p\?id=1&amp;x=2"[^>]*>https:\/\/corriere\.example\/p\?id=1&amp;x=2<\/a>\./);
  assert.match(text, /Lo trovi qui: https:\/\/marinaesempio\.com\/in-vendita\//, 'the text version keeps the address');
});

test('an address that only looks like the site is not a button', () => {
  assert.doesNotMatch(persona('Vai: https://marinaesempio.com.example/accedi/').html, /Entra nel tuo account/);
  assert.doesNotMatch(persona('Vai: https://marinaesempio.com@example.com/accedi/').html, /Entra nel tuo account/);
});

test('lists and quotes', () => {
  const { html } = persona('Puoi pagare così:\n- Bonifico\n- PayPal\n\n> prima\n> seconda');
  assert.match(html, /così:<\/p><ul[^>]*><li[^>]*>Bonifico<\/li><li[^>]*>PayPal<\/li><\/ul>/);
  assert.match(html, /<blockquote[^>]*><p[^>]*>prima<br>seconda<\/p><\/blockquote>/);
});

test('the footer: contacts and "Disiscriviti" for people, her area for the artist, in both versions', () => {
  const p = persona('Ciao');
  for (const v of [p.html, p.text]) {
    assert.match(v, /https:\/\/marinaesempio\.com\/contatti\//);
    assert.match(v, /https:\/\/marinaesempio\.com\/newsletter\/#ferma=prova/);
    assert.match(v, /Le email sulle tue richieste/);
  }
  const a = vesti({ subject: 'x', text: 'Ciao' }, { per: 'artista', sito: SITO }, TESTI);
  assert.match(a.html, /\/area-artista\//);
  assert.doesNotMatch(a.html + a.text, /Disiscriviti/);
});

test('no picture, no outside file', () => {
  assert.doesNotMatch(persona('Ciao').html, /<img|url\(|<link|@import|<script/);
});

test("a link to one request in Marina's inbox is a button with its own words (0.9-T18)", () => {
  assert.match(persona(`È qui: ${SITO}/area-artista/posta/#commissione/abc`).html, /posta\/#commissione\/abc"[^>]*>Apri la richiesta</);
});

test('words that lead to a page of the site are a link; elsewhere they stay as they were written (0.9.1-T12)', () => {
  const { html, text } = persona(`Ti ho lasciato un messaggio. [Entra](${SITO}/accedi/#richiesta=1&messaggio=2)`);
  assert.match(html, /messaggio\. <a href="https:\/\/marinaesempio\.com\/accedi\/#richiesta=1&amp;messaggio=2"[^>]*>Entra<\/a>/);
  assert.doesNotMatch(text, /\[Entra\]/);
  assert.match(text, /Entra: https:\/\/marinaesempio\.com\/accedi\/#richiesta=1&messaggio=2/);
  assert.doesNotMatch(persona('[Entra](https://altrove.example/)').html, /<a[^>]*>Entra</);
});
