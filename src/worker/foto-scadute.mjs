// Deletes the photos of commissions past their year (0.9-T6, D369, ADR-020). The
// database decides which (`pulisci_richieste`, every night) and lists their paths;
// only the Worker can delete a file of the Storage. Started by the database's timer
// with the emails; the preview of a branch never deletes. Nothing is logged but a failure.
import { PROJECT_REF, SECRET_ENV_NAME } from './api-common.mjs';
import { BUCKET_FOTO, TIMEOUT_MS } from './email.mjs';

/** Never throws: what fails stays on the list for the next call. */
export async function togliFotoScadute(env, { fetchImpl = globalThis.fetch } = {}) {
  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  const secret = env[SECRET_ENV_NAME[target]];
  if (!env.PRINCIPALE || !secret) return;
  const progetto = `https://${PROJECT_REF[target]}.supabase.co`;
  const chiedi = async (method, percorso, corpo) => {
    const res = await fetchImpl(`${progetto}${percorso}`, {
      method,
      headers: { apikey: secret, 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`risposta ${res.status}`);
    const testo = await res.text();
    return testo ? JSON.parse(testo) : null;
  };
  try {
    const percorsi = await chiedi('POST', '/rest/v1/rpc/prendi_foto_da_togliere', {});
    if (!percorsi?.length) return;
    await chiedi('DELETE', `/storage/v1/object/${BUCKET_FOTO}`, { prefixes: percorsi });
    await chiedi('POST', '/rest/v1/rpc/segna_foto_tolte', { p_percorsi: percorsi });
  } catch {
    console.error('foto scadute non cancellate');
  }
}
