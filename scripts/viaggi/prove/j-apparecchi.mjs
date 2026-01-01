// J. Devices: every kind of page at every size. Smoothness, other browsers and Lighthouse are measured apart.
import { PASSWORD } from '../copia.mjs';
import { SALE, SITO, apri, arriva, cambia, ferma, finche, inSala, visibile, vista } from './comune.mjs';
import { apriVedi, chiuso } from './e-da-vicino.mjs';

/**
 * What is wrong with the page as it stands: it scrolls sideways, or a button or link that shows is cut by the
 * screen's edge or lies under something else. Pages that scroll are looked at all the way down.
 */
const difetti = (page) => page.evaluate(async () => {
  const male = new Set();
  const nome = (e) => `"${(e.getAttribute('aria-label') || e.textContent || e.name || e.tagName).trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
  if (document.documentElement.scrollWidth > innerWidth + 1) male.add(`scrolls sideways: ${document.documentElement.scrollWidth} > ${innerWidth}`);
  const dialogo = document.querySelector('dialog[open]');
  const cose = [...(dialogo ?? document).querySelectorAll('a[href], button, input:not([type="hidden"]), select, textarea')].filter((e) => {
    if (e.disabled || e.closest('[inert], [aria-hidden="true"], .skip-link') || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = e.getBoundingClientRect();
    return r.width > 4 && r.height > 4;
  });
  /** What lies over the middle of it, or null. */
  const coperto = (e) => {
    const r = e.getBoundingClientRect();
    const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
    if (x < 0 || x > innerWidth) return null;
    const sopra = document.elementFromPoint(x, y);
    if (!sopra) return 'nothing';
    if (e.contains(sopra) || sopra.contains(e) || sopra.closest('label')?.contains(e) || (e.id && sopra.closest(`label[for="${e.id}"]`))) return null;
    return `<${sopra.tagName.toLowerCase()} class="${String(sopra.className.baseVal ?? sopra.className).slice(0, 50)}">`;
  };
  const y0 = scrollY;
  for (const e of cose) {
    // The page's own scrolling only: a row that slides under its frame is meant to.
    let r = e.getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight) {
      e.scrollIntoView({ block: 'center', behavior: 'instant' });
      await new Promise((f) => setTimeout(f, 30));
      r = e.getBoundingClientRect();
    }
    let striscia = false;
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1) striscia = true;
    if ((r.left < -1 || r.right > innerWidth + 1) && !striscia) male.add(`${nome(e)} is cut at the side`);
    if (r.top < -1 || r.bottom > innerHeight + 1) { if (r.height < innerHeight) male.add(`${nome(e)} can't be scrolled into view`); continue; }
    let sopra = coperto(e);
    if (sopra) {
      // Under a bar that stays in place: it is fine if it can be scrolled out from there.
      e.scrollIntoView({ block: 'center', behavior: 'instant' });
      await new Promise((f) => setTimeout(f, 30));
      sopra = coperto(e);
    }
    if (sopra) male.add(`${nome(e)} lies under ${sopra}`);
  }
  scrollTo({ top: y0, behavior: 'instant' });
  return [...male];
});

const giro = (schermo) => async ({ copia, regia, verifica }) => {
  const v = await regia.attore({ schermo });
  const { page } = v;
  const guarda = async (cosa) => {
    await regia.pausa(900);
    const male = await difetti(page);
    verifica(`${cosa}${male.length ? `: ${male.slice(0, 5).join('; ')}` : ''}`, male.length === 0);
  };
  regia.dice('Opening and hall');
  await apri(v, copia, '/');
  await guarda('opening');
  await apri(v, copia, SITO.ingresso);
  await regia.pausa(1500);
  await guarda('hall');
  for (const [nome, sala, quadro] of [['"I miei quadri"', SALE.quadri, 'la-quiete'], ['"In vendita"', SALE.vendita, 'strada-di-campagna']]) {
    regia.dice(`${nome}, "Vedi" and "Salta a…"`);
    await inSala(v, copia, sala, `?quadro=${quadro}`);
    await guarda(nome);
    await apriVedi(page, sala);
    await guarda(`${nome}: up close`);
    await page.keyboard.press('Escape');
    await finche(() => page.locator(sala.vedi).first().isVisible());
    await ferma(page);
    await page.locator('button:visible', { hasText: 'Salta a' }).first().click();
    await visibile(page.locator('dialog[open]'));
    await guarda(`${nome}: "Salta a…"`);
  }
  regia.dice('"Dimmi il tuo quadro", the diary');
  await apri(v, copia, SITO.dimmi);
  await regia.pausa(1500);
  await guarda('"Dimmi il tuo quadro"');
  await apri(v, copia, SITO.diario);
  await regia.pausa(1800);
  await guarda('diary');
  regia.dice('Contact, newsletter, legal page, sign-in');
  for (const via of ['/contatti/', '/newsletter/', '/note-legali/', '/accedi/', '/non-esiste/']) {
    regia.previsti = /404/;
    await apri(v, copia, via);
    await regia.pausa(500);
    await guarda(via);
  }
  regia.dice('An account');
  await copia.account({ email: 'anna@prova.test', nome: 'Anna Rossi' });
  await apri(v, copia, '/accedi/');
  const m = vista(page, 'accedi');
  await m.locator('[name="email"]').fill('anna@prova.test');
  await m.locator('[name="password"]').fill(PASSWORD);
  await m.locator('[type="submit"]').click();
  await visibile(vista(page, 'dentro'), 15_000);
  await guarda('account');
};

/** The movements to look at: into each room, one step, "Vedi" and back. What they cost is measured by `fluidita.mjs`. */
const movimenti = (schermo) => async ({ copia, regia, verifica }) => {
  const v = await regia.attore({ schermo });
  const { page } = v;
  for (const [via, sala, nome] of [[SITO.quadri, SALE.quadri, 'I miei quadri'], [SITO.vendita, SALE.vendita, 'I miei quadri in vendita'], [SITO.dimmi, null, 'Dimmi il tuo quadro']]) {
    regia.dice(`Walks into "${nome}"`);
    await apri(v, copia, SITO.ingresso);
    await regia.pausa(1500);
    await page.locator(`main a[href^="${via.replace(/\/$/, '')}"]:visible`).last().click();
    verifica(`walks into "${nome}"`, await arriva(page, via));
    await regia.pausa(2500);
    if (!sala) continue;
    regia.dice(`"${nome}": on to the next painting, then "Vedi" and back`);
    await cambia(page, sala, () => page.locator(sala.avanti).click());
    await apriVedi(page, sala);
    await regia.pausa(1200);
    await page.keyboard.press('Escape');
    verifica(`"${nome}": back at the painting`, await chiuso(page, sala));
    await regia.pausa(700);
  }
};

export default [
  { id: 'J1', prova: movimenti('telefono') },
  { id: 'J1-computer', prova: movimenti('computer') },
  ...[
    ['J2-360', 'piccolo'],
    ['J2-390', 'telefono'],
    ['J2-side', 'coricato'],
    ['J2-tablet', 'tavoletta'],
    ['J2-1366', 'computer'],
    ['J2-1920', 'grande'],
    ['J2-wide', 'largo'],
  ].map(([id, schermo]) => ({ id, solo: true, schermo, prova: giro(schermo) })),
];
