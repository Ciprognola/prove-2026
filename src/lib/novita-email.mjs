// The words of the news emails (0.8-T6, D311, D312, ADR-017): pure, so Marina's
// page shows a letter exactly as the Worker sends it, in the layout of every email of
// the site (veste-email.mjs). Each has its link to stop, in the text and in the `List-Unsubscribe`
// headers, which mail programs turn into a button (RFC 8058: one tap, no page).
import { componi } from './account.mjs';
import { formatPrezzo } from './quadro-dettagli.mjs';
import { vesti } from './veste-email.mjs';

export const OGGETTO_MAX = 150;
export const TESTO_MAX = 10_000;
/** In place of the secret, in what is sent or shown only to Marina. */
export const GETTONE_PROVA = 'prova';

const CAMBI = ['vendita', 'libero', 'prezzo'];

/** Every `email.novita.*` key the code reads. */
export const CHIAVI_NOVITA = [
  'saluto', 'firma',
  'cuori.oggetto', 'cuori.oggetto_piu', 'cuori.intro', 'cuori.link', 'cuori.perche',
  ...CAMBI.map((c) => `cuori.${c}`), 'cuori.vendita_senza_prezzo', 'cuori.libero_senza_prezzo',
  'lettera.perche', 'prova.oggetto',
].map((k) => `email.novita.${k}`).concat(['oggetto', 'intro', 'codice', 'con_account', 'senza_account', 'resta', 'altri'].map((k) => `email.sconti.novita.${k}`));

/** The page's link. The secret is after the `#`, which browsers never send to a server. */
export const linkFerma = (origin, gettone) => `${origin}/newsletter/#ferma=${gettone}`;

/** The secret of the link /newsletter/ was opened with, or null. */
export function leggiLinkNovita(url) {
  return /^#ferma=([0-9a-f-]{36}|prova|[\w-]+\.[\w-]{43})$/.exec(new URL(url).hash)?.[1] ?? null;
}

/** Letters as Marina wrote them, without spaces around and with plain line ends. */
export function pulisciLettera({ oggetto, testo }) {
  return {
    oggetto: String(oggetto ?? '').replace(/\s+/g, ' ').trim(),
    testo: String(testo ?? '').replace(/\r\n?/g, '\n').trim(),
  };
}

/** The first thing wrong with a letter to send, or null: 'oggetto' or 'testo'. */
export function erroreLettera({ oggetto, testo }) {
  if (oggetto.length < 1 || oggetto.length > OGGETTO_MAX) return 'oggetto';
  if (testo.length < 1 || testo.length > TESTO_MAX) return 'testo';
  return null;
}

function rigaCambio({ cambio, titolo, prezzo, da }, tx) {
  const senza = prezzo === null || prezzo === undefined;
  return `- ${tx(`cuori.${cambio}${senza ? '_senza_prezzo' : ''}`, { titolo, ...(senza ? {} : { prezzo: formatPrezzo(Number(prezzo)) }), ...(da ? { da: formatPrezzo(Number(da)) } : {}) })}`;
}

/**
 * One email.
 * @param {{ tipo: 'conferma' | 'cuori' | 'lettera', email: string, gettone: string, oggetto?: string | null, testo?: string | null, cambi?: any }} riga a row of `prendi_novita`; `conferma` is the first email, with `cambi` { codice, con_account } (0.9-T4)
 * @returns {{ to: string, subject: string, text: string, html: string, headers: Record<string, string> }}
 */
export function componiNovita(riga, testi, origin) {
  const { tipo, email, gettone } = riga;
  const tx = (chiave, valori) => componi(testi[`email.novita.${chiave}`], valori);
  const ferma = linkFerma(origin, gettone);
  let subject;
  let blocchi;
  if (tipo === 'cuori') {
    const { cambi } = riga;
    subject = cambi.length === 1 ? tx('cuori.oggetto', { titolo: cambi[0].titolo }) : tx('cuori.oggetto_piu');
    blocchi = [tx('saluto'), tx('cuori.intro'), cambi.map((c) => rigaCambio(c, tx)).join('\n'), tx('cuori.link', { link: `${origin}/in-vendita/` }), tx('firma')];
  } else if (tipo === 'conferma') {
    const { codice, con_account: conAccount } = riga.cambi;
    const sc = (chiave, valori) => componi(testi[`email.sconti.novita.${chiave}`], valori);
    subject = sc('oggetto');
    blocchi = [tx('saluto'), sc('intro'), sc('codice', { codice }), sc(conAccount ? 'con_account' : 'senza_account', { link: `${origin}/accedi/` })];
    if (!conAccount) blocchi.push(sc('resta'));
    blocchi.push(sc('altri', { quadri: `${origin}/i-miei-quadri/`, diario: `${origin}/diario/` }), tx('firma'));
  } else {
    subject = riga.oggetto;
    blocchi = [riga.testo];
  }
  // The footer says why it came and has the link that stops this kind of news at once.
  const piede = { sito: origin, ferma, perche: tx(tipo === 'cuori' ? 'cuori.perche' : 'lettera.perche') };
  return {
    to: email,
    ...vesti({ subject, text: blocchi.join('\n\n') }, piede, testi),
    headers: { 'List-Unsubscribe': `<${origin}/api/novita/ferma?g=${gettone}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
}
