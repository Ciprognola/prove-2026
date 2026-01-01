// A. The opening and the house.
import { SITO, apri, arriva, nonEsce, visibile } from './comune.mjs';

const finita = (page) => visibile(page.locator('[data-reveal-rivedi]'), 25_000);
const animali = (page) => page.locator('[data-reveal-gechi] *, [data-reveal-farfalle] *').count();

const prima = (schermo) => async ({ copia, regia, verifica }) => {
  const v = await regia.attore({ schermo });
  regia.dice('Opens the site for the first time: the house draws itself');
  await v.page.goto(copia.origine, { waitUntil: 'commit' });
  verifica('"Entra" is there from the first moment', await visibile(v.page.locator('[data-entra-link]'), 1500));
  await regia.pausa(2500);
  verifica('geckos and butterflies are part of the drawing', (await animali(v.page)) > 0);
  verifica('the drawing ends with "Rivedi l\'apertura"', await finita(v.page));
  verifica('"Salta" is gone', !(await v.page.locator('[data-reveal-skip]').isVisible()));
  verifica('nothing scrolls sideways', await nonEsce(v.page));
  regia.dice('The house is finished, with its geckos and butterflies');
  await regia.pausa(2500);
  regia.dice('Presses "Entra"');
  await v.page.locator('[data-entra-link]').click();
  verifica('the hall opens', await arriva(v.page, SITO.ingresso));
  await regia.pausa(1500);
};

export default [
  { id: 'A1', prova: prima('telefono') },
  { id: 'A1-computer', prova: prima('computer') },
  {
    id: 'A2',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      regia.dice('Presses "Entra" while the house is still being drawn');
      await apri(v, copia, '/home');
      await regia.pausa(1800);
      verifica('the drawing is still going on', !(await v.page.locator('[data-reveal-rivedi]').isVisible()));
      await v.page.locator('[data-entra-link]').click();
      verifica('the hall opens', await arriva(v.page, SITO.ingresso));
      verifica('the three rooms are there', await visibile(v.page.locator('[data-stanza="quadri"]')));
      await regia.pausa(1500);
    },
  },
  {
    id: 'A3',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      regia.dice('Presses "Salta": the finished house shows at once');
      await apri(v, copia, '/home');
      await regia.pausa(1500);
      await v.page.locator('[data-reveal-skip]').click();
      verifica('"Salta" shows the finished house at once', await visibile(v.page.locator('[data-reveal-rivedi]'), 1500));
      await regia.pausa(1500);
      const altro = await regia.attore();
      await regia.scena(altro);
      regia.dice('Another visitor taps the picture instead: the same');
      await apri(altro, copia, '/home');
      await regia.pausa(1500);
      await altro.page.mouse.click(180, 400);
      verifica('a tap on the picture does the same', await visibile(altro.page.locator('[data-reveal-rivedi]'), 1500));
      await regia.pausa(1200);
    },
  },
  {
    id: 'A4',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      regia.dice('Comes back to the house: it is already drawn');
      await apri(v, copia, '/home');
      await v.page.locator('[data-reveal-skip]').click();
      await apri(v, copia, '/home');
      verifica('the second time the house is already there', await visibile(v.page.locator('[data-reveal-rivedi]'), 3000));
      await regia.pausa(1200);
      regia.dice('Presses "Rivedi l\'apertura": it is drawn again');
      await v.page.locator('[data-reveal-rivedi]').click();
      verifica('the drawing starts again', await visibile(v.page.locator('[data-reveal-skip]'), 5000));
      verifica('it goes on to the end', await finita(v.page));
      const calmo = await regia.attore({ contesto: { reducedMotion: 'reduce' } });
      await regia.scena(calmo);
      regia.dice('With "reduce motion" on, the button is not there');
      await apri(calmo, copia, '/home');
      await regia.pausa(1500);
      verifica('not offered with reduced motion', !(await calmo.page.locator('[data-reveal-rivedi]').isVisible()));
    },
  },
  {
    id: 'A5',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore({ contesto: { reducedMotion: 'reduce' } });
      regia.dice('With "reduce motion" on: the house is there at once, no drawing');
      await apri(v, copia, '/home');
      await regia.pausa(1200);
      verifica('no drawing', !(await v.page.locator('[data-reveal-skip]').isVisible()));
      await v.page.locator('[data-entra-link]').click();
      verifica('the hall opens', await arriva(v.page, SITO.ingresso));
      await regia.pausa(1000);
      for (const [stanza, via, nome] of [['quadri', SITO.quadri, 'I miei quadri'], ['dimmi', SITO.dimmi, 'Dimmi il tuo quadro'], ['vendita', SITO.vendita, 'I miei quadri in vendita']]) {
        regia.dice(`Opens "${nome}": no walk, the room is there`);
        await v.page.locator(`[data-stanza="${stanza}"]`).click();
        verifica(`"${nome}" opens`, await arriva(v.page, via));
        await regia.pausa(1500);
        if (stanza !== 'dimmi') {
          await v.page.locator('[data-corridoio-next]:visible, [data-succ]:visible').first().click();
          await regia.pausa(900);
        }
        await v.page.locator('a.brand').click();
        await arriva(v.page, SITO.ingresso);
        await regia.pausa(500);
      }
      regia.dice('The diary: pages change without turning');
      await apri(v, copia, '/diario');
      await regia.pausa(1500);
    },
  },
  {
    id: 'A6',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      copia.regole.push({ via: /\/_astro\/.*\.js$/, ritardo: 11_000 });
      regia.dice('A very slow connection: the site\'s scripts take 11 seconds');
      await v.page.goto(`${copia.origine}/home`, { waitUntil: 'commit' });
      verifica('"Entra" is there while waiting', await visibile(v.page.locator('[data-entra-link]'), 3000));
      const quadro = () => v.page.evaluate(() => {
        const s = getComputedStyle(document.querySelector('[data-reveal-final]'));
        return s.visibility !== 'hidden' && Number(s.opacity) > 0.5;
      });
      await regia.pausa(3000);
      verifica('the finished house is not shown before its drawing', !(await quadro()));
      await regia.pausa(6000);
      regia.dice('After 8 seconds the picture appears anyway');
      verifica('after 8 seconds the picture is there', await quadro());
      await regia.pausa(1500);
      copia.regole.length = 0;
      await v.page.locator('[data-entra-link]').click();
      verifica('"Entra" works', await arriva(v.page, SITO.ingresso));
    },
  },
  {
    id: 'A7',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      regia.dice('First visit: the hall and the rooms are kept on the device');
      await apri(v, copia, SITO.ingresso);
      await v.page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
      await v.page.waitForLoadState('networkidle');
      await regia.pausa(4000);
      await v.page.reload();
      await v.page.waitForLoadState('networkidle');
      copia.pagine.length = 0;
      regia.dice('Another day: the pictures come from the device');
      await apri(v, copia, SITO.ingresso);
      await regia.pausa(2000);
      const presi = copia.pagine.filter((p) => /\.(webp|avif|js|css|woff2)$/.test(p) && p !== '/sw.js');
      verifica(`pictures and scripts come from the device (asked again: ${presi.length})`, presi.length === 0);
      regia.dice('Marina changes something: the new version arrives by itself');
      copia.regole.push({ via: /^\/sw\.js$/, cambia: (t) => t.replace(/VERSIONE = '\w+'/, "VERSIONE = 'nuova-000001'") }, { via: /^\/ingresso\/?$/, cambia: (t) => t.replace('Quadri</', 'Quadri NUOVI</') });
      await v.page.reload();
      await regia.pausa(2500);
      await v.page.reload();
      await regia.pausa(1500);
      verifica('the new version is shown', /Quadri NUOVI/.test(await v.page.content()));
    },
  },
  {
    id: 'A8',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore({ js: false });
      regia.dice('Without JavaScript: the house is there, finished');
      await apri(v, copia, '/home');
      verifica('"Entra" is there', await v.page.locator('[data-entra-link]').isVisible());
      await regia.pausa(1200);
      await v.page.locator('[data-entra-link]').click();
      verifica('the hall opens', await arriva(v.page, SITO.ingresso));
      await regia.pausa(1200);
      for (const [via, cosa] of [[SITO.quadri, 'the paintings'], [SITO.vendita, 'the paintings for sale'], [SITO.dimmi, '"Dimmi il tuo quadro"'], [SITO.diario, 'the diary'], ['/contatti/', 'the contact form'], ['/newsletter/', 'the newsletter'], ['/accedi/', 'signing in'], ['/note-legali/', 'the legal page']]) {
        regia.dice(`Without JavaScript: ${cosa}`);
        await apri(v, copia, via);
        const testo = (await v.page.locator('main').innerText().catch(() => '')).trim();
        verifica(`${via} has something to read`, testo.length > 40);
        verifica(`${via} shows its menu`, await v.page.locator('#nav-list a').first().isVisible());
        await regia.pausa(1800);
      }
    },
  },
];
