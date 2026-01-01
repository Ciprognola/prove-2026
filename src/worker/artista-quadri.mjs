// The paintings editor's endpoints (0.7-T4, D246, ADR-013), behind the artist
// area's gate (artista-handler.mjs).
//
//   GET  /api/artista/quadri           → { quadri, modifiche }
//   GET  /api/artista/quadri/intera?slug=… → the painting's whole photo, for the framing
//   POST /api/artista/quadri/foto      ← the photo's bytes → { percorso }
//   POST /api/artista/quadri/modifica  ← { chiave, dati }  → { modifica, avviata }
//   POST /api/artista/quadri/nuovo     ← { dati }          → { modifica, avviata }
//
// The paintings come from the build (`deps.editor`), with the changes the site
// does not show yet applied on top, so the editor always opens on the latest
// values. Nothing is written to the repository from here: a change is stored and
// the Action publishes it (pubblica.mjs).
import { FORMATI_FOTO, MAX_BYTE_FOTO, PERCORSO_FOTO, QUADRO_NUOVO, SLUG, applicaCampi, oggiInItalia, slugify, uniqueSlug, validaCampi } from '../lib/editor-quadri.mjs';
import { BYTE_INTESTAZIONE, riconosci } from '../lib/foto-formati.mjs';
import { jsonResponse } from './api-common.mjs';
import { leggiModifiche, pubblica } from './pubblica.mjs';

/** The private bucket of every photo she sends, the diary's too (artista-diario.mjs). */
export const BUCKET = 'foto-quadri';
/** The Action reads the photo through a signed link valid this long (ADR-013). */
const LINK_S = 7 * 24 * 60 * 60;
/** A photo nobody published is deleted once its link no longer works. */
const FOTO_VECCHIA_MS = 8 * 24 * 60 * 60 * 1000;
const TIPI = ['quadro', 'quadro-nuovo'];
const LIMITE = 300;
const ONLINE_MOSTRATE = 10;
const GIORNI_RIFIUTATE = 14;

const risposta = (status, body) => jsonResponse(status, body, { 'Cache-Control': 'no-store' });
const senzaFoto = ({ foto: _foto, foto_piccola: _piccola, ...campi }) => campi;

/** The paintings with every change that is stored but not yet on the site, oldest first. */
export function conModifiche(editor, modifiche, { oggi, modelloAlt }) {
  const quadri = new Map(editor.map((q) => [q.slug, { ...q, in_arrivo: false }]));
  for (const m of [...modifiche].reverse()) {
    if (m.mostra === 'rifiutata' || m.mostra === 'online') continue;
    const attuale = quadri.get(m.chiave) ?? (m.tipo === 'quadro-nuovo' ? { ...QUADRO_NUOVO, slug: m.chiave, nuovo: true } : null);
    if (!attuale) continue;
    // Another photo: the framing of the old one says nothing about it.
    const base = m.dati.foto ? { ...attuale, inquadratura: null } : attuale;
    quadri.set(m.chiave, { ...applicaCampi(base, senzaFoto(m.dati), { oggi, modelloAlt }), in_arrivo: true });
  }
  return [...quadri.values()];
}

async function situazione(ctx) {
  const modifiche = await leggiModifiche(ctx, { tipi: TIPI, limite: LIMITE });
  const opzioni = { oggi: oggiInItalia(ctx.now()), modelloAlt: ctx.deps.testi?.['quadri.alt_default'] ?? '{titolo}' };
  return { modifiche, quadri: conModifiche(ctx.deps.editor ?? [], modifiche, opzioni) };
}

/** The changes worth showing: all the open ones, the refused ones not yet put right, the last ones online. */
export function modificheMostrate(modifiche, quadri, adesso) {
  const titoli = new Map(quadri.map((q) => [q.slug, q.titolo]));
  const superate = new Set();
  let online = 0;
  return modifiche.flatMap((m) => {
    const rifiutata = m.mostra === 'rifiutata';
    // A refused change is shown until a newer one for the same painting, or with the same photo.
    const tieni = rifiutata
      ? !superate.has(m.chiave) && !superate.has(m.dati.foto?.percorso) && adesso - Date.parse(m.creato_il) < GIORNI_RIFIUTATE * 86400000
      : m.mostra !== 'online' || (titoli.has(m.chiave) && (online += 1) <= ONLINE_MOSTRATE); // not for a painting that is gone
    superate.add(m.chiave);
    if (m.dati.foto) superate.add(m.dati.foto.percorso);
    if (!tieni) return [];
    const { foto, ...dati } = m.dati;
    return [{
      id: m.id,
      creato_il: m.creato_il,
      nuovo: m.tipo === 'quadro-nuovo',
      chiave: m.chiave,
      titolo: m.dati.titolo ?? titoli.get(m.chiave) ?? m.chiave,
      mostra: m.mostra,
      esito: m.esito,
      // What a refused change held, so that she corrects it instead of writing it again.
      ...(rifiutata ? { dati, percorso: foto?.percorso ?? null } : {}),
    }];
  });
}

/** Deletes the photos already on the site (`percorsi`) and those nobody used. Best effort. */
export async function togliFotoUsate(ctx, percorsi) {
  try {
    const pubblicate = new Set(percorsi);
    const elenco = await ctx.json(`${ctx.project}/storage/v1/object/list/${BUCKET}`, {
      method: 'POST',
      headers: ctx.scrivi,
      body: JSON.stringify({ prefix: '', limit: 100, sortBy: { column: 'created_at', order: 'asc' } }),
    });
    const via = elenco.filter((o) => PERCORSO_FOTO.test(o.name) && (pubblicate.has(o.name) || ctx.now() - Date.parse(o.created_at) > FOTO_VECCHIA_MS)).map((o) => o.name);
    if (via.length > 0) await ctx.json(`${ctx.project}/storage/v1/object/${BUCKET}`, { method: 'DELETE', headers: ctx.scrivi, body: JSON.stringify({ prefixes: via }) });
  } catch {
    console.error('photo cleanup failed');
  }
}

const elenco = {
  metodo: 'GET',
  percorso: '/api/artista/quadri',
  async gestisci(ctx) {
    const { modifiche, quadri } = await situazione(ctx);
    const pubblicate = modifiche.filter((m) => m.mostra === 'online' && m.dati.foto).map((m) => m.dati.foto.percorso);
    if (pubblicate.length > 0) ctx.deps.waitUntil?.(togliFotoUsate(ctx, pubblicate));
    return risposta(200, { quadri, modifiche: modificheMostrate(modifiche, quadri, ctx.now()) });
  },
};

/** A photo from the bucket or the build, or 404 when it is not one. */
export function consegnaFoto(res) {
  const tipo = res?.headers.get('Content-Type') ?? '';
  if (!res?.ok || !/^image\/(?:jpeg|png|webp|heic)$/.test(tipo)) return risposta(404, { errore: 'foto' });
  return new Response(res.body, { headers: { 'Content-Type': tipo, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

/**
 * The whole photo (0.7-T11): the one of the latest change the site does not show
 * yet, from the bucket, or the one of the build. That one lies under /api/, so
 * nobody gets it without passing here.
 */
const intera = {
  metodo: 'GET',
  percorso: '/api/artista/quadri/intera',
  async gestisci(ctx) {
    const slug = ctx.url.searchParams.get('slug') ?? '';
    if (!SLUG.test(slug)) return risposta(404, { errore: 'quadro' });
    const { modifiche } = await situazione(ctx);
    const attesa = modifiche.find((m) => m.chiave === slug && m.dati.foto && m.mostra !== 'rifiutata' && m.mostra !== 'online');
    const res = attesa
      ? await (ctx.deps.fetchImpl ?? fetch)(`${ctx.project}/storage/v1/object/${BUCKET}/${attesa.dati.foto.percorso}`, { headers: ctx.leggi })
      : await ctx.env.ASSETS?.fetch(new URL(`/api/artista/intere/${slug}.jpg`, ctx.url));
    return consegnaFoto(res);
  },
};

const caricaFoto = {
  metodo: 'POST',
  percorso: '/api/artista/quadri/foto',
  corpo: 'grezzo',
  max: MAX_BYTE_FOTO,
  async gestisci(ctx) {
    const byte = new Uint8Array(await ctx.request.arrayBuffer());
    if (byte.length > MAX_BYTE_FOTO) return risposta(413, { errore: 'troppo' });
    // The format is what the bytes say, never the name or the type the browser gives.
    const formato = riconosci(byte.subarray(0, BYTE_INTESTAZIONE));
    if (!Object.hasOwn(FORMATI_FOTO, formato)) return risposta(415, { errore: 'foto_formato' });
    const { ext, tipo } = FORMATI_FOTO[formato];
    const percorso = `${crypto.randomUUID()}.${ext}`;
    await ctx.json(`${ctx.project}/storage/v1/object/${BUCKET}/${percorso}`, {
      method: 'POST',
      headers: { apikey: ctx.scrivi.apikey, 'Content-Type': tipo, 'x-upsert': 'false' },
      body: byte,
    });
    return risposta(201, { percorso });
  },
};

/** The photo as the Action needs it, or null when it is not in the bucket (any more). */
export async function collegaFoto(ctx, percorso) {
  if (typeof percorso !== 'string' || !PERCORSO_FOTO.test(percorso)) return null;
  const res = await (ctx.deps.fetchImpl ?? fetch)(`${ctx.project}/storage/v1/object/sign/${BUCKET}/${percorso}`, {
    method: 'POST',
    headers: ctx.scrivi,
    body: JSON.stringify({ expiresIn: LINK_S }),
  });
  if (!res.ok) return null;
  const { signedURL } = await res.json();
  return typeof signedURL === 'string' && signedURL.startsWith('/') ? { percorso, link: `${ctx.project}/storage/v1${signedURL}` } : null;
}

/** The change as it is stored, or the answer that says what is wrong. */
async function prepara(ctx, dati, { nuovo }) {
  if (!dati || typeof dati !== 'object' || Array.isArray(dati)) return { no: risposta(400, { errore: 'dati' }) };
  const { valori, errori } = validaCampi(dati, { nuovo });
  if (nuovo && dati.foto === undefined) errori.foto = 'foto_mancante';
  if (Object.keys(errori).length > 0) return { no: risposta(400, { errore: 'campi', campi: errori }) };
  if (dati.foto !== undefined) {
    const foto = await collegaFoto(ctx, dati.foto);
    if (!foto) return { no: risposta(400, { errore: 'campi', campi: { foto: 'foto_mancante' } }) };
    valori.foto = foto;
    if (dati.foto_piccola === true) valori.foto_piccola = true;
  }
  if (Object.keys(valori).length === 0) return { no: risposta(400, { errore: 'niente' }) };
  return { valori };
}

const esito = ({ modifiche: [m], avviata }) => risposta(201, { modifica: { id: m.id, chiave: m.chiave, mostra: m.mostra }, avviata });

const modifica = {
  metodo: 'POST',
  percorso: '/api/artista/quadri/modifica',
  async gestisci(ctx) {
    const { chiave, dati } = ctx.body;
    const { quadri } = await situazione(ctx);
    if (!quadri.some((q) => q.slug === chiave)) return risposta(404, { errore: 'quadro' });
    const { valori, no } = await prepara(ctx, dati, { nuovo: false });
    return no ?? esito(await pubblica(ctx, [{ tipo: 'quadro', chiave, dati: valori }]));
  },
};

const nuovo = {
  metodo: 'POST',
  percorso: '/api/artista/quadri/nuovo',
  async gestisci(ctx) {
    const { dati } = ctx.body;
    const { modifiche, quadri } = await situazione(ctx);
    // Sent twice (a double tap, an answer that got lost): the photo's name is the same.
    const gia = modifiche.find((m) => m.tipo === 'quadro-nuovo' && m.mostra !== 'rifiutata' && m.dati.foto?.percorso === dati?.foto);
    if (gia && dati?.foto) return esito({ modifiche: [gia], avviata: true });
    const { valori, no } = await prepara(ctx, dati, { nuovo: true });
    if (no) return no;
    // The title becomes the address, with `-2` when another painting has it.
    const chiave = uniqueSlug(slugify(valori.titolo), new Set(quadri.map((q) => q.slug)));
    return esito(await pubblica(ctx, [{ tipo: 'quadro-nuovo', chiave, dati: valori }]));
  },
};

export const ROTTE_QUADRI = [elenco, intera, caricaFoto, modifica, nuovo];
