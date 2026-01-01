#!/usr/bin/env node
// Measures how much of each service's free plan is used and emails the PO and
// admin at 80% and again at 95% (0.9-T5, D229, ADR-019). Run once a day by
// .github/workflows/limiti-gratuiti.yml. Each limit warns once a month per
// level; what was already said is kept in a small file (`--stato`).
//
// Fails, so that GitHub tells the PO by itself, when something could not be
// measured or when a warning is due and the email did not leave.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseCopy } from '../src/lib/copy-parse.mjs';
import { vesti } from '../src/lib/veste-email.mjs';

export const LIVELLI = [80, 95];
const MB = 1024 * 1024;
const SITO = 'https://marinaesempio.com';
const MITTENTE = 'Casa di Marina <avvisi@posta.marinaesempio.com>';
const RESEND_URL = 'https://api.resend.com/emails';
/** Resend's test address: accepts every email and belongs to nobody. */
const PROVA = 'delivered@resend.dev';
/** The workflow's token may ask GitHub 1,000 things an hour, for all the workflows together. */
const RUN_MAX = 700;
/**
 * GitHub's bill on 2026-12-22: $8 of $12, about 1,330 minutes at $0.006, when the jobs
 * of this repository added up to 1,160. Whatever the reason (other private repositories
 * of the account count too), the warning must not come late.
 */
export const FATTURA = 1.15;

const GITHUB = 'https://github.com/settings/billing';
const CLOUDFLARE = 'https://dash.cloudflare.com/?to=/:account/workers-and-pages';
const RESEND = 'https://resend.com/settings/usage';
const SUPABASE = 'https://supabase.com/dashboard/org/_/usage';

/**
 * The free limits, checked on the services' own pages on 2026-12-22 (links in ADR-019).
 * `dove` is the page where the owner of the account sees the exact figure.
 */
export const LIMITI = {
  'github-minuti': { nome: 'GitHub, minuti dei controlli automatici', limite: 2000, unita: 'minuti questo mese', dove: GITHUB, effetto: "si fermano i controlli, la pubblicazione dei quadri dall'area artista e il lavoro che tiene sveglio il database" },
  'github-file': { nome: 'GitHub, spazio dei file dei controlli', limite: 500, unita: 'MB', dove: GITHUB, effetto: 'i controlli non riescono più a salvare i loro file' },
  'cloudflare-richieste': { nome: 'Cloudflare, richieste al programma del sito', limite: 100_000, unita: 'in un giorno', dove: CLOUDFLARE, effetto: 'fino alla mezzanotte UTC non funzionano richieste, accessi e messaggi' },
  'cloudflare-build': { nome: 'Cloudflare, minuti per costruire il sito', limite: 3000, unita: 'minuti questo mese', dove: CLOUDFLARE, effetto: 'il sito resta online ma non si aggiorna' },
  'resend-giorno': { nome: 'Resend, email', limite: 100, unita: 'in un giorno', dove: RESEND, effetto: 'fino al giorno dopo non parte nessuna email' },
  'resend-mese': { nome: 'Resend, email', limite: 3000, unita: 'questo mese', dove: RESEND, effetto: 'fino al mese dopo non parte nessuna email' },
  'supabase-database-dev': { nome: 'Supabase, database di prova', limite: 500, unita: 'MB', dove: SUPABASE, effetto: 'il database accetta solo letture' },
  'supabase-database-prod': { nome: 'Supabase, database del sito', limite: 500, unita: 'MB', dove: SUPABASE, effetto: 'il database accetta solo letture: niente richieste e niente account nuovi' },
  'supabase-foto': { nome: 'Supabase, spazio delle foto inviate', limite: 1024, unita: 'MB', dove: SUPABASE, effetto: 'chi usa "Dimmi il tuo quadro" non può più mandare la foto' },
  'supabase-utenti': { nome: 'Supabase, persone entrate nel loro account', limite: 50_000, unita: 'questo mese', dove: SUPABASE, effetto: 'Supabase può limitare gli accessi' },
};

export const percento = ({ id, usato }) => (usato / LIMITI[id].limite) * 100;

/** The level reached, or 0. */
export const livello = (misura) => LIVELLI.findLast((l) => percento(misura) >= l) ?? 0;

/** The measures to warn about now: a level not yet told this month. `stato` is `{ [id]: { mese, livello } }`. */
export function daAvvisare(misure, stato, mese) {
  return misure.filter((m) => livello(m) > (stato[m.id]?.mese === mese ? stato[m.id].livello : 0));
}

/** Every job is paid by the started minute; a skipped one is free. `ora` closes the running ones. */
export function minutiLavori(lavori, ora) {
  return lavori
    .filter((l) => l.started_at && l.conclusion !== 'skipped')
    .reduce((somma, l) => somma + Math.max(1, Math.ceil((Date.parse(l.completed_at ?? ora) - Date.parse(l.started_at)) / 60_000)), 0);
}

const numero = (n) => new Intl.NumberFormat('it-IT', { maximumFractionDigits: n < 10 ? 1 : 0, useGrouping: 'always' }).format(n);

export function riga(misura) {
  const { nome, limite, unita } = LIMITI[misura.id];
  return `${nome}: ${numero(misura.usato)} su ${numero(limite)} ${unita} (${Math.floor(percento(misura))}%)`;
}

export function componiEmail(avvisi, misure, { prova = false } = {}) {
  const uno = avvisi.length === 1;
  const oggetto = uno ? `${LIMITI[avvisi[0].id].nome}: siamo al ${Math.floor(percento(avvisi[0]))}% del piano gratuito` : `${avvisi.length} servizi del sito sono vicini al limite gratuito`;
  const altri = misure.filter((m) => !avvisi.includes(m));
  const blocchi = [
    prova && "Questa è una prova: serve solo a controllare che l'email arrivi. I consumi qui sotto sono quelli veri di oggi, anche se lontani dal limite.",
    !prova && (uno ? 'Un servizio gratuito che fa funzionare il sito è vicino al suo limite.' : 'Alcuni servizi gratuiti che fanno funzionare il sito sono vicini al loro limite.'),
    ...avvisi.map((m) => `${riga(m)}\nSe finisce: ${LIMITI[m.id].effetto}.\nDove guardare: ${LIMITI[m.id].dove}`),
    altri.length > 0 && `Gli altri oggi:\n${altri.map((m) => `- ${riga(m)}`).join('\n')}`,
    "Questa email parte da sola, al massimo due volte al mese per ogni limite: all'80% e al 95%.",
  ];
  return { subject: `${prova ? '[PROVA] ' : ''}${oggetto}`, text: `${blocchi.filter(Boolean).join('\n\n')}\n` };
}

export const indirizzi = (testo) => String(testo ?? '').split(/[,;\s]+/).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));

// ---- Measuring ----

async function json(url, opzioni, fetchImpl = fetch) {
  const res = await fetchImpl(url, { ...opzioni, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`risposta ${res.status}`);
  return res.json();
}

/** Runs `fai` on every item, eight at a time. */
async function inParallelo(voci, fai) {
  const risultati = [];
  for (let i = 0; i < voci.length; i += 8) risultati.push(...(await Promise.all(voci.slice(i, i + 8).map(fai))));
  return risultati;
}

export async function misuraGithub({ token, repo, ora, fetchImpl }) {
  const chiedi = (p) => json(`https://api.github.com/repos/${repo}/actions/${p}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' } }, fetchImpl);
  const runs = [];
  let totale = 0;
  for (let pagina = 1; pagina <= 10; pagina += 1) {
    const r = await chiedi(`runs?per_page=100&page=${pagina}&created=%3E%3D${ora.slice(0, 7)}-01`);
    totale = r.total_count;
    runs.push(...r.workflow_runs);
    if (r.workflow_runs.length < 100) break;
  }
  const letti = runs.slice(0, RUN_MAX);
  const minuti = await inParallelo(letti, async ({ id }) => minutiLavori((await chiedi(`runs/${id}/jobs?filter=all&per_page=100`)).jobs, ora));
  const somma = minuti.reduce((a, b) => a + b, 0);
  const file = (await chiedi('artifacts?per_page=100')).artifacts.filter((a) => !a.expired).reduce((a, b) => a + b.size_in_bytes, 0);
  return [
    // Past RUN_MAX runs the rest is counted at their average.
    { id: 'github-minuti', usato: letti.length ? (FATTURA * somma * Math.max(totale, letti.length)) / letti.length : 0 },
    { id: 'github-file', usato: file / MB },
  ];
}

const intestazioni = (token) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });

export async function misuraRichieste({ token, account, ora, fetchImpl }) {
  const ieri = new Date(Date.parse(ora) - 86_400_000).toISOString().slice(0, 10);
  const query = `query($account: String!, $da: Date!) { viewer { accounts(filter: { accountTag: $account }) {
    workersInvocationsAdaptive(limit: 1000, filter: { date_geq: $da }) { sum { requests } dimensions { date } } } } }`;
  const r = await json('https://api.cloudflare.com/client/v4/graphql', { method: 'POST', headers: intestazioni(token), body: JSON.stringify({ query, variables: { account, da: ieri } }) }, fetchImpl);
  if (r.errors?.length) throw new Error(r.errors[0].message);
  const giorni = {};
  for (const g of r.data.viewer.accounts[0]?.workersInvocationsAdaptive ?? []) giorni[g.dimensions.date] = (giorni[g.dimensions.date] ?? 0) + g.sum.requests;
  return [{ id: 'cloudflare-richieste', usato: Math.max(0, ...Object.values(giorni)) }];
}

export async function misuraBuild({ token, account, ora, fetchImpl }) {
  const base = `https://api.cloudflare.com/client/v4/accounts/${account}`;
  const inizio = `${ora.slice(0, 7)}-01`;
  const { result: worker } = await json(`${base}/workers/scripts`, { headers: intestazioni(token) }, fetchImpl);
  let ms = 0;
  for (const { tag } of worker) {
    for (let pagina = 1; pagina <= 20; pagina += 1) {
      const { result } = await json(`${base}/builds/workers/${tag}/builds?per_page=200&page=${pagina}`, { headers: intestazioni(token) }, fetchImpl);
      const mese = result.filter((b) => b.created_on >= inizio);
      for (const b of mese) {
        const da = b.initializing_on ?? b.running_on;
        if (da) ms += Date.parse(b.stopped_on ?? ora) - Date.parse(da);
      }
      if (result.length < 200 || mese.length < result.length) break;
    }
  }
  return [{ id: 'cloudflare-build', usato: ms / 60_000 }];
}

/**
 * With a key that can only send, Resend tells what is used only in its answer to
 * an email: so one email a day goes to its test address.
 */
export async function misuraResend({ chiave, fetchImpl }) {
  const res = await spedisci({ chiave, a: [PROVA], subject: 'Quante email restano', text: 'Una email al giorno, per leggere quante ne restano.\n', fetchImpl });
  const leggi = (id, nome) => {
    const testo = res.headers.get(nome);
    return testo && /^\d+$/.test(testo) ? [{ id, usato: Number(testo) }] : [];
  };
  const misure = [...leggi('resend-giorno', 'x-resend-daily-quota'), ...leggi('resend-mese', 'x-resend-monthly-quota')];
  if (!misure.length) throw new Error(`risposta ${res.status}, senza i consumi`);
  return misure;
}

const SQL = `select pg_database_size(current_database()),
  (select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects),
  (select count(*) from auth.users where last_sign_in_at >= date_trunc('month', now()))`;

function leggiDatabase(url) {
  try {
    const esito = execFileSync('psql', [url, '-X', '-v', 'ON_ERROR_STOP=1', '-qtA', '-F', ' ', '-c', SQL], { env: { ...process.env, PGSSLMODE: 'require', PGCONNECT_TIMEOUT: '15' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return esito.trim().split(' ').map(Number);
  } catch {
    // The original error would carry the connection string.
    throw new Error('il database non risponde');
  }
}

/** The database limit is per project; photos and people are counted for the two projects together. */
export function misuraSupabase({ dev, prod }, leggi = leggiDatabase) {
  const [d, p] = [leggi(dev), leggi(prod)];
  return [
    { id: 'supabase-database-dev', usato: d[0] / MB },
    { id: 'supabase-database-prod', usato: p[0] / MB },
    { id: 'supabase-foto', usato: (d[1] + p[1]) / MB },
    { id: 'supabase-utenti', usato: d[2] + p[2] },
  ];
}

const testiVeste = () => parseCopy(readFileSync(new URL('../docs/copy-it.md', import.meta.url), 'utf8'));

function spedisci({ chiave, a, subject, text, fetchImpl = fetch }) {
  return fetchImpl(RESEND_URL, {
    method: 'POST',
    headers: intestazioni(chiave),
    body: JSON.stringify({ from: MITTENTE, to: a, ...vesti({ subject, text }, { per: 'artista', sito: SITO }, testiVeste()) }),
    signal: AbortSignal.timeout(20_000),
  });
}

// ---- The run ----

/** Measures, warns, and says what to keep. `fonti` is `{ nome: () => misure }`. A trial sends the fullest limit, whatever it is. */
export async function giro({ fonti, stato, mese, prova = false, manda }) {
  const misure = [];
  const problemi = [];
  for (const [nome, misura] of Object.entries(fonti)) {
    try {
      misure.push(...(await misura()));
    } catch (e) {
      problemi.push(`${nome}: non misurato (${e.message})`);
    }
  }
  const avvisi = prova ? misure.toSorted((a, b) => percento(b) - percento(a)).slice(0, 1) : daAvvisare(misure, stato, mese);
  const nuovo = { ...stato };
  let inviata = false;
  if (avvisi.length) {
    try {
      await manda(componiEmail(avvisi, misure, { prova }));
      inviata = true;
      if (!prova) for (const m of avvisi) nuovo[m.id] = { mese, livello: livello(m) };
    } catch (e) {
      problemi.push(`Email non inviata (${e.message}): ${avvisi.map(riga).join('; ')}`);
    }
  }
  return { misure, problemi, inviata, stato: nuovo };
}

async function principale() {
  const { env, argv } = process;
  const fileStato = argv.includes('--stato') ? argv[argv.indexOf('--stato') + 1] : null;
  const ora = new Date().toISOString();
  const conSegreti = (nomi, fai) => () => {
    const mancanti = nomi.filter((n) => !env[n]);
    if (mancanti.length) throw new Error(`manca ${mancanti.join(', ')} nei Secrets del repository`);
    return fai();
  };
  const cf = { token: env.CLOUDFLARE_API_TOKEN, account: env.CLOUDFLARE_ACCOUNT_ID, ora };
  const segretiCf = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'];
  const fonti = {
    GitHub: conSegreti(['GH_TOKEN', 'GITHUB_REPOSITORY'], () => misuraGithub({ token: env.GH_TOKEN, repo: env.GITHUB_REPOSITORY, ora })),
    'Cloudflare, richieste': conSegreti(segretiCf, () => misuraRichieste(cf)),
    'Cloudflare, build': conSegreti(segretiCf, () => misuraBuild(cf)),
    Supabase: conSegreti(['SUPABASE_DB_URL_DEV', 'SUPABASE_DB_URL_PROD'], () => misuraSupabase({ dev: env.SUPABASE_DB_URL_DEV, prod: env.SUPABASE_DB_URL_PROD })),
    Resend: conSegreti(['RESEND_API_KEY'], () => misuraResend({ chiave: env.RESEND_API_KEY })),
  };
  const manda = (email) =>
    conSegreti(['RESEND_API_KEY', 'EMAIL_LIMITI'], async () => {
      const a = indirizzi(env.EMAIL_LIMITI);
      if (!a.length) throw new Error('EMAIL_LIMITI non contiene un indirizzo');
      const res = await spedisci({ chiave: env.RESEND_API_KEY, a, ...email });
      if (!res.ok) throw new Error(`Resend ha risposto ${res.status}`);
    })();
  const stato = fileStato && existsSync(fileStato) ? JSON.parse(readFileSync(fileStato, 'utf8')) : {};
  const esito = await giro({ fonti, stato, mese: ora.slice(0, 7), prova: env.PROVA === 'true', manda });
  if (fileStato) writeFileSync(fileStato, JSON.stringify(esito.stato));

  const righe = [
    ...esito.misure.map((m) => (livello(m) ? `- **${riga(m)}**` : `- ${riga(m)}`)),
    ...esito.problemi.map((p) => `- ⚠️ ${p}`),
    '',
    esito.inviata ? 'Email inviata.' : 'Nessuna email inviata.',
  ].join('\n');
  console.log(righe);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `## Limiti gratuiti\n\n${righe}\n`);
  for (const p of esito.problemi) console.log(`::error::${p}`);
  if (esito.problemi.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await principale();
