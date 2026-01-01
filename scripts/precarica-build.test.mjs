import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildManifest, buildOutputs, extractPage, fontsInCss, scriptClosure, supabaseChunks, urlOfHtml, validatePrecarica } from './precarica-build.mjs';

const HOME = `<!doctype html><html><head>
<link rel="stylesheet" href="/_astro/base.AAA.css">
<script type="module" src="/_astro/home.BBB.js"></script>
</head><body><main>
<picture><source media="(max-width: 640px)" srcset="/img/reveal/s-900.webp"><img src="/img/reveal/s-2000.webp" alt="" loading="eager"></picture>
<picture><source srcset="/_astro/e.1.avif 480w, /_astro/e.2.avif 768w" type="image/avif" sizes="100vw"><source srcset="/_astro/e.1.webp 480w, /_astro/e.2.webp 768w" type="image/webp" sizes="100vw"><img src="/_astro/e.1.webp" srcset="/_astro/e.1.webp 480w, /_astro/e.2.webp 768w" sizes="100vw" alt="x"></picture>
<a href="/ingresso">Entra</a>
</main></body></html>`;

const INGRESSO = `<html><body>
<div class="ingresso-frame ingresso-frame--orizzontale"><picture><source srcset="/_astro/i.h.avif 480w" type="image/avif"><img src="/_astro/i.h.webp" srcset="/_astro/i.h.webp 480w"></picture>
<div data-orientamento="orizzontale" data-sprite-src="/_astro/c.webp" data-sprite-srcset="/_astro/c.200.webp 200w, /_astro/c.300.webp 300w" data-sprite-sizes="9vw"></div></div>
<div class="ingresso-frame ingresso-frame--verticale"><picture><img src="/_astro/i.v.webp" srcset="/_astro/i.v.webp 360w"></picture></div>
</body></html>`;

const VENDITA = `<html><body>
<img class="plain" src="/_astro/p.webp" srcset="/_astro/p.1.webp 320w" sizes="72vw" alt="">
<img class="hq" data-hq hidden alt="">
<div data-quadro data-zoom-src="/_astro/z.webp" data-zoom-srcset="/_astro/z.1600.webp 1600w, /_astro/z.2400.webp 2400w"></div>
<img src="https://elsewhere.example/x.png"><img src="data:image/gif;base64,AAAA">
</body></html>`;

const PAGES = { '/home': HOME, '/ingresso': INGRESSO, '/in-vendita': VENDITA, '/accedi': '<html><body><img src="/_astro/solo-accedi.webp"></body></html>' };
const FILES = {
  '/_astro/base.AAA.css': '@font-face{src:url(/_astro/f.1.woff2) format("woff2"),url(/_astro/f.1.woff) format("woff")}',
  '/_astro/home.BBB.js': 'const a="/img/reveal/extra.webp";',
};
const PAGINE = ['/home', '/ingresso', '/in-vendita'];

test('extractPage: picture, img and sprite items', () => {
  const home = extractPage(HOME);
  assert.equal(home.immagini.length, 2);
  assert.deepEqual(home.immagini[0], {
    tipo: 'picture',
    sources: [{ srcset: '/img/reveal/s-900.webp', media: '(max-width: 640px)' }],
    img: { src: '/img/reveal/s-2000.webp' },
  });
  assert.equal(home.immagini[1].sources[0].type, 'image/avif');
  assert.equal(home.immagini[1].img.sizes, '100vw');
  assert.deepEqual(home.css, ['/_astro/base.AAA.css']);
  assert.deepEqual(home.js, ['/_astro/home.BBB.js']);

  const vendita = extractPage(VENDITA);
  assert.deepEqual(vendita.immagini, [{ tipo: 'img', src: '/_astro/p.webp', srcset: '/_astro/p.1.webp 320w', sizes: '72vw' }]);

  const ingresso = extractPage(INGRESSO).immagini;
  assert.deepEqual(
    ingresso.map((i) => [i.tipo, i.orientamento]),
    [
      ['picture', 'orizzontale'],
      ['sprite', 'orizzontale'],
      ['picture', 'verticale'],
    ],
  );
  const sprite = ingresso.find((i) => i.tipo === 'sprite');
  assert.equal(sprite.sizes, '9vw');
  assert.equal(sprite.src, '/_astro/c.webp');
});

test('extractPage: zoom attributes are references, never images', () => {
  const page = extractPage(VENDITA);
  assert.ok(page.immagini.every((i) => !JSON.stringify(i).includes('/z.')));
  assert.ok(page.riferimenti.has('/_astro/z.webp'));
  assert.ok(page.riferimenti.has('/_astro/z.2400.webp'));
  assert.ok(!page.riferimenti.has('https://elsewhere.example/x.png'));
});

test('fontsInCss: only .woff2', () => {
  assert.deepEqual(fontsInCss(FILES['/_astro/base.AAA.css']), ['/_astro/f.1.woff2']);
});

test('urlOfHtml', () => {
  assert.equal(urlOfHtml('home/index.html'), '/home');
  assert.equal(urlOfHtml('404.html'), '/404');
  assert.equal(urlOfHtml('index.html'), '/');
});

test('buildManifest: lists, zoom files in tutti, unreferenced files absent', () => {
  const m = buildManifest({ pages: PAGES, textFiles: FILES, pagine: PAGINE });
  assert.deepEqual(m.pagine.map((p) => p.url), PAGINE);
  assert.deepEqual(m.css, ['/_astro/base.AAA.css']);
  assert.deepEqual(m.js, ['/_astro/home.BBB.js']);
  assert.deepEqual(m.font, ['/_astro/f.1.woff2']);
  for (const f of ['/_astro/z.webp', '/_astro/z.1600.webp', '/_astro/z.2400.webp', '/_astro/f.1.woff2', '/_astro/solo-accedi.webp', '/img/reveal/extra.webp', '/_astro/e.2.avif']) {
    assert.ok(m.tutti.includes(f), f);
  }
  assert.ok(!m.tutti.includes('/_astro/master.png'));
  // Zoom files are never preloaded.
  assert.ok(!JSON.stringify(m.pagine).includes('/z.'));
  assert.match(m.versione, /^[0-9a-f]{12}$/);
});

test('buildManifest: the version follows the HTML', () => {
  const a = buildManifest({ pages: PAGES, textFiles: FILES, pagine: PAGINE }).versione;
  const same = buildManifest({ pages: { ...PAGES }, textFiles: FILES, pagine: PAGINE }).versione;
  const changed = buildManifest({ pages: { ...PAGES, '/accedi': PAGES['/accedi'] + ' ' }, textFiles: FILES, pagine: PAGINE }).versione;
  assert.equal(a, same);
  assert.notEqual(a, changed);
});

test('buildOutputs: on writes the worker with the version and a manifest', () => {
  const o = buildOutputs({ attivo: true, comingSoon: false, template: "const V = '__VERSIONE__';", pages: PAGES, textFiles: FILES, pagine: PAGINE });
  assert.ok(o.manifest);
  assert.equal(o.sw, `const V = '${o.manifest.versione}';`);
});

test('buildOutputs: attivo false or coming-soon writes the off worker and no manifest', () => {
  for (const [attivo, comingSoon] of [[false, false], [true, true]]) {
    const o = buildOutputs({ attivo, comingSoon, template: 'ON', pages: PAGES, textFiles: FILES, pagine: PAGINE });
    assert.equal(o.manifest, null);
    assert.ok(o.sw.includes("n.startsWith('casa-')"));
    assert.ok(o.sw.includes('unregister()'));
    assert.ok(o.sw.includes('skipWaiting'));
    assert.ok(!o.sw.includes('ON'.repeat(3)));
  }
});

test('validatePrecarica', () => {
  assert.deepEqual(validatePrecarica({ attivo: true, pagine: ['/home'] }), []);
  assert.ok(validatePrecarica({ attivo: 'si', pagine: ['/home'] }).length > 0);
  assert.ok(validatePrecarica({ attivo: true, pagine: [] }).length > 0);
  assert.ok(validatePrecarica({ attivo: true, pagine: ['home'] }).length > 0);
  assert.ok(validatePrecarica(null).length > 0);
});

test('scriptClosure: follows relative imports, static and dynamic, to a fixpoint', () => {
  const files = {
    '/_astro/a.js': 'import{x}from"./b.js";const l=()=>import("./c.js");',
    '/_astro/b.js': 'import"./d.js";',
    '/_astro/c.js': 'export default 1',
    '/_astro/d.js': 'import{y}from"./a.js";',
    '/_astro/unused.js': '',
  };
  assert.deepEqual(scriptClosure(['/_astro/a.js'], files).sort(), ['/_astro/a.js', '/_astro/b.js', '/_astro/c.js', '/_astro/d.js']);
});

test('buildManifest: chunks a page script imports are in js and tutti', () => {
  const m = buildManifest({
    pages: PAGES,
    textFiles: { ...FILES, '/_astro/home.BBB.js': 'import("./chunk.CCC.js")', '/_astro/chunk.CCC.js': '' },
    pagine: PAGINE,
  });
  assert.ok(m.js.includes('/_astro/chunk.CCC.js'));
  assert.ok(m.tutti.includes('/_astro/chunk.CCC.js'));
});

// 0.6-T5: the sign-in popup imports supabase-js dynamically; the preload leaves it out.
const ACCOUNT_FILES = {
  ...FILES,
  '/_astro/home.BBB.js': 'const a="/img/reveal/extra.webp";const s=()=>import(`./dist.SUP.js`);import("./chunk.CCC.js")',
  '/_astro/chunk.CCC.js': 'import"./shared.DDD.js"',
  '/_astro/dist.SUP.js': 'import"./only-supabase.EEE.js";import"./shared.DDD.js"',
  '/_astro/only-supabase.EEE.js': '',
  '/_astro/shared.DDD.js': '',
};

test('buildManifest: an excluded chunk and what only it imports are left out; the rest is unchanged', () => {
  const tutto = buildManifest({ pages: PAGES, textFiles: ACCOUNT_FILES, pagine: PAGINE });
  const senza = buildManifest({ pages: PAGES, textFiles: ACCOUNT_FILES, pagine: PAGINE, escludi: ['/_astro/dist.SUP.js'] });
  const via = ['/_astro/dist.SUP.js', '/_astro/only-supabase.EEE.js'];

  assert.ok(via.every((j) => tutto.js.includes(j) && tutto.tutti.includes(j)));
  assert.ok(via.every((j) => !senza.js.includes(j) && !senza.tutti.includes(j)));
  assert.ok(senza.js.includes('/_astro/shared.DDD.js'), 'a chunk also imported elsewhere stays');
  assert.deepEqual(senza.js, tutto.js.filter((j) => !via.includes(j)));
  assert.deepEqual(senza.tutti, tutto.tutti.filter((j) => !via.includes(j)));
  assert.deepEqual(senza.css, tutto.css);
  assert.deepEqual(senza.font, tutto.font);
  assert.deepEqual(senza.pagine, tutto.pagine);
});

test('buildManifest: no exclusion is the same manifest as before', () => {
  assert.deepEqual(
    buildManifest({ pages: PAGES, textFiles: ACCOUNT_FILES, pagine: PAGINE, escludi: [] }),
    buildManifest({ pages: PAGES, textFiles: ACCOUNT_FILES, pagine: PAGINE }),
  );
});

test('supabaseChunks: only dynamic-entry chunks of supabase-js, from the module graph', () => {
  const bundle = {
    'a.js': { type: 'chunk', fileName: '_astro/dist.SUP.js', isDynamicEntry: true, facadeModuleId: String.raw`C:\repo\node_modules\@supabase\supabase-js\dist\index.mjs` },
    'b.js': { type: 'chunk', fileName: '_astro/dist.POSIX.js', isDynamicEntry: true, facadeModuleId: '/repo/node_modules/@supabase/supabase-js/dist/index.mjs' },
    'c.js': { type: 'chunk', fileName: '_astro/dist.OTHER.js', isDynamicEntry: true, facadeModuleId: '/repo/node_modules/libheif-js/index.js' },
    'd.js': { type: 'chunk', fileName: '_astro/AccediDialog.X.js', isDynamicEntry: false, facadeModuleId: '/repo/src/components/AccediDialog.astro?astro&type=script' },
    'e.js': { type: 'chunk', fileName: '_astro/static.SUP.js', isDynamicEntry: false, facadeModuleId: '/repo/node_modules/@supabase/supabase-js/dist/index.mjs' },
    'f.css': { type: 'asset', fileName: '_astro/x.css' },
  };
  assert.deepEqual(supabaseChunks(bundle), ['/_astro/dist.SUP.js', '/_astro/dist.POSIX.js']);
});

// 0.6-T7 (D226): the service-worker version must change only with the content.
// The two real builds in a row are compared in the PR; these guard what makes them equal.
test('determinism: the same pages give the same worker and version', () => {
  const input = { attivo: true, comingSoon: false, template: "const VERSIONE = '__VERSIONE__';", pages: PAGES, textFiles: FILES, pagine: PAGINE };
  const prima = buildOutputs(input);
  const seconda = buildOutputs(structuredClone(input));
  assert.equal(seconda.sw, prima.sw);
  assert.equal(seconda.manifest.versione, prima.manifest.versione);
});

test('determinism: no component bakes the build time into a form field', () => {
  const form = readFileSync(new URL('../src/components/ContactForm.astro', import.meta.url), 'utf8');
  assert.match(form, /name="started_at" value=\{STARTED_AT_SENZA_JS\}/);
  assert.doesNotMatch(form, /Date\.now|new Date|Math\.random|randomUUID/);
});
