// Takes the rooms behind the hall's doors as they are seen from the hall (0.9.3-T2, ADR-024): the first
// step of the walk through each door, without the hall around it. After a change to the look of a room, run
//   npm run build && npx astro preview --port 4400
//   node scripts/porte-cattura.cjs [http://localhost:4400]
// and build again. Writes src/assets/ingresso/porta-{quadri,dimmi,vendita}-{orizzontale,verticale}.webp.
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');
const sharp = require('sharp');

const BASE = process.argv[2] ?? 'http://localhost:4400';
const RADICE = join(__dirname, '..');
const USCITA = join(RADICE, 'src/assets/ingresso');
/** The hall picture's size on screen, whole; twice the pixels. */
const SALE = { orizzontale: [1376, 768], verticale: [768, 1376] };

(async () => {
  const { PORTE, riquadro } = await import('../src/lib/porte.mjs');
  const { firmaPorte } = await import('../src/lib/porte-firma.mjs');
  const porte = JSON.parse(readFileSync(join(RADICE, 'src/data/ingresso-porte.json'), 'utf8'));
  mkdirSync(USCITA, { recursive: true });
  const browser = await chromium.launch();
  await Promise.all(
    Object.entries(SALE).flatMap(([orientamento, [w, h]]) =>
      PORTE.map(async (id) => {
        const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
        // The walk never gets past its first step: for it no time goes by.
        await page.addInitScript(() => {
          const vero = window.requestAnimationFrame.bind(window);
          window.requestAnimationFrame = (f) => vero(() => f(1000));
        });
        await page.goto(`${BASE}/ingresso`);
        await page.addStyleTag({ content: `.ingresso-page{position:fixed!important;inset:0;z-index:99;width:${w}px!important;height:${h}px!important;margin:0!important}` });
        await page.evaluate(() => window.dispatchEvent(new Event('resize')));
        await page.waitForTimeout(1000);
        await page.evaluate((porta) => [...document.querySelectorAll(`[data-ingresso-hotspot][data-id="${porta}"]`)].find((e) => e.getClientRects().length > 0).click(), id);
        await page.waitForFunction(() => window.__turn?.aperta && window.__turn.vista, null, { timeout: 30000 });
        await page.waitForTimeout(500);
        const sala = await page.evaluate((porta) => {
          const { prepared, camera, vista } = window.__turn;
          window.requestAnimationFrame = () => 0;
          const { sala: disegno, svaniscono, W, H, hallImage } = prepared;
          for (const el of svaniscono) el.style.display = 'none';
          prepared.overlay.style.zIndex = '100';
          disegno.disegna({ camera, vista, w: W, h: H, aperta: porta, intera: 0, soloStanza: true });
          return { ...hallImage, t: window.__turn.t };
        }, id);
        if (sala.t !== 0 || Math.abs(sala.width - w) > 1 || Math.abs(sala.height - h) > 1 || Math.abs(sala.left) > 1 || Math.abs(sala.top) > 1) throw new Error(`${id} ${orientamento}: ${JSON.stringify(sala)}`);
        const png = await page.screenshot();
        const file = `porta-${id}-${orientamento}.webp`;
        await sharp(png).extract(riquadro(porte[id][orientamento].vano, w * 2, h * 2)).removeAlpha().webp({ quality: 92 }).toFile(join(USCITA, file));
        console.log(file);
        await page.close();
      }),
    ),
  );
  await browser.close();
  writeFileSync(join(USCITA, 'porte.txt'), `${firmaPorte()}\n`);
})();
