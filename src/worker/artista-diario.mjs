// The diary editor's endpoints (0.9-T12, D363, ADR-013), behind the artist
// area's gate (artista-handler.mjs).
//
//   GET  /api/artista/diario           → { pagine, modifiche }
//   GET  /api/artista/diario/foto?pagina=…&file=… → a photo of a page
//   POST /api/artista/diario/modifica  ← { chiave, dati }  → { modifica, avviata }
//   POST /api/artista/diario/nuova     ← { dati }          → { modifica, avviata }
//   POST /api/artista/diario/ordine    ← { pagine: [id] }  → { modifica, avviata }
//
// The same way as the paintings (artista-quadri.mjs): the pages come from the
// build (`deps.diario`) with the changes the site does not show yet on top, and
// a new photo is first sent to /api/artista/quadri/foto. The rules are in
// editor-diario.mjs.
import { CHIAVE_ORDINE, FILE_FOTO, PAGINA_NUOVA, applicaOrdine, applicaPagina, fileDaPercorso, fotoSconosciute, inOrdine, numeriOrdine, ordineValido, paginaVuota, prossimoOrdine, validaPagina } from '../lib/editor-diario.mjs';
import { SLUG, slugify, uniqueSlug } from '../lib/editor-quadri.mjs';
import { jsonResponse } from './api-common.mjs';
import { BUCKET, collegaFoto, consegnaFoto, togliFotoUsate } from './artista-quadri.mjs';
import { leggiModifiche, pubblica } from './pubblica.mjs';

const risposta = (status, body) => jsonResponse(status, body, { 'Cache-Control': 'no-store' });

const TIPI = ['diario', 'diario-nuovo', 'diario-ordine'];
const LIMITE = 300;
const ONLINE_MOSTRATE = 5;
const GIORNI_RIFIUTATE = 14;

const inViaggio = (m) => m.mostra !== 'rifiutata' && m.mostra !== 'online';
const percorsiDi = (m) => (m.dati.foto ?? []).map((f) => f.percorso).filter(Boolean);

/** The pages in order, with every change that is stored but not yet on the site. `modifiche`: newest first. */
export function conModificheDiario(diario, modifiche) {
  let pagine = diario.map((p) => ({ ...p, in_arrivo: false }));
  for (const m of [...modifiche].reverse()) {
    if (!inViaggio(m)) continue;
    if (m.tipo === 'diario-ordine') {
      const numeri = numeriOrdine(applicaOrdine(inOrdine(pagine).map((p) => p.id), m.dati.pagine));
      pagine = pagine.map((p) => ({ ...p, ordine: numeri.get(p.id) }));
      continue;
    }
    const i = pagine.findIndex((p) => p.id === m.chiave);
    if (i >= 0) pagine[i] = { ...applicaPagina(pagine[i], m.dati), in_arrivo: true };
    else if (m.tipo === 'diario-nuovo') pagine.push({ ...applicaPagina(PAGINA_NUOVA, m.dati), id: m.chiave, ordine: prossimoOrdine(pagine), in_arrivo: true });
  }
  return inOrdine(pagine);
}

async function situazione(ctx) {
  const modifiche = await leggiModifiche(ctx, { tipi: TIPI, limite: LIMITE });
  return { modifiche, pagine: conModificheDiario(ctx.deps.diario ?? [], modifiche) };
}

/** The changes worth showing: the open ones, the refused ones not yet put right, the last ones online. */
export function modificheDiarioMostrate(modifiche, pagine, adesso) {
  const titoli = new Map(pagine.map((p) => [p.id, p.titolo]));
  const superate = new Set();
  let online = 0;
  return modifiche.flatMap((m) => {
    const rifiutata = m.mostra === 'rifiutata';
    const segni = [`${m.tipo === 'diario-ordine' ? 'ordine' : 'pagina'}:${m.chiave}`, ...percorsiDi(m)];
    // A refused new page was corrected when a newer one has its title or one of its photos.
    if (m.tipo === 'diario-nuovo') segni.push(`titolo:${m.dati.titolo}`);
    const tieni = rifiutata
      ? !segni.some((s) => superate.has(s)) && adesso - Date.parse(m.creato_il) < GIORNI_RIFIUTATE * 86400000
      : m.mostra !== 'online' || (online += 1) <= ONLINE_MOSTRATE;
    for (const s of segni) superate.add(s);
    if (!tieni) return [];
    // The link of a photo opens it without the role: it never leaves the Worker.
    const dati = rifiutata && m.dati.foto ? { ...m.dati, foto: m.dati.foto.map(({ link: _link, ...f }) => f) } : m.dati;
    return [{
      id: m.id,
      tipo: m.tipo,
      chiave: m.chiave,
      titolo: m.tipo === 'diario-ordine' ? null : (m.dati.titolo ?? titoli.get(m.chiave) ?? m.chiave),
      mostra: m.mostra,
      esito: m.esito,
      ...(rifiutata ? { dati } : {}),
    }];
  });
}

const elenco = {
  metodo: 'GET',
  percorso: '/api/artista/diario',
  async gestisci(ctx) {
    const { modifiche, pagine } = await situazione(ctx);
    const pubblicate = modifiche.filter((m) => m.mostra === 'online').flatMap(percorsiDi);
    if (pubblicate.length > 0) ctx.deps.waitUntil?.(togliFotoUsate(ctx, pubblicate));
    return risposta(200, { pagine, modifiche: modificheDiarioMostrate(modifiche, pagine, ctx.now()) });
  },
};

/** A page's photo: from the bucket until it is on the site, then from the build, where hidden pages have theirs too. */
const foto = {
  metodo: 'GET',
  percorso: '/api/artista/diario/foto',
  async gestisci(ctx) {
    const pagina = ctx.url.searchParams.get('pagina') ?? '';
    const file = `./${ctx.url.searchParams.get('file') ?? ''}`;
    if (!SLUG.test(pagina) || !FILE_FOTO.test(file)) return risposta(404, { errore: 'foto' });
    const { modifiche } = await situazione(ctx);
    const percorso = modifiche.filter((m) => m.chiave === pagina && inViaggio(m)).flatMap(percorsiDi).find((p) => fileDaPercorso(p) === file);
    return consegnaFoto(
      percorso
        ? await (ctx.deps.fetchImpl ?? fetch)(`${ctx.project}/storage/v1/object/${BUCKET}/${percorso}`, { headers: ctx.leggi })
        : await ctx.env.ASSETS?.fetch(new URL(`/api/artista/diario-foto/${pagina}/${file.slice(2)}.jpg`, ctx.url)),
    );
  },
};

const campi = (errori) => ({ no: risposta(400, { errore: 'campi', campi: errori }) });

/** The change as it is stored, or the answer that says what is wrong. `altre`: the other pages. */
async function prepara(ctx, dati, { attuale, altre, nuova }) {
  if (!dati || typeof dati !== 'object' || Array.isArray(dati)) return { no: risposta(400, { errore: 'dati' }) };
  const { valori, errori } = validaPagina(dati, { nuova });
  if (Object.keys(errori).length > 0) return campi(errori);
  if (Object.keys(valori).length === 0) return { no: risposta(400, { errore: 'niente' }) };
  if (fotoSconosciute(attuale, valori).length > 0) return campi({ foto: 'foto_mancante' });
  const dopo = applicaPagina(attuale, valori);
  if (paginaVuota(dopo)) return campi({ testo: 'pagina_vuota' });
  if (!dopo.pubblicata && !altre.some((p) => p.pubblicata)) return campi({ pubblicata: 'ultima' });
  if (valori.foto) {
    const collegate = await Promise.all(valori.foto.map(async ({ link: _link, ...f }) => {
      if (!f.percorso) return f;
      const collegata = await collegaFoto(ctx, f.percorso);
      return collegata && { ...f, ...collegata };
    }));
    if (collegate.includes(null)) return campi({ foto: 'foto_mancante' });
    valori.foto = collegate;
  }
  return { valori };
}

const esito = ({ modifiche: [m], avviata }) => risposta(201, { modifica: { id: m.id, chiave: m.chiave, mostra: m.mostra }, avviata });

const modifica = {
  metodo: 'POST',
  percorso: '/api/artista/diario/modifica',
  async gestisci(ctx) {
    const { chiave, dati } = ctx.body;
    const { pagine } = await situazione(ctx);
    const attuale = pagine.find((p) => p.id === chiave);
    if (!attuale) return risposta(404, { errore: 'pagina' });
    const { valori, no } = await prepara(ctx, dati, { attuale, altre: pagine.filter((p) => p !== attuale), nuova: false });
    return no ?? esito(await pubblica(ctx, [{ tipo: 'diario', chiave, dati: valori }]));
  },
};

/** What makes two new pages the same one. */
const firma = (dati) => JSON.stringify([dati.titolo, dati.testo ?? null, dati.pubblicata ?? true, (dati.foto ?? []).map((f) => [f.percorso, f.alt ?? null, f.didascalia ?? null])]);

const nuova = {
  metodo: 'POST',
  percorso: '/api/artista/diario/nuova',
  async gestisci(ctx) {
    const { modifiche, pagine } = await situazione(ctx);
    const { valori, no } = await prepara(ctx, ctx.body.dati, { attuale: PAGINA_NUOVA, altre: pagine, nuova: true });
    if (no) return no;
    // Sent twice (a double tap, an answer that got lost): one page.
    const gia = modifiche.find((m) => m.tipo === 'diario-nuovo' && inViaggio(m) && firma(m.dati) === firma(valori));
    if (gia) return esito({ modifiche: [gia], avviata: true });
    const chiave = uniqueSlug(slugify(valori.titolo), new Set(pagine.map((p) => p.id)));
    return esito(await pubblica(ctx, [{ tipo: 'diario-nuovo', chiave, dati: valori }]));
  },
};

const ordine = {
  metodo: 'POST',
  percorso: '/api/artista/diario/ordine',
  async gestisci(ctx) {
    const scelto = ctx.body.pagine;
    if (!ordineValido(scelto)) return risposta(400, { errore: 'dati' });
    const { pagine } = await situazione(ctx);
    const ids = pagine.map((p) => p.id);
    const nuovo = applicaOrdine(ids, scelto);
    if (nuovo.every((id, i) => id === ids[i])) return risposta(400, { errore: 'niente' });
    return esito(await pubblica(ctx, [{ tipo: 'diario-ordine', chiave: CHIAVE_ORDINE, dati: { pagine: nuovo } }]));
  },
};

export const ROTTE_DIARIO = [elenco, foto, modifica, nuova, ordine];
