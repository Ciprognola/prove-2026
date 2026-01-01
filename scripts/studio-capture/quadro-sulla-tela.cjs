// A saved painting stays on the easel, in a real browser (0.9.4-T1, D480, D481):
//   npm run build && npx wrangler dev --local --port 4400
//   node scripts/studio-capture/quadro-sulla-tela.cjs [http://localhost:4400] [--film DIR] [--solo vie|tele]
// On a computer and on a phone: makes a painting (its drawing must play), saves it, then goes into the studio by every
// way there is. Each must open that painting, and from the first frame the easel must show it: never the bare canvas,
// never a drawing in progress. Every canvas on offer, clicked or tapped, rests on the easel's ledge during the walk,
// where the studio then has it (0.9.5-T4). Then the painting sent, taken off, and the browser's back button after that.
const { chromium } = require('playwright');
const path = require('node:path');

const argomenti = process.argv.slice(2);
const film = argomenti.includes('--film') ? argomenti.splice(argomenti.indexOf('--film'), 2)[1] : null;
// `--solo vie` or `--solo tele`: only the ways in, or only the canvases.
const solo = argomenti.includes('--solo') ? argomenti.splice(argomenti.indexOf('--solo'), 2)[1] : null;
const BASE = argomenti[0] ?? 'http://localhost:4400';
const FOTO = path.resolve(__dirname, '../../assets/approved/A-0.1-01-esterno.png');
const STUDIO = '/dimmi-il-tuo-quadro';
const { tele: TELE } = require('../../src/data/dimmi-configuratore.json');
/** The mean difference (0-255) from the saved picture above which the easel shows something else. */
const SCARTO_MAX = 12;

/** In every page: on each frame, how far what the easel shows is from the saved picture. */
function sorveglia() {
  if (!location.pathname.startsWith('/dimmi-il-tuo-quadro')) return;
  const LATO = 16;
  const foglio = Object.assign(document.createElement('canvas'), { width: LATO, height: LATO }).getContext('2d', { willReadFrequently: true });
  foglio.imageSmoothingQuality = 'high';
  const leggi = (sorgente) => {
    foglio.clearRect(0, 0, LATO, LATO);
    foglio.drawImage(sorgente, 0, 0, LATO, LATO);
    return foglio.getImageData(0, 0, LATO, LATO).data;
  };
  const scarto = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
  window.__fotogrammi = [];
  let salvato = null;
  const db = indexedDB.open('casa-di-marina', 1);
  db.onupgradeneeded = () => db.result.createObjectStore('quadro');
  db.onsuccess = () => {
    const r = db.result.transaction('quadro').objectStore('quadro').get('ultimo');
    r.onsuccess = async () => {
      db.result.close();
      if (!r.result) return;
      const img = Object.assign(new Image(), { src: URL.createObjectURL(r.result.immagine) });
      await img.decode();
      salvato = leggi(img);
    };
  };
  // The page is seen from the moment the hall's last frame gives way.
  let tenuta = false;
  addEventListener('pagereveal', (e) => {
    if (!e.viewTransition) return;
    tenuta = true;
    e.viewTransition.ready.then(() => {
      const via = () => {
        const a = document.getAnimations().find((x) => x.effect?.pseudoElement?.startsWith('::view-transition'));
        if (a && a.playState === 'paused') return requestAnimationFrame(via);
        tenuta = false;
      };
      requestAnimationFrame(via);
    }, () => (tenuta = false));
  });
  const guarda = () => {
    const tela = document.querySelector('[data-dipinto]');
    if (tela && salvato && !tenuta && getComputedStyle(tela.parentElement).opacity > 0) {
      const sopra = document.querySelector('[data-anteprima]');
      window.__fotogrammi.push({ ms: Math.round(performance.now()), sopra: Boolean(sopra), scarto: scarto(leggi(sopra ?? tela), salvato) });
    }
    requestAnimationFrame(guarda);
  };
  requestAnimationFrame(guarda);
}

const VIE = {
  porta: (p) => p.evaluate(() => [...document.querySelectorAll('[data-ingresso-hotspot][data-id="dimmi"]')].find((el) => el.getBoundingClientRect().width > 0).click()),
  tessera: (p) => p.evaluate(() => [...document.querySelectorAll('[data-stanza="dimmi"]')].find((el) => el.getBoundingClientRect().width > 0).click()),
  quadro: (p) => p.evaluate(() => [...document.querySelectorAll('.ingresso-cavalletto__apri')].find((el) => el.getBoundingClientRect().width > 0).click()),
  strisciata: (p) => p.evaluate(() => {
    const luce = [...document.querySelectorAll('[data-luce="dimmi"]')].map((g) => g.lastElementChild.getBoundingClientRect()).find((r) => r.width > 0);
    const x = luce.left + luce.width / 2;
    const y = luce.top + luce.height * 0.6;
    const scena = document.elementFromPoint(x, y);
    const tocco = (tipo, dy) => {
      const t = new Touch({ identifier: 1, target: scena, clientX: x, clientY: y + dy });
      scena.dispatchEvent(new TouchEvent(tipo, { bubbles: true, cancelable: true, touches: tipo === 'touchend' ? [] : [t], changedTouches: [t] }));
    };
    tocco('touchstart', 150);
    tocco('touchmove', 60);
    tocco('touchend', 10);
  }),
  menu: (p) => p.evaluate((via) => document.querySelector(`nav a[href^="${via}"]`).click(), STUDIO),
  indirizzo: (p) => p.goto(`${BASE}${STUDIO}/`),
  'indirizzo ?nuovo': (p) => p.goto(`${BASE}${STUDIO}/?nuovo`),
};

(async () => {
  const browser = await chromium.launch();
  let rotti = 0;
  const prova = async ({ nome, touch, ...misura }) => {
    const context = await browser.newContext({ viewport: misura, hasTouch: touch, isMobile: touch });
    await context.addInitScript(sorveglia);
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    await page.route('**/api/consegna*', (r) => r.fulfill({ json: { ok: true, comune: 'Viterbo', entro: true } }));
    const esito = (cosa, ok, nota = '') => {
      if (!ok) rotti += 1;
      console.log(`${nome} ${cosa}: ${ok ? 'ok' : 'WRONG'} ${nota}`);
    };
    // A transition skipped on purpose, or cut short by the next page, is reported by the browser as an error.
    page.on('pageerror', (e) => /Transition was (skipped|aborted)/.test(e.message) || esito('script', false, e.message));
    const passo = () => page.evaluate(() => document.querySelector('[data-studio]')?.dataset.passo);
    const alPasso = (p) => page.waitForFunction((v) => document.querySelector('[data-studio]')?.dataset.passo === v && !document.querySelector('[data-card]').hidden, p, { timeout: 12000 });
    const dipinto = () => page.waitForFunction(() => document.querySelector('[data-studio]').dataset.stato === 'pronto' && !document.querySelector('[data-anteprima]'), null, { timeout: 60000 });
    const premi = (testo) => page.locator('[data-card] button', { hasText: testo }).first().click();
    const scegli = (testo) => page.locator('.card__scelta', { hasText: testo }).first().click();
    const sala = async (conQuadro = true) => {
      await page.goto(`${BASE}/ingresso`);
      if (conQuadro) await page.waitForSelector('.ingresso-cavalletto--visibile', { state: 'attached' });
      await page.waitForTimeout(900);
    };
    const segna = (campi, risposte = {}) => page.evaluate(([c, nuove]) => new Promise((fine) => {
      const db = indexedDB.open('casa-di-marina', 1);
      db.onsuccess = () => {
        const tx = db.result.transaction('quadro', 'readwrite');
        const store = tx.objectStore('quadro');
        const r = store.get('ultimo');
        r.onsuccess = () => store.put({ ...r.result, ...c, percorso: { ...r.result.percorso, risposte: { ...r.result.percorso.risposte, ...nuove } } }, 'ultimo');
        tx.oncomplete = () => (db.result.close(), fine());
      };
    }), [campi, risposte]);

    // A new painting: the drawing plays.
    await page.goto(`${BASE}${STUDIO}/`);
    await alPasso('scelta');
    await premi('Continua il percorso');
    await scegli('Orizzontale');
    await scegli('Media');
    await premi('Avanti');
    await page.setInputFiles('.card__file', FOTO);
    await page.locator('[data-card] button', { hasText: 'Va bene così' }).click({ timeout: 30000 });
    await page.evaluate(() => {
      const tela = document.querySelector('[data-dipinto]');
      const g = tela.getContext('2d');
      window.__disegni = new Set();
      const guarda = () => {
        const d = g.getImageData(0, 0, tela.width, tela.height).data;
        let s = 0;
        for (let i = 0; i < d.length; i += 4004) s += d[i];
        window.__disegni.add(s);
        window.__guarda = requestAnimationFrame(guarda);
      };
      guarda();
    });
    await dipinto();
    await page.waitForTimeout(1500);
    const disegni = await page.evaluate(() => (cancelAnimationFrame(window.__guarda), window.__disegni.size));
    esito('new painting is drawn', disegni > 5, `${disegni} different frames`);
    for (let i = 0; (await passo()) !== 'fine'; i += 1) {
      if (i > 12) throw new Error(`stuck at ${await passo()}`);
      const p = await passo();
      const scelta = { q3: 'Un luogo', q4: 'Acrilico', q5: 'Per me', q6: 'Camera', q7: 'Non ho fretta', q8: 'Vengo a ritirarlo io' }[p];
      if (p === 'q8') await page.locator('.card__campo--cap').pressSequentially('01100');
      if (scelta) await scegli(scelta);
      await premi('Avanti');
    }
    await page.waitForTimeout(1200);
    await premi('Salva ed esci');
    await page.waitForURL(/\/ingresso/, { waitUntil: 'commit' });

    // The browser's back button (Playwright turns the back/forward cache off: percorso-client.test.mjs covers that).
    await page.waitForSelector('.ingresso-cavalletto--visibile', { state: 'attached' });
    await page.goBack({ waitUntil: 'commit' });
    await alPasso('fine').catch(() => {});
    esito('back button', (await passo()) === 'fine');

    for (const [via, vai] of solo === 'tele' ? [] : Object.entries(VIE)) {
      if (via === 'strisciata' && !touch) continue;
      await sala();
      await vai(page);
      await page.waitForURL(/dimmi-il-tuo-quadro/, { waitUntil: 'commit' });
      await alPasso('fine').catch(() => {});
      const arrivato = await passo();
      if (film && (via === 'porta' || via === 'indirizzo')) await page.screenshot({ path: path.join(film, `${nome}-${via}.png`) });
      if (arrivato === 'fine') await dipinto();
      await page.waitForTimeout(1200);
      const f = await page.evaluate(() => window.__fotogrammi);
      const altri = f.filter((x) => x.scarto > SCARTO_MAX);
      esito(via, arrivato === 'fine' && f.length > 5 && altri.length === 0, `step ${arrivato}, ${f.length} frames, ${altri.length} not the painting${altri.length ? ` (${altri[0].ms}-${altri.at(-1).ms} ms)` : ''}, widest ${Math.max(...f.map((x) => x.scarto)).toFixed(1)}`);
    }

    const originale = await page.evaluate(() => new Promise((fine) => {
      const db = indexedDB.open('casa-di-marina', 1);
      db.onsuccess = () => {
        const r = db.result.transaction('quadro').objectStore('quadro').get('ultimo');
        r.onsuccess = () => (db.result.close(), fine({ percorso: r.result.percorso.risposte, forma: r.result.forma, larghezzaCm: r.result.larghezzaCm, altezzaCm: r.result.altezzaCm }));
      };
    }));
    const metti = async ({ forma, misura, larghezzaCm, altezzaCm }) => {
      await segna({ forma, larghezzaCm, altezzaCm }, { forma, misura });
    };
    for (const tela of solo === 'vie' ? [] : TELE) {
      await metti(tela);
      await sala();
      const q = await page.evaluate(() => {
        const r = [...document.querySelectorAll('.ingresso-cavalletto__apri')].find((el) => el.getBoundingClientRect().width > 0).getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height * 0.7];
      });
      if (touch) await page.touchscreen.tap(...q);
      else {
        await page.mouse.move(...q);
        await page.waitForTimeout(300);
        await page.mouse.click(...q);
      }
      await page.waitForFunction(() => window.__turn?.aperta && window.__turn.t > 0.3);
      if (film && tela.misura === 'media') await page.screenshot({ path: path.join(film, `${nome}-${tela.forma}-walk.png`) });
      // Both in % of the studio's picture: left, top, width, height.
      const cammino = await page.evaluate(() => {
        const s = [...window.__turn.prepared.stanza.querySelectorAll('img')].at(-1).style;
        return [s.left, s.top, s.width, s.height].map(parseFloat);
      });
      await page.waitForURL(/dimmi-il-tuo-quadro/, { waitUntil: 'commit' });
      await alPasso('fine');
      const stanza = await page.evaluate(() => ['--tl', '--tt', '--tw', '--th'].map((v) => parseFloat(document.querySelector('[data-studio]').style.getPropertyValue(v))));
      const fondo = (r) => r[1] + r[3];
      const alzato = fondo(stanza) - fondo(cammino);
      const scarto = Math.max(...stanza.map((v, i) => Math.abs(v - cammino[i])));
      esito(`${tela.forma} ${tela.misura} on the ledge`, scarto < 0.05, `lifted ${alzato.toFixed(3)}%, widest difference ${scarto.toFixed(3)}%${scarto < 0.05 ? "" : `, walk ${cammino} room ${stanza}`}`);
    }
    await metti({ ...originale, misura: originale.percorso.misura });

    if (solo === 'tele') return context.close();

    // Its steps are still there, and going back in them leaves the saved picture behind.
    await premi('Cambia qualcosa');
    esito('"Cambia qualcosa"', (await passo()) === 'q10');

    // Sent: it is still on the easel, read-only, and a new one can begin.
    await segna({ stato: 'inviato', inviatoIl: new Date().toISOString() });
    await sala();
    await VIE.porta(page);
    await page.waitForURL(/dimmi-il-tuo-quadro/, { waitUntil: 'commit' });
    await alPasso('fine');
    await premi('Inizia un quadro nuovo');
    await page.waitForURL(/\?nuovo/, { waitUntil: 'commit' });
    await alPasso('q1');
    esito('new one after a sent one', !(await page.evaluate(() => document.querySelector('[data-anteprima]'))));

    // Taken off with the X: the studio starts empty, also with the back button.
    await sala();
    await VIE.porta(page);
    await page.waitForURL(/dimmi-il-tuo-quadro/, { waitUntil: 'commit' });
    await alPasso('fine');
    await sala();
    await page.evaluate(() => [...document.querySelectorAll('[data-cavalletto-togli]')].find((el) => el.getBoundingClientRect().width > 0).click());
    await page.locator('[data-togli-dialog] button[value="si"]').click();
    await page.waitForTimeout(800);
    await page.goBack({ waitUntil: 'commit' });
    await alPasso('scelta');
    esito('back button after the X', true);
    await sala(false);
    await VIE.porta(page);
    await page.waitForURL(/dimmi-il-tuo-quadro/, { waitUntil: 'commit' });
    await alPasso('scelta');
    esito('door after the X', true);
    await context.close();
  };
  const esiti = await Promise.allSettled([
    prova({ nome: 'computer', width: 1366, height: 768, touch: false }),
    prova({ nome: 'phone', width: 390, height: 844, touch: true }),
  ]);
  for (const e of esiti) if (e.status === 'rejected') (rotti += 1), console.log(e.reason);
  await browser.close();
  process.exit(rotti > 0 ? 1 : 0);
})();
