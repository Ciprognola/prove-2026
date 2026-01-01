// F. The lasting link of a painting.
import { SALE, finche, visibile } from './comune.mjs';

const VERO = { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' };
const davanti = {
  quadri: (page, nome) => finche(async () => (await SALE.quadri.quale(page)).includes(nome), 20_000),
  vendita: (page, nome) => finche(() => page.locator('[data-item][data-current] .muro__nome').textContent().then((t) => t.trim() === nome), 20_000),
};

export default [
  {
    id: 'F1',
    prova: async ({ copia, regia, verifica }) => {
      for (const [slug, nome, stanza] of [['la-quiete', 'La quiete', 'quadri'], ['strada-di-campagna', 'Strada di Campagna', 'vendita']]) {
        const v = await regia.attore();
        await regia.scena(v);
        const { page } = v;
        // Every painting that is ever the one in front, from the first moment.
        await page.addInitScript(() => {
          window.__visti = [];
          const guarda = () => {
            const e = document.querySelector('[data-item][data-current]');
            if (e && e.getClientRects().length && Number(getComputedStyle(e).opacity) > 0.05 && getComputedStyle(e).visibility === 'visible') window.__visti.push(e.dataset.slug);
            const t = document.querySelector('[data-corridoio-targhetta]');
            if (t && Number(getComputedStyle(t).opacity) > 0.05 && getComputedStyle(t.parentElement).opacity > 0.05) window.__visti.push(t.textContent.trim());
            requestAnimationFrame(guarda);
          };
          requestAnimationFrame(guarda);
        });
        // A phone's connection: the page's scripts take a second.
        copia.regole.push({ via: /\.js$/, ritardo: 700 });
        regia.dice(`Opens the link of "${nome}"`);
        await page.goto(`${copia.origine}/quadri/${slug}/`, { waitUntil: 'commit' });
        verifica(`"${nome}" is in front`, await davanti[stanza](page, nome));
        verifica(`in the right room (${new URL(page.url()).pathname})`, new URL(page.url()).pathname === SALE[stanza].via);
        await regia.pausa(2200);
        const visti = [...new Set(await page.evaluate(() => window.__visti))].filter(Boolean);
        verifica(`no other painting shows before it (${visti.join(', ')})`, visti.length === 1);
      }
    },
  },
  {
    id: 'F2',
    sito: 'stati',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      for (const [slug, nome, stanza, testo] of [['everest', 'Everest', 'vendita', '"Everest" moved from the corridor to "In vendita"'], ['the-piccolo', 'The Piccolo', 'quadri', '"The Piccolo" moved from "In vendita" to the corridor']]) {
        regia.dice(`${testo}: its old link`);
        await page.goto(`${copia.origine}/quadri/${slug}/`, { waitUntil: 'commit' });
        verifica(`${nome} is in front`, await davanti[stanza](page, nome));
        verifica('in its new room', new URL(page.url()).pathname === SALE[stanza].via);
        await regia.pausa(1800);
      }
    },
  },
  {
    id: 'F3',
    sito: 'stati',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      regia.dice('Sold 5 days ago');
      await page.goto(`${copia.origine}/quadri/lago-di-braies/`, { waitUntil: 'commit' });
      verifica('sold 5 days ago: the painting', await davanti.vendita(page, 'Lago di Braies'));
      verifica('with "Venduto"', /Venduto/.test(await page.locator('[data-current] [data-prezzo-testo]').textContent()));
      await regia.pausa(1800);
      regia.dice('Sold 40 days ago');
      await page.goto(`${copia.origine}/quadri/maiko/`, { waitUntil: 'commit' });
      verifica('sold 40 days ago: "In vendita" opens', await visibile(page.locator(SALE.vendita.vedi), 20_000));
      verifica('no error', new URL(page.url()).pathname === SALE.vendita.via);
      await regia.pausa(1800);
    },
  },
  {
    id: 'F4',
    sito: 'stati',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      regia.previsti = /404/;
      for (const [slug, testo] of [['hana', 'A hidden painting'], ['non-esiste', 'A painting that never was']]) {
        regia.dice(`${testo}: its link`);
        const r = await v.page.goto(`${copia.origine}/quadri/${slug}/`);
        verifica(`${testo}: not found`, r.status() === 404 && (await visibile(v.page.getByText('Questa porta non conduce da nessuna parte'))));
        await regia.pausa(1500);
      }
    },
  },
  {
    id: 'F5',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const viste = [];
      for (const [slug, nome] of [['la-quiete', 'La quiete'], ['strada-di-campagna', 'Strada di Campagna']]) {
        const html = await (await fetch(`${copia.origine}/quadri/${slug}/`, { headers: { 'user-agent': 'WhatsApp/2.23' } })).text();
        const meta = Object.fromEntries([...html.matchAll(/<meta property="(og:[^"]+)" content="([^"]*)"/g)].map((m) => [m[1], m[2]]));
        const via = new URL(meta['og:image']);
        const foto = await fetch(copia.origine + via.pathname + via.search);
        const dati = Buffer.from(await foto.arrayBuffer());
        verifica(`${nome}: its name (${meta['og:title']})`, meta['og:title'].includes(nome));
        verifica(`${nome}: its own words (${meta['og:description']})`, /cm/.test(meta['og:description']));
        verifica(`${nome}: its picture, ${Math.round(dati.length / 1024)} KB, under WhatsApp's 600`, foto.ok && foto.headers.get('content-type') === 'image/jpeg' && dati.length < 600_000);
        viste.push({ ...meta, foto: `data:image/jpeg;base64,${dati.toString('base64')}` });
      }
      regia.dice('What WhatsApp and Facebook read from the two links');
      await v.page.setContent(`<body style="margin:0;padding:24px 14px;background:#e6ddd4;font-family:sans-serif">${viste.map((m) => `<div style="background:#fff;border-radius:12px;overflow:hidden;margin:0 0 24px"><img src="${m.foto}" style="width:100%;display:block"><div style="padding:12px"><b>${m['og:title']}</b><p style="margin:6px 0;color:#555">${m['og:description']}</p><small style="color:#888">marinaesempio.com</small></div></div>`).join('')}</body>`);
      await regia.pausa(3000);
    },
  },
  {
    id: 'F6',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore({ contesto: VERO });
      const { page } = v;
      // The counts leave out automatic browsers: here it plays a person's.
      await v.context.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
      const conta = async (tipo, chiave) => Number((await copia.q('select coalesce(sum(n), 0) n from conteggi where tipo = $1 and chiave = $2', [tipo, chiave]))[0].n);
      regia.dice('Opens a painting from admin\'s ad');
      await page.goto(`${copia.origine}/quadri/strada-di-campagna/?da=instagram-natale`, { waitUntil: 'commit' });
      verifica('the painting is in front', await davanti.vendita(page, 'Strada di Campagna'));
      verifica('one visit for the campaign', await finche(async () => (await conta('campagna', 'instagram-natale')) === 1));
      await regia.pausa(2200);
      verifica('the painting counts as looked at', await finche(async () => (await conta('quadro', 'strada-di-campagna')) === 1));
      regia.dice('Walks on and writes from "Contatti"');
      await page.goto(`${copia.origine}/contatti/`);
      const modulo = page.locator('main form').first();
      await modulo.locator('[name="name"]').fill('Anna Rossi');
      await modulo.locator('[name="email"]').fill('anna@prova.test');
      await modulo.locator('[name="message"]').fill('Buongiorno, vorrei sapere di più su Strada di campagna.');
      await regia.pausa(3500);
      await modulo.locator('button[type="submit"]').click();
      await regia.pausa(2500);
      verifica('still one visit', (await conta('campagna', 'instagram-natale')) === 1);
      verifica('the request counts for the campaign', await finche(async () => (await conta('richiesta-provenienza', 'da/instagram-natale')) === 1));
    },
  },
];
