// H. Getting an account.
import { readFileSync } from 'node:fs';
import { PASSWORD } from '../copia.mjs';
import { SITO, apri, bottoniDi, finche, linkDi, mostraEmail, visibile, vista } from './comune.mjs';

const ANNA = 'anna@prova.test';
const registra = async (page, nome, email) => {
  const v = vista(page, 'registrati');
  await v.locator('[name="nome"]').fill(nome);
  await v.locator('[name="email"]').fill(email);
};
const apriRegistrati = async (v, copia) => {
  await apri(v, copia, '/accedi/');
  await vista(v.page, 'accedi').locator('[data-vai="registrati"]').click();
};
const mandate = (copia, a) => copia.posta.filter((m) => m.a === a).length;
const nellAccount = (page) => visibile(page.getByText('Ciao, Anna').first(), 15_000);
/** The guest's popup, open after every page of the diary was read here. */
const popupSconto = async (v, copia) => {
  const { page } = v;
  await apri(v, copia, SITO.diario);
  await page.locator('[data-diario][data-pronto]').waitFor({ state: 'attached' });
  const popup = page.locator('[data-sconti-ospite][open]');
  for (let i = 0; i < 12 && !(await popup.count()); i += 1) {
    // The popup can come while the finger is on its way.
    await page.locator('[data-avanti]').click({ timeout: 3000 }).catch(() => {});
    await finche(() => page.evaluate(() => [...document.querySelectorAll('[data-segni] .aperta')].every((s) => s.classList.contains('letta'))), 15_000);
  }
  await visibile(popup, 15_000);
  return popup;
};

export default [
  {
    id: 'H1',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      regia.dice('"Registrati": name and email, nothing else');
      await apriRegistrati(v, copia);
      verifica('no password is asked here', (await vista(page, 'registrati').locator('[type="password"]').count()) === 0);
      await registra(page, 'Anna Rossi', ANNA);
      await regia.pausa(700);
      await vista(page, 'registrati').locator('[type="submit"]').click();
      verifica('the page says an email is on its way', await visibile(vista(page, 'inviata').getByText(ANNA)));
      await regia.pausa(1500);
      const email = await copia.ultima(ANNA);
      regia.dice(`The email: "${email.oggetto}"`);
      await mostraEmail(v, email);
      verifica('one button', bottoniDi(email).length === 1);
      await regia.pausa(2200);
      regia.dice('Its button: chooses the password, with "Mostra"');
      await page.goto(linkDi(copia, email));
      const campo = page.locator('[data-vista]:visible input[name="password"]').first();
      verifica('the password is asked once', (await visibile(campo)) && (await page.locator('[data-vista]:visible input[type="password"]').count()) === 1);
      await campo.fill(PASSWORD);
      await page.locator('[data-vista]:visible [data-mostra]').first().click();
      verifica('"Mostra" shows it', (await campo.getAttribute('type')) === 'text');
      await regia.pausa(1000);
      await page.locator('[data-vista]:visible [type="submit"]').first().click();
      verifica('signed in at once', await nellAccount(page));
      verifica('only one email in all', mandate(copia, ANNA) === 1);
      await regia.pausa(1500);
    },
  },
  {
    id: 'H2',
    prova: async ({ copia, regia, verifica }) => {
      await copia.account({ email: ANNA, nome: 'Anna Rossi' });
      const v = await regia.attore();
      const { page } = v;
      const frasi = [];
      for (const [email, testo] of [['nuova@prova.test', 'An email without an account'], [ANNA, 'An email that has one']]) {
        regia.dice(`${testo}: registers`);
        await apriRegistrati(v, copia);
        await registra(page, 'Anna Rossi', email);
        await regia.pausa(500);
        await vista(page, 'registrati').locator('[type="submit"]').click();
        await visibile(vista(page, 'inviata').getByText(email));
        frasi.push((await vista(page, 'inviata').textContent()).replaceAll(email, 'EMAIL').trim());
        await regia.pausa(1500);
      }
      verifica('the same words for both', frasi[0] === frasi[1] && frasi[0].length > 20);
      await regia.entra(v, ANNA);
      verifica('her password still works', true);
    },
  },
  {
    id: 'H3',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      regia.dice('Presses "Crea l\'account" with nothing written');
      await apriRegistrati(v, copia);
      const m = vista(page, 'registrati');
      const errore = (campo) => m.locator(`[data-errore="${campo}"]`).textContent();
      await m.locator('[type="submit"]').click();
      verifica(`name: "${await errore('nome')}"`, (await errore('nome')) === 'Scrivi il tuo nome.');
      verifica(`email: "${await errore('email')}"`, (await errore('email')) === 'Scrivi un indirizzo email valido.');
      await regia.pausa(1300);
      regia.dice('A wrong email');
      await registra(page, 'Anna Rossi', 'anna@prova');
      await m.locator('[type="submit"]').click();
      verifica('wrong email: a sentence next to the field', (await errore('email')) === 'Scrivi un indirizzo email valido.');
      verifica('the name is not lost', (await m.locator('[name="nome"]').inputValue()) === 'Anna Rossi');
      await regia.pausa(1300);
      await m.locator('[name="email"]').fill(ANNA);
      await m.locator('[type="submit"]').click();
      const email = await copia.ultima(ANNA);
      regia.dice('A password of 5 characters');
      await page.goto(linkDi(copia, email));
      const campo = page.locator('[data-vista]:visible input[name="password"]').first();
      await campo.fill('ciao1');
      await page.locator('[data-vista]:visible [type="submit"]').first().click();
      const corta = page.locator('[data-vista]:visible [data-errore="password"]').first();
      verifica('short password: a sentence next to the field', await finche(async () => (await corta.textContent()) === 'La password deve avere almeno 8 caratteri.'));
      verifica('the password is not lost', (await campo.inputValue()) === 'ciao1');
      await regia.pausa(1300);
      regia.dice('A good one');
      await campo.fill(PASSWORD);
      await page.locator('[data-vista]:visible [type="submit"]').first().click();
      verifica('the link still works', await nellAccount(page));
      await regia.pausa(1000);
    },
  },
  {
    id: 'H4',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      regia.dice('Registers on one device');
      await apriRegistrati(v, copia);
      await registra(v.page, 'Anna Rossi', ANNA);
      await vista(v.page, 'registrati').locator('[type="submit"]').click();
      await visibile(vista(v.page, 'inviata'));
      await regia.pausa(1200);
      const via = linkDi(copia, await copia.ultima(ANNA));
      const altro = await regia.attore({ nome: 'Another device', schermo: regia.schermo === 'telefono' ? 'computer' : 'telefono' });
      await regia.scena(altro);
      regia.dice('Opens the email link on another one');
      await altro.page.goto(via);
      await altro.page.locator('[data-vista]:visible input[name="password"]').first().fill(PASSWORD);
      await regia.pausa(700);
      await altro.page.locator('[data-vista]:visible [type="submit"]').first().click();
      verifica('it works on another device', await nellAccount(altro.page));
      await regia.pausa(1200);
      await regia.scena(v);
      regia.dice('Presses the same link again');
      await v.page.goto(via);
      const campo = v.page.locator('[data-vista]:visible input[name="password"]').first();
      if (await visibile(campo, 3000)) {
        await campo.fill('un-altra-password');
        await v.page.locator('[data-vista]:visible [type="submit"]').first().click();
      }
      verifica('used: a clear sentence', await visibile(v.page.getByText(/Questo link non (vale più|è più valido)/).first(), 10_000));
      verifica('and the way forward', await visibile(v.page.locator('[data-vista]:visible').locator('a, button').filter({ hasText: 'Password dimenticata?' })));
      await regia.pausa(1600);
      await regia.entra(v, ANNA);
      verifica('the first password is still the right one', true);
    },
  },
  {
    id: 'H5',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      regia.dice('A guest reads the whole diary');
      const popup = await popupSconto(v, copia);
      verifica('the popup offers the 5%', /5%/.test(await page.locator('[data-ospite-titolo]').textContent()));
      regia.dice('Takes it with name and email');
      await popup.locator('[name="nome"]').fill('Anna Rossi');
      await popup.locator('[name="email"]').fill(ANNA);
      await regia.pausa(900);
      await popup.locator('[data-ospite-invia]').click();
      verifica('the popup says what happens next', await visibile(popup.getByText(/^Fatto! Ti ho scritto a anna@prova.test/)));
      await regia.pausa(1800);
      const email = await copia.ultima(ANNA);
      regia.dice(`The email: "${email.oggetto}"`);
      await mostraEmail(v, email);
      await regia.pausa(2200);
      regia.dice('Its button leads to the password');
      await page.goto(linkDi(copia, email));
      await page.locator('[data-vista]:visible input[name="password"]').first().fill(PASSWORD);
      await regia.pausa(600);
      await page.locator('[data-vista]:visible [type="submit"]').first().click();
      verifica('signed in', await nellAccount(page));
      await finche(() => vista(page, 'dentro').locator('[data-vai="sconti"]').isVisible());
      await vista(page, 'dentro').locator('[data-vai="sconti"]').click();
      verifica('the discount is in the account', await finche(async () => (await page.locator('[data-sconto="diario"]:visible').first().getAttribute('data-stato')) === 'libero'));
      verifica('one email in all', mandate(copia, ANNA) === 1);
      await regia.pausa(1600);
    },
  },
  {
    id: 'H6',
    prova: async ({ copia, regia, verifica }) => {
      await copia.account({ email: ANNA, nome: 'Anna Rossi' });
      const v = await regia.attore();
      const { page } = v;
      regia.dice('A known customer, signed out, reads the diary');
      const popup = await popupSconto(v, copia);
      await popup.locator('[name="nome"]').fill('Anna Rossi');
      await popup.locator('[name="email"]').fill(ANNA);
      await regia.pausa(700);
      await popup.locator('[data-ospite-invia]').click();
      regia.dice('The site asks to sign in');
      const m = vista(page, 'accedi');
      verifica('the sign-in opens, with the reason', (await visibile(m, 10_000)) && (await visibile(page.getByText('Questa email ha già un account').first())));
      verifica('the email is written already', (await m.locator('[name="email"]').inputValue()) === ANNA);
      await m.locator('[name="password"]').fill(PASSWORD);
      await regia.pausa(700);
      await m.locator('[type="submit"]').click();
      verifica('the 5% is hers', await visibile(page.getByText(/ecco il tuo 5% di sconto|Questo 5% era già/).first(), 20_000));
      await regia.pausa(1500);
      await apri(v, copia, '/accedi/');
      await vista(page, 'dentro').locator('[data-vai="sconti"]').click();
      const stati = await finche(async () => { const s = await page.locator('[data-sconto]:visible').evaluateAll((e) => e.map((x) => `${x.dataset.sconto}:${x.dataset.stato}`)); return s.some((x) => /:/.test(x) && !/undefined/.test(x)) && s; });
      verifica(`only that one, once (${stati})`, stati && stati.filter((x) => /:libero/.test(x)).join() === 'diario:libero');
      await regia.pausa(1500);
    },
  },
  {
    id: 'H7',
    prova: async ({ copia, regia, verifica }) => {
      const v = await regia.attore();
      const { page } = v;
      const BRUNO = 'bruno@prova.test';
      const pulizia = async () => { for (const f of ['elimina-account-chiusi', 'elimina-ospiti-scaduti']) await copia.q(readFileSync(new URL(`../../../supabase/scripts/${f}.sql`, import.meta.url), 'utf8')); };
      const resta = async (email) => {
        const [r] = await copia.q("select (select count(*) from auth.users where email = $1)::int as account, (select count(*) from iscrizioni where email = $1)::int as newsletter", [email]);
        return `${r.account}${r.newsletter}`;
      };
      for (const [nome, email] of [['Bruno Neri', BRUNO], ['Anna Rossi', ANNA]]) {
        regia.dice(`${nome} signs up for the newsletter and chooses no password`);
        await apri(v, copia, '/newsletter/');
        const m = page.locator('main form').first();
        if (await m.locator('[name="nome"]').count()) await m.locator('[name="nome"]').fill(nome);
        await m.locator('[name="email"]').fill(email);
        await regia.pausa(2500);
        await m.locator('[type="submit"]').click();
        await copia.ultima(email);
        await regia.pausa(900);
        verifica(`${nome}: a temporary account and the newsletter`, await finche(async () => (await resta(email)) === '11'));
      }
      regia.dice('22 days later: nothing');
      await copia.passa({ giorni: 22 });
      await copia.giro();
      verifica('after 22 days no reminder', mandate(copia, ANNA) === 1);
      await regia.pausa(900);
      await copia.passa({ giorni: 1, ore: 1 });
      await copia.giro();
      await copia.giro();
      const email = await copia.ultima(ANNA, /si cancella/);
      regia.dice(`After 23 days the reminder: "${email.oggetto}"`);
      verifica('one reminder each', mandate(copia, ANNA) === 2 && mandate(copia, BRUNO) === 2);
      verifica('it speaks of the newsletter', /newsletter/.test(email.testo || email.html));
      await mostraEmail(v, email);
      await regia.pausa(2600);
      regia.dice('Anna chooses her password');
      await page.goto(linkDi(copia, email));
      await page.locator('[data-vista]:visible input[name="password"]').first().fill(PASSWORD);
      await regia.pausa(700);
      await page.locator('[data-vista]:visible [type="submit"]').first().click();
      verifica('Anna is in her account', await nellAccount(page));
      await regia.pausa(1200);
      regia.dice('Bruno does nothing. A week later');
      await copia.passa({ giorni: 6 });
      await pulizia();
      verifica('the day before, nothing is deleted', (await resta(BRUNO)) === '11');
      await copia.passa({ giorni: 1, ore: 2 });
      await pulizia();
      verifica('Bruno: account and newsletter are deleted', (await resta(BRUNO)) === '00');
      verifica('Anna: nothing is lost', (await resta(ANNA)) === '11');
      await apri(v, copia, '/accedi/');
      await regia.entra(v, ANNA).catch(() => {});
      verifica('Anna still signs in', await nellAccount(page));
      await regia.pausa(1200);
    },
  },
];
