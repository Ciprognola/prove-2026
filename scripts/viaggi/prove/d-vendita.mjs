// D. "I miei quadri in vendita".
import { cammina, filtra } from './c-quadri.mjs';
import { SALE, SITO, apri, cambia, elencoSala, ferma, finche, inSala, sparisce, visibile } from './comune.mjs';

const sala = SALE.vendita;
const davanti = (page) => page.locator('[data-item][data-current]');
const vai = async (v, copia, slug) => {
  await inSala(v, copia, sala, `?quadro=${slug}`);
  return finche(() => davanti(v.page).evaluate((e, s) => e.dataset.slug === s, slug));
};

/** Two fingers on the painting that move apart. */
async function pizzica(v, [x, y], da, a) {
  const cdp = await v.context.newCDPSession(v.page);
  const punti = (d) => [{ x: x - d, y, id: 1 }, { x: x + d, y, id: 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: punti(da) });
  for (let i = 1; i <= 16; i += 1) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: punti(da + ((a - da) * i) / 16) });
    await new Promise((r) => setTimeout(r, 25));
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

export default [
  {
    id: 'D1',
    lento: 1.5,
    prova: async (k) => {
      await cammina(k, sala, 'telefono');
      const { page } = await k.regia.attore();
      k.verifica('"Quadro 1 di 9"', await (async () => { await apri({ page }, k.copia, sala.via); return finche(async () => /^Quadro 1 di 9/.test(await sala.quale(page))); })());
    },
  },
  { id: 'D1-computer', lento: 1.5, prova: (k) => cammina(k, sala, 'computer') },
  { id: 'D1-filtri', lento: 1.2, prova: (k) => filtra(k, sala) },
  {
    id: 'D2',
    sito: 'stati',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      const casi = [
        ['strada-di-campagna', 'A painting with a price', { prezzo: /200/, carrello: true, avvisami: false }],
        ['parigi', 'A painting without a price', { prezzo: null, carrello: true, avvisami: false }],
        ['new-york', 'A painting Marina keeps aside by hand', { prezzo: /Riservato/, carrello: false, avvisami: false }],
        ['strada-di-campagna', 'A painting reserved by an offer', { prezzo: /Riservato/, carrello: false, avvisami: true, offerta: true }],
        ['lago-di-braies', 'A sold painting', { prezzo: /Venduto/, carrello: false, avvisami: false }],
      ];
      for (const [slug, testo, atteso] of casi) {
        regia.dice(testo);
        copia.regole.length = 0;
        if (atteso.offerta) copia.regole.push({ via: /^\/api\/disponibilita$/, risponde: { quadri: { [slug]: 'riservato' } } });
        verifica(`${testo}: it hangs on the wall`, await vai(v, copia, slug));
        await regia.pausa(1600);
        const q = davanti(page);
        const prezzo = q.locator('[data-prezzo-testo]');
        if (atteso.offerta) await finche(async () => atteso.prezzo.test(await prezzo.textContent()));
        const scritto = (await prezzo.count()) ? (await prezzo.textContent()).trim() : null;
        verifica(`${testo}: its card says ${scritto ?? 'nothing'}`, atteso.prezzo ? atteso.prezzo.test(scritto ?? '') : scritto === null);
        verifica(`${testo}: "Aggiungi" ${atteso.carrello ? 'is there' : 'is not there'}`, (await q.locator('[data-carrello]:visible').count()) === Number(atteso.carrello));
        verifica(`${testo}: "Avvisami" ${atteso.avvisami ? 'is there' : 'is not there'}`, (await q.locator('[data-avvisami]:visible').count()) === Number(atteso.avvisami));
        await q.locator('[data-vedi]').click();
        await visibile(page.locator('[data-zoom-titolo]'), 15_000);
        await regia.pausa(1400);
        // On this wall the price stays on the painting, also up close.
        const vendita = `${await page.locator('[data-zoom-vendita]').innerText().catch(() => '')} ${(await prezzo.count()) && (await prezzo.isVisible()) ? await prezzo.textContent() : ''}`;
        verifica(`${testo}: "Vedi" says the same (${vendita.replace(/\s+/g, ' ').trim() || 'nothing'})`, atteso.prezzo ? atteso.prezzo.test(vendita) : !/€|Riservato|Venduto/.test(vendita));
        verifica(`${testo}: the waiting list in "Vedi" ${atteso.avvisami ? 'is there' : 'is not there'}`, (await page.locator('[data-zoom-avviso]').isVisible()) === atteso.avvisami);
      }
    },
  },
  {
    id: 'D3',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      const scala = () => page.locator('[data-camera]').evaluate((e) => new DOMMatrixReadOnly(getComputedStyle(e).transform).a);
      const inZoom = () => visibile(page.locator('[data-riduci]'), 15_000);
      const chiudi = async () => {
        await page.locator('[data-riduci]').click();
        return (await sparisce(page.locator('[data-riduci]'), 15_000)) && ferma(page);
      };
      await vai(v, copia, 'strada-di-campagna');
      await regia.pausa(1800);
      const r = await davanti(page).locator('[data-quadro]').boundingBox();
      const centro = [r.x + r.width / 2, r.y + r.height / 2];
      if (regia.schermo === 'telefono') {
        regia.dice('Spreads two fingers on the painting');
        await pizzica(v, centro, 30, 130);
      } else {
        regia.dice('Turns the wheel with Ctrl on the painting');
        await page.mouse.move(...centro);
        await page.keyboard.down('Control');
        for (let i = 0; i < 4; i += 1) await page.mouse.wheel(0, -120);
        await page.keyboard.up('Control');
      }
      verifica('it goes closer', await inZoom());
      await regia.pausa(1500);
      verifica('a sharper photo is there', await finche(() => davanti(page).locator('[data-hq]').evaluate((e) => !e.hidden && e.naturalWidth > 0)));
      regia.dice('Closes: back on the wall');
      verifica('closing returns to the wall', await chiudi());
      await finche(() => page.locator(sala.vedi).isVisible());
      await regia.pausa(1200);
      regia.dice('Opens "Vedi", presses the magnifying glass, then taps twice');
      await page.locator(sala.vedi).click();
      await visibile(page.locator('[data-zoom-titolo]'), 15_000);
      await regia.pausa(1300);
      const lente = page.locator('[data-current] [data-lente]');
      verifica('the magnifying glass is there', await visibile(lente));
      const l = await lente.boundingBox();
      await v.tocca(l.x + l.width / 2, l.y + l.height / 2);
      verifica('it goes closer', await inZoom());
      await regia.pausa(900);
      const prima = await scala();
      const { width, height } = v.misure.viewport;
      await v.tocca(width / 2, height / 2);
      await page.waitForTimeout(90);
      await v.tocca(width / 2, height / 2);
      await regia.pausa(1300);
      verifica(`a double tap goes closer still (${prima.toFixed(1)} → ${(await scala()).toFixed(1)})`, (await scala()) > prima * 1.2);
      regia.dice('Closes: back in "Vedi"');
      await page.locator('[data-riduci]').click();
      verifica('closing leads back to "Vedi"', await visibile(page.locator('[data-zoom-titolo]'), 15_000));
    },
  },
  {
    id: 'D4',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      regia.dice('Walks along the whole wall and looks for the cat and the robin');
      await inSala(v, copia, sala);
      const conta = () => page.evaluate(() => Object.fromEntries(['gatto', 'pettirosso'].map((n) => [n, document.querySelectorAll(`[data-arredo="${n}"]:not([hidden])`).length])));
      const n = await conta();
      verifica(`one cat (${n.gatto}) and one robin (${n.pettirosso}) on the whole wall`, n.gatto === 1 && n.pettirosso === 1);
      const visti = new Set();
      // Also while walking past: one may sit halfway between two paintings.
      await page.evaluate(() => {
        window.__animali = new Set();
        const guarda = () => {
          for (const e of document.querySelectorAll('[data-arredo="gatto"], [data-arredo="pettirosso"]')) {
            const r = e.getBoundingClientRect();
            if (!e.hidden && r.right > 20 && r.left < innerWidth - 20) window.__animali.add(e.dataset.arredo);
          }
          requestAnimationFrame(guarda);
        };
        guarda();
      });
      const guarda = async () => {
        for (const a of await page.evaluate(() => [...window.__animali])) visti.add(a);
      };
      await regia.pausa(1200);
      await guarda();
      while (await page.locator(sala.avanti).isVisible()) {
        if (!(await cambia(page, sala, () => page.locator(sala.avanti).click()))) break;
        await guarda();
        await regia.pausa(visti.size ? 900 : 300);
      }
      verifica(`both are met along the way (${[...visti].join(', ')})`, visti.size === 2);
      const posti = () => page.evaluate(() => [...document.querySelectorAll('[data-arredo="gatto"]:not([hidden])')].map((e) => Math.round(e.offsetLeft)).join());
      const primo = await posti();
      regia.dice('Opens the room again: they sit somewhere else');
      const altri = new Set([primo]);
      for (let i = 0; i < 5 && altri.size < 2; i += 1) {
        await inSala(v, copia, sala);
        altri.add(await posti());
      }
      verifica('their place changes from visit to visit', altri.size > 1);
    },
  },
  {
    id: 'D5',
    sito: 'stati',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      regia.dice('"Lago di Braies", sold 5 days ago, still hangs with "Venduto"');
      verifica('sold 5 days ago: on the wall', await vai(v, copia, 'lago-di-braies'));
      await regia.pausa(1800);
      regia.dice('"Maiko", sold 40 days ago, is in no room');
      const nomi = (await elencoSala(page)).map((q) => q.slug);
      verifica('sold 40 days ago: not on the wall', !nomi.includes('maiko'));
      await page.locator('[data-salta]').click();
      await visibile(page.locator('[data-salta-menu]'));
      await regia.pausa(1800);
      await inSala(v, copia, SALE.quadri);
      verifica('nor in "I miei quadri"', !(await elencoSala(page)).some((q) => q.slug === 'maiko'));
    },
  },
  {
    id: 'D6',
    sito: 'vuota',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      regia.dice('Opens "In vendita" when nothing is for sale');
      await apri(v, copia, SITO.vendita);
      verifica('it says so', await visibile(v.page.getByText('Al momento non ho quadri in vendita')));
      await regia.pausa(1800);
      regia.dice('The way on works');
      await v.page.locator('main a:visible').first().click();
      verifica('a link leads on', await finche(async () => new URL(v.page.url()).pathname !== SITO.vendita));
      await regia.pausa(1500);
    },
  },
  {
    id: 'D7',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      await vai(v, copia, 'strada-di-campagna');
      await regia.pausa(1200);
      const prezzo = davanti(page).locator('[data-prezzo-testo]');
      verifica('it is for sale', /200/.test(await prezzo.textContent()));
      regia.dice('Meanwhile Marina reserves it for someone else. The visitor comes back to the page');
      copia.regole.push({ via: /^\/api\/disponibilita$/, risponde: { quadri: { 'strada-di-campagna': 'riservato' } } });
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      verifica('it says "Riservato"', await finche(async () => /Riservato/.test(await prezzo.textContent())));
      verifica('"Aggiungi" is gone, "Avvisami" is there', (await davanti(page).locator('[data-carrello]').isHidden()) && (await davanti(page).locator('[data-avvisami]').isVisible()));
      await regia.pausa(1600);
      regia.dice('The reservation ends: for sale again');
      copia.regole.pop();
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      verifica('it has its price again', await finche(async () => /200/.test(await prezzo.textContent())));
    },
  },
];
