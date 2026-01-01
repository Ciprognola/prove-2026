// Before a form gives an account to a new email: does this one have an account
// already (0.7-T14, D301; every form since 0.9-T15, D373)? Then its owner signs in.
// This tells a visitor that the email is known, which the PO accepted, so an
// address is told only a few times an hour, counted over all the forms together.
import { createMemoryRateLimiter } from './api-common.mjs';

/** How often one address can be told that an email has an account. */
const limiteAccesso = createMemoryRateLimiter({ max: 5, windowMs: 60 * 60 * 1000 });

/**
 * @param {{ fetchImpl: typeof fetch, base: string, secret: string, email: string, clientIp: string, ora: number, rateLimiter?: ReturnType<typeof createMemoryRateLimiter> }} campi
 *   `base`: the project's `/rest/v1`
 * @returns {Promise<'no' | 'accesso' | 'limite'>} 'accesso': the email has an account; 'limite': this address was told too often
 *   Throws when it cannot be known.
 */
export async function accessoRichiesto({ fetchImpl, base, secret, email, clientIp, ora, rateLimiter = limiteAccesso }) {
  if (!rateLimiter.check(clientIp, ora)) return 'limite';
  const res = await fetchImpl(`${base}/rpc/email_con_account`, {
    method: 'POST',
    headers: { apikey: secret, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_email: email }),
  });
  const esito = res.ok ? await res.json() : null;
  if (typeof esito !== 'boolean') throw new Error('account');
  if (!esito) return 'no';
  rateLimiter.record(clientIp, ora);
  return 'accesso';
}
