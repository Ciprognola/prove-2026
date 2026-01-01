// What the journeys have in common: how a person presses, writes and moves.
export const SITO = {
  ingresso: '/ingresso/',
  quadri: '/i-miei-quadri/',
  vendita: '/in-vendita/',
  dimmi: '/dimmi-il-tuo-quadro/',
  diario: '/diario/',
};

/** The page is on this path, after waiting for it. */
export async function arriva(page, percorso, timeout = 60_000) {
  try {
    await page.waitForURL((u) => u.pathname === percorso || u.pathname === percorso.replace(/\/$/, ''), { timeout, waitUntil: 'commit' });
    return true;
  } catch {
    return false;
  }
}

export const visibile = (dove, timeout = 5000) => dove.first().waitFor({ state: 'visible', timeout }).then(() => true, () => false);
export const sparisce = (dove, timeout = 5000) => dove.first().waitFor({ state: 'hidden', timeout }).then(() => true, () => false);

/** Opens an address of the site. */
export const apri = (attore, copia, via) => attore.page.goto(copia.origine + via, { waitUntil: 'load' });

/** A finger that slides from one point to another. */
export async function striscia(attore, da, a, passi = 14) {
  const cdp = await attore.context.newCDPSession(attore.page);
  const punto = ([x, y]) => [{ x, y, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: punto(da) });
  for (let i = 1; i <= passi; i += 1) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: punto([da[0] + ((a[0] - da[0]) * i) / passi, da[1] + ((a[1] - da[1]) * i) / passi]) });
    await new Promise((r) => setTimeout(r, 12));
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** The page is as wide as the screen: nothing scrolls sideways. */
export const nonEsce = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

/** The visible link or button with this text. */
export const voce = (page, testo) => page.locator('a:visible, button:visible', { hasText: testo }).first();

export async function menu(page) {
  const bottone = page.locator('#nav-toggle');
  if (await bottone.isVisible()) await bottone.click();
}

/** Waits until `prova` gives something true, and gives it back; false after `ms`. */
export async function finche(prova, ms = 10_000) {
  const fine = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve().then(prova).catch(() => false);
    if (v) return v;
    if (Date.now() > fine) return false;
    await new Promise((r) => setTimeout(r, 80));
  }
}

const testoDi = (page, dove) => page.locator(dove).first().textContent().then((x) => x.trim());

/** The two rooms with paintings, told in the same words. */
export const SALE = {
  quadri: {
    via: SITO.quadri, avanti: '[data-corridoio-next]', indietro: '[data-corridoio-prev]', vedi: '[data-corridoio-vedi]', titolo: '[data-zoom-titolo]',
    quale: (page) => testoDi(page, '[data-corridoio-targhetta]'),
  },
  vendita: {
    via: SITO.vendita, avanti: '[data-succ]', indietro: '[data-prec]', vedi: '[data-current] [data-vedi]', titolo: '[data-zoom-titolo]',
    quale: (page) => testoDi(page, '[data-stato]'),
  },
};

/** The room is open and still: its first button can be pressed. */
export async function inSala(attore, copia, sala, query = '') {
  await apri(attore, copia, sala.via + query);
  return finche(() => attore.page.locator(sala.vedi).first().isVisible(), 20_000) && ferma(attore.page);
}

/** Nobody is walking: a press during a step is not taken (D47). */
export const ferma = (page) => finche(() => page.evaluate(() => {
  const vedi = document.querySelector('[data-corridoio-vedi]');
  return vedi ? vedi.getAttribute('aria-disabled') === 'false' : !document.querySelector('.muro--camminando');
}), 15_000);

/** Does `azione` and waits for another painting in front; gives its name, or false. */
export async function cambia(page, sala, azione, ms = 15_000) {
  await ferma(page);
  const prima = await sala.quale(page);
  await azione();
  const dopo = await finche(async () => ((await sala.quale(page)) !== prima ? sala.quale(page) : false), ms);
  await ferma(page);
  return dopo;
}

/** The room's own list of paintings, as "Salta a…" has it. */
export const elencoSala = (page) => page.evaluate(() => [...document.querySelectorAll('[data-salta-voce]')].map((v) => ({ slug: v.dataset.slug, nome: v.querySelector('.salta-menu__nome').textContent, posizione: v.dataset.posizione })));

/** Where the buttons of an email lead. */
export const bottoniDi = (email) => [...email.html.matchAll(/<a href="([^"]+)" class="bottone-testo"/g)].map((m) => m[1].replaceAll('&amp;', '&'));

/** The button of an email, as an address of this copy. */
export const linkDi = (copia, email, parte = /accedi/) => {
  const link = [...bottoniDi(email), ...email.link].find((l) => parte.test(l));
  if (!link) throw new Error(`no link ${parte} in "${email.oggetto}": ${email.link.join(' ')}`);
  const u = new URL(link);
  return copia.origine + u.pathname + u.search + u.hash;
};

/** Shows an email on the screen of who receives it, as their inbox would. */
export async function mostraEmail(attore, email) {
  const { page } = attore;
  await page.goto('about:blank');
  await page.setContent(email.html || `<pre style="white-space:pre-wrap;font:16px sans-serif;padding:16px">${email.testo}</pre>`);
}

/** A view of the account, open on the page or in the popup. */
export const vista = (page, nome) => page.locator(`[data-vista="${nome}"]:visible`).first();
