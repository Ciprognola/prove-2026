#!/usr/bin/env node
// Tries the journeys of docs/journeys.md on a local copy of the site and films them (0.9.6).
//   npm run build && node scripts/viaggi/esegui.mjs [A1 B C3 …] [--senza-video] [--insieme 3] [--dove /tmp/viaggi]
// Without names it runs them all. Writes <dove>/<ID>.mp4 and <dove>/esiti.json; exit code 1 when one fails.
// Needs Playwright with Chromium, ffmpeg, and what copia.mjs needs.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { avviaCopia, preparaPostgres } from './copia.mjs';
import { preparaVariante } from './varianti.mjs';
import { leggiViaggi } from './elenco.mjs';
import { creaRegia } from './filma.mjs';

const QUI = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire('/opt/')('playwright');
const argomenti = process.argv.slice(2);
const opzione = (nome, valore) => {
  const i = argomenti.indexOf(nome);
  return i < 0 ? valore : argomenti.splice(i, 2)[1];
};
const insieme = Number(opzione('--insieme', 3));
const posto = Number(opzione('--posto', 0));
const dove = opzione('--dove', '/tmp/viaggi');
const video = !argomenti.includes('--senza-video');
const scelti = argomenti.filter((a) => !a.startsWith('--'));

const titoli = new Map(leggiViaggi(readFileSync(path.join(QUI, '../../docs/journeys.md'), 'utf8')).flatMap((r) => r.gruppi.flatMap((g) => g.voci.map((v) => [v.id, v.cosa]))));
const prove = [];
for (const file of readdirSync(path.join(QUI, 'prove')).filter((f) => f !== 'comune.mjs').sort()) prove.push(...(await import(`./prove/${file}`)).default);
// Every journey is made on a phone and on a computer (the PO, 2026-12-24), unless it only exists on one (`solo`).
for (const p of [...prove]) {
  if (p.solo || p.id.endsWith('-computer') || prove.some((q) => q.id === `${p.id}-computer`)) continue;
  prove.push({ ...p, id: `${p.id}-computer`, schermo: 'computer' });
}
// "A" takes a whole group, "A1" a journey and its variants ("A1-computer").
const vale = (id) => !(argomenti.includes('--computer') && !id.endsWith('-computer')) && ( scelti.length === 0 || scelti.some((s) => id === s || id.startsWith(`${s}-`) || (/^[A-Z]+$/.test(s) && id.replace(/\d.*/, '') === s)));
const coda = prove.filter((p) => vale(p.id));

mkdirSync(dove, { recursive: true });
await preparaPostgres();
/** Sites with other paintings, for the journeys that need them (`sito`). */
const varianti = new Map();
for (const nome of new Set(coda.map((p) => p.sito).filter(Boolean))) varianti.set(nome, preparaVariante(nome));
const esiti = [];

/** A journey that hangs is given up, or it would hold up all the others. */
const LIMITE_MS = 150_000;
const entro = (ms, lavoro) => {
  let sveglia;
  const scaduto = new Promise((_, no) => {
    sveglia = setTimeout(() => no(new Error(`more than ${ms / 1000} s`)), ms);
  });
  return Promise.race([lavoro, scaduto]).finally(() => clearTimeout(sveglia));
};

async function prova(voce, numero, ancora = true) {
  const { id, lento, prova: fai } = voce;
  // One browser each: without a graphics card it sometimes breaks down in the rooms, and then it is tried once more.
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const viaggio = id.split('-')[0];
  const titolo = titoli.get(viaggio) ?? id;
  const copia = await avviaCopia({ numero, radice: varianti.get(voce.sito) });
  const regia = await creaRegia({ browser, copia, id, cartella: dove, lento, video, schermo: voce.schermo });
  const controlli = [];
  const verifica = (cosa, vero) => controlli.push({ cosa, ok: Boolean(vero) });
  let rotto = null;
  try {
    await entro(LIMITE_MS * (lento ?? 1), fai({ copia, regia, verifica, browser }));
    await regia.pausa(900);
  } catch (errore) {
    rotto = String(errore.stack ?? errore).split('\n').slice(0, 12).join('\n');
  }
  let fine = 0;
  let film = null;
  try {
    fine = await entro(20_000, regia.chiudi());
    film = await regia.monta(fine, titolo);
    if (film) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', film.film, '-vf', `fps=${Math.min(4, 24 / Math.max(1, film.secondi)).toFixed(3)},scale=-2:420,tile=8x3`, '-frames:v', '1', path.join(dove, `${id}.png`)]);
  } catch (errore) {
    rotto ??= `film: ${errore.message.slice(0, 400)}`;
  }
  const caduto = !browser.isConnected();
  await entro(10_000, browser.close()).catch(() => {});
  await copia.chiudi();
  if (caduto && ancora) {
    console.log(`  the browser broke down in ${id}: once more`);
    return prova(voce, numero, false);
  }
  /** Errors the journey itself asks for, such as a page that is not there. */
  const errori = regia.errori.filter((e) => !regia.previsti?.test(e));
  const ok = !rotto && controlli.length > 0 && controlli.every((c) => c.ok) && errori.length === 0;
  esiti.push({ id, titolo, ok, controlli, errori, rotto, secondi: film?.secondi });
  console.log(`${ok ? '✓' : '✗'} ${id} ${titolo} (${controlli.length} checks${film ? `, ${film.secondi.toFixed(0)} s` : ''})`);
  for (const c of controlli) if (!c.ok) console.log(`    not so: ${c.cosa}`);
  for (const e of new Set(errori)) console.log(`    page error: ${e.slice(0, 300)}`);
  if (rotto) console.log(rotto.replace(/^/gm, '    '));
}

await Promise.all(
  Array.from({ length: insieme }, async (_, i) => {
    // `--posto`: another run at the same time takes other ports.
    const numero = posto + i;
    for (let p = coda.shift(); p; p = coda.shift()) await prova(p, numero);
  }),
);
const file = path.join(dove, 'esiti.json');
const vecchi = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).filter((v) => !esiti.some((e) => e.id === v.id)) : [];
writeFileSync(file, JSON.stringify([...vecchi, ...esiti].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true })), null, 1));
console.log(`${esiti.filter((e) => e.ok).length} of ${esiti.length} as expected`);
process.exit(esiti.every((e) => e.ok) ? 0 : 1);
