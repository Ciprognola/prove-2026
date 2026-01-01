// G. The diary.
import { SALE, SITO, apri, arriva, cambia, ferma, finche, inSala, menu, nonEsce, striscia, visibile } from './comune.mjs';

const TOTALE = 11;
const conto = (page) => page.locator('[data-conto]').textContent().then((x) => x.trim());
const posata = (page) => finche(() => page.evaluate(() => !document.documentElement.hasAttribute('data-gira')), 20_000);
const lette = (page) => page.locator('[data-segni] .letta').count();
/** The last page that is open: 0 is the cover. */
const pagina = async (page) => Number((/(\d+) di/.exec(await conto(page)) ?? [0, 0])[1]);
const aperto = (page) => page.locator('[data-diario][data-pronto]').first().waitFor({ state: 'attached' }).then(() => posata(page));
const gira = async (page, azione) => {
  const prima = await conto(page);
  await azione();
  const dopo = await finche(async () => ((await conto(page)) !== prima ? conto(page) : false));
  await posata(page);
  return dopo;
};
const avanti = (page) => gira(page, () => page.locator('[data-avanti]').click());
/** Reads the open pages, until their marks are lit. */
const leggi = (page) => finche(() => page.evaluate(() => { const ora = [...document.querySelectorAll('[data-segni] .aperta')]; return ora.every((s) => s.classList.contains('letta')); }), 15_000);
async function leggiTutto(page) {
  for (let i = 0; i <= TOTALE; i += 1) {
    await leggi(page);
    if ((await pagina(page)) >= TOTALE) break;
    if (await page.locator('dialog[open]').count()) break;
    await avanti(page);
  }
  return finche(async () => (await lette(page)) === TOTALE);
}

export default [
  {
    id: 'G1',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      const diario = async (da) => {
        verifica(`${da}: the diary opens`, await arriva(page, SITO.diario));
        await aperto(page);
        await regia.pausa(900);
      };
      const torna = async (da, via) => {
        await page.locator('[data-ritorno]').click();
        verifica(`${da}: the way back leads to ${via}`, await arriva(page, via));
        await regia.pausa(700);
      };
      regia.dice('From the footer of "Contatti"');
      await apri(v, copia, '/contatti/');
      await page.locator('.site-footer [data-diario]').scrollIntoViewIfNeeded();
      await regia.pausa(500);
      await page.locator('.site-footer [data-diario]').click();
      await diario('Footer');
      await torna('Footer', '/contatti/');

      regia.dice('From Marina\'s signature, up close');
      await inSala(v, copia, SALE.vendita, '?n=3');
      const dove = await SALE.vendita.quale(page);
      await page.locator(SALE.vendita.vedi).first().click();
      await visibile(page.locator('[data-zoom-firma]'), 20_000);
      await regia.pausa(700);
      await page.locator('[data-zoom-firma]').click();
      await diario('Signature');
      await torna('Signature', SALE.vendita.via);
      verifica('Signature: at the same painting', await finche(async () => (await SALE.vendita.quale(page)) === dove, 20_000));

      regia.dice('From the brush on the floor of "I miei quadri"');
      await inSala(v, copia, SALE.quadri);
      const pennello = page.locator('[data-pennello]').first();
      const qui = () => pennello.evaluate((e) => !e.inert && getComputedStyle(e).visibility === 'visible');
      for (let i = 0; i < 6 && !(await qui()); i += 1) {
        await cambia(page, SALE.quadri, () => page.locator(SALE.quadri.avanti).click());
        await finche(qui, 2500);
      }
      await regia.pausa(600);
      await pennello.click();
      await diario('Brush');
      await torna('Brush', SALE.quadri.via);

      regia.dice('From the open diary in the studio');
      await apri(v, copia, SITO.dimmi);
      const libro = page.locator('[data-studio-diario]');
      await visibile(libro, 15_000);
      await regia.pausa(900);
      await libro.click();
      await diario('Studio');
      await torna('Studio', SITO.dimmi);
    },
  },
  {
    id: 'G2',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      const { width, height } = v.misure.viewport;
      await apri(v, copia, SITO.diario);
      await aperto(page);
      regia.dice('Opens the book');
      await regia.pausa(600);
      verifica('"Apri il diario" opens it', await gira(page, () => page.locator('[data-apri]').click()));
      // From one painted frame to the next the book is never missing.
      await page.evaluate(() => {
        window.__vuoti = 0;
        const guarda = () => {
          const r = document.querySelector('[data-libro]').getBoundingClientRect();
          if (r.width < 50 || r.height < 50 || !document.querySelector('.faccia:not(.faccia--chiusa), .foglio')) window.__vuoti += 1;
          requestAnimationFrame(guarda);
        };
        guarda();
      });
      const prova = async (come, vai, indietro) => {
        regia.dice(`Turns with ${come}, forwards and back`);
        const prima = await pagina(page);
        await gira(page, vai);
        const poi = await pagina(page);
        await regia.pausa(400);
        await gira(page, indietro);
        verifica(`${come}: page ${prima}, ${poi}, ${await pagina(page)}`, poi > prima && (await pagina(page)) === prima);
        await regia.pausa(400);
      };
      await prova('the buttons', () => page.locator('[data-avanti]').click(), () => page.locator('button[data-indietro]').click());
      await prova('the arrow keys', () => page.keyboard.press('ArrowRight'), () => page.keyboard.press('ArrowLeft'));
      const [a, b, y] = [width * 0.82, width * 0.22, height * 0.5];
      if (v.misure.hasTouch) {
        await prova('a finger', () => striscia(v, [a, y], [b, y]), () => striscia(v, [b, y], [a, y]));
      } else {
        const trascina = async (da, verso) => {
          await page.mouse.move(da, y);
          await page.mouse.down();
          await page.mouse.move(verso, y, { steps: 16 });
          await page.mouse.up();
        };
        const riga = await page.locator('[data-libro]').boundingBox();
        const [sx, dx] = [riga.x + 40, riga.x + riga.width - 40];
        await prova('the mouse, dragging the paper', () => trascina(dx, sx), () => trascina(sx, dx));
      }
      regia.dice('To the last page');
      for (let i = 0; i < TOTALE && (await pagina(page)) < TOTALE; i += 1) await avanti(page);
      verifica('the last page is reached', (await pagina(page)) === TOTALE);
      verifica('the book is never missing during a turn', (await page.evaluate(() => window.__vuoti)) === 0);
      await regia.pausa(800);
    },
  },
  {
    id: 'G3',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      const doppia = v.schermo === 'computer';
      await apri(v, copia, SITO.diario);
      await aperto(page);
      regia.dice('Presses "Avanti" five times, without waiting');
      await regia.pausa(500);
      const premi = (dove, n) => page.evaluate(([d, quante]) => new Promise((fatto) => {
        let i = 0;
        const passo = () => { document.querySelector(d).click(); i += 1; if (i < quante) setTimeout(passo, 90); else fatto(); };
        passo();
      }), [dove, n]);
      await premi('[data-avanti]', 5);
      const attesa = doppia ? 8 : 5;
      const giunta = await finche(async () => [attesa, attesa + 1].includes(await pagina(page)) && (await posata(page)) && pagina(page));
      verifica(`five taps, five turns (page ${await pagina(page)})`, giunta && (doppia || giunta === 5));
      await regia.pausa(900);
      regia.dice('And three times "Indietro"');
      const prima = await pagina(page);
      await premi('button[data-indietro]', 3);
      const meno = doppia ? 6 : 3;
      verifica(`three taps back (page ${prima - meno})`, await finche(async () => (await pagina(page)) === prima - meno));
      await posata(page);
      await regia.pausa(900);
    },
  },
  {
    id: 'G4',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      const testi = () => page.evaluate(() => [...document.querySelectorAll('[data-pagina]')].map((a) => a.textContent.replace(/\s+/g, ' ').trim()));
      await apri(v, copia, SITO.diario);
      await aperto(page);
      await avanti(page);
      await avanti(page);
      const nelLibro = await testi();
      regia.dice('Presses "Leggi tutto di seguito"');
      await page.locator('[data-modo]').click();
      verifica('every page is on one page', (await page.locator('[data-fila] [data-pagina]').count()) === TOTALE);
      verifica('with the same text', JSON.stringify(await testi()) === JSON.stringify(nelLibro));
      verifica('nothing scrolls sideways', await nonEsce(page));
      await regia.pausa(600);
      for (let i = 0; i < 6; i += 1) {
        await page.evaluate(() => scrollBy({ top: innerHeight * 0.8, behavior: 'smooth' }));
        await regia.pausa(700);
      }
      regia.dice('Presses "Torna a sfogliare"');
      await page.locator('[data-modo]').click();
      await posata(page);
      verifica('the book is back, open where one was reading', (await visibile(page.locator('[data-libro]'))) && (await pagina(page)) > 2);
      verifica('nothing is lost', JSON.stringify(await testi()) === JSON.stringify(nelLibro));
      await regia.pausa(1000);
    },
  },
  {
    id: 'G5',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      const media = () => copia.pagine.filter((p) => /\.(mp4|mp3)$/.test(p)).length;
      regia.dice('Opens the page with the video');
      await apri(v, copia, `${SITO.diario}#diario-guardami-dipingere`);
      await aperto(page);
      await regia.pausa(1200);
      const suona = (cosa) => page.locator(cosa).evaluate((m) => !m.paused && m.currentTime > 0);
      verifica('nothing plays or downloads by itself', media() === 0 && !(await suona('video')));
      regia.dice('Presses play');
      await page.locator('.pagina-diario__guarda').click();
      verifica('the video plays', await finche(() => suona('video')));
      await regia.pausa(1800);
      regia.dice('Turns the page: it stops');
      await avanti(page);
      verifica('it stops when the page turns', !(await suona('video')));
      regia.dice('The voice message');
      await apri(v, copia, `${SITO.diario}#diario-la-mia-voce`);
      await page.reload();
      await aperto(page);
      await regia.pausa(700);
      verifica('the voice does not start by itself', !(await suona('audio')));
      await page.locator('[data-pagina="la-mia-voce"] summary').click();
      verifica('its words can be read below', (await page.locator('[data-pagina="la-mia-voce"] details p').textContent()).trim().length > 20);
      await regia.pausa(1200);
      await page.locator('audio').evaluate((a) => a.play());
      verifica('the voice plays', await finche(() => suona('audio')));
      await regia.pausa(1500);
    },
  },
  {
    id: 'G6',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      regia.dice('Signed out: reads every page');
      await apri(v, copia, SITO.diario);
      await aperto(page);
      await avanti(page);
      verifica('every page is read', await leggiTutto(page));
      const popup = page.locator('[data-sconti-ospite][open]');
      verifica('the popup offers the 5%', (await visibile(popup, 15_000)) && /5%/.test(await page.locator('[data-ospite-titolo]').textContent()));
      await regia.pausa(1500);
      regia.dice('Presses "Più tardi": the offer waits in the header');
      await popup.locator('.sconti-ospite__azioni [data-ospite-chiudi]').click();
      verifica('it waits near the menu', await visibile(page.getByText('Il tuo 5% ti aspetta').first()));
      await regia.pausa(1200);
      await copia.account({ email: 'anna@prova.test', nome: 'Anna Rossi' });
      const altra = await regia.attore({ nome: 'Anna' });
      await regia.entra(altra, 'anna@prova.test');
      regia.dice('Signed in as a customer: reads every page');
      await regia.scena(altra);
      await apri(altra, copia, SITO.diario);
      await aperto(altra.page);
      await avanti(altra.page);
      verifica('signed in: every page is read', await leggiTutto(altra.page));
      verifica('signed in: the 5% unlocks', await visibile(altra.page.getByText('ecco il tuo 5% di sconto').first(), 20_000));
      verifica('no popup asks for an email', (await altra.page.locator('[data-sconti-ospite][open]').count()) === 0);
      await regia.pausa(1800);
    },
  },
  {
    id: 'G7',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      regia.dice('Reads some pages');
      await apri(v, copia, SITO.diario);
      await aperto(page);
      await avanti(page);
      for (let i = 0; i < 2; i += 1) {
        await leggi(page);
        await avanti(page);
      }
      await leggi(page);
      const quante = await lette(page);
      verifica(`${quante} pages are marked as read`, quante >= 3 && quante < TOTALE);
      regia.dice('Leaves for "Contatti"');
      await menu(page);
      await apri(v, copia, '/contatti/');
      await regia.pausa(900);
      regia.dice('Comes back');
      await apri(v, copia, SITO.diario);
      await aperto(page);
      verifica('they are remembered', (await lette(page)) === quante);
      await regia.pausa(900);
      regia.dice('Presses "Leggi le altre"');
      const nuova = await page.evaluate(() => [...document.querySelectorAll('[data-segni] > *')].findIndex((s) => !s.classList.contains('letta')));
      await page.locator('[data-da-leggere]').click();
      verifica(`it opens at the first page not read yet (${nuova + 1})`, await finche(() => page.evaluate((n) => document.querySelectorAll('[data-segni] > *')[n].classList.contains('aperta'), nuova)));
      await posata(page);
      await regia.pausa(1200);
    },
  },
  ...[['G8', ['piccolo', 'coricato', 'tavoletta']], ['G8-computer', ['computer', 'grande']]].map(([id, schermi]) => ({
    id,
    prova: async ({ copia, regia, verifica }) => {
      const nomi = { piccolo: 'A small phone', coricato: 'A phone on its side', tavoletta: 'A tablet', computer: 'A laptop', grande: 'A wide screen' };
      for (const schermo of schermi) {
        const v = await regia.attore({ schermo });
        await regia.scena(v);
        const { page } = v;
        await apri(v, copia, SITO.diario);
        await aperto(page);
        regia.dice(`${nomi[schermo]}: every page`);
        await regia.pausa(500);
        const male = [];
        for (let i = 0; i < TOTALE; i += 1) {
          if (!(await avanti(page))) break;
          await regia.pausa(350);
          male.push(...(await page.evaluate(() => {
            const guai = [];
            for (const a of document.querySelectorAll('.faccia:not(.faccia--chiusa) [data-pagina]')) {
              if (a.inert) continue;
              const nome = a.dataset.pagina;
              const r = a.getBoundingClientRect();
              if (r.left < -1 || r.right > innerWidth + 1 || (document.documentElement.scrollHeight <= innerHeight + 1 && (r.top < -1 || r.bottom > innerHeight + 1))) guai.push(`${nome} is cut`);
              if (a.scrollWidth > a.clientWidth + 1) guai.push(`${nome} is wider than its page`);
              for (const p of a.querySelectorAll('p:not(.pagina-diario__prova)')) if (p.textContent.trim() && parseFloat(getComputedStyle(p).fontSize) < 14) guai.push(`${nome}: text of ${getComputedStyle(p).fontSize}`);
              for (const f of a.querySelectorAll('img')) if (f.getBoundingClientRect().width < 90) guai.push(`${nome}: a photo ${Math.round(f.getBoundingClientRect().width)} px wide`);
            }
            return guai;
          })));
          if ((await pagina(page)) >= TOTALE) break;
        }
        verifica(`${nomi[schermo]}: read to the end`, (await pagina(page)) === TOTALE);
        verifica(`${nomi[schermo]}: text and photos can be read${male.length ? ` (${[...new Set(male)].join('; ')})` : ''}`, male.length === 0);
        verifica(`${nomi[schermo]}: nothing scrolls sideways`, await nonEsce(page));
      }
    },
  })),
];
