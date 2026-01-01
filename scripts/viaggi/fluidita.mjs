#!/usr/bin/env node
// J1: how much work each animation gives the browser (0.9.6). Run it with nothing else running.
//   npm run build && node scripts/viaggi/fluidita.mjs [--schermo telefono|computer] [--freno 4] [scene…]
// This machine has no graphics card, so frames per second mean nothing here. What is measured is the
// main thread, slowed `--freno` times (4 is about a mid-range phone): while one of its tasks lasts longer
// than a frame (16.7 ms), the picture stands still. The longest are printed with what they did.
import { createRequire } from 'node:module';
import { avviaCopia, preparaPostgres } from './copia.mjs';
import { SCHERMI } from './filma.mjs';
import { SALE, SITO, arriva, cambia, ferma, finche, inSala } from './prove/comune.mjs';
import { apriVedi } from './prove/e-da-vicino.mjs';

const { chromium } = createRequire('/opt/')('playwright');
const argomenti = process.argv.slice(2);
const opzione = (nome, valore) => {
  const i = argomenti.indexOf(nome);
  return i < 0 ? valore : argomenti.splice(i, 2)[1];
};
const schermo = opzione('--schermo', 'telefono');
const freno = Number(opzione('--freno', 4));
const FOTOGRAMMA = 1000 / 60;

const attesa = (ms) => new Promise((r) => setTimeout(r, ms));
const porta = (via) => ({
  prepara: async (v, copia) => {
    await v.page.goto(copia.origine + SITO.ingresso);
    await finche(() => v.page.locator(`a[href^="${via.replace(/\/$/, '')}"]:visible`).first().isVisible());
    await attesa(2500);
  },
  fa: async (v) => {
    await v.page.locator(`main a[href^="${via.replace(/\/$/, '')}"]:visible`).last().click();
    await arriva(v.page, via);
    await attesa(3500);
  },
});
const passi = (sala) => ({
  prepara: async (v, copia) => { await inSala(v, copia, sala); await attesa(2500); },
  fa: async (v) => { for (let i = 0; i < 3; i += 1) await cambia(v.page, sala, () => v.page.locator(sala.avanti).click()); },
});
const vicino = (sala) => ({
  prepara: async (v, copia) => { await inSala(v, copia, sala); await attesa(2500); },
  fa: async (v) => { await apriVedi(v.page, sala); await v.page.keyboard.press('Escape'); await attesa(1500); await ferma(v.page); },
});
const SCENE = {
  'into-quadri': porta(SITO.quadri),
  'into-vendita': porta(SITO.vendita),
  'into-dimmi': porta(SITO.dimmi),
  corridor: passi(SALE.quadri),
  wall: passi(SALE.vendita),
  'closeup-quadri': vicino(SALE.quadri),
  'closeup-vendita': vicino(SALE.vendita),
  diary: {
    prepara: async (v, copia) => { await v.page.goto(copia.origine + SITO.diario); await attesa(2500); await v.page.getByText('Apri il diario').first().click(); await attesa(2500); },
    fa: async (v) => { for (let i = 0; i < 3; i += 1) { await v.page.keyboard.press('ArrowRight'); await attesa(1600); } },
  },
};

/** The page's main-thread tasks longer than a frame, with the longest pieces of work inside each. */
function compiti(eventi) {
  const principali = new Set(eventi.filter((e) => e.name === 'thread_name' && e.args.name === 'CrRendererMain').map((e) => `${e.pid}/${e.tid}`));
  const lunghi = [];
  const dentro = new Map();
  for (const e of eventi) if (e.ph === 'X' && principali.has(`${e.pid}/${e.tid}`)) {
    const chi = `${e.pid}/${e.tid}`;
    if (!dentro.has(chi)) dentro.set(chi, []);
    dentro.get(chi).push({ nome: e.name, da: e.ts / 1000, ms: (e.dur ?? 0) / 1000, dati: e.args?.data ?? e.args?.beginData ?? {} });
  }
  for (const lista of dentro.values()) for (const c of lista) {
    // `RunTask` alone: the other names wrap the same task.
    if (c.nome !== 'RunTask' || c.ms <= FOTOGRAMMA) continue;
    const suoi = lista.filter((p) => p !== c && !/RunTask$/.test(p.nome) && p.da >= c.da && p.da + p.ms <= c.da + c.ms + 0.01);
    // `Commit` waits for the drawing, which a processor does here instead of a graphics card.
    const ms = c.ms - Math.max(0, ...suoi.filter((p) => p.nome === 'Commit').map((p) => p.ms));
    if (ms <= FOTOGRAMMA) continue;
    const pezzi = suoi.filter((p) => p.ms > 3 && p.nome !== 'Commit').sort((a, b) => b.ms - a.ms);
    lunghi.push({ da: c.da, ms, che: pezzi.slice(0, 4).map((p) => `${p.nome} ${p.ms.toFixed(0)}${p.dati.functionName !== undefined ? ` ${p.dati.functionName || '?'}@${String(p.dati.url).split('/').pop().slice(0, 40)}:${p.dati.lineNumber}` : ''}`) });
  }
  return lunghi.sort((a, b) => b.ms - a.ms);
}

await preparaPostgres();
const copia = await avviaCopia({ numero: 9 });
const browser = await chromium.launch();
for (const [nome, scena] of Object.entries(SCENE)) {
  if (argomenti.length && !argomenti.includes(nome)) continue;
  const context = await browser.newContext({ locale: 'it-IT', ...SCHERMI[schermo] });
  const page = await context.newPage();
  const v = { page, context };
  try {
    await scena.prepara(v, copia);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: freno });
    await browser.startTracing(page, { categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'toplevel', '__metadata'] });
    const inizio = Date.now();
    await scena.fa(v);
    const durata = Date.now() - inizio;
    const { traceEvents } = JSON.parse((await browser.stopTracing()).toString());
    const lunghi = compiti(traceEvents);
    const perso = lunghi.reduce((s, c) => s + c.ms - FOTOGRAMMA, 0);
    console.log(`${nome} (${schermo}, x${freno}): ${lunghi.length} tasks over a frame in ${(durata / 1000).toFixed(1)} s, ${lunghi.filter((c) => c.ms > 50).length} over 50 ms, longest ${(lunghi[0]?.ms ?? 0).toFixed(0)} ms, ${perso.toFixed(0)} ms standing still`);
    const zero = Math.min(...traceEvents.filter((e) => e.ts > 0).map((e) => e.ts)) / 1000;
    for (const c of lunghi.slice(0, 6)) console.log(`   ${c.ms.toFixed(0)} ms at ${((c.da - zero) / 1000).toFixed(2)} s: ${c.che.join(' | ')}`);
  } catch (errore) {
    console.log(`${nome}: ${String(errore).slice(0, 300)}`);
    await browser.stopTracing().catch(() => {});
  }
  await context.close();
}
await browser.close();
await copia.chiudi();
process.exit(0);
