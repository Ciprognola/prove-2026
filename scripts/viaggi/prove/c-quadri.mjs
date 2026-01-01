// C and the first of D: walking along the paintings, the same in both rooms.
import { SALE, SITO, apri, arriva, cambia, elencoSala, ferma, finche, inSala, nonEsce, sparisce, striscia, visibile } from './comune.mjs';

const scelte = (page) => page.locator('[data-filtri-gruppo]');
const vedeUltimo = async (page, sala) => !(await page.locator(sala.avanti).first().isVisible());

/** In "I miei quadri" the big picture in front is the painting that the label names. */
const inPrimoPiano = (page) => finche(() => page.evaluate(() => {
  const davanti = document.querySelector('[data-centro-quadro]');
  const nome = document.querySelector('[data-corridoio-targhetta]').textContent;
  const suo = [...document.querySelectorAll('[data-quadro]')].find((f) => f.dataset.zoomSrc && davanti.querySelector('img')?.getAttribute('src') === f.dataset.zoomSrc);
  return Number(davanti.style.opacity) === 1 && Boolean(suo) && nome.includes(suo.dataset.titolo);
}), 8000);

export async function cammina({ copia, regia, verifica }, sala, schermo) {
  const v = await regia.attore({ schermo });
  const { page } = v;
  verifica('the room opens', await inSala(v, copia, sala));
  await regia.pausa(1000);
  regia.dice('Presses the arrow: one painting further');
  verifica('the arrow goes one further', await cambia(page, sala, () => page.locator(sala.avanti).first().click()));
  if (sala === SALE.quadri) verifica('the big picture is the painting it names', await inPrimoPiano(page));
  await regia.pausa(900);
  regia.dice('Presses the arrow keys: further, then back');
  const seconda = await sala.quale(page);
  verifica('the right key goes further', await cambia(page, sala, () => page.keyboard.press('ArrowRight')));
  await regia.pausa(700);
  await cambia(page, sala, () => page.keyboard.press('ArrowLeft'));
  verifica('the left key goes back', (await sala.quale(page)) === seconda);
  await regia.pausa(700);
  if (schermo !== 'computer') {
    regia.dice('Slides a finger to the left: the next painting');
    const { width, height } = v.misure.viewport;
    verifica('a swipe goes further', await cambia(page, sala, () => striscia(v, [width * 0.8, height * 0.4], [width * 0.2, height * 0.4])));
    await regia.pausa(700);
    await cambia(page, sala, () => striscia(v, [width * 0.2, height * 0.4], [width * 0.8, height * 0.4]));
    verifica('a swipe the other way goes back', (await sala.quale(page)) === seconda);
  }
  if (sala === SALE.quadri) verifica('after all the steps too', await inPrimoPiano(page));
  await regia.pausa(900);
  verifica('nothing scrolls sideways', await nonEsce(page));
}

export async function filtra({ copia, regia, verifica }, sala) {
  const v = await regia.attore();
  const { page } = v;
  await inSala(v, copia, sala);
  const tutti = (await elencoSala(page)).length;
  for (const [testo, gruppi] of [['by technique', ['tecnica']], ['by size', ['misura']], ['by both', ['tecnica', 'misura']]]) {
    regia.dice(`Chooses filters ${testo}`);
    await page.locator('[data-salta]').click();
    await visibile(page.locator('[data-salta-menu]'));
    if (await page.locator('[data-filtri-sezione]').isHidden()) await page.locator('[data-filtri-apri]').click();
    await regia.pausa(500);
    const azzera = page.locator('[data-filtri-azzera]');
    if (await azzera.isVisible()) {
      // With a filter on, taking it off opens the room again with everything.
      await azzera.click();
      await sparisce(page.locator('[data-salta-menu]'), 15_000);
      await finche(() => page.locator(sala.vedi).first().isVisible());
      await ferma(page);
      await page.locator('[data-salta]').click();
      await page.locator('[data-filtri-apri]').click();
    }
    for (const g of gruppi) {
      // The last choice of each group that leaves something to see.
      const voci = page.locator(`label:has([data-filtri-gruppo="${g}"])`);
      for (let i = (await voci.count()) - 1; i >= 0; i -= 1) {
        await voci.nth(i).click();
        await regia.pausa(350);
        if (/\d/.test((await page.locator('[data-filtri-mostra]').textContent()) ?? '') && (await page.locator('[data-filtri-mostra]').isEnabled())) break;
        await voci.nth(i).click();
      }
    }
    const promessi = Number((await page.locator('[data-filtri-mostra]').textContent()).match(/\d+/)?.[0] ?? -1);
    await regia.pausa(600);
    await page.locator('[data-filtri-mostra]').click();
    await sparisce(page.locator('[data-salta-menu]'), 15_000);
    await finche(() => page.locator(sala.vedi).first().isVisible());
    await ferma(page);
    await regia.pausa(900);
    const parole = await page.locator('[data-salta]').textContent();
    verifica(`${testo}: the button counts ${promessi} of ${tutti}`, parole.includes(`${promessi} di ${tutti}`));
    // Walks to the end where the wall is short: as many paintings as promised.
    if (promessi > 6) continue;
    let visti = 1;
    while (!(await vedeUltimo(page, sala)) && visti <= tutti) {
      if (!(await cambia(page, sala, () => page.locator(sala.avanti).first().click()))) break;
      visti += 1;
    }
    verifica(`${testo}: ${promessi} paintings hang (${visti})`, visti === promessi);
  }
}

export default [
  { id: 'C1', lento: 2, prova: (k) => cammina(k, SALE.quadri, 'telefono') },
  { id: 'C1-computer', lento: 2, prova: (k) => cammina(k, SALE.quadri, 'computer') },
  {
    id: 'C2',
    lento: 2,
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      const sala = SALE.quadri;
      regia.dice('At the first painting there is no arrow back');
      await inSala(v, copia, sala);
      await regia.pausa(900);
      verifica('no arrow back at the first', await page.locator(sala.indietro).isHidden());
      const prima = await sala.quale(page);
      await page.keyboard.press('ArrowLeft');
      await regia.pausa(800);
      verifica('the left key stays at the first', (await sala.quale(page)) === prima);
      regia.dice('At the last painting there is no arrow further');
      const elenco = await elencoSala(page);
      await inSala(v, copia, sala, `?n=${elenco.at(-1).posizione}`);
      await regia.pausa(900);
      const ultima = await sala.quale(page);
      verifica('it is the last one', ultima.includes(elenco.at(-1).nome));
      verifica('no arrow further at the last', await page.locator(sala.avanti).isHidden());
      await page.keyboard.press('ArrowRight');
      await regia.pausa(800);
      verifica('the right key stays at the last', (await sala.quale(page)) === ultima);
    },
  },
  {
    id: 'C3',
    lento: 2,
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      const sala = SALE.quadri;
      await inSala(v, copia, sala);
      const elenco = await elencoSala(page);
      await regia.pausa(700);
      regia.dice('Presses the arrow five times in a row');
      const riquadro = await page.locator(sala.avanti).boundingBox();
      for (let i = 0; i < 5; i += 1) {
        await v.tocca(riquadro.x + riquadro.width / 2, riquadro.y + riquadro.height / 2);
        await regia.pausa(120);
      }
      await ferma(page);
      await regia.pausa(900);
      const dove = await sala.quale(page);
      const n = elenco.findIndex((q) => dove.includes(q.nome));
      verifica(`it stands in front of one painting (${n + 1}), with "Vedi" and the arrows`, n > 0 && n <= 5 && (await page.locator(sala.vedi).isVisible()) && (await page.locator(sala.avanti).isVisible()));
      regia.dice('One more press works as always');
      await cambia(page, sala, () => page.locator(sala.avanti).click());
      verifica('and goes exactly one further', (await sala.quale(page)).includes(elenco[n + 1].nome));
    },
  },
  {
    id: 'C4',
    lento: 2,
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      const sala = SALE.quadri;
      await inSala(v, copia, sala);
      const elenco = await elencoSala(page);
      for (const i of [7, 2, elenco.length - 1]) {
        regia.dice(`"Salta a…": picks "${elenco[i].nome}"`);
        await page.locator('[data-salta]').click();
        await visibile(page.locator('[data-salta-menu]'));
        await regia.pausa(700);
        const voce = page.locator('[data-salta-scelta]').nth(i);
        verifica(`"${elenco[i].nome}" can be picked`, await voce.isEnabled());
        await voce.scrollIntoViewIfNeeded();
        await regia.pausa(400);
        await voce.click();
        verifica(`"${elenco[i].nome}" is in front`, await finche(async () => (await sala.quale(page)).includes(elenco[i].nome), 25_000));
        await regia.pausa(1000);
      }
    },
  },
  { id: 'C5', lento: 1.5, prova: (k) => filtra(k, SALE.quadri) },
  {
    id: 'C6',
    // With the real paintings every pair of filters matches something: here one is a watercolour.
    sito: 'stati',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      await inSala(v, copia, SALE.quadri);
      regia.dice('Tries every pair of filters until nothing matches');
      await page.locator('[data-salta]').click();
      await page.locator('[data-filtri-apri]').click();
      const n = await scelte(page).count();
      const gruppi = await scelte(page).evaluateAll((e) => e.map((x) => x.dataset.filtriGruppo));
      const voce = (i) => page.locator('label:has([data-filtri-gruppo])').nth(i);
      const vuoto = page.locator('[data-salta-nessuno]');
      let trovato = false;
      for (let a = 0; a < n && !trovato; a += 1) {
        await voce(a).click();
        for (let b = a + 1; b < n && !trovato; b += 1) {
          if (gruppi[a] === gruppi[b]) continue;
          await voce(b).click();
          await regia.pausa(150);
          trovato = /Nessun quadro/.test(await page.locator('[data-filtri-mostra]').textContent());
          if (!trovato) await voce(b).click();
        }
        if (!trovato) await voce(a).click();
      }
      verifica('a pair without paintings says "Nessun quadro"', trovato);
      verifica('the list says so too', trovato && (await vuoto.isVisible()));
      await regia.pausa(1200);
      regia.dice('Takes the filters off');
      await page.locator('[data-filtri-azzera]').click();
      await regia.pausa(700);
      verifica('every painting is back', await page.locator('[data-salta-voce]').evaluateAll((e) => e.every((x) => !x.hidden)));
      verifica('the button offers them', /\d/.test(await page.locator('[data-filtri-mostra]').textContent()) || !(await page.locator('[data-filtri-azzera]').isVisible()));
    },
  },
  {
    id: 'C7',
    lento: 1,
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      const sala = SALE.quadri;
      await inSala(v, copia, sala);
      regia.dice('Filters, walks to the second painting');
      await page.locator('[data-salta]').click();
      await page.locator('[data-filtri-apri]').click();
      await page.locator('label:has([data-filtri-gruppo="misura"])').last().click();
      await page.locator('[data-filtri-mostra]').click();
      await sparisce(page.locator('[data-salta-menu]'), 15_000);
      await regia.pausa(800);
      await cambia(page, sala, () => page.locator(sala.avanti).click());
      const dove = await sala.quale(page);
      const pulsante = await page.locator('[data-salta]').textContent();
      regia.dice('Opens "Vedi" and closes it');
      await ferma(page);
      await page.locator(sala.vedi).click();
      verifica('"Vedi" opens', await visibile(page.locator('[data-zoom-titolo]'), 20_000));
      await regia.pausa(1200);
      await page.locator('[data-zoom-chiudi]').click();
      await sparisce(page.locator('[data-zoom-titolo]'), 20_000);
      await finche(() => page.locator(sala.vedi).isVisible());
      verifica('the place is kept', (await sala.quale(page)) === dove);
      verifica('the filter is kept', (await page.locator('[data-salta]').textContent()) === pulsante);
      regia.dice('Goes to the diary and presses back');
      await apri(v, copia, SITO.diario);
      await regia.pausa(800);
      await page.goBack({ waitUntil: 'commit' });
      await finche(() => page.locator(sala.vedi).isVisible(), 20_000);
      await regia.pausa(1200);
      verifica('after the way back too: the place', await finche(async () => (await sala.quale(page)) === dove));
      verifica('after the way back too: the filter', (await page.locator('[data-salta]').textContent()) === pulsante);
    },
  },
  {
    id: 'C8',
    lento: 2,
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      const sala = SALE.quadri;
      regia.dice('Walks to the brush on the floor and presses it');
      await inSala(v, copia, sala);
      const pennello = page.locator('[data-pennello]').first();
      const sotto = () => pennello.evaluate((e) => !e.closest('[inert]') && !e.inert && getComputedStyle(e).visibility === 'visible');
      let passi = 0;
      while (!(await sotto()) && passi < 5) {
        await cambia(page, sala, () => page.locator(sala.avanti).click());
        await regia.pausa(500);
        passi += 1;
      }
      verifica(`the brush lies after painting ${passi + 1}`, await sotto());
      const dove = await sala.quale(page);
      await regia.pausa(900);
      const r = await pennello.boundingBox();
      await v.tocca(r.x + r.width / 2, r.y + r.height / 2);
      verifica('the diary opens', await arriva(page, SITO.diario));
      await regia.pausa(1500);
      regia.dice('"Torna" leads back to the same painting');
      await page.locator('a:visible', { hasText: /Torna/ }).first().click();
      verifica('back in the corridor', await arriva(page, SITO.quadri));
      verifica('at the same painting', await finche(async () => (await sala.quale(page)) === dove, 20_000));
    },
  },
  {
    id: 'C9',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      // They take turns, a kind each 25 to 50 seconds: coming in again draws who is there.
      const visti = new Set();
      for (let i = 0; i < 12 && visti.size < 2; i += 1) {
        regia.dice(i === 0 ? 'Stands in front of a painting and waits' : 'Comes back: this time someone else may be there');
        await inSala(v, copia, SALE.quadri);
        const chi = await finche(() => page.evaluate(() => ['geco', 'farfalla'].find((k) => [...document.querySelectorAll(`.${k}`)].some((e) => { const r = e.getBoundingClientRect(); return r.width > 4 && r.right > 0 && r.left < innerWidth && Number(getComputedStyle(e).opacity) > 0.5; }))), 9000);
        if (chi && !visti.has(chi)) await regia.pausa(5000);
        if (chi) visti.add(chi);
      }
      verifica('geckos appear', visti.has('geco'));
      verifica('butterflies appear', visti.has('farfalla'));
      verifica('they take no presses', await page.evaluate(() => [...document.querySelectorAll('.geco, .farfalla')].every((e) => getComputedStyle(e).pointerEvents === 'none')));
      await regia.pausa(1500);
    },
  },
  {
    id: 'C10',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      const sala = SALE.quadri;
      await inSala(v, copia, sala, '?n=4');
      await regia.pausa(2500);
      const dove = await sala.quale(page);
      for (const [testo, width, height] of regia.schermo === 'telefono' ? [['Turns the phone on its side', 844, 390], ['And back upright', 390, 844]] : [['Makes the window narrow', 820, 900], ['Very wide', 1900, 700], ['As before', 1366, 768]]) {
        regia.dice(testo);
        await page.setViewportSize({ width, height });
        await regia.pausa(3000);
        if (height < 480) {
          // The room never gets lower than 480 px: on a phone held sideways one scrolls to the buttons.
          regia.dice('On its side the room is taller than the screen: scrolls to "Vedi"');
          await page.locator(sala.vedi).evaluate((e) => e.scrollIntoView({ block: 'end', behavior: 'smooth' }));
          await regia.pausa(1500);
        }
        verifica(`${width} × ${height}: the same painting`, (await sala.quale(page)) === dove);
        verifica(`${width} × ${height}: the room is as wide as the screen`, await page.evaluate(() => { const r = document.querySelector('[data-corridoio-canvas], [data-corridoio]').getBoundingClientRect(); return r.left <= 1 && r.right >= innerWidth - 1; }));
        verifica(`${width} × ${height}: "Vedi" can be pressed`, await page.locator(sala.vedi).evaluate((e) => { e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); const s = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return e === s || e.contains(s); }));
        verifica(`${width} × ${height}: nothing scrolls sideways`, await nonEsce(page));
      }
    },
  },
];
