// I. Using the account.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { EMAIL_MARINA, EMAIL_PAPA, PASSWORD } from '../copia.mjs';
import { SALE, apri, finche, inSala, linkDi, menu, mostraEmail, visibile, vista } from './comune.mjs';
import { apriVedi } from './e-da-vicino.mjs';

const ANNA = 'anna@prova.test';
const BRUNO = 'bruno@prova.test';
/** Signs in on /accedi/, filmed. */
async function accedi(v, copia, email, password = PASSWORD) {
  await apri(v, copia, '/accedi/');
  const m = vista(v.page, 'accedi');
  await visibile(m, 15_000);
  await m.locator('[name="email"]').fill(email);
  await m.locator('[name="password"]').fill(password);
  await m.locator('[type="submit"]').click();
}
const dentro = (page) => visibile(vista(page, 'dentro'), 15_000);
const esci = async (v, copia) => {
  await apri(v, copia, '/accedi/');
  await dentro(v.page);
  await vista(v.page, 'dentro').locator('[data-azione-pulsante="esci"]').click();
  return visibile(v.page.getByText('Ora sei fuori dal tuo account').first(), 15_000);
};
const errore = (page, testo) => visibile(page.getByText(testo).first(), 10_000);
const memoria = (page) => page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
/** What this browser shows of ♡ and of the cart. */
const cose = (page) => page.evaluate(() => {
  const p = JSON.parse(localStorage.getItem('casa-di-marina.quadri') ?? '{}');
  return { piace: p.piace ?? [], carrello: p.carrello ?? [] };
});
/** ♡ and cart from "Vedi". */
async function scegli(v, copia, slug, { piace = true, carrello = true } = {}) {
  const { page } = v;
  await inSala(v, copia, SALE.vendita, `?quadro=${slug}`);
  await apriVedi(page, SALE.vendita);
  if (piace) await page.locator('[data-zoom-piace]').click();
  if (carrello) await page.locator('[data-zoom-carrello]').click();
}
const nelConto = async (copia, email) => (await copia.q('select coalesce((select to_jsonb(p) from preferenze p join auth.users u on u.id = p.id where u.email = $1), \'{}\') as r', [email]))[0].r;

export default [
  {
    id: 'I1',
    prova: async ({ copia, regia, verifica }) => {
      await copia.account({ email: ANNA, nome: 'Anna Rossi' });
      await copia.account({ email: EMAIL_MARINA, nome: 'Marina Esempio', ruolo: 'artista' });
      await copia.account({ email: EMAIL_PAPA, nome: 'Luca', ruolo: 'gestore' });
      for (const [nome, email, voce] of [['Anna, a customer', ANNA, null], ['Marina', EMAIL_MARINA, 'Area artista'], ['Papà', EMAIL_PAPA, 'Gestisci sito']]) {
        const v = await regia.attore({ nome });
        await regia.scena(v);
        const { page } = v;
        regia.dice(`${nome} signs in`);
        await accedi(v, copia, email);
        if (voce === null) {
          verifica(`${nome}: her account opens`, await dentro(page));
          for (const t of ['richieste', 'piace', 'sconti', 'email', 'dati']) verifica(`${nome}: the tile "${t}"`, await visibile(vista(page, 'dentro').locator(`[data-vai="${t}"]`)));
        } else await finche(() => page.evaluate(() => /area-artista/.test(location.pathname) || document.querySelector('[data-vista="dentro"]:not([hidden])')), 15_000);
        await regia.pausa(1200);
        await apri(v, copia, '/contatti/');
        await finche(() => page.evaluate(() => document.documentElement.dataset !== undefined), 500);
        await regia.pausa(600);
        await menu(page);
        const area = page.locator('header [data-nav-area]:visible');
        if (voce) {
          verifica(`${nome}: "${voce}" in the menu`, await visibile(area.getByText(voce).first(), 8000).then(async (si) => si || (await area.allInnerTexts()).join(' ').includes(voce)));
          await regia.pausa(900);
          await area.first().click();
          verifica(`${nome}: it opens`, await finche(() => /area-artista/.test(page.url())));
          await regia.pausa(1600);
        } else verifica(`${nome}: no "Area artista" in the menu`, (await area.count()) === 0);
      }
    },
  },
  {
    id: 'I2',
    prova: async ({ copia, regia, verifica }) => {
      await copia.account({ email: ANNA, nome: 'Anna Rossi' });
      const v = await regia.attore();
      const { page } = v;
      regia.dice('A wrong password');
      await accedi(v, copia, ANNA, 'non-e-questa');
      verifica('"Email o password non corrette."', await errore(page, 'Email o password non corrette.'));
      verifica('the email is not lost', (await vista(page, 'accedi').locator('[name="email"]').inputValue()) === ANNA);
      await regia.pausa(1300);
      regia.dice('An email without an account: the same words');
      await accedi(v, copia, 'nessuno@prova.test', 'non-e-questa');
      verifica('the same words', await errore(page, 'Email o password non corrette.'));
      await regia.pausa(1300);
      regia.dice('Too many tries: Supabase asks for a pause');
      const { risponde } = await blocca(v);
      await accedi(v, copia, ANNA, 'ancora-no-1');
      verifica('"Troppi tentativi. Riprova tra qualche minuto."', await errore(page, 'Troppi tentativi. Riprova tra qualche minuto.'));
      await regia.pausa(1300);
      await risponde();
      regia.dice('Some minutes later, with the right password');
      await accedi(v, copia, ANNA);
      verifica('she is in', await dentro(page));
      await regia.pausa(900);
    },
  },
  {
    id: 'I3',
    prova: async ({ copia, regia, verifica }) => {
      await copia.account({ email: ANNA, nome: 'Anna Rossi' });
      const v = await regia.attore();
      const { page } = v;
      const frasi = [];
      for (const [email, testo] of [['nessuno@prova.test', 'An email nobody has'], [ANNA, 'Her own email']]) {
        regia.dice(`"Password dimenticata?": ${testo.toLowerCase()}`);
        await apri(v, copia, '/accedi/');
        await vista(page, 'accedi').locator('[data-vai="reset"]').click();
        await vista(page, 'reset').locator('[name="email"]').fill(email);
        await regia.pausa(500);
        await vista(page, 'reset').locator('[type="submit"]').click();
        const frase = page.getByText('Se conosco questa email').first();
        verifica(`${testo}: an answer`, await visibile(frase, 10_000));
        frasi.push((await frase.textContent()).trim());
        await regia.pausa(1300);
      }
      verifica('the same words for both', frasi[0] === frasi[1]);
      const email = await copia.ultima(ANNA);
      verifica('the unknown one gets no email', !copia.posta.some((m) => m.a === 'nessuno@prova.test'));
      regia.dice(`The email: "${email.oggetto}"`);
      await mostraEmail(v, email);
      await regia.pausa(2000);
      regia.dice('Its button: a new password');
      await page.goto(linkDi(copia, email));
      await page.locator('[data-vista]:visible input[name="password"]').first().fill('un-acquerello-nuovo');
      await regia.pausa(600);
      await page.locator('[data-vista]:visible [type="submit"]').first().click();
      verifica('she is in', await dentro(page));
      await regia.pausa(1000);
      await esci(v, copia);
      await accedi(v, copia, ANNA);
      verifica('the old password no longer works', await errore(page, 'Email o password non corrette.'));
      await accedi(v, copia, ANNA, 'un-acquerello-nuovo');
      verifica('the new one does', await dentro(page));
      await regia.pausa(900);
    },
  },
  {
    id: 'I4',
    prova: async ({ copia, regia, verifica }) => {
      await copia.account({ email: ANNA, nome: 'Anna Rossi' });
      const v = await regia.attore();
      const { page } = v;
      const tessere = { richieste: 'Le tue richieste', piace: 'I tuoi preferiti', sconti: 'I tuoi sconti', email: null, dati: 'I tuoi dati' };
      const giro = async (atteso) => {
        await apri(v, copia, '/accedi/');
        await dentro(page);
        for (const nome of Object.keys(tessere)) {
          await vista(page, 'dentro').locator(`[data-vai="${nome}"]`).click();
          verifica(`${nome}: opens`, await visibile(vista(page, nome)));
          await finche(async () => atteso[nome].test(await vista(page, nome).innerText()), 8000);
          const testo = await vista(page, nome).innerText();
          verifica(`${nome}: ${atteso[nome]}`, atteso[nome].test(testo) && !/undefined|null|\{\w+\}/.test(testo));
          await regia.pausa(1000);
          await page.locator('[data-account-indietro]:visible').first().click();
          await visibile(vista(page, 'dentro'));
        }
      };
      regia.dice('A new account: every tile, still empty');
      await accedi(v, copia, ANNA);
      await dentro(page);
      await giro({ richieste: /Ancora nessuna/, piace: /Ancora nessuno/, sconti: /Sconti sbloccati: 0/, email: /newsletter/i, dati: /anna@prova\.test/ });
      regia.dice('Likes a painting and writes to Marina');
      await scegli(v, copia, 'strada-di-campagna', { carrello: false });
      await finche(async () => ((await nelConto(copia, ANNA)).piace ?? []).length === 1);
      await regia.pausa(700);
      await apri(v, copia, '/contatti/');
      const modulo = page.locator('main form').first();
      if (await modulo.locator('[name="name"]').isVisible()) await modulo.locator('[name="name"]').fill('Anna Rossi');
      if (await modulo.locator('[name="email"]').isVisible()) await modulo.locator('[name="email"]').fill(ANNA);
      await modulo.locator('[name="message"]').fill('Buongiorno Marina, mi piacciono molto i suoi quadri.');
      await regia.pausa(3500);
      await modulo.locator('button[type="submit"]').click();
      await finche(async () => Number((await copia.q('select count(*) n from contact_messages'))[0].n) === 1);
      regia.dice('The same tiles, now with something in them');
      await giro({ richieste: /assistenza/i, piace: /Strada di campagna/i, sconti: /Sconti sbloccati: 0/, email: /newsletter/i, dati: /Anna Rossi/ });
    },
  },
  {
    id: 'I5',
    prova: async ({ copia, regia, verifica }) => {
      await copia.account({ email: ANNA, nome: 'Anna Rossi' });
      const v = await regia.attore();
      const { page } = v;
      regia.dice('Signed in: ♡ and cart');
      await accedi(v, copia, ANNA);
      await dentro(page);
      await scegli(v, copia, 'strada-di-campagna');
      await finche(async () => ((await nelConto(copia, ANNA)).piace ?? []).length === 1);
      await regia.pausa(1000);
      regia.dice('Presses "Esci"');
      verifica('"Ora sei fuori dal tuo account"', await esci(v, copia));
      await regia.pausa(1200);
      const testo = await memoria(page);
      verifica('no name, email or session stays in the browser', !/anna@prova|Anna Rossi|access_token/.test(testo));
      verifica('nor on the page', !/anna@prova|Ciao, Anna/.test(await page.locator('body').innerText()));
      const { piace, carrello } = await cose(page);
      verifica(`♡ and cart stay on the device (${piace} / ${carrello.map((c) => c.slug ?? c)})`, piace.includes('strada-di-campagna') && JSON.stringify(carrello).includes('strada-di-campagna'));
      await inSala(v, copia, SALE.vendita, '?quadro=strada-di-campagna');
      await regia.pausa(1500);
    },
  },
  {
    id: 'I6',
    prova: async ({ copia, regia, verifica }) => {
      await copia.account({ email: ANNA, nome: 'Anna Rossi' });
      await copia.account({ email: BRUNO, nome: 'Bruno Neri' });
      const v = await regia.attore({ nome: 'One device' });
      const { page } = v;
      regia.dice('Anna signs in, likes a painting and puts it in the cart');
      await accedi(v, copia, ANNA);
      await dentro(page);
      await scegli(v, copia, 'strada-di-campagna');
      await finche(async () => ((await nelConto(copia, ANNA)).piace ?? []).length === 1);
      await regia.pausa(900);
      await esci(v, copia);
      regia.dice('Bruno signs in on the same device');
      await accedi(v, copia, BRUNO);
      await dentro(page);
      await finche(async () => (await cose(page)).piace.length === 0, 6000);
      const sue = await cose(page);
      verifica('no ♡ of Anna', sue.piace.length === 0);
      verifica('no cart of Anna', sue.carrello.length === 0);
      await vista(page, 'dentro').locator('[data-vai="piace"]').click();
      verifica('his favourites are empty', await visibile(vista(page, 'piace').getByText('Ancora nessuno')));
      await regia.pausa(1200);
      const suoi = await nelConto(copia, BRUNO);
      verifica('and nothing of hers got into his account', !JSON.stringify(suoi).includes('strada-di-campagna'));
      await scegli(v, copia, 'parigi', { carrello: false });
      await finche(async () => ((await nelConto(copia, BRUNO)).piace ?? []).length === 1);
      await regia.pausa(700);
      await esci(v, copia);
      regia.dice('Anna comes back: hers are still there');
      await accedi(v, copia, ANNA);
      await dentro(page);
      verifica('Anna finds only her own', await finche(async () => JSON.stringify((await cose(page)).piace) === '["strada-di-campagna"]'));
      await regia.pausa(1000);
    },
  },
  {
    id: 'I7',
    prova: async ({ copia, regia, verifica }) => {
      await copia.account({ email: ANNA, nome: 'Anna Rossi' });
      const [uno, due] = [regia.schermo, regia.schermo === 'telefono' ? 'computer' : 'telefono'];
      const nomi = { telefono: 'phone', computer: 'computer' };
      const a = await regia.attore({ nome: 'First device', schermo: uno });
      regia.dice(`Before signing in, on the ${nomi[uno]}: ♡ and cart`);
      await scegli(a, copia, 'strada-di-campagna');
      await regia.pausa(900);
      const b = await regia.attore({ nome: 'Second device', schermo: due });
      await regia.scena(b);
      regia.dice(`On the ${nomi[due]}: another painting`);
      await scegli(b, copia, 'parigi');
      await regia.pausa(900);
      await accedi(b, copia, ANNA);
      await dentro(b.page);
      await finche(async () => ((await nelConto(copia, ANNA)).piace ?? []).length === 1);
      await regia.scena(a);
      regia.dice(`Signs in on the ${nomi[uno]} too`);
      await accedi(a, copia, ANNA);
      await dentro(a.page);
      verifica('both ♡ are in the account', await finche(async () => ((await nelConto(copia, ANNA)).piace ?? []).length === 2, 15_000));
      const qui = await finche(async () => { const c = await cose(a.page); return c.piace.length === 2 && c.carrello.length === 2 && c; }, 15_000);
      verifica('the first device has both, ♡ and cart', qui);
      await vista(a.page, 'dentro').locator('[data-vai="piace"]').click();
      await regia.pausa(1300);
      await regia.scena(b);
      regia.dice(`And the ${nomi[due]}, at the next page`);
      await apri(b, copia, '/accedi/');
      await dentro(b.page);
      verifica('the second one too', await finche(async () => { const c = await cose(b.page); return c.piace.length === 2 && c.carrello.length === 2; }, 15_000));
      await vista(b.page, 'dentro').locator('[data-vai="piace"]').click();
      await regia.pausa(1300);
    },
  },
  {
    id: 'I8',
    prova: async ({ copia, regia, verifica }) => {
      await copia.account({ email: ANNA, nome: 'Anna Rossi' });
      const v = await regia.attore();
      const { page } = v;
      await accedi(v, copia, ANNA);
      await dentro(page);
      await scegli(v, copia, 'strada-di-campagna', { carrello: false });
      await finche(async () => ((await nelConto(copia, ANNA)).piace ?? []).length === 1);
      regia.dice('"I tuoi dati": deletes the account');
      await apri(v, copia, '/accedi/');
      await dentro(page);
      await vista(page, 'dentro').locator('[data-vai="dati"]').click();
      await regia.pausa(700);
      await vista(page, 'dati').locator('[data-vai="elimina"]').click();
      verifica('it asks to be sure', await visibile(vista(page, 'elimina')));
      await regia.pausa(1500);
      await vista(page, 'elimina').locator('[data-azione-pulsante="chiudi"]').click();
      verifica('closed at once', await finche(async () => (await copia.q('select chiuso_il from profili'))[0].chiuso_il !== null));
      await regia.pausa(1500);
      await copia.passa({ giorni: 20 });
      regia.dice('20 days later she signs in again');
      await accedi(v, copia, ANNA);
      verifica('the site offers to reopen it', await visibile(vista(page, 'chiuso'), 15_000));
      await regia.pausa(1500);
      await vista(page, 'chiuso').locator('[data-azione-pulsante="riapri"]').click();
      verifica('it is open again', await dentro(page));
      await vista(page, 'dentro').locator('[data-vai="piace"]').click();
      verifica('with her favourites', await visibile(vista(page, 'piace').getByText(/Strada di campagna/i), 10_000));
      await regia.pausa(1200);
    },
  },
  {
    id: 'I9',
    prova: async ({ copia, regia, verifica }) => {
      const id = await copia.account({ email: ANNA, nome: 'Anna Rossi' });
      await copia.account({ email: EMAIL_MARINA, nome: 'Marina Esempio', ruolo: 'artista' });
      // A painting bought, paid and delivered some time ago.
      const cose = JSON.stringify([{ slug: 'everest', numero: 1, titolo: 'Everest', prezzo_eur: 300 }]);
      const [{ r }] = await copia.q('select public.invia_richiesta_con_sconti($1, $2, $3, $4::jsonb, null, null, $5) as r', [randomUUID(), 'Anna Rossi', ANNA, cose, id]);
      await copia.q("update offerte set stato = 'pagata', importo_eur = 300, pagata_il = now() where richiesta_id = $1", [r.richiesta]);
      await copia.q("insert into spedizioni (offerta_id, modo, stato) select id, 'mano', 'consegnata' from offerte where richiesta_id = $1", [r.richiesta]);
      const pulizia = async () => { await copia.q(readFileSync(new URL('../../../supabase/scripts/elimina-account-chiusi.sql', import.meta.url), 'utf8')); };
      const resta = async () => (await copia.q('select (select count(*) from auth.users where email = $1)::int as n', [ANNA]))[0].n;

      const v = await regia.attore();
      const { page } = v;
      regia.dice('Anna, with a painting paid and delivered, deletes her account');
      await accedi(v, copia, ANNA);
      await dentro(page);
      await vista(page, 'dentro').locator('[data-vai="dati"]').click();
      await vista(page, 'dati').locator('[data-vai="elimina"]').click();
      await visibile(vista(page, 'elimina'));
      await regia.pausa(1500);
      await vista(page, 'elimina').locator('[data-azione-pulsante="chiudi"]').click();
      await finche(async () => (await copia.q('select chiuso_il from profili where id = $1', [id]))[0].chiuso_il !== null);
      await regia.pausa(1200);
      await copia.passa({ giorni: 29 });
      await pulizia();
      verifica('after 29 days it can still be reopened', (await resta()) === 1);
      await copia.passa({ giorni: 1, ore: 1 });
      await pulizia();
      verifica('after 30 days it is gone', (await resta()) === 0);
      regia.dice('30 days later she tries to sign in');
      await accedi(v, copia, ANNA);
      verifica('there is no account', await errore(page, 'Email o password non corrette.'));
      await regia.pausa(1500);

      const [ordine] = await copia.q('select p.utente_id, p.numero, o.stato, o.importo_eur from purchase_requests p join offerte o on o.richiesta_id = p.id where p.id = $1', [r.richiesta]);
      verifica('the paid order stays, no longer tied to an account', ordine?.stato === 'pagata' && Number(ordine.importo_eur) === 300 && ordine.utente_id === null);
      const marina = await regia.attore({ nome: 'Marina' });
      await regia.scena(marina);
      regia.dice('Marina still finds the order');
      await accedi(marina, copia, EMAIL_MARINA);
      await finche(() => /area-artista/.test(marina.page.url()), 15_000);
      await apri(marina, copia, '/area-artista/posta/');
      await marina.page.locator('[data-posta-elenco-vista] summary').getByText(/Conclusi/).click();
      verifica('"Everest" is among her finished orders', await visibile(marina.page.locator('[data-posta-elenco-vista]').getByText(/Everest/).first(), 15_000));
      await regia.pausa(1800);
    },
  },
  {
    id: 'I11',
    prova: async ({ copia, regia, verifica }) => {
      await copia.account({ email: ANNA, nome: 'Anna Rossi' });
      const v = await regia.attore();
      const { page } = v;
      await accedi(v, copia, ANNA);
      await dentro(page);
      regia.dice('Writes a message in one tab');
      await apri(v, copia, '/contatti/');
      const scritto = 'Buongiorno Marina, dipinge anche il mare d\'inverno?';
      const campo = page.locator('main form [name="message"]').first();
      await campo.fill(scritto);
      await regia.pausa(900);
      const altra = await v.context.newPage();
      await altra.goto(`${copia.origine}/accedi/`);
      await altra.locator('[data-vista="dentro"]:visible [data-azione-pulsante="esci"]').first().click();
      await visibile(altra.getByText('Ora sei fuori dal tuo account').first(), 15_000);
      await altra.close();
      regia.dice('In another tab she signs out. Then she sends the message');
      verifica('what she wrote is still there', (await campo.inputValue()) === scritto);
      const modulo = page.locator('main form').first();
      await regia.pausa(3000);
      await modulo.locator('button[type="submit"]').click();
      verifica('the page asks for her name and email, as for anyone signed out', await visibile(modulo.locator('[name="email"]'), 8000));
      verifica('nothing is lost', (await campo.inputValue()) === scritto);
      await regia.pausa(1500);
      await modulo.locator('[name="name"]').fill('Anna Rossi');
      await modulo.locator('[name="email"]').fill(ANNA);
      await regia.pausa(700);
      await modulo.locator('button[type="submit"]').click();
      verifica('the message arrives', await finche(async () => (await copia.q('select message from contact_messages'))[0]?.message === scritto, 8000));
      await regia.pausa(1500);
    },
  },
];

/** Supabase stops who tries too often: its answer, until `risponde()`. */
async function blocca(v) {
  const dove = /\/auth\/v1\/token\?grant_type=password/;
  const ferma = (rotta) => rotta.fulfill({ status: 429, headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': '*' }, contentType: 'application/json', body: JSON.stringify({ code: 429, error_code: 'over_request_rate_limit', msg: 'Request rate limit reached' }) });
  await v.context.route(dove, ferma);
  return { risponde: () => v.context.unroute(dove, ferma) };
}
