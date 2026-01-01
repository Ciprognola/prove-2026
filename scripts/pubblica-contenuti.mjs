#!/usr/bin/env node
// Publishes the changes saved in the artist area (0.7-T4, ADR-013, D246). Run by
// .github/workflows/pubblica-contenuti.yml, one run at a time per branch.
//
// Takes every waiting row of `modifiche_contenuti`, oldest first, and writes it
// into the content files; then runs all the checks, looks at what the commit
// would contain, and pushes one commit. Nothing but content files can be pushed
// (`fuoriLista`). A row that is not valid is marked `rifiutata` with the reason
// and the others go on. When the checks fail on several rows together, they are
// split until the one that breaks them is found; when they fail without any
// change, the fault is in the code and every row goes back to waiting.
//
// Environment: DB_URL (the project's connection string), GH_TOKEN (push and
// photo archive), RAMO. The checks run code from the repository and its packages
// and receive neither secret.
import { execFile as execFileCb, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { parseCopy } from '../src/lib/copy-parse.mjs';
import { oggiInItalia } from '../src/lib/editor-quadri.mjs';
import { SUPABASE_PUBBLICO } from '../src/lib/supabase-pubblico.mjs';
import { ghArchive } from './archivio-foto.mjs';
import { ErroreModifica } from './pubblica-comune.mjs';
import { applicaDiario, applicaDiarioNuovo, applicaDiarioOrdine } from './pubblica-diario.mjs';
import { applicaDimmi } from './pubblica-dimmi.mjs';
import { applicaQuadro, applicaQuadroNuovo } from './pubblica-quadri.mjs';

const execFile = promisify(execFileCb);

/** The branches with a lane, and the project whose changes each one publishes (D265). */
export const RAMI = { dev: { progetto: 'dev' } };
export const TENTATIVI = 3;

/**
 * How each kind of change is written: `(riga, ctx) → notes`, throwing
 * ErroreModifica to refuse it. A kind that is not here stays waiting.
 * `ctx`: { radice, archivio, lavoro, daArchiviare, oggi, modelloAlt, origineFoto, fetchImpl }.
 */
export const APPLICATORI = {
  quadro: applicaQuadro,
  'quadro-nuovo': applicaQuadroNuovo,
  'impostazioni-dimmi': applicaDimmi,
  diario: applicaDiario,
  'diario-nuovo': applicaDiarioNuovo,
  'diario-ordine': applicaDiarioOrdine,
};

const PERCORSI = ['content/quadri', 'content/diario', 'src/data/dimmi-configuratore.json', 'src/data/tecniche-altre.json'];
const FILE_AMMESSI = [
  /^content\/quadri\/\d{2,}-[a-z0-9]+(?:-[a-z0-9]+)*\/(?:index\.md|originale\.(?:jpg|png|webp)|intera\.jpg|alta-qualita\.(?:jpg|png|webp))$/,
  /^src\/data\/(?:dimmi-configuratore|tecniche-altre)\.json$/,
];
const FOTO = /\/(?:originale|intera|alta-qualita)\.[a-z]+$/;
/** The diary (0.9-T12): a page's text, a photo she added; any photo may go, a video or an audio never. */
const PAGINA_DIARIO = 'content/diario/[a-z0-9]+(?:-[a-z0-9]+)*/';
const DIARIO_AMMESSI = new RegExp(`^${PAGINA_DIARIO}(?:index\\.md|foto-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\\.jpg)$`);
const DIARIO_FOTO = new RegExp(`^${PAGINA_DIARIO}[a-z0-9-]+\\.(?:jpg|png|webp)$`);

/**
 * What a commit may not contain, from `git diff --cached --raw -z --no-renames`
 * against the branch: any path that is not a content file, anything that is not a
 * plain file (a link, an executable), and any deletion but a replaced photo.
 */
export function fuoriLista(raw) {
  const fuori = [];
  const parti = raw.split('\0').filter(Boolean);
  for (let i = 0; i < parti.length; i += 2) {
    const [, modo, , , stato] = parti[i].split(' ');
    const percorso = parti[i + 1];
    const tolto = stato === 'D';
    const ammesso = tolto
      ? (FILE_AMMESSI.some((re) => re.test(percorso)) && FOTO.test(percorso)) || DIARIO_FOTO.test(percorso)
      : [...FILE_AMMESSI, DIARIO_AMMESSI].some((re) => re.test(percorso)) && modo === '100644' && (stato === 'A' || stato === 'M');
    if (!ammesso) fuori.push(percorso);
  }
  return fuori;
}

/** Git on the checkout in `radice`. The token reaches Git through the environment, never its arguments. */
export function gitDi({ radice, ramo, token }) {
  const auth = token
    ? { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}` }
    : {};
  const nome = 'github-actions[bot]';
  const email = '41898282+github-actions[bot]@users.noreply.github.com';
  const env = { ...ambientePulito(), GIT_AUTHOR_NAME: nome, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: nome, GIT_COMMITTER_EMAIL: email, GIT_TERMINAL_PROMPT: '0' };
  const git = async (args, extra = {}) => (await execFile('git', args, { cwd: radice, env: { ...env, ...extra }, maxBuffer: 64 * 1024 * 1024 })).stdout;
  return {
    /** The working copy becomes the branch as it is now on GitHub; returns whether the packages changed. */
    async allinea() {
      const prima = (await git(['rev-parse', 'HEAD:package-lock.json'])).trim();
      await git(['fetch', '--quiet', '--depth=1', 'origin', `refs/heads/${ramo}`], auth);
      await git(['reset', '--quiet', '--hard', 'FETCH_HEAD']);
      await git(['clean', '-fdq', '--', ...PERCORSI]);
      return prima !== (await git(['rev-parse', 'HEAD:package-lock.json'])).trim();
    },
    testa: async () => (await git(['rev-parse', 'HEAD'])).trim(),
    /** Stages the content files; returns whether something changed and what must not be there. */
    async prepara() {
      await git(['add', '-A', '--', ...PERCORSI.filter((p) => existsSync(join(radice, p)))]);
      const raw = await git(['diff', '--cached', '--raw', '-z', '--no-renames', '--no-abbrev', 'HEAD']);
      const altri = (await git(['status', '--porcelain', '-z', '--no-renames'])).split('\0').filter((r) => r && r[1] !== ' ').map((r) => r.slice(3));
      return { cambiato: raw !== '', fuori: [...fuoriLista(raw), ...altri] };
    },
    async registra(messaggio) {
      await git(['commit', '--quiet', '--no-verify', '-m', messaggio]);
      return (await git(['rev-parse', 'HEAD'])).trim();
    },
    /** A plain push: false when the branch moved meanwhile. */
    async spingi() {
      try {
        await git(['push', '--quiet', 'origin', `HEAD:refs/heads/${ramo}`], auth);
        return true;
      } catch (errore) {
        if (/\[rejected\]|non-fast-forward|fetch first|cannot lock ref/.test(String(errore.stderr))) return false;
        throw new Error('git push failed', { cause: errore });
      }
    },
  };
}

/** The environment without the secrets, for everything that is not Git, the database or the archive. */
export function ambientePulito(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([nome]) => !/^(?:DB_URL|GH_TOKEN|GITHUB_TOKEN|ACTIONS_.*TOKEN)$/.test(nome)));
}

const esegui = (comando, args, radice) =>
  new Promise((resolve, reject) => {
    spawn(comando, args, { cwd: radice, env: ambientePulito(), stdio: 'inherit' })
      .on('error', reject)
      .on('close', (codice) => resolve(codice === 0));
  });

/**
 * The checks, in the least time (0.7-T11). `genera` writes the files the others
 * read, so it goes first; `check` and the tests then run side by side. The rest
 * follows one at a time, because it writes or reads the built site.
 */
export async function controlla(npm) {
  if (!(await npm(['run', 'genera']))) return false;
  if ((await Promise.all([npm(['run', 'check']), npm(['test'])])).includes(false)) return false;
  for (const nome of ['build:sito', 'test:sito', 'check:sizes']) if (!(await npm(['run', nome]))) return false;
  return true;
}

/** The rows of the queue. A new connection for each call: the checks take minutes. */
export function codaDi(DB_URL, { tipi }) {
  async function unaVolta(fai) {
    const { default: pg } = await import('pg');
    const locale = ['localhost', '127.0.0.1'].includes(new URL(DB_URL).hostname);
    // As `sslmode=require` in the other workflows: encrypted, the certificate not checked.
    const client = new pg.Client({ connectionString: DB_URL, ssl: locale ? false : { rejectUnauthorized: false }, connectionTimeoutMillis: 20000 });
    await client.connect();
    try {
      return await fai(client);
    } finally {
      await client.end();
    }
  }
  // Every query can be repeated safely. A published row that stays open would be written again.
  async function con(fai) {
    for (let tentativo = 1; ; tentativo += 1) {
      try {
        return await unaVolta(fai);
      } catch (errore) {
        if (tentativo === TENTATIVI) throw errore;
        await new Promise((r) => setTimeout(r, 3000 * tentativo));
      }
    }
  }
  return {
    /** Takes every waiting row, with those a broken run left `in-corso`; oldest first. */
    prendi: () =>
      con(async (c) => {
        const { rows } = await c.query(
          `update public.modifiche_contenuti set stato = 'in-corso', aggiornata_il = now()
           where stato in ('in-attesa', 'in-corso') and tipo = any ($1) returning id, creato_il, tipo, chiave, dati`,
          [tipi],
        );
        return rows.sort((a, b) => a.creato_il - b.creato_il || (a.id < b.id ? -1 : 1));
      }),
    chiudi: (id, stato, { esito = null, sha = null } = {}) =>
      con((c) =>
        c.query(`update public.modifiche_contenuti set stato = $2, esito = $3, commit_sha = $4, aggiornata_il = now() where id = $1`, [id, stato, esito?.slice(0, 2000) ?? null, sha]),
      ),
    rimetti: (ids) =>
      con((c) => c.query(`update public.modifiche_contenuti set stato = 'in-attesa', aggiornata_il = now() where stato = 'in-corso' and id = any ($1)`, [ids])),
  };
}

const componi = (modello, valori) => modello.replace(/\{(\w+)\}/g, (tutto, nome) => (Object.hasOwn(valori, nome) ? String(valori[nome]) : tutto));

/**
 * One run. Everything it touches is passed in, so the tests can use a local
 * repository, a fake queue and fast checks.
 * @returns {Promise<{ pubblicate: number, rifiutate: number }>}
 * @throws when something other than a change is wrong; the open rows are waiting again
 */
export async function pubblicaContenuti({ coda, git, controlla, aggiornaPacchetti = async () => {}, archivio, radice, testi, origineFoto, applicatori = APPLICATORI, oggi = oggiInItalia(), fetchImpl = fetch, log = console.log }) {
  const righe = await coda.prendi();
  const aperte = new Set(righe.map((r) => r.id));
  const conto = { pubblicate: 0, rifiutate: 0 };
  let baseSana = false;
  log(`${righe.length} change(s) waiting`);

  const chiudi = async (riga, stato, dettagli) => {
    await coda.chiudi(riga.id, stato, dettagli);
    aperte.delete(riga.id);
    conto[stato === 'pubblicata' ? 'pubblicate' : 'rifiutate'] += 1;
    log(`${riga.id} ${riga.tipo}: ${stato}`);
  };
  const motivo = (errore) => errore.testo ?? componi(testi[`area.pubblica.rifiuto.${errore.chiave}`] ?? errore.chiave, errore.valori);
  const allinea = async () => {
    if (await git.allinea()) await aggiornaPacchetti();
  };

  async function gruppo(insieme) {
    for (let tentativo = 1; tentativo <= TENTATIVI; tentativo += 1) {
      await allinea();
      const lavoro = mkdtempSync(join(tmpdir(), 'pubblica-'));
      try {
        const ctx = { radice, archivio, lavoro, daArchiviare: new Map(), oggi, modelloAlt: testi['quadri.alt_default'], origineFoto, fetchImpl };
        const applicate = [];
        const rifiutate = [];
        for (const riga of insieme) {
          try {
            applicate.push({ riga, avvisi: (await applicatori[riga.tipo](riga, ctx)) ?? [] });
          } catch (errore) {
            if (!(errore instanceof ErroreModifica)) throw errore;
            rifiutate.push({ riga, esito: motivo(errore) });
          }
        }

        let sha = null;
        if (applicate.length > 0) {
          const { cambiato, fuori } = await git.prepara();
          if (fuori.length > 0) throw new Error(`not a content file, nothing pushed: ${fuori.join(', ')}`);
          if (!cambiato) {
            sha = await git.testa();
          } else {
            if (!(await controlla())) return { rotto: applicate.map((a) => a.riga), rifiutate };
            // The checks run code: look again at what they left.
            const dopo = await git.prepara();
            if (dopo.fuori.length > 0) throw new Error(`not a content file, nothing pushed: ${dopo.fuori.join(', ')}`);
            for (const [slug, file] of ctx.daArchiviare) await archivio.put(slug, file);
            const chiavi = [...new Set(applicate.map((a) => a.riga.chiave))];
            const nuovo = await git.registra(`Content: ${applicate.length} change(s) from the artist area\n\n${chiavi.map((c) => `- ${c}`).join('\n')}`);
            if (!(await git.spingi())) {
              log(`the branch moved, attempt ${tentativo} of ${TENTATIVI}`);
              continue;
            }
            sha = nuovo;
          }
        }
        for (const { riga, avvisi } of applicate) {
          await chiudi(riga, 'pubblicata', { sha, esito: avvisi.map((a) => testi[`area.pubblica.avviso.${a}`] ?? a).join(' ') || null });
        }
        for (const { riga, esito } of rifiutate) await chiudi(riga, 'rifiutata', { esito });
        return null;
      } finally {
        rmSync(lavoro, { recursive: true, force: true });
      }
    }
    throw new Error(`the branch moved ${TENTATIVI} times`);
  }

  try {
    const gruppi = righe.length > 0 ? [righe] : [];
    while (gruppi.length > 0) {
      const esito = await gruppo(gruppi.shift());
      if (!esito) continue;
      for (const { riga, esito: perche } of esito.rifiutate) await chiudi(riga, 'rifiutata', { esito: perche });
      if (!baseSana) {
        await allinea();
        if (!(await controlla())) throw new Error('the checks fail without any change: the fault is in the code');
        baseSana = true;
      }
      const { rotto } = esito;
      if (rotto.length === 1) {
        await chiudi(rotto[0], 'rifiutata', { esito: testi['area.pubblica.rifiuto.controlli'] });
      } else {
        const meta = Math.ceil(rotto.length / 2);
        gruppi.unshift(rotto.slice(0, meta), rotto.slice(meta));
      }
    }
  } catch (errore) {
    if (aperte.size > 0) await coda.rimetti([...aperte]);
    throw errore;
  }
  return conto;
}

async function main() {
  const { DB_URL, GH_TOKEN, RAMO, GITHUB_REPOSITORY, GITHUB_STEP_SUMMARY } = process.env;
  if (!Object.hasOwn(RAMI, RAMO ?? '')) throw new Error(`no publishing lane for the branch ${RAMO}`);
  if (!DB_URL) throw new Error('DB_URL is not set: add SUPABASE_DB_URL_DEV in repo Settings > Secrets');
  const radice = process.cwd();
  const inizio = Date.now();
  const conto = await pubblicaContenuti({
    coda: codaDi(DB_URL, { tipi: Object.keys(APPLICATORI) }),
    git: gitDi({ radice, ramo: RAMO, token: GH_TOKEN }),
    controlla: () => controlla((args) => esegui('npm', args, radice)),
    async aggiornaPacchetti() {
      if (!(await esegui('npm', ['ci'], radice))) throw new Error('npm ci failed');
    },
    archivio: ghArchive({ repo: GITHUB_REPOSITORY, target: RAMO }),
    radice,
    testi: parseCopy(readFileSync('docs/copy-it.md', 'utf8')),
    origineFoto: SUPABASE_PUBBLICO[RAMI[RAMO].progetto].url,
  });
  const riga = `Published ${conto.pubblicate}, refused ${conto.rifiutate}, in ${Math.round((Date.now() - inizio) / 1000)} s`;
  console.log(riga);
  if (GITHUB_STEP_SUMMARY) writeFileSync(GITHUB_STEP_SUMMARY, `${riga}\n`, { flag: 'a' });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((errore) => {
    // The message only: a database error can carry the text of a change.
    console.error(`::error::${errore.message}`);
    process.exit(1);
  });
}
