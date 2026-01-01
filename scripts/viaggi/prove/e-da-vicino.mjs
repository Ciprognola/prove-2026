// E. A painting up close, and ♡.
import { SALE, SITO, apri, arriva, ferma, finche, inSala, sparisce, visibile } from './comune.mjs';

const titolo = (page) => page.locator('[data-zoom-titolo]');
const vediAperto = (page) => visibile(titolo(page), 20_000);
export const apriVedi = async (page, sala) => {
  await ferma(page);
  await page.locator(sala.vedi).first().click();
  return vediAperto(page);
};
export const chiuso = async (page, sala) => (await sparisce(titolo(page), 20_000)) && finche(() => page.locator(sala.vedi).first().isVisible());
const cifra = (page) => page.locator('[data-zoom-cuori]').evaluate((e) => (e.hidden ? 0 : Number(e.querySelector('[data-cuori-cifra]').textContent)));
const acceso = (page) => page.locator('[data-zoom-piace]').getAttribute('aria-pressed').then((x) => x === 'true');
const contaDb = async (copia, slug) => Number((await copia.q('select count(*) n from cuori_ospiti where quadro = $1', [slug]))[0].n);
const piaceDb = async (copia, slug) => Number((await copia.q('select count(*) n from preferenze where piace @> $1::jsonb', [JSON.stringify([slug])]))[0].n);

export default [
  ...[['E1', 'telefono'], ['E1-computer', 'computer']].map(([id, schermo]) => ({
    id,
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore({ schermo });
      const { page } = v;
      for (const [nome, sala] of [['I miei quadri', SALE.quadri], ['In vendita', SALE.vendita]]) {
        const { width } = v.misure.viewport;
        await inSala(v, copia, sala);
        for (const [come, fai] of [
          ['"Chiudi"', () => page.locator('[data-zoom-chiudi]').click()],
          ['a press on the wall', () => (schermo === 'computer' ? v.tocca(12, 400) : v.tocca(width / 2, 92))],
          ['Esc', () => page.keyboard.press('Escape')],
          ['the back button', () => page.goBack()],
        ]) {
          regia.dice(`${nome}: opens "Vedi" and closes it with ${come}`);
          await regia.pausa(500);
          verifica(`${nome}: "Vedi" opens`, await apriVedi(page, sala));
          await regia.pausa(900);
          await fai();
          verifica(`${nome}: ${come} closes it, and the painting is back on the wall`, await chiuso(page, sala));
          verifica(`${nome}: still in the same room`, new URL(page.url()).pathname === sala.via);
        }
      }
    },
  })),
  {
    id: 'E2',
    sito: 'stati',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      const casi = [
        ['i-facchini-di-santa-rosa', SALE.vendita, 'With technique, size and price', { meta: /Acrilico su tela.*cm/, forma: 'rettangolare' }],
        ['neve-a-londra', SALE.vendita, 'A round painting without its technique', { meta: /^[^·]*cm$/, forma: 'tondo' }],
        ['passeggiata-in-centro', SALE.vendita, 'On a canvas, with its year', { meta: /cm/, tela: true }],
        ['everest', SALE.vendita, 'Moved here from the corridor', { meta: /100 × 70 cm/ }],
        ['tram-a-roma', SALE.quadri, 'In "I miei quadri"', { meta: /Acquerello/ }],
      ];
      for (const [slug, sala, testo, atteso] of casi) {
        regia.dice(testo);
        await inSala(v, copia, sala, `?quadro=${slug}`);
        await regia.pausa(900);
        await apriVedi(page, sala);
        await regia.pausa(1700);
        const meta = (await page.locator('[data-zoom-meta]').textContent()).trim();
        verifica(`${slug}: "${meta}"`, atteso.meta.test(meta) && !/undefined|null|· ·|^·|·$/.test(meta));
        const storia = await page.locator('[data-zoom-storia-wrap]').isVisible();
        const scritta = (await page.locator('[data-zoom-storia]').textContent()).trim();
        verifica(`${slug}: the story ${scritta ? 'is there' : 'leaves no empty box'}`, storia === Boolean(scritta));
        if (atteso.forma) verifica(`${slug}: its shape is right`, await page.evaluate((s) => [...document.querySelectorAll(`[data-item][data-slug="${s}"] [data-quadro], [data-item][data-slug="${s}"] img`)].some((e) => parseFloat(getComputedStyle(e).borderTopLeftRadius) > 40 || getComputedStyle(e).borderTopLeftRadius === '50%'), slug) === (atteso.forma === 'tondo'));
        verifica(`${slug}: the panel is inside the screen`, await page.locator('[data-zoom-panel]').evaluate((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight + 1; }));
      }
    },
  },
  {
    id: 'E3',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      for (const [nome, sala, query] of [['I miei quadri', SALE.quadri, '?n=3'], ['In vendita', SALE.vendita, '?n=4']]) {
        regia.dice(`${nome}: presses Marina's signature`);
        await inSala(v, copia, sala, query);
        const dove = await sala.quale(page);
        await regia.pausa(700);
        await apriVedi(page, sala);
        await regia.pausa(1100);
        await page.locator('[data-zoom-firma]').click();
        verifica(`${nome}: the diary opens`, await arriva(page, SITO.diario));
        await regia.pausa(1500);
        regia.dice('Presses "Torna dove eri"');
        const torna = page.locator('a:visible', { hasText: 'Torna dove eri' }).first();
        verifica(`${nome}: "Torna dove eri" is there`, await visibile(torna));
        await torna.click();
        verifica(`${nome}: back in the room`, await arriva(page, sala.via));
        verifica(`${nome}: at the same painting (${dove})`, await finche(async () => (await sala.quale(page)) === dove, 20_000));
        await regia.pausa(900);
      }
    },
  },
  {
    id: 'E4',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      const sala = SALE.vendita;
      const slug = 'strada-di-campagna';
      regia.dice('Signed out: presses ♡');
      await inSala(v, copia, sala, `?quadro=${slug}`);
      await apriVedi(page, sala);
      await regia.pausa(900);
      const prima = await cifra(page);
      await page.locator('[data-zoom-piace]').click();
      verifica('the number goes up at once', (await cifra(page)) === prima + 1 && (await acceso(page)));
      verifica('the site keeps it', await finche(async () => (await contaDb(copia, slug)) === 1));
      await regia.pausa(1000);
      regia.dice('Presses it again: taken back');
      await page.locator('[data-zoom-piace]').click();
      verifica('the number goes down at once', (await cifra(page)) === prima && !(await acceso(page)));
      verifica('the site forgets it', await finche(async () => (await contaDb(copia, slug)) === 0));
      await regia.pausa(1000);
      await page.locator('[data-zoom-piace]').click();
      await finche(async () => (await contaDb(copia, slug)) === 1);
      regia.dice('Someone else sees the number');
      const altro = await regia.attore({ nome: 'Another visitor' });
      await regia.scena(altro);
      await inSala(altro, copia, sala, `?quadro=${slug}`);
      await apriVedi(altro.page, sala);
      verifica('another visitor sees 1', await finche(async () => (await cifra(altro.page)) === 1));
      verifica('but their own ♡ is empty', !(await acceso(altro.page)));
      await regia.pausa(1200);
      regia.dice('25 hours later it no longer counts');
      await copia.passa({ ore: 25 });
      const numeri = await (await fetch(`${copia.origine}/api/cuori`)).json();
      verifica('after 25 hours the number is gone', !numeri.cuori?.[slug]);
    },
  },
  {
    id: 'E5',
    prova: async ({ copia, regia, verifica }) => {
      const sala = SALE.vendita;
      const slug = 'strada-di-campagna';
      await copia.account({ email: 'anna@prova.test', nome: 'Anna Rossi' });
      const v = await regia.attore({ nome: 'Anna' });
      const { page } = v;
      await regia.entra(v, 'anna@prova.test');
      regia.dice('Signed in: presses ♡');
      await inSala(v, copia, sala, `?quadro=${slug}`);
      await apriVedi(page, sala);
      await regia.pausa(800);
      await page.locator('[data-zoom-piace]').click();
      verifica('the ♡ is on', await acceso(page));
      verifica('it is in the account', await finche(async () => (await piaceDb(copia, slug)) === 1));
      await regia.pausa(1000);
      await copia.passa({ ore: 30 });
      verifica('30 hours later it still counts', (await (await fetch(`${copia.origine}/api/cuori`)).json()).cuori?.[slug] === 1);
      regia.dice('On another device, signed in');
      const altro = await regia.attore({ nome: 'Anna, other device', schermo: regia.schermo === 'telefono' ? 'computer' : 'telefono' });
      await regia.entra(altro, 'anna@prova.test');
      await regia.scena(altro);
      await inSala(altro, copia, sala, `?quadro=${slug}`);
      await apriVedi(altro.page, sala);
      verifica('the ♡ is there too', await finche(() => acceso(altro.page)));
      await regia.pausa(1200);
    },
  },
  {
    id: 'E6',
    prova: async ({ copia, regia, verifica }) => {
      const sala = SALE.vendita;
      const slug = 'strada-di-campagna';
      await copia.account({ email: 'anna@prova.test', nome: 'Anna Rossi' });
      const v = await regia.attore();
      const { page } = v;
      regia.dice('Signed out: presses ♡');
      await inSala(v, copia, sala, `?quadro=${slug}`);
      await apriVedi(page, sala);
      await page.locator('[data-zoom-piace]').click();
      await finche(async () => (await contaDb(copia, slug)) === 1);
      await regia.pausa(1000);
      regia.dice('Signs in');
      await regia.entra(v, 'anna@prova.test');
      verifica('the ♡ moves into the account', await finche(async () => (await piaceDb(copia, slug)) === 1));
      verifica('and is no longer a visitor\'s', await finche(async () => (await contaDb(copia, slug)) === 0));
      verifica('it counts once', (await (await fetch(`${copia.origine}/api/cuori`)).json()).cuori?.[slug] === 1);
      await inSala(v, copia, sala, `?quadro=${slug}`);
      await apriVedi(page, sala);
      verifica('the page shows 1, and the ♡ on', await finche(async () => (await cifra(page)) === 1 && (await acceso(page))));
      await regia.pausa(1200);
    },
  },
  {
    id: 'E7',
    prova: async ({ copia, regia, verifica }) => {
      const sala = SALE.vendita;
      const v = await regia.attore();
      const { page } = v;
      regia.dice('Adds a painting from "Vedi"');
      await inSala(v, copia, sala, '?quadro=strada-di-campagna');
      await apriVedi(page, sala);
      await regia.pausa(700);
      await page.locator('[data-zoom-carrello]').click();
      verifica('"Vedi" says it is in the cart', await finche(async () => (await page.locator('[data-zoom-carrello]').getAttribute('aria-pressed')) === 'true'));
      await regia.pausa(900);
      // The cart may open by itself over "Vedi".
      if (await page.locator('[data-carrello-dialog]').isVisible()) await page.keyboard.press('Escape');
      await regia.pausa(500);
      if (await titolo(page).isVisible()) await page.locator('[data-zoom-chiudi]').click();
      await chiuso(page, sala);
      verifica('the wall says the same', await finche(async () => (await page.locator('[data-current] [data-carrello]').getAttribute('aria-pressed')) === 'true'));
      regia.dice('Opens the cart');
      await page.locator('[data-carrello-apri]').click();
      verifica('the painting is in the cart', await visibile(page.locator('[data-carrello-dialog]').getByText('Strada di campagna').first()));
      await regia.pausa(1400);
    },
  },
];
