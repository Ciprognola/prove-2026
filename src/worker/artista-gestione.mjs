// The gestore's links and costs, /api/artista/gestione* (0.9.5-T1, ADR-026). On his
// menu, open to Marina too. The gate of artista-handler.mjs has checked the role.
//
//   GET  /gestione                → { campagne, spese, vendite }, see src/lib/gestione.mjs
//   POST /gestione/link           ← { codice, nome, pagina, canale, a_pagamento }; 409 `doppia`
//   POST /gestione/spesa          ← { id, giorno, importo_eur, codice | null, voce | null }; the same id corrects it
//   POST /gestione/spesa/elimina  ← { id }
import { erroreLink, erroreSpesa } from '../lib/gestione.mjs';
import { uuidValido } from '../lib/posta.mjs';
import { oggiInItalia } from '../lib/visite.mjs';
import { PROJECT_REF, SECRET_ENV_NAME, jsonResponse } from './api-common.mjs';

const risposta = (status, body) => jsonResponse(status, body, { 'Cache-Control': 'no-store' });
const rpc = ({ rest, scrivi, json }, nome, corpo = {}) => json(`${rest}/rpc/${nome}`, { method: 'POST', headers: scrivi, body: JSON.stringify(corpo) });

const leggi = async (ctx) => risposta(200, await rpc(ctx, 'leggi_gestione'));

async function creaLink(ctx) {
  const { codice, nome, pagina, canale, a_pagamento } = ctx.body;
  if (erroreLink(ctx.body, ctx.deps.quadri ?? {})) return risposta(400, { errore: 'dati' });
  await rpc(ctx, 'crea_campagna', { p_codice: codice, p_nome: nome.trim(), p_pagina: pagina, p_canale: canale, p_a_pagamento: a_pagamento });
  return risposta(200, { ok: true });
}

async function scriviSpesa(ctx) {
  const { id, giorno, importo_eur, codice = null, voce = null } = ctx.body;
  if (!uuidValido(id) || erroreSpesa({ giorno, importo_eur, codice, voce }, oggiInItalia(new Date(ctx.now())))) return risposta(400, { errore: 'dati' });
  await rpc(ctx, 'scrivi_spesa', { p_id: id, p_giorno: giorno, p_importo: importo_eur, p_codice: codice, p_voce: voce?.trim() ?? null });
  return risposta(200, { ok: true });
}

async function eliminaSpesa(ctx) {
  if (!uuidValido(ctx.body.id)) return risposta(400, { errore: 'dati' });
  await rpc(ctx, 'elimina_spesa', { p_id: ctx.body.id });
  return risposta(200, { ok: true });
}

export const ROTTE_GESTIONE = [
  { metodo: 'GET', percorso: '/api/artista/gestione', gestisci: leggi },
  { metodo: 'POST', percorso: '/api/artista/gestione/link', gestisci: creaLink },
  { metodo: 'POST', percorso: '/api/artista/gestione/spesa', gestisci: scriviSpesa },
  { metodo: 'POST', percorso: '/api/artista/gestione/spesa/elimina', gestisci: eliminaSpesa },
];

/**
 * Remembers which campaign brought a stored request. After the answer and on its
 * own: a request is never lost, or late, because of an advertisement.
 * @param {{ tipo: 'acquisto' | 'commissione', richiesta: string, campagna: string }} dati `campagna`: checked by codiceCampagna()
 */
export async function segnaCampagna({ tipo, richiesta, campagna }, env, { fetchImpl = globalThis.fetch } = {}) {
  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  try {
    const res = await fetchImpl(`https://${PROJECT_REF[target]}.supabase.co/rest/v1/rpc/segna_campagna`, {
      method: 'POST',
      headers: { apikey: env[SECRET_ENV_NAME[target]], 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_tipo: tipo, p_richiesta: richiesta, p_campagna: campagna }),
    });
    if (!res.ok) console.error('campagna non segnata');
  } catch {
    console.error('campagna non segnata');
  }
}
