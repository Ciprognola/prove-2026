// Pure rules of the visit counts (0.8-T5, D184, D309, ADR-016), shared by the
// page that counts, the Worker that checks and the gestore's view. No DOM, no network.
//
// Only totals exist: nothing here makes, keeps or needs an id of the visitor.

/** The pages that are counted: every public page under src/pages. */
export const PAGINE = ['home', 'ingresso', 'i-miei-quadri', 'in-vendita', 'dimmi-il-tuo-quadro', 'diario', 'contatti', 'newsletter', 'accedi', 'note-legali'];

/** The source of a visit with no other site before it: typed, a bookmark, an app. */
export const DIRETTO = 'diretto';
/** What the database calls the keys past its daily limit; also a source that cannot be read. */
export const ALTRO = 'altro';
/** In `richiesta-provenienza` a campaign is `da/<codice>`; a host never has a slash. */
const CAMPAGNA = 'da/';

/** The longest period the gestore can ask for, in days. */
export const GIORNI_MAX = 366;

const HOST = /^(?=.{4,100}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const CODICE = /^[a-z0-9][a-z0-9._-]{0,39}$/;
const BOT = /(?<!cu)bot|crawl|spider|slurp|headless|lighthouse|pagespeed|externalhit|preview|python|curl|wget|axios|node-fetch/i;

/** Programs that say what they are; a browser always sends something. */
export const èBot = (userAgent) => !userAgent || BOT.test(userAgent);

/** The key of a page from its path, or null for one that is not counted. */
export function paginaDaPercorso(percorso) {
  const nome = String(percorso).replace(/^\/|\/$/g, '');
  return PAGINE.includes(nome) ? nome : null;
}

/** The apps and second addresses of sites that send many visitors → the one name they count under. */
const STESSO_SITO = {
  'com.facebook.katana': 'facebook.com',
  'com.instagram.android': 'instagram.com',
  'com.google.android.googlequicksearchbox': 'google.com',
  'com.google.android.gm': 'mail.google.com',
  'com.whatsapp': 'whatsapp.com',
  'web.whatsapp.com': 'whatsapp.com',
  'wa.me': 'whatsapp.com',
};

/** One name for the addresses the same site uses (m.facebook.com, google.it), or null when it is not a host. */
export function normalizzaHost(host) {
  if (typeof host !== 'string') return null;
  const h = host.toLowerCase().replace(/^(www|m|l|lm)\.(?=.+\.)/, '');
  if (!HOST.test(h)) return null;
  if (Object.hasOwn(STESSO_SITO, h)) return STESSO_SITO[h];
  return h.replace(/^(google|pinterest)\.[a-z]{2,3}(\.[a-z]{2})?$/, '$1.com');
}

/**
 * Where a page was opened from: a host, 'diretto', or null from this site itself.
 * Only the host is read: the address of the other page may say something about the visitor.
 */
export function provenienza(referrer, host) {
  if (!referrer) return DIRETTO;
  try {
    const da = new URL(referrer).hostname;
    return da === host ? null : (normalizzaHost(da) ?? ALTRO);
  } catch {
    return ALTRO;
  }
}

/** What a browser says is the campaign of its visit → a code, or null. */
export const codiceCampagna = (valore) => (typeof valore === 'string' && CODICE.test(valore) ? valore : null);

/** The campaign code of `?da=`, or null. */
export function campagna(search) {
  const codice = new URLSearchParams(search).get('da')?.trim().toLowerCase() ?? '';
  return CODICE.test(codice) ? codice : null;
}

/**
 * The visit this page belongs to. A visit starts when a tab arrives from
 * outside, on another day, or with another campaign.
 * @param {{ giorno: string, da: string | null, campagna: string | null } | null} salvata what the tab remembers
 * @param {{ giorno: string, da: string | null, campagna: string | null }} ora what this page says
 * @returns {{ visita: { giorno: string, da: string | null, campagna: string | null }, nuova: boolean }}
 */
export function visitaDellaPagina(salvata, ora) {
  if (salvata && salvata.giorno === ora.giorno && (!ora.campagna || ora.campagna === salvata.campagna)) return { visita: salvata, nuova: false };
  // From this site, in a tab that remembers nothing: a link opened in a new tab, not a new visit.
  if (!salvata && ora.da === null && !ora.campagna) return { visita: ora, nuova: false };
  return { visita: { giorno: ora.giorno, da: ora.da ?? salvata?.da ?? DIRETTO, campagna: ora.campagna ?? (ora.da === null ? (salvata?.campagna ?? null) : null) }, nuova: true };
}

/** Another site's host, or one of our two words; never this site's own address. */
function fonteValida(da, host) {
  if (da === DIRETTO || da === ALTRO) return da;
  const h = normalizzaHost(da);
  return h && h !== normalizzaHost(host) ? h : null;
}

/**
 * What a message of the page adds to the counts, as `conta` takes it. Anything
 * the site does not publish, or that is not a host or a code, is left out.
 * @param {Record<string, unknown>} corpo { pagina?, quadro?, visita?, richiesta?, da?, campagna? }
 * @param {{ quadri: Record<string, unknown>, host: string }} sito `quadri`: the published paintings by slug
 */
export function vociDaCorpo(corpo, { quadri, host }) {
  const voci = [];
  const metti = (tipo, chiave) => voci.push({ tipo, chiave });
  if (PAGINE.includes(corpo.pagina)) metti('pagina', corpo.pagina);
  if (typeof corpo.quadro === 'string' && Object.hasOwn(quadri, corpo.quadro)) metti('quadro', corpo.quadro);
  const da = fonteValida(corpo.da, host);
  const codice = codiceCampagna(corpo.campagna);
  if (corpo.visita === true) {
    metti('provenienza', da ?? ALTRO);
    if (codice) metti('campagna', codice);
  }
  if (corpo.richiesta === true) {
    if (da) metti('richiesta-provenienza', da);
    if (codice) metti('richiesta-provenienza', CAMPAGNA + codice);
  }
  return voci;
}

/** What someone types as a campaign's name → its code ("Volantino di Natale" → "volantino-di-natale"), or null. */
export function codiceDaNome(nome) {
  const codice = nome
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-|-$/g, '');
  return CODICE.test(codice) ? codice : null;
}

// ---- The gestore's view ----

const MS_GIORNO = 86_400_000;
const inMs = (giorno) => Date.parse(`${giorno}T00:00:00Z`);
const inGiorno = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Today in Italy, as the database counts it: `YYYY-MM-DD`. */
export const oggiInItalia = (ora) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ora);

export const giornoValido = (g) => typeof g === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(g) && !Number.isNaN(inMs(g)) && inGiorno(inMs(g)) === g;

/** True for two real days in order, at most a year apart. */
export const periodoValido = (da, a) => giornoValido(da) && giornoValido(a) && da <= a && (inMs(a) - inMs(da)) / MS_GIORNO < GIORNI_MAX;

/** The first and last day of a ready-made period; '12m' starts on the first of a month, so its columns are whole months. */
export function periodo(quale, oggi) {
  if (quale === '12m') {
    const [anno, mese] = oggi.split('-').map(Number);
    return { da: inGiorno(Date.UTC(anno, mese - 12, 1)), a: oggi };
  }
  return { da: inGiorno(inMs(oggi) - (Number(quale) - 1) * MS_GIORNO), a: oggi };
}

/** The days just before a period, as many as it has. */
export function periodoPrima(da, a) {
  const giorni = (inMs(a) - inMs(da)) / MS_GIORNO + 1;
  return { da: inGiorno(inMs(da) - giorni * MS_GIORNO), a: inGiorno(inMs(da) - MS_GIORNO) };
}

/** A month that ends on this day: with nothing in it, the site was not counting yet. */
export const meseFinoA = (giorno) => ({ da: inGiorno(inMs(giorno) - 30 * MS_GIORNO), a: giorno });

/** Under this many a percentage says more than the numbers do. */
const PERCENTO_DA = 20;

/** How a total moved from the days before. */
export function confronto(n, prima) {
  const differenza = n - prima;
  return {
    verso: differenza > 0 ? 'su' : differenza < 0 ? 'giu' : 'pari',
    differenza: Math.abs(differenza),
    percento: prima >= PERCENTO_DA && differenza !== 0 ? Math.round((Math.abs(differenza) / prima) * 100) : null,
  };
}

const somma = (voci) => voci.reduce((s, v) => s + v.n, 0);

/** The three totals that are compared between two periods. */
export function totaliDi(totali) {
  const di = (tipo) => somma(totali.filter((t) => t.tipo === tipo));
  return { visite: di('provenienza'), guardati: di('quadro'), inviate: di('richiesta') };
}

/** The columns of the chart: a day each up to two months, then a month each; empty ones too. */
export function colonne(giorni, da, a) {
  const perMese = (inMs(a) - inMs(da)) / MS_GIORNO >= 62;
  const chiave = (giorno) => (perMese ? giorno.slice(0, 7) : giorno);
  const somme = new Map();
  for (let ms = inMs(da); ms <= inMs(a); ms += MS_GIORNO) somme.set(chiave(inGiorno(ms)), 0);
  for (const { giorno, tipo, n } of giorni) {
    if (tipo === 'provenienza' && somme.has(chiave(giorno))) somme.set(chiave(giorno), somme.get(chiave(giorno)) + n);
  }
  return { perMese, colonne: [...somme].map(([quando, n]) => ({ quando, n })) };
}

const perNumero = (a, b) => b.n - a.n || (b.richieste ?? 0) - (a.richieste ?? 0) || a.chiave.localeCompare(b.chiave);

/** The numbers the page shows, from what `leggi_conteggi` answers. */
export function riepilogo({ totali, giorni }, da, a) {
  const di = (tipo) => totali.filter((t) => t.tipo === tipo).map(({ chiave, n }) => ({ chiave, n }));
  /** Counts of before a site's names were put together still add up. */
  const unite = (voci) => {
    const righe = new Map();
    for (const { chiave, n } of voci) {
      const nome = normalizzaHost(chiave) ?? chiave;
      righe.set(nome, (righe.get(nome) ?? 0) + n);
    }
    return [...righe].map(([chiave, n]) => ({ chiave, n }));
  };
  const portate = di('richiesta-provenienza');
  /** The visits of each key with the requests they brought, which may come from a visit of an earlier day. */
  const conRichieste = (visite, richieste) => {
    const righe = new Map(visite.map((v) => [v.chiave, { ...v, richieste: 0 }]));
    for (const { chiave, n } of richieste) righe.set(chiave, { chiave, n: righe.get(chiave)?.n ?? 0, richieste: n });
    return [...righe.values()].sort(perNumero);
  };
  const pagine = di('pagina').sort(perNumero);
  const quadri = di('quadro').sort(perNumero);
  const richieste = di('richiesta').sort(perNumero);
  return {
    ...totaliDi(totali),
    ...colonne(giorni, da, a),
    pagine,
    quadri,
    richieste,
    provenienze: conRichieste(unite(di('provenienza')), unite(portate.filter((r) => !r.chiave.startsWith(CAMPAGNA)))),
    campagne: conRichieste(di('campagna'), portate.filter((r) => r.chiave.startsWith(CAMPAGNA)).map((r) => ({ ...r, chiave: r.chiave.slice(CAMPAGNA.length) }))),
  };
}

/** A round top for the chart's scale, never under 4, and even: half of it is a whole number of visits too. */
export function tettoScala(massimo) {
  const base = 10 ** Math.floor(Math.log10(Math.max(massimo, 1)));
  return [1, 2, 3, 4, 5, 6, 8, 10].map((k) => k * base).find((v) => v >= Math.max(4, massimo) && v % 2 === 0);
}
