// The way in through the three doors, in a real browser (0.9.3-T2, ADR-024):
//   npm run build && npx astro preview --port 4400
//   node scripts/corridoio-capture/porte.cjs [http://localhost:4400]
// At seven sizes: goes in through each door, and checks that the room of the last frame lies where
// the room's own page shows it (src/lib/riposo.mjs repeats those pages' CSS), within half a pixel.
const { chromium } = require('playwright');

const BASE = process.argv[2] ?? 'http://localhost:4400';
const MISURE = [[1366, 768], [1920, 1080], [820, 1180], [390, 844], [360, 640], [844, 390], [1200, 540]];
const PORTE = { quadri: '/i-miei-quadri', dimmi: '/dimmi-il-tuo-quadro', vendita: '/in-vendita' };
/** The picture's box on the room's page, from the top left corner of its scene. */
const misura = (id) => {
  const box = (el) => el.getBoundingClientRect();
  if (id === 'dimmi') {
    const s = box(document.querySelector('.studio__scena'));
    const p = box(document.querySelector('.studio__piano'));
    return [p.x - s.x, p.y - s.y, p.width, p.height];
  }
  if (id === 'vendita') {
    const s = box(document.querySelector('.muro'));
    const k = Math.max(s.width / 5504, s.height / 3072);
    const kv = Math.max(s.width / 3072, s.height / 5504);
    const [w, h] = s.height > s.width || matchMedia('(orientation: portrait)').matches ? [3072 * kv, 5504 * kv] : [5504 * k, 3072 * k];
    return [(s.width - w) / 2, (s.height - h) / 2, w, h];
  }
  const s = box(document.querySelector('[data-corridoio-scene]'));
  const w = box(document.querySelector('[data-corridoio-wall]'));
  return [w.x - s.x, w.y - s.y, w.width, w.height];
};

(async () => {
  const browser = await chromium.launch();
  let rotti = 0;
  const prova = async ([width, height]) => {
    const context = await browser.newContext({ viewport: { width, height } });
    for (const [id, via] of Object.entries(PORTE)) {
      const page = await context.newPage();
      page.on('pageerror', (e) => { rotti += 1; console.log(`${width}x${height} ${id}: ${e.message}`); });
      await page.goto(`${BASE}/ingresso`);
      await page.waitForTimeout(1200);
      await page.exposeFunction('__segna', (r) => (page.riposo = r));
      await page.evaluate((nome) => {
        const porta = [...document.querySelectorAll(`[data-ingresso-hotspot][data-id="${nome}"]`)].find((el) => el.getBoundingClientRect().width > 0);
        porta.click();
        const guarda = () => {
          const { aperta } = window.__turn;
          if (!aperta) return setTimeout(guarda, 20);
          const { left, top, width: w, height: h } = aperta.riposo;
          return window.__segna([left, top, w, h]);
        };
        guarda();
      }, id);
      await page.waitForURL(`**${via}*`, { timeout: 20000 });
      await page.waitForTimeout(900);
      const pagina = await page.evaluate(misura, id);
      const scarto = Math.max(...pagina.map((v, i) => Math.abs(v - page.riposo[i])));
      if (scarto > 0.5) rotti += 1;
      console.log(`${width}x${height} ${id}: ${scarto.toFixed(2)} px${scarto > 0.5 ? `  WRONG page ${pagina.map((v) => v.toFixed(1))} way in ${page.riposo.map((v) => v.toFixed(1))}` : ''}`);
      await page.close();
    }
    await context.close();
  };
  for (let i = 0; i < MISURE.length; i += 3) await Promise.all(MISURE.slice(i, i + 3).map(prova));
  await browser.close();
  process.exit(rotti > 0 ? 1 : 0);
})();
