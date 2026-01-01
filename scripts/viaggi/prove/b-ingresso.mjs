// B. The hall and moving around.
import { EMAIL_MARINA, EMAIL_PAPA, PASSWORD } from '../copia.mjs';
import { SITO, apri, arriva, menu, nonEsce, sparisce, striscia, visibile } from './comune.mjs';

const STANZE = [['quadri', SITO.quadri, 'I miei quadri'], ['dimmi', SITO.dimmi, 'Dimmi il tuo quadro'], ['vendita', SITO.vendita, 'I miei quadri in vendita']];

/** What the room has when one arrives: its picture drawn, its controls there. */
async function completa(page, id) {
  if (id === 'quadri') return visibile(page.locator('[data-corridoio-vedi]'), 6000);
  if (id === 'vendita') return visibile(page.locator('[data-current] [data-vedi]'), 6000);
  return page.waitForFunction(() => document.querySelector('[data-studio]')?.dataset.stato !== undefined || document.querySelector('main button:not([hidden])'), null, { timeout: 6000 }).then(() => true, () => false);
}

const dentro = (schermo, dove) => async ({ copia, regia, verifica }) => {
  const v = await regia.attore({ schermo });
  for (const [id, via, nome] of STANZE) {
    regia.dice(`Presses the ${dove === 'porta' ? 'door' : 'tile'} of "${nome}" and walks in`);
    await apri(v, copia, SITO.ingresso);
    await regia.pausa(1500);
    const cosa = v.page.locator(dove === 'porta' ? `[data-ingresso-hotspot][data-id="${id}"]:visible` : `#main [data-stanza="${id}"]`).first();
    if (schermo === 'computer') {
      await cosa.hover();
      await regia.pausa(700);
      const accesa = await v.page.evaluate((i) => [...document.querySelectorAll(`[data-luce="${i}"]`)].some((g) => g.getClientRects().length > 0 && Number(getComputedStyle(g).opacity) > 0.3), id);
      verifica(`the door of "${nome}" lights up`, accesa);
    }
    await cosa.click();
    verifica(`the walk ends in "${nome}"`, await arriva(v.page, via));
    verifica(`"${nome}" is complete`, await completa(v.page, id));
    await regia.pausa(2200);
  }
};

export default [
  { id: 'B1', lento: 2.5, prova: dentro('telefono', 'porta') },
  { id: 'B1-computer', lento: 2.5, prova: dentro('computer', 'porta') },
  { id: 'B2', lento: 2.5, prova: dentro('telefono', 'tessera') },
  { id: 'B2-computer', lento: 2.5, prova: dentro('computer', 'tessera') },
  {
    id: 'B3',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      regia.dice('Waits in the hall: the arrow slides into one door after the other');
      await apri(v, copia, SITO.ingresso);
      const viste = new Set();
      for (let i = 0; i < 90; i += 1) {
        for (const id of await v.page.evaluate(() => [...document.querySelectorAll('[data-luce]')].filter((g) => g.getClientRects().length > 0 && Number(getComputedStyle(g).opacity) > 0.3).map((g) => g.dataset.luce))) viste.add(id);
        await regia.pausa(100);
      }
      verifica(`each door lights up in turn (${[...viste].join(', ')})`, viste.size === 3);
      regia.dice('Touches the screen: the hint stops');
      await v.tocca(195, 640);
      await regia.pausa(1500);
    },
  },
  {
    id: 'B3-computer',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore({ schermo: 'computer' });
      const accese = () => v.page.evaluate(() => [...new Set([...document.querySelectorAll('[data-luce]')].filter((g) => g.getClientRects().length > 0 && Number(getComputedStyle(g).opacity) > 0.3).map((g) => g.dataset.luce))]);
      regia.dice('On a computer no door is lit until the pointer is on it');
      await apri(v, copia, SITO.ingresso);
      await regia.pausa(2500);
      verifica('no door is lit by itself', (await accese()).length === 0);
      for (const [id, , nome] of STANZE) {
        regia.dice(`Moves the pointer onto the door of "${nome}"`);
        await v.page.locator(`[data-ingresso-hotspot][data-id="${id}"]:visible`).first().hover();
        await regia.pausa(1100);
        verifica(`only the door of "${nome}" is lit`, (await accese()).join() === id);
        regia.dice(`Moves onto its tile: the same door`);
        await v.page.locator(`#main [data-stanza="${id}"]`).first().hover();
        await regia.pausa(1100);
        verifica(`its tile lights the same door`, (await accese()).join() === id);
      }
    },
  },
  {
    id: 'B4',
    solo: 'telefono',
    lento: 2.5,
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      regia.dice('Slides a finger downwards: nothing happens');
      await apri(v, copia, SITO.ingresso);
      await regia.pausa(1200);
      await striscia(v, [195, 500], [195, 660]);
      await regia.pausa(900);
      verifica('a movement downwards does nothing', new URL(v.page.url()).pathname === SITO.ingresso);
      for (const [id, via, nome, da, a] of [['quadri', SITO.quadri, 'I miei quadri', [70, 740], [45, 470]], ['dimmi', SITO.dimmi, 'Dimmi il tuo quadro', [195, 740], [198, 480]], ['vendita', SITO.vendita, 'I miei quadri in vendita', [320, 740], [350, 470]]]) {
        regia.dice(`Slides from the tile to the door of "${nome}"`);
        await apri(v, copia, SITO.ingresso);
        await regia.pausa(1300);
        await striscia(v, da, a);
        verifica(`walks into "${nome}"`, await arriva(v.page, via));
        verifica(`"${nome}" is complete`, await completa(v.page, id));
        await regia.pausa(1200);
      }
    },
  },
  {
    id: 'B4-computer',
    lento: 2.5,
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore({ schermo: 'computer' });
      const { page } = v;
      const mezzo = async (dove) => { const r = await dove.boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
      regia.dice('With a mouse there is no swipe: dragging over the floor does nothing');
      await apri(v, copia, SITO.ingresso);
      await regia.pausa(1200);
      await page.mouse.move(683, 520);
      await page.mouse.down();
      await page.mouse.move(690, 420, { steps: 12 });
      await page.mouse.up();
      await regia.pausa(1200);
      verifica('dragging does nothing', new URL(page.url()).pathname === SITO.ingresso);
      for (const [id, via, nome] of STANZE) {
        regia.dice(`Goes from the tile up to the door of "${nome}" and clicks`);
        await apri(v, copia, SITO.ingresso);
        await regia.pausa(900);
        await page.mouse.move(...(await mezzo(page.locator(`#main [data-stanza="${id}"]`).first())));
        await regia.pausa(500);
        const porta = await mezzo(page.locator(`[data-ingresso-hotspot][data-id="${id}"]:visible`).first());
        await page.mouse.move(...porta, { steps: 20 });
        await page.mouse.click(...porta);
        verifica(`walks into "${nome}"`, await arriva(page, via));
        verifica(`"${nome}" is complete`, await completa(page, id));
        await regia.pausa(1200);
      }
    },
  },
  {
    id: 'B5',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      for (const [id, via, nome] of STANZE) {
        regia.dice(`Opens "${nome}" from the menu: no walk, the room is there`);
        await apri(v, copia, '/contatti');
        await menu(v.page);
        await regia.pausa(900);
        await v.page.locator(`#nav-list a[href="${via.slice(0, -1)}"]`).click();
        verifica(`"${nome}" opens`, await arriva(v.page, via));
        verifica(`"${nome}" is complete`, await completa(v.page, id));
        await regia.pausa(1600);
      }
      regia.dice('Opens a room by its address');
      await apri(v, copia, SITO.vendita);
      verifica('the same by its address', await completa(v.page, 'vendita'));
      await regia.pausa(1000);
    },
  },
  {
    id: 'B6',
    prova: async ({ copia, regia, verifica }) => {
      regia.previsti = /404 \/non-esiste/;
      const v = await regia.attore();
      const pagine = [SITO.quadri, SITO.vendita, SITO.dimmi, SITO.diario, '/contatti/', '/newsletter/', '/accedi/', '/note-legali/', '/non-esiste/'];
      for (const via of pagine) {
        regia.dice(`Presses "Casa di Marina" on ${via}`);
        await apri(v, copia, via);
        await regia.pausa(900);
        await v.page.locator('a.brand').click();
        verifica(`from ${via} to the hall`, await arriva(v.page, SITO.ingresso));
        await regia.pausa(500);
      }
      for (const [via, vedi] of [[SITO.quadri, '[data-corridoio-vedi]'], [SITO.vendita, '[data-current] [data-vedi]']]) {
        regia.dice('The same with a painting open');
        await apri(v, copia, via);
        await regia.pausa(1200);
        await v.page.locator(vedi).click();
        await visibile(v.page.locator('[data-zoom-titolo]:visible'));
        await regia.pausa(1500);
        // By its place on the screen, as a finger does: an open popup lies over the page.
        const r = await v.page.locator('a.brand').boundingBox();
        await v.tocca(r.x + r.width / 2, r.y + r.height / 2);
        verifica(`with a painting open on ${via} the hall opens`, await arriva(v.page, SITO.ingresso));
        await regia.pausa(600);
      }
    },
  },
  ...['telefono', 'computer'].map((schermo) => ({
    id: schermo === 'telefono' ? 'B7' : 'B7-computer',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore({ schermo });
      await apri(v, copia, '/contatti');
      const voci = await v.page.locator('#nav-list li:not([hidden]) a').evaluateAll((a) => a.map((x) => [x.getAttribute('href'), x.textContent.trim()]));
      verifica(`the menu has six links (${voci.map((x) => x[1]).join(', ')})`, voci.length === 6);
      for (const [href, nome] of voci) {
        regia.dice(`Menu: "${nome}"`);
        await apri(v, copia, SITO.diario);
        await menu(v.page);
        await regia.pausa(900);
        await v.page.locator(`#nav-list a[href="${href}"]`).click();
        const popup = href === '/accedi' || href === '/contatti';
        if (popup) {
          await regia.pausa(1200);
          const c = new URL(v.page.url()).pathname.startsWith(href) || (await visibile(v.page.locator('dialog[open]'), 1500));
          verifica(`"${nome}" opens`, c);
        } else verifica(`"${nome}" opens`, await arriva(v.page, `${href}/`));
        verifica(`the menu is closed after "${nome}"`, !(await v.page.locator('#nav-list.nav-list--open').isVisible().catch(() => false)));
        await regia.pausa(900);
      }
    },
  })),
  {
    id: 'B8',
    prova: async ({ copia, regia, verifica }) => {
      await copia.account({ email: 'anna@prova.test', nome: 'Anna Rossi' });
      await copia.account({ email: EMAIL_MARINA, nome: 'Marina', ruolo: 'artista' });
      await copia.account({ email: EMAIL_PAPA, nome: 'Papà', ruolo: 'gestore' });
      for (const [chi, email] of [['A customer', 'anna@prova.test'], ['Marina', EMAIL_MARINA], ['Papà', EMAIL_PAPA]]) {
        const v = await regia.attore({ nome: chi });
        await regia.scena(v);
        regia.dice(`${chi} signs in from the menu`);
        await apri(v, copia, SITO.ingresso);
        await menu(v.page);
        await regia.pausa(700);
        await v.page.locator('#nav-list a[data-nav-accedi]').click();
        const modulo = v.page.locator('[data-vista="accedi"]:visible').first();
        await modulo.locator('input[type="email"]').fill(email);
        await modulo.locator('input[type="password"]').fill(PASSWORD);
        await regia.pausa(500);
        await modulo.locator('button[type="submit"]').click();
        verifica(`${chi} is signed in`, await sparisce(modulo, 8000));
        await regia.pausa(2500);
        const aperto = await v.page.evaluate(() => document.querySelector('#nav-list')?.classList.contains('nav-list--open') && document.querySelector('#nav-list').getClientRects().length > 0);
        verifica(`the menu is closed for ${chi}`, !aperto);
        await regia.pausa(800);
      }
    },
  },
  {
    id: 'B9',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      for (const [nome, via] of [['Scrivimi', '/contatti'], ['Le tue richieste', '/accedi'], ['Newsletter', '/newsletter'], ['Privacy', '/note-legali']]) {
        regia.dice(`"Altro", then "${nome}"`);
        await apri(v, copia, SITO.ingresso);
        await v.page.locator('[data-altro]').click();
        verifica('"Altro" opens', await visibile(v.page.locator('#altro')));
        await regia.pausa(900);
        await v.page.locator('#altro a', { hasText: nome }).click();
        await regia.pausa(1300);
        verifica(`"${nome}" opens`, new URL(v.page.url()).pathname.startsWith(via) || (await visibile(v.page.locator('dialog[open]'), 1500)));
        verifica('"Altro" is closed', !(await v.page.locator('#altro').isVisible()));
      }
      await apri(v, copia, SITO.ingresso);
      await v.page.locator('[data-altro]').click();
      regia.dice('Facebook and Instagram open Marina\'s pages in a new tab');
      for (const [nome, dove] of [['Facebook', 'facebook.com/esempio'], ['Instagram', 'instagram.com/esempio']]) {
        const a = v.page.locator('#altro a', { hasText: nome });
        verifica(`${nome} leads to her page, in a new tab`, (await a.getAttribute('href')).includes(dove) && (await a.getAttribute('target')) === '_blank');
      }
      await regia.pausa(1500);
      await v.page.locator('#altro .altro__chiudi').click();
      verifica('"Altro" closes with its button', await sparisce(v.page.locator('#altro')));
    },
  },
  {
    id: 'B10',
    lento: 2.5,
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const p = () => new URL(v.page.url()).pathname;
      regia.dice('House, hall, "I miei quadri", a painting open. Then only the back button');
      await apri(v, copia, '/home');
      await v.page.locator('[data-reveal-skip]').click();
      await v.page.locator('[data-entra-link]').click();
      await arriva(v.page, SITO.ingresso);
      await regia.pausa(900);
      await v.page.locator('#main [data-stanza="quadri"]').click();
      await arriva(v.page, SITO.quadri);
      await completa(v.page, 'quadri');
      await regia.pausa(900);
      await v.page.locator('[data-corridoio-vedi]').click();
      await visibile(v.page.locator('[data-zoom-titolo]'));
      await regia.pausa(1300);
      regia.dice('Back: the painting closes');
      await v.page.goBack().catch(() => {});
      verifica('back closes the painting', (await sparisce(v.page.locator('[data-zoom-titolo]'))) && p() === SITO.quadri);
      await regia.pausa(1000);
      regia.dice('Back: the hall');
      await v.page.goBack();
      verifica('back to the hall', await arriva(v.page, SITO.ingresso));
      verifica('the hall is whole', await visibile(v.page.locator('#main [data-stanza="quadri"]')));
      await regia.pausa(1200);
      regia.dice('Back: the house');
      await v.page.goBack();
      verifica('back to the house', await arriva(v.page, '/home/'));
      await regia.pausa(900);
      const velo = await v.page.evaluate(() => Number(getComputedStyle(document.querySelector('[data-entra-mist]')).opacity));
      verifica('the house is clear again, without the mist', velo < 0.1);
      regia.dice('Popups too: the message form, then back');
      await apri(v, copia, SITO.ingresso);
      await v.page.locator('[data-contattami]').click();
      await visibile(v.page.locator('[data-contact-dialog][open]'));
      await regia.pausa(900);
      await v.page.goBack().catch(() => {});
      await regia.pausa(900);
      verifica(`back from the message form stays in the site (${v.page.url().slice(copia.origine.length)})`, v.page.url().startsWith(copia.origine));
    },
  },
  {
    id: 'B11',
    prova: async ({ copia, regia, verifica }) => {
      regia.previsti = /404 \/quadro-che/;
      const v = await regia.attore();
      regia.dice('Opens an address that does not exist');
      const r = await apri(v, copia, '/quadro-che-non-esiste');
      verifica('the answer is "not found"', r.status() === 404);
      verifica('"Questa porta non conduce da nessuna parte"', await visibile(v.page.getByText('Questa porta non conduce da nessuna parte')));
      await regia.pausa(1800);
      await v.page.locator('main a').first().click();
      verifica('its link leads to the hall', await arriva(v.page, SITO.ingresso));
      await regia.pausa(900);
    },
  },
  {
    id: 'B12',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      const qui = () => page.evaluate(() => {
        const e = document.activeElement;
        if (!e || e === document.body) return null;
        const s = getComputedStyle(e);
        const r = e.getBoundingClientRect();
        return { nome: (e.getAttribute('aria-label') ?? e.textContent).trim().replace(/\s+/g, ' ').slice(0, 40), segnato: s.outlineStyle !== 'none' || s.boxShadow !== 'none', visto: r.width > 0 && r.bottom > 0 && r.top < innerHeight, dialogo: Boolean(e.closest('dialog[open], [popover]')) };
      });
      for (const via of [SITO.ingresso, SITO.quadri, SITO.vendita, SITO.dimmi, SITO.diario]) {
        regia.dice(`Only the keyboard: Tab through ${via}`);
        await apri(v, copia, via);
        await regia.pausa(1200);
        const passati = [];
        for (let i = 0; i < 16; i += 1) {
          await page.keyboard.press('Tab');
          await regia.pausa(160);
          const e = await qui();
          if (e) passati.push(e);
        }
        verifica(`${via}: several controls are reached`, new Set(passati.map((e) => e.nome)).size >= 6);
        verifica(`${via}: one always sees where one is (${passati.filter((e) => !e.segnato || !e.visto).map((e) => e.nome).join(', ')})`, passati.every((e) => e.segnato && e.visto));
      }
      regia.dice('Opens a painting with Enter, stays inside it, closes with Esc');
      await apri(v, copia, SITO.quadri);
      await regia.pausa(1000);
      await page.locator('[data-corridoio-vedi]').focus();
      await page.keyboard.press('Enter');
      await visibile(page.locator('[data-zoom-titolo]'));
      await regia.pausa(900);
      let fuori = 0;
      for (let i = 0; i < 9; i += 1) {
        await page.keyboard.press('Tab');
        await regia.pausa(200);
        const e = await qui();
        if (e && !e.dialogo) fuori += 1;
      }
      verifica('the keyboard stays in the popup', fuori === 0);
      await page.keyboard.press('Escape');
      verifica('Esc closes it', await sparisce(page.locator('[data-zoom-titolo]')));
      // Once the walk back from the painting is over.
      await page.waitForFunction(() => document.activeElement !== document.body, null, { timeout: 6000 }).catch(() => {});
      verifica(`and one is back on "Vedi" (${JSON.stringify(await qui())})`, (await qui())?.nome === 'Vedi');
      regia.dice('The same with "Altro", messages and signing in');
      for (const [apre, dove] of [['[data-altro]', '#altro'], ['[data-contattami]', '[data-contact-dialog][open]']]) {
        await page.locator(apre).focus();
        await page.keyboard.press('Enter');
        verifica(`${dove} opens with Enter`, await visibile(page.locator(dove)));
        await regia.pausa(900);
        await page.keyboard.press('Escape');
        verifica(`${dove} closes with Esc`, await sparisce(page.locator(dove)));
        await regia.pausa(500);
      }
      verifica('nothing scrolls sideways', await nonEsce(page));
    },
  },
];
