// The look of every email (0.9-T20, D380, ADR-021): the house, with its roof as the
// header, the wall as the body and the dark wood again as the footer. Pure, so
// Marina's page, the Worker, the warning Action and Supabase's templates share it.
//
// An email is written once, as plain text, by its composer. `vesti()` makes the two
// versions that leave: the HTML, built from that text, and the text with the footer.
// Everything is escaped here, so what a visitor wrote can never become markup.
// Built for mail programs: tables, inline styles, no picture and no web font. The
// <style> only adds the dark colors; a program that drops it still shows it all.

import social from '../../content/impostazioni/social.json' with { type: 'json' };

/** The keys the code reads. */
export const CHIAVI_VESTE = [
  'nome', 'sottotitolo', 'contattami', 'sito', 'note_legali', 'area', 'disiscriviti', 'disiscriviti_nota', 'perche', 'perche_artista',
  'bottone.provvisoria', 'bottone.conferma', 'bottone.offerta', 'bottone.accedi', 'bottone.richiesta', 'bottone.messaggio', 'bottone.posta', 'bottone.in_vendita', 'bottone.quadri', 'bottone.diario', 'bottone.foto', 'bottone.altro',
].map((k) => `email.veste.${k}`);

// The site's tokens (src/styles/tokens.css): mail programs do not read variables.
const COLORI = { fondo: '#e3dbd0', muro: '#f4f0ed', testo: '#522d22', legno: '#5b393e', cotto: '#ab7056', cancello: '#ab514e', intonaco: '#e4c0ae' };
const TITOLI = "Georgia,'Times New Roman',serif";
const CORPO = "'Work Sans','Segoe UI',Helvetica,Arial,sans-serif";
const ANTEPRIMA_MAX = 120;

export const pulisci = (testo) => String(testo).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---- Links ----

/** `[words](link)`, a link inside a sentence (D413): only to our own site, so nobody can hide another address behind words. */
const PAROLE = /\[([^\][\n]+)\]\((https?:\/\/[^\s<>"«»()]+)\)/g;

const LINK = /https?:\/\/[^\s<>"«»]+/g;
/** The end of a sentence is not part of its link. */
const spezza = (trovato) => {
  let url = trovato.replace(/[.,;:!?']+$/, '');
  if (url.endsWith(')') && !url.includes('(')) url = url.slice(0, -1);
  return url;
};

function leggiUrl(testo) {
  try {
    return new URL(testo);
  } catch {
    return null;
  }
}

const a = (href, testo, stile, classe) => `<a href="${pulisci(href)}" class="${classe}" style="${stile}">${testo}</a>`;

/** One of the site's own links reads as its address without the secret part; any other is shown whole, so nobody is misled. */
function linkInRiga(href, siti, parole = null) {
  const url = leggiUrl(href);
  const mostrato = url && siti.includes(url.origin) ? `${url.host}${url.pathname.replace(/\/$/, '')}` : href;
  return a(href, pulisci(parole ?? mostrato), `color:${COLORI.cancello};text-decoration:underline;word-break:break-word;overflow-wrap:anywhere`, 'link');
}

function conLink(testo, siti) {
  let fuori = '';
  let da = 0;
  for (const m of testo.matchAll(PAROLE)) {
    if (!siti.includes(leggiUrl(m[2])?.origin)) continue;
    fuori += linkNudi(testo.slice(da, m.index), siti) + linkInRiga(m[2], siti, m[1]);
    da = m.index + m[0].length;
  }
  return fuori + linkNudi(testo.slice(da), siti);
}

function linkNudi(testo, siti) {
  // A price never breaks before its €.
  const riga = testo.replace(/(\d) €/g, '$1\u00a0€');
  let html = '';
  let da = 0;
  for (const m of riga.matchAll(LINK)) {
    const href = spezza(m[0]);
    html += pulisci(riga.slice(da, m.index)) + linkInRiga(href, siti);
    da = m.index + href.length;
  }
  return html + pulisci(riga.slice(da));
}

function nomeBottone(url) {
  if (url.pathname.startsWith('/storage/')) return 'foto';
  const pagina = url.pathname.split('/')[1];
  if (pagina === 'accedi') return (url.hash.includes('&messaggio=') ? 'messaggio' : ['provvisoria', 'conferma', 'offerta', 'richiesta'].find((k) => url.hash.startsWith(`#${k}=`))) ?? 'accedi';
  // One request in Marina's inbox (0.9-T18).
  if (url.pathname.startsWith('/area-artista/posta') && url.hash) return url.hash.endsWith('/chat') ? 'messaggio' : 'posta';
  return { 'in-vendita': 'in_vendita', 'i-miei-quadri': 'quadri', diario: 'diario' }[pagina] ?? 'altro';
}

export const bottone = (href, testo) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0 4px"><tr><td class="bottone" bgcolor="${COLORI.cancello}" style="background:${COLORI.cancello};border-radius:6px">${a(href, pulisci(testo), `display:inline-block;padding:13px 22px;font-family:${CORPO};font-size:16px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none`, 'bottone-testo')}</td></tr></table>`;

/** A line that ends with a link of ours, alone or after a colon: { prima, href, nome }, or null. */
function rigaBottone(riga, siti) {
  const m = /^(?:(.*:)\s+)?(https?:\/\/[^\s<>"«»]+)$/.exec(riga);
  if (!m) return null;
  const href = spezza(m[2]);
  const url = leggiUrl(href);
  return url && siti.includes(url.origin) ? { prima: m[1] ?? '', href, nome: nomeBottone(url) } : null;
}

// ---- The body ----

export const paragrafo = (html) => `<p style="margin:0 0 18px;font-family:${CORPO};font-size:16px;line-height:26px;color:${COLORI.testo}" class="testo">${html}</p>`;

const TIPI = [
  ['cita', /^> ?/],
  ['punto', /^- /],
  // The three discounts (0.9.1-T2): only stars and dots.
  ['stelle', /^(?=[★☆])(?=[★☆ ·]+$)/],
];

/** The lines of a block, near ones of the same kind together. */
function gruppi(blocco, siti) {
  const fuori = [];
  for (const riga of blocco.split('\n')) {
    const tasto = rigaBottone(riga, siti);
    const [tipo, segno] = tasto ? ['tasto', null] : (TIPI.find(([, s]) => s.test(riga)) ?? ['testo', null]);
    const contenuto = tasto ?? (segno ? riga.replace(segno, '') : riga);
    const ultimo = fuori.at(-1);
    if (ultimo?.tipo === tipo && tipo !== 'tasto') ultimo.righe.push(contenuto);
    else fuori.push({ tipo, righe: [contenuto] });
  }
  return fuori;
}

function bloccoHtml(blocco, { siti, tx }) {
  return gruppi(blocco, siti)
    .map(({ tipo, righe }) => {
      if (tipo === 'tasto') {
        const [{ prima, href, nome }] = righe;
        return `${prima ? paragrafo(conLink(prima, siti)).replace('0 0 18px', '0') : ''}<div style="margin:0 0 18px">${bottone(href, tx(`bottone.${nome}`))}</div>`;
      }
      const html = righe.map((r) => conLink(r, siti));
      if (tipo === 'punto') return `<ul style="margin:0 0 18px;padding:0 0 0 22px;font-family:${CORPO};font-size:16px;line-height:26px;color:${COLORI.testo}" class="testo">${html.map((r) => `<li style="margin:0 0 4px">${r}</li>`).join('')}</ul>`;
      if (tipo === 'stelle') return `<p style="margin:0 0 6px;text-align:center;font-family:${CORPO};font-size:30px;line-height:38px;color:${COLORI.cotto};white-space:nowrap" aria-hidden="true">${html.join('<br>')}</p>`;
      if (tipo === 'cita') return `<blockquote style="margin:0 0 18px;padding:2px 0 2px 14px;border-left:3px solid ${COLORI.cotto}">${paragrafo(html.join('<br>')).replace('0 0 18px', '0')}</blockquote>`;
      return paragrafo(html.join('<br>'));
    })
    .join('');
}

/** What the inbox shows beside the subject: the first lines after the greeting. */
function anteprima(corpo) {
  const righe = corpo.split('\n').map((r) => r.trim()).filter((r) => r && !(r.length < 80 && r.endsWith(',')));
  const testo = righe.join(' ').replace(LINK, '').replace(/\s+/g, ' ').trim();
  return Array.from(testo).slice(0, ANTEPRIMA_MAX).join('');
}

// ---- The house ----

// A gable, a wall and a door, drawn with borders. Outlook on Windows cannot, and skips it.
const CASETTA = `<div style="mso-hide:all;width:44px;margin:0 auto 10px" aria-hidden="true"><div style="width:0;height:0;margin:0 auto;border-left:22px solid transparent;border-right:22px solid transparent;border-bottom:16px solid ${COLORI.cotto};font-size:0;line-height:0"></div><div style="width:32px;height:20px;margin:0 auto;background:${COLORI.muro};font-size:0;line-height:0"><div style="width:8px;height:13px;margin:0 auto;border-top:7px solid ${COLORI.muro};background:${COLORI.cancello};font-size:0;line-height:0"></div></div></div>`;

const SCURO = `:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (max-width:480px){.riempi{padding-left:20px !important;padding-right:20px !important}.fuori{padding:0 !important}}
@media (prefers-color-scheme:dark){
.fondo{background:#1f1512 !important}
.muro{background:#33231f !important}
.testo{color:#f4f0ed !important}
.link{color:#f0b9a0 !important}
}`;

/**
 * The page around a body.
 * @param {{ lingua?: string, oggetto?: string, vista?: string, corpo: string, piede: { perche: string, link: [string, string][], nota?: string }, tx: (chiave: string) => string }} parti
 *   `corpo` is HTML already escaped; `piede.link`: [address, words]
 */
export function casa({ oggetto = '', vista = '', corpo, piede, tx }) {
  const chiaro = `font-family:${CORPO};font-size:14px;line-height:22px;color:${COLORI.muro}`;
  const links = piede.link.map(([href, testo]) => a(href, pulisci(testo), `display:inline-block;padding:9px 10px;color:${COLORI.muro};font-weight:600;text-decoration:underline`, 'piede-link')).join(' ');
  return `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${pulisci(oggetto)}</title>
<style>${SCURO}</style>
</head>
<body class="fondo" style="margin:0;padding:0;background:${COLORI.fondo}">
${vista ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${pulisci(vista)}</div>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fondo" bgcolor="${COLORI.fondo}" style="background:${COLORI.fondo}"><tr><td align="center" class="fuori" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px">
<tr><td align="center" class="riempi" bgcolor="${COLORI.legno}" style="background:${COLORI.legno};border-bottom:6px solid ${COLORI.cotto};padding:22px 32px 18px">${CASETTA}<div style="font-family:${TITOLI};font-size:26px;line-height:32px;color:${COLORI.muro}">${pulisci(tx('nome'))}</div><div style="font-family:${CORPO};font-size:14px;line-height:20px;color:${COLORI.intonaco}">${pulisci(tx('sottotitolo'))}</div></td></tr>
<tr><td class="riempi muro" bgcolor="${COLORI.muro}" style="background:${COLORI.muro};padding:30px 32px 14px">${corpo}</td></tr>
<tr><td align="center" class="riempi" bgcolor="${COLORI.legno}" style="background:${COLORI.legno};border-top:6px solid ${COLORI.cotto};padding:20px 32px 24px"><div style="${chiaro}">${pulisci(piede.perche)}</div><div style="${chiaro};padding:6px 0">${links}</div>${piede.nota ? `<div style="${chiaro};font-size:13px;line-height:20px;color:${COLORI.intonaco}">${pulisci(piede.nota)}</div>` : ''}</td></tr>
</table>
</td></tr></table>
</body>
</html>
`;
}

/** The footer of an email: `ferma` is the link that stops the news; without `perche`, the reason that fits a request. */
export function piedeDi({ per = 'persona', sito, ferma, perche }, tx) {
  if (per === 'artista') return { perche: perche ?? tx('perche_artista'), link: [[`${sito}/area-artista/`, tx('area')], [`${sito}/`, tx('sito')]] };
  return {
    perche: perche ?? tx('perche'),
    link: [[`${sito}/contatti/`, tx('contattami')], ...social.filter((s) => !s.segnaposto).map((s) => [s.url, s.etichetta]), [`${sito}/note-legali/`, tx('note_legali')], [ferma, tx('disiscriviti')]],
    // A newsletter has its own reason, and stopping it is plain.
    nota: perche ? undefined : tx('disiscriviti_nota'),
  };
}

export const parole = (testi) => (chiave) => String(testi[`email.veste.${chiave}`] ?? '');

/**
 * The two versions of an email, from its plain text.
 * @param {{ subject: string, text: string }} email
 * @param {{ per?: 'persona' | 'artista', sito: string, ferma?: string, perche?: string, altriSiti?: string[] }} modo
 *   `sito`: the origin of the footer's links; `altriSiti`: other origins whose links may be buttons
 * @returns {{ subject: string, text: string, html: string }}
 */
export function vesti({ subject, text }, modo, testi) {
  const tx = parole(testi);
  const siti = [modo.sito, ...(modo.altriSiti ?? [])];
  const corpo = String(text).replace(/\r\n?/g, '\n').trim();
  const piede = piedeDi(modo, tx);
  const html = casa({
    oggetto: subject,
    vista: anteprima(corpo.replace(PAROLE, '$1')),
    corpo: corpo.split(/\n{2,}/).map((b) => bloccoHtml(b, { siti, tx })).join('\n'),
    piede,
    tx,
  });
  const coda = ['--', piede.perche, ...piede.link.map(([href, nome]) => `${nome}: ${href}`), piede.nota].filter(Boolean).join('\n');
  const nudo = corpo.replace(PAROLE, (tutto, parole, href) => (siti.includes(leggiUrl(href)?.origin) ? `${parole}: ${href}` : tutto));
  return { subject, text: `${nudo}\n\n${coda}\n`, html };
}
