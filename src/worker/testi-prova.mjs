// Test fixture: the Italian strings the Worker would get from the build, read straight
// from docs/copy-it.md so the email tests use the real wording.
import { readFileSync } from 'node:fs';
import { parseCopy } from '../lib/copy-parse.mjs';

export const TESTI = parseCopy(readFileSync(new URL('../../docs/copy-it.md', import.meta.url), 'utf8'));

export const ENV_EMAIL = { RESEND_API_KEY: 're_test_key', EMAIL_ARTISTA: 'info@marinaesempio.com' };

/** A fake Resend (and photo signing) layer over a Supabase fake: records the email posts, answers the sign call. */
export function conEmail(fetchBase, { resendStatus = 200, resendThrows = false, signOk = true } = {}) {
  const emails = [];
  const signs = [];
  const fetchImpl = async (url, options = {}) => {
    const u = String(url);
    if (u.startsWith('https://api.resend.com/')) {
      emails.push({ url: u, options, body: JSON.parse(options.body) });
      if (resendThrows) throw new Error('network down');
      return new Response('{}', { status: resendStatus });
    }
    if (u.includes('/storage/v1/object/sign/')) {
      signs.push({ url: u, options });
      return signOk
        ? new Response(JSON.stringify({ signedURL: '/object/sign/foto-commissioni/x.jpg?token=T' }), { status: 200 })
        : new Response('{}', { status: 500 });
    }
    return fetchBase(url, options);
  };
  return { fetchImpl, emails, signs };
}

/** A `waitUntil` that keeps what it was given, for the test to await. */
export function makeWaitUntil() {
  const tasks = [];
  return { waitUntil: (p) => tasks.push(p), settle: () => Promise.all(tasks), tasks };
}
