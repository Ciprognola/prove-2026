// The publishing queue of the artist area (0.7-T4, ADR-013), shared by every
// task that publishes something. The Worker never writes to the repository: it
// stores the change in `modifiche_contenuti` and starts the GitHub Action
// `pubblica-contenuti.yml`, which validates, commits and pushes.
//
// The branch is fixed at build time. Only `dev` has a lane until the launch, so
// a production build stores the change and starts nothing.
//
// The token (runtime secret GITHUB_TOKEN_CONTENUTI) can start and cancel
// workflow runs and nothing else. Without it, or when GitHub does not answer,
// the change stays stored and the nightly run publishes it.
import { statoMostrato } from '../lib/pubblicazione.mjs';

export const REPO = 'utente/sito-prova';
export const WORKFLOW = 'pubblica-contenuti.yml';
const RAMO = { dev: 'dev' };
const ATTESA_MS = 8000;
const CAMPI = 'id,creato_il,tipo,chiave,dati,stato,esito,commit_sha,aggiornata_il';

/** Starts the Action. True only when GitHub accepted the start; never throws. */
export async function avviaPubblicazione(env, { fetchImpl = globalThis.fetch } = {}) {
  const ramo = RAMO[env.TARGET];
  const token = env.GITHUB_TOKEN_CONTENUTI;
  if (!ramo || !token) return false;
  try {
    const res = await fetchImpl(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'content-publisher',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify({ ref: ramo }),
      signal: AbortSignal.timeout(ATTESA_MS),
    });
    if (!res.ok) console.error(`publishing start refused: ${res.status}`);
    return res.ok;
  } catch {
    console.error('publishing start failed');
    return false;
  }
}

/** A stored row as the pages use it: with `mostra`, the state Marina sees. */
const conMostra = (env) => (riga) => ({ ...riga, mostra: statoMostrato(riga, { sha: env.BUILD_SHA, data: env.BUILD_DATA }) });

/**
 * Stores the changes and starts the Action.
 * @param {object} ctx the route's context (artista-handler.mjs)
 * @param {{ tipo: string, chiave: string, dati: object }[]} modifiche already validated
 * @returns {Promise<{ modifiche: object[], avviata: boolean }>} `avviata: false`: stored, published by the nightly run
 * @throws ErroreSupabase when they could not be stored
 */
export async function pubblica(ctx, modifiche) {
  const righe = await ctx.json(`${ctx.rest}/modifiche_contenuti?select=${CAMPI}`, {
    method: 'POST',
    headers: { ...ctx.scrivi, Prefer: 'return=representation' },
    body: JSON.stringify(modifiche.map(({ tipo, chiave, dati }) => ({ autore_id: ctx.utente.id, tipo, chiave, dati }))),
  });
  const avviata = await avviaPubblicazione(ctx.env, ctx.deps);
  return { modifiche: righe.map(conMostra(ctx.env)), avviata };
}

/** The latest changes of these kinds, newest first, each with `mostra`. */
export async function leggiModifiche(ctx, { tipi, limite = 30 }) {
  const righe = await ctx.json(
    `${ctx.rest}/modifiche_contenuti?select=${CAMPI}&tipo=in.(${tipi.map(encodeURIComponent).join(',')})&order=creato_il.desc,id.desc&limit=${limite}`,
    { headers: ctx.leggi },
  );
  return righe.map(conMostra(ctx.env));
}
