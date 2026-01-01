// What a room's page needs at once, loaded into the browser's cache while the visitor walks there
// (0.9.3-T2): its scripts with those they import, its styles, and the pictures it shows first.
// Nothing of it runs here.

/** More than this many pictures are not seen at once in any room. */
const IMMAGINI = 6;

/** The files a built script imports at once, as absolute addresses. Pure. */
export function importati(codice, indirizzo) {
  const trovati = [...codice.matchAll(/(?:\bfrom|\bimport)\s*["'](\.{1,2}\/[^"']+\.js|\/[^"']+\.js)["']/g)];
  return [...new Set(trovati.map(([, dove]) => new URL(dove, indirizzo).href))];
}

async function script(indirizzo, visti) {
  if (visti.has(indirizzo)) return;
  visti.add(indirizzo);
  const risposta = await fetch(indirizzo, { credentials: 'same-origin' });
  if (!risposta.ok) return;
  await Promise.all(importati(await risposta.text(), indirizzo).map((altro) => script(altro, visti)));
}

function immagine(img) {
  const padre = img.parentElement;
  // The browser picks, for this screen, the same file as on the page.
  const copia = document.importNode(padre?.localName === 'picture' ? padre : img, true);
  const sua = copia.localName === 'picture' ? copia.querySelector('img') : copia;
  sua.loading = 'eager';
  return sua.decode();
}

function immagineDi(indirizzo) {
  const img = new Image();
  img.src = indirizzo;
  return img.decode();
}

/** Resolves when all of it is there, or can't be had. `doc`: the page, parsed; `indirizzo`: where it came from. */
export function paginaPronta(doc, indirizzo) {
  const qui = (el, attributo) => new URL(el.getAttribute(attributo), indirizzo).href;
  const visti = new Set();
  const lavori = [
    ...[...doc.querySelectorAll('script[type="module"][src]')].map((s) => script(qui(s, 'src'), visti)),
    ...[...doc.querySelectorAll('link[rel="stylesheet"]')].map((l) => fetch(qui(l, 'href'), { credentials: 'same-origin' })),
    ...[...doc.querySelectorAll('link[rel="preload"][as="image"][href]')].map((l) => immagineDi(qui(l, 'href'))),
    ...[...doc.querySelectorAll('main img[loading="eager"][src]')].slice(0, IMMAGINI).map(immagine),
  ];
  return Promise.allSettled(lavori);
}
