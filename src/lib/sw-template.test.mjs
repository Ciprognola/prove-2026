// The service worker's pages (0.6-T8): one copy per page, whatever the closing
// slash or the query, also when the host answers with a redirect. The template
// runs in a small fake worker; `fetch` and the caches are in memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ORIGIN = 'https://casa.test';

function creaWorker() {
  const listeners = {};
  const store = new Map();
  let rete = async () => {
    throw new TypeError('offline');
  };
  const caches = {
    async open(name) {
      if (!store.has(name)) store.set(name, new Map());
      const m = store.get(name);
      return { put: async (k, r) => void m.set(String(k.url ?? k), r), match: async (k) => m.get(String(k.url ?? k))?.clone() };
    },
    keys: async () => [...store.keys()],
    delete: async (n) => store.delete(n),
  };
  const self = { addEventListener: (t, f) => (listeners[t] = f), location: { origin: ORIGIN }, skipWaiting() {}, clients: { claim: async () => {} } };
  vm.runInNewContext(readFileSync(new URL('../sw/sw.template.js', import.meta.url), 'utf8'), { self, caches, URL, Set, Response, Promise, fetch: (r) => rete(r) });
  return {
    /** What a navigation to `path` gets with this network. */
    vai(path, risposta) {
      if (risposta) rete = async () => risposta;
      else {
        rete = async () => {
          throw new TypeError('offline');
        };
      }
      let out;
      listeners.fetch({ request: { method: 'GET', mode: /\.\w+$/.test(path) ? 'no-cors' : 'navigate', headers: new Headers(), url: ORIGIN + path }, respondWith: (p) => (out = p) });
      return out;
    },
  };
}

/** A same-origin answer as the browser gives it: its final address, and whether it was redirected. */
function pagina(testo, url, redirected = false, status = 200) {
  const r = new Response(testo, { status, headers: { 'content-type': 'text/html' } });
  const veste = (res) => {
    Object.defineProperties(res, { url: { value: ORIGIN + url }, redirected: { value: redirected }, type: { value: 'basic' } });
    const clone = res.clone.bind(res);
    res.clone = () => veste(clone());
    return res;
  };
  return veste(r);
}

test('a page kept at /ingresso/ answers /ingresso and /ingresso?riprendi offline ("Esci", the easel link)', async () => {
  const w = creaWorker();
  await w.vai('/ingresso/', pagina('hall', '/ingresso/'));
  assert.equal(await (await w.vai('/ingresso')).text(), 'hall');
  assert.equal(await (await w.vai('/ingresso/?riprendi')).text(), 'hall');
});

test('a page reached through the closing-slash redirect is kept, as a plain response', async () => {
  const w = creaWorker();
  await w.vai('/ingresso', pagina('hall', '/ingresso/', true));
  const offline = await w.vai('/ingresso');
  assert.equal(await offline.text(), 'hall');
  assert.equal(offline.redirected, false); // a redirected one cannot answer a navigation
});

test('a redirect to another page and an error are not kept', async () => {
  const w = creaWorker();
  await w.vai('/vecchia', pagina('home', '/home/', true));
  await assert.rejects(w.vai('/vecchia'));
  await w.vai('/contatti', pagina('rotta', '/contatti', false, 500));
  await assert.rejects(w.vai('/contatti'));
});

test("the diary's videos and audios go straight to the network and are never kept", () => {
  const w = creaWorker();
  assert.equal(w.vai('/_astro/video.abc.mp4', pagina('', '/_astro/video.abc.mp4')), undefined);
  assert.equal(w.vai('/_astro/voce.abc.mp3', pagina('', '/_astro/voce.abc.mp3')), undefined);
});
