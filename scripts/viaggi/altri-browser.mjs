#!/usr/bin/env node
// J3: the main journeys in Firefox and in WebKit, the engine of Safari (0.9.6), driven with WebDriver.
//   npm run build && node scripts/viaggi/altri-browser.mjs firefox|webkit [--schermo telefono|computer] [--dove /tmp/viaggi]
// Firefox and geckodriver: FIREFOX and GECKODRIVER, or on the PATH. WebKit: Debian's `webkit2gtk-driver`, inside `xvfb-run`.
// Writes <dove>/J3-<browser>[-computer].mp4, made of screenshots: it shows what one sees, not how smooth it is.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PASSWORD, avviaCopia, preparaPostgres } from './copia.mjs';

const argomenti = process.argv.slice(2);
const opzione = (nome, valore) => {
  const i = argomenti.indexOf(nome);
  return i < 0 ? valore : argomenti.splice(i, 2)[1];
};
const schermo = opzione('--schermo', 'telefono');
const dove = opzione('--dove', '/tmp/viaggi');
const numero = Number(opzione('--posto', 8));
const quale = argomenti[0] ?? 'firefox';
const id = `J3-${quale}${schermo === 'computer' ? '-computer' : ''}`;
const [largo, alto] = schermo === 'computer' ? [1366, 768] : [390, 844];
const PORTA = 4460 + numero;
const BROWSER = {
  firefox: {
    guida: [process.env.GECKODRIVER ?? 'geckodriver', ['--port', String(PORTA)]],
    capacita: { browserName: 'firefox', 'moz:firefoxOptions': { args: ['-headless', `--width=${largo}`, `--height=${alto}`], prefs: { 'intl.accept_languages': 'it-IT' }, ...(process.env.FIREFOX ? { binary: process.env.FIREFOX } : {}) } },
  },
  webkit: {
    guida: ['WebKitWebDriver', [`--port=${PORTA}`]],
    capacita: { 'webkitgtk:browserOptions': { binary: process.env.MINIBROWSER ?? '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser', args: ['--automation'] } },
  },
}[quale];
const ELEMENTO = 'element-6066-11e4-a52e-4f735466cecf';
const attesa = (ms) => new Promise((r) => setTimeout(r, ms));

await preparaPostgres();
const copia = await avviaCopia({ numero, daSola: true });
const guida = spawn(...BROWSER.guida, { stdio: 'ignore' });
const wd = async (metodo, via, corpo) => {
  const r = await fetch(`http://127.0.0.1:${PORTA}${via}`, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: metodo === 'POST' ? JSON.stringify(corpo ?? {}) : undefined });
  const { value } = await r.json();
  if (value?.error) throw new Error(`${value.error}: ${String(value.message).slice(0, 200)}`);
  return value;
};
for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORTA}/status`).then((r) => r.ok, () => false)); i += 1) await attesa(100);
const { sessionId, capabilities } = await wd('POST', '/session', { capabilities: { alwaysMatch: BROWSER.capacita } });
const s = `/session/${sessionId}`;

const fotogrammi = path.join(dove, id);
rmSync(fotogrammi, { recursive: true, force: true });
mkdirSync(fotogrammi, { recursive: true });
const scatti = [];
let battuta = '';
const foto = async () => {
  const file = path.join(fotogrammi, `${String(scatti.length).padStart(4, '0')}.png`);
  writeFileSync(file, Buffer.from(await wd('GET', `${s}/screenshot`), 'base64'));
  scatti.push({ file, t: Date.now(), battuta });
};
/** Lets `ms` go by, with pictures of what happens. */
const guarda = async (ms) => {
  for (const fine = Date.now() + ms; Date.now() < fine; ) {
    await foto();
    await attesa(60);
  }
};
const js = (codice, ...args) => wd('POST', `${s}/execute/sync`, { script: codice, args });
const finche = async (prova, ms = 15_000) => {
  for (const fine = Date.now() + ms; Date.now() < fine; await foto()) {
    const v = await prova().catch(() => false);
    if (v) return v;
  }
  return false;
};
/** The first one that shows and can be pressed. */
const VEDE = `const [scelta, testo] = arguments; return [...document.querySelectorAll(scelta)].find((e) => {
  if (testo && !e.textContent.includes(testo)) return false;
  const r = e.getBoundingClientRect(), c = getComputedStyle(e);
  return r.width > 0 && r.height > 0 && c.visibility === 'visible' && !e.closest('[inert]') && e.getAttribute('aria-disabled') !== 'true';
}) ?? null;`;
const vede = (scelta, testo = null) => js(VEDE, scelta, testo);
const premi = async (scelta, testo = null, ms = 15_000) => {
  const e = await finche(() => vede(scelta, testo), ms);
  if (!e) throw new Error(`not there: ${scelta} ${testo ?? ''}`);
  await wd('POST', `${s}/element/${e[ELEMENTO]}/click`);
};
const scrivi = async (scelta, testo) => {
  const e = await finche(() => vede(scelta));
  if (!e) throw new Error(`not there: ${scelta}`);
  await wd('POST', `${s}/element/${e[ELEMENTO]}/value`, { text: testo });
};
const vai = (via) => wd('POST', `${s}/url`, { url: copia.origine + via });
const via = () => js('return location.pathname');
const testoDi = (scelta) => js('return document.querySelector(arguments[0])?.textContent.trim() ?? null', scelta);
const controlli = [];
const verifica = (cosa, vero) => {
  controlli.push(Boolean(vero));
  if (!vero) console.log(`    not so: ${cosa}`);
};
const dice = (t) => { battuta = t; };

async function sala({ nome, percorso, porta, avanti, quale: dice2, vedi }) {
  dice(`From the hall into ${nome}`);
  await vai('/ingresso/');
  await guarda(1200);
  await premi(`main a[href^="${porta}"]`);
  verifica(`${nome}: arrives`, await finche(async () => (await via()).startsWith(porta), 30_000));
  verifica(`${nome}: the room opens`, await finche(() => vede(vedi), 25_000));
  await guarda(700);
  dice(`${nome}: two paintings on`);
  for (let i = 0; i < 2; i += 1) {
    await finche(() => vede(vedi));
    const prima = await testoDi(dice2);
    await premi(avanti);
    verifica(`${nome}: another painting`, await finche(async () => (await testoDi(dice2)) !== prima));
    await guarda(500);
  }
  dice(`${nome}: "Vedi", ♡, close`);
  await finche(() => vede(vedi));
  await guarda(900);
  await premi(vedi);
  verifica(`${nome}: up close`, await finche(() => vede('[data-zoom-titolo]')));
  await guarda(700);
  await premi('[data-zoom-piace]');
  verifica(`${nome}: ♡ lights up`, await finche(() => js("return document.querySelector('[data-zoom-piace]').getAttribute('aria-pressed') === 'true'"), 5000));
  await guarda(500);
  await js('history.back()');
  verifica(`${nome}: the back button closes it`, (await finche(() => vede(vedi))) && (await via()).startsWith(porta));
  dice(`${nome}: "Salta a…"`);
  await guarda(700);
  await premi('button', 'Salta a');
  await guarda(700);
  await premi('dialog[open] [data-salta-voce]');
  verifica(`${nome}: jumps`, await finche(async () => !(await vede('dialog[open]')) && (await vede(vedi))));
  await guarda(700);
}

let rotto = null;
try {
  await wd('POST', `${s}/window/rect`, { width: largo, height: alto }).catch(() => {});
  // The window's own edges, where there are any.
  const [w, h] = await js('return [innerWidth, innerHeight]');
  if (w !== largo || h !== alto) await wd('POST', `${s}/window/rect`, { width: largo * 2 - w, height: alto * 2 - h }).catch(() => {});
  console.log(`${id}: ${capabilities.browserName} ${capabilities.browserVersion}, ${(await js('return [innerWidth, innerHeight]')).join(' x ')}`);
  await sala({ nome: '"I miei quadri"', porta: '/i-miei-quadri', avanti: '[data-corridoio-next]', quale: '[data-corridoio-targhetta]', vedi: '[data-corridoio-vedi]' });
  await sala({ nome: '"In vendita"', porta: '/in-vendita', avanti: '[data-succ]', quale: '[data-stato]', vedi: '[data-current] [data-vedi]' });

  dice('Into "Dimmi il tuo quadro"');
  await vai('/ingresso/');
  await guarda(900);
  await premi('main a[href^="/dimmi-il-tuo-quadro"]');
  verifica('"Dimmi": arrives', await finche(async () => (await via()).startsWith('/dimmi-il-tuo-quadro'), 30_000));
  await guarda(3000);
  await premi('main button:not([data-diario]), main [data-inizia]');
  await guarda(1500);
  verifica('"Dimmi": the first question', await finche(() => js("return /1 di 9|Domanda 1/.test(document.querySelector('main').innerText)"), 8000));

  dice('The diary');
  await vai('/diario/');
  await guarda(1200);
  await premi('button', 'Apri il diario');
  await guarda(1200);
  await premi('[data-avanti]');
  verifica('the diary turns its pages', await finche(() => js("return /Pagin(a 2 di|e 2 e 3)/.test(document.body.innerText)"), 8000));
  await guarda(900);

  dice('Writes a message');
  await vai('/contatti/');
  await scrivi('main form [name="name"]', 'Anna Rossi');
  await scrivi('main form [name="email"]', 'anna@prova.test');
  await scrivi('main form [name="message"]', 'Buongiorno Marina!');
  await guarda(3200);
  await premi('main form [type="submit"]');
  verifica('the message arrives', await finche(async () => (await copia.q('select message from contact_messages')).length === 1));
  await guarda(1000);

  dice('Signs in');
  await copia.account({ email: 'anna@prova.test', nome: 'Anna Rossi' });
  await vai('/accedi/');
  await scrivi('[data-vista="accedi"] [name="email"]', 'anna@prova.test');
  await scrivi('[data-vista="accedi"] [name="password"]', PASSWORD);
  await premi('[data-vista="accedi"] [type="submit"]');
  verifica('her account opens', await finche(() => vede('[data-vista="dentro"]')));
  await guarda(900);
  verifica('with the ♡ of both rooms', await finche(async () => ((await copia.q('select piace from preferenze'))[0]?.piace ?? []).length === 2, 8000));
  // The hall skips the browser's own change of page on purpose; Firefox writes that down as an error.
  const errori = ((await js("return sessionStorage.getItem('errori-della-copia')")) ?? '').split('\n').filter((e) => e && !e.includes('Skipped ViewTransition')).join('\n');
  verifica(`no errors on the pages: ${errori}`, !errori);
} catch (errore) {
  rotto = errore;
  await foto().catch(() => {});
}
await wd('DELETE', s).catch(() => {});
guida.kill();
await copia.chiudi();

const lista = scatti.map((f, i) => `file '${f.file}'\nduration ${(Math.min(1500, (scatti[i + 1]?.t ?? f.t + 1000) - f.t) / 1000).toFixed(3)}`).join('\n');
writeFileSync(path.join(fotogrammi, 'lista.txt'), lista);
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(fotogrammi, 'lista.txt'), '-vf', `scale=${schermo === 'computer' ? '1366:-2' : '-2:844'},fps=25`, '-c:v', 'libx264', '-crf', '27', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(dove, `${id}.mp4`)]);
if (rotto) console.log(`    ${rotto.stack}\n    while: ${battuta}`);
const ok = !rotto && controlli.every(Boolean);
console.log(`${ok ? '✓' : '✗'} ${id} (${controlli.length} checks)`);
process.exit(ok ? 0 : 1);
