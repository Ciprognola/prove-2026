// Films a journey for the PO's review (0.9.6): one mp4 with the screens of everyone in it, one after
// the other, and a line above that says what is happening.
//
// Filmed in slow motion and played back at normal speed: the page's clock, its animation frames and
// its CSS run `lento` times slower, so that the rooms come out smooth also without a graphics card.
// How smooth the site itself is, is measured elsewhere, never on these films.
import { execFile } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { PASSWORD, SUPABASE } from './copia.mjs';

const esegui = promisify(execFile);
const FPS = 25;
const TESTATA = 92;

export const SCHERMI = {
  telefono: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  piccolo: { viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  coricato: { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  tavoletta: { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 },
  computer: { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 },
  grande: { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 },
  largo: { viewport: { width: 2560, height: 1080 }, deviceScaleFactor: 1 },
};

/** In the page: everything that tells the time goes `k` times slower, and a ring shows where one presses. */
function nellaPagina(k) {
  if (k !== 1 && !window.__lento) {
    window.__lento = k;
    const VeroDate = Date;
    const ora = VeroDate.now.bind(VeroDate);
    const inizio = ora();
    const lenta = () => Math.floor(inizio + (ora() - inizio) / k);
    class LentoDate extends VeroDate {
      constructor(...a) {
        if (a.length === 0) super(lenta());
        else super(...a);
      }
      static now() {
        return lenta();
      }
    }
    window.Date = LentoDate;
    const perf = performance.now.bind(performance);
    performance.now = () => perf() / k;
    const raf = window.requestAnimationFrame.bind(window);
    // The frame's own time may already be slowed by the browser (`setPlaybackRate`): one clock for all.
    window.requestAnimationFrame = (f) => raf(() => f(performance.now()));
    for (const nome of ['setTimeout', 'setInterval']) {
      const vero = window[nome].bind(window);
      window[nome] = (f, ms = 0, ...a) => vero(f, ms * k, ...a);
    }
  }
  const anello = (x, y) => {
    const d = document.createElement('div');
    d.setAttribute('aria-hidden', 'true');
    d.style.cssText = `position:fixed;left:${x - 22}px;top:${y - 22}px;width:44px;height:44px;border-radius:50%;background:rgba(214,64,69,.35);border:2px solid rgba(214,64,69,.9);box-sizing:border-box;pointer-events:none;z-index:2147483647`;
    // Above an open dialog too.
    (document.querySelector('dialog[open]:last-of-type') ?? document.body)?.append(d);
    d.animate([{ transform: 'scale(.5)', opacity: 1 }, { transform: 'scale(1)', opacity: 1, offset: 0.6 }, { transform: 'scale(1.25)', opacity: 0 }], { duration: 700, fill: 'forwards' }).onfinish = () => d.remove();
  };
  window.addEventListener('pointerdown', (e) => anello(e.clientX, e.clientY), { capture: true, passive: true });
}

let connessioni = 0;

export async function creaRegia({ browser, copia, id, cartella, lento = 1, video = true, schermo: diBase = 'telefono' }) {
  const fotogrammi = path.join(cartella, id);
  rmSync(fotogrammi, { recursive: true, force: true });
  mkdirSync(fotogrammi, { recursive: true });
  /** { file, t, attore } and { testo, t }: `t` in the film's seconds. */
  const riprese = [];
  const battute = [];
  const attori = [];
  const errori = [];
  let inScena = null;
  const orologio = () => performance.now() / 1000 / lento;

  const regia = {
    copia,
    errori,
    lento,
    schermo: diBase,
    /** Someone with a device of their own. `apre`: signed in already with that email. */
    async attore({ nome = 'Visitor', schermo = diBase, contesto = {}, js = true, ip } = {}) {
      connessioni += 1;
      const misure = SCHERMI[schermo];
      const context = await browser.newContext({ locale: 'it-IT', timezoneId: 'Europe/Rome', ...misure, javaScriptEnabled: js, extraHTTPHeaders: { 'x-prova-ip': ip ?? `198.51.${100 + (process.pid % 100)}.${connessioni % 250}` }, ...contesto });
      await context.route(`${SUPABASE}/**`, async (rotta) => {
        const r = rotta.request();
        const cors = { 'access-control-allow-origin': copia.origine, 'access-control-allow-headers': '*, authorization, apikey, content-type, x-client-info, x-supabase-api-version', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
        if (r.method() === 'OPTIONS') return rotta.fulfill({ status: 204, headers: cors });
        const risposta = await copia.supabase(new Request(r.url(), { method: r.method(), headers: r.headers(), body: r.postDataBuffer() ?? undefined }));
        return rotta.fulfill({ status: risposta.status, headers: { ...Object.fromEntries(risposta.headers), ...cors }, body: Buffer.from(await risposta.arrayBuffer()) });
      });
      await context.addInitScript(nellaPagina, lento);
      const attore = {
        nome, schermo, misure, context, page: null,
        /** A finger on the screen, or a click where there is a mouse. */
        tocca: (x, y) => (misure.hasTouch ? attore.page.touchscreen.tap(x, y) : attore.page.mouse.click(x, y)),
      };
      const segui = async (page) => {
        attore.page = page;
        page.setDefaultTimeout(15_000 * Math.max(1, lento / 2));
        // A skipped view transition rejects a promise nobody waits for: it is what the pages ask for.
        page.on('pageerror', (e) => /Transition was (skipped|aborted)/.test(e.message) || errori.push(`${nome}: ${e.message}`));
        page.on('console', (m) => {
          if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errori.push(`${nome}: ${m.text()}`);
        });
        page.on('response', (r) => {
          if (r.status() >= 500 || (r.status() === 404 && !r.url().includes('/api/'))) errori.push(`${nome}: ${r.status()} ${new URL(r.url()).pathname}`);
        });
        if (lento !== 1) {
          const cdp = await context.newCDPSession(page);
          await cdp.send('Animation.enable');
          const rallenta = () => cdp.send('Animation.setPlaybackRate', { playbackRate: 1 / lento }).catch(() => {});
          await rallenta();
          page.on('framenavigated', rallenta);
        }
        if (inScena === attore) await regia.scena(attore);
      };
      context.on('page', (p) => p.opener().then((o) => (o ? segui(p) : null)));
      await segui(await context.newPage());
      attori.push(attore);
      if (!inScena) await regia.scena(attore);
      return attore;
    },
    /** From now on the film shows this one's screen. */
    async scena(attore) {
      if (inScena?.cdp) {
        await inScena.cdp.send('Page.stopScreencast').catch(() => {});
        inScena.cdp = null;
      }
      inScena = attore;
      if (!video) return;
      const cdp = await attore.context.newCDPSession(attore.page);
      attore.cdp = cdp;
      cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
        cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
        if (attore.cdp !== cdp) return;
        const file = path.join(fotogrammi, `${String(riprese.length).padStart(5, '0')}.jpg`);
        writeFileSync(file, Buffer.from(data, 'base64'));
        riprese.push({ file, t: orologio(), attore });
      });
      const { width, height } = attore.misure.viewport;
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 82, maxWidth: width * 2, maxHeight: height * 2, everyNthFrame: 1 });
    },
    /** What the line above says from now on. */
    dice(testo) {
      battute.push({ testo, t: orologio() });
    },
    /** A pause of the film's time. */
    pausa: (ms) => new Promise((r) => setTimeout(r, ms * lento)),
    async chiudi() {
      const fine = orologio();
      if (inScena?.cdp) await inScena.cdp.send('Page.stopScreencast').catch(() => {});
      for (const a of attori) await a.context.close();
      return fine;
    },
    /** @returns {Promise<string | null>} the film */
    async monta(fine, titolo) {
      if (!video || riprese.length === 0) return null;
      const soloTelefoni = riprese.every((r) => r.attore.misure.viewport.height > r.attore.misure.viewport.width);
      const [W, H] = soloTelefoni ? [540, 1168] : [1280, 720];
      const nomi = new Set(riprese.map((r) => r.attore));
      const inizio = Math.max(battute[0]?.t ?? 0, riprese[0].t);
      // A frame lasts until the next; before the first line nothing is shown but the last one taken.
      const da = Math.max(0, riprese.findLastIndex((r) => r.t <= inizio));
      const elenco = ['ffconcat version 1.0'];
      riprese.slice(da).forEach((r, i, tutte) => {
        const durata = Math.max(0.001, (tutte[i + 1]?.t ?? fine) - Math.max(r.t, inizio));
        elenco.push(`file '${r.file}'`, `duration ${durata.toFixed(4)}`);
      });
      elenco.push(`file '${riprese.at(-1).file}'`);
      writeFileSync(path.join(fotogrammi, 'elenco.txt'), elenco.join('\n'));

      // The lines above, drawn by ffmpeg from files, so no character needs care.
      const corpo = soloTelefoni ? 19 : 24;
      const aCapo = (testo, quante) => testo.split(' ').reduce((righe, p) => (`${righe.at(-1)} ${p}`.length > quante ? [...righe, p] : [...righe.slice(0, -1), `${righe.at(-1)} ${p}`.trim()]), ['']).join('\n');
      const scritte = [];
      const scrivi = (testo, file, opzioni) => {
        writeFileSync(path.join(fotogrammi, file), testo);
        scritte.push(`drawtext=textfile='${path.join(fotogrammi, file)}':expansion=none:line_spacing=3:${opzioni}`);
      };
      scrivi(`${id}  ${titolo}`.slice(0, soloTelefoni ? 58 : 110), 'titolo.txt', `fontfile=/usr/share/fonts/opentype/inter/Inter-SemiBold.otf:fontsize=${soloTelefoni ? 15 : 17}:fontcolor=0xE8C9A0:x=16:y=10`);
      const quando = (t1, t2) => `enable='between(t,${Math.max(0, t1 - inizio).toFixed(3)},${(t2 - inizio - 0.001).toFixed(3)})'`;
      battute.forEach((b, i) => scrivi(aCapo(b.testo, soloTelefoni ? 52 : 100), `riga-${i}.txt`, `fontfile=/usr/share/fonts/opentype/inter/Inter-Medium.otf:fontsize=${corpo}:fontcolor=white:x=16:y=34:${quando(b.t, battute[i + 1]?.t ?? fine + 5)}`));
      const film = path.join(cartella, `${id}.mp4`);
      const filtro = [
        `fps=${FPS}`,
        `scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=bicubic:eval=frame`,
        `pad=${W}:${H + TESTATA}:(ow-iw)/2:${TESTATA}+(${H}-ih)/2:color=0x2B2522:eval=frame`,
        ...scritte,
        'format=yuv420p',
      ].join(',');
      await esegui('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(fotogrammi, 'elenco.txt'), '-vf', filtro, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-movflags', '+faststart', '-an', film], { maxBuffer: 1 << 26 });
      return { film, secondi: fine - inizio, fotogrammi: riprese.length, persone: nomi.size };
    },
  };

  /** Signs in through the page, as a person does, without filming it. */
  regia.entra = async (attore, email, password = PASSWORD) => {
    await attore.page.goto(`${copia.origine}/accedi/`);
    const modulo = attore.page.locator('[data-vista="accedi"]:visible').first();
    await modulo.locator('input[type="email"]').fill(email);
    await modulo.locator('input[type="password"]').fill(password);
    await modulo.locator('button[type="submit"]').click();
    await modulo.waitFor({ state: 'hidden' });
  };
  return regia;
}
