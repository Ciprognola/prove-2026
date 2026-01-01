// Account endpoints under /api/account/ (0.6-T5, 0.6-T6, ADR-014, D206–D210,
// D220). The browser signs in with Supabase Auth and sends its access token;
// the Worker verifies it (`account-auth.mjs`) and only then reads or writes that
// user's rows with the secret key.
//
// The profile is created by GET /profilo at the first call after sign-in (no
// trigger on auth.users), with the name given at registration. The role is
// never taken from the request: the table's column grants leave it to the
// dashboard.
//
//   GET  /profilo     → { nome, email, ruolo, chiuso, riapribile_fino, da_confermare }
//   POST /nome        ← { nome }: asked once from an account that has none (0.9.1-T3); the browser puts it in Supabase Auth too
//   GET  /preferenze  → { piace, carrello, visti, diario, aiuto_muro }
//   PUT  /preferenze  ← the same five (`diario` may be missing: a page opened before 0.9); known slugs only, capped; answers what it stored
//   GET  /sconti      → { sconti, nuovi, quadri, diario }: unlocks what was earned and says where each discount is (0.9, ADR-018)
//   POST /collega     → { collegate }: signed-out requests with the confirmed email (D210)
//   GET  /richieste   → [{ id, tipo, numero, data, sintesi, stato, percorso, consegna, quadri, risposte, pagamento }], newest first, at most 50 (0.7-T2)
//   POST /risposta    ← { id, tipo, richiesta, metodo, offerte, testo, scelta }: all the customer has to say on a request, in one send
//                       and one email to Marina (0.9.1-T4, D389): "I have paid" and how (D292, no payment data),
//                       words and a yes or a no (D377). Each may be missing, not all; `id` made in the browser
//   GET  /chat?tipo=&id=&dopo=, POST /chat ← { id, tipo, richiesta, testo }: the conversation on one request (0.9.1-T12, chat.mjs)
//   GET  /indirizzo?tipo=&id=  → { indirizzo }: the delivery address of one request, or null (0.8-T2, D343)
//   GET  /luogo       → { luogo }: the last address the account wrote, else country and town of its last request that has them, or null (D390, D400)
//   POST /indirizzo   ← { tipo, id, dati }: writes the address that did not come with the offer, before paying (D447; 400 `indirizzo` + campi, 409 `paese`);
//                       `dati: null` takes it away, when nothing waits for it any more (409 `stato`)
//   GET  /regalo?id=  → { anteprima, tondo }: a paid commission's preview, by a link that lasts an hour (0.8-T3)
//   POST /regalo      ← { tipo, id, offerte }: the gift box was opened (D308); once, later ones change nothing. Opened while still on
//                       its way, the buyer says that it arrived, and the delivery is set too (D461; 409 `stato` before it leaves)
//   POST /chiudi      → closes the account (D220)
//   POST /riapri      → reopens it within 30 days
//
// A closed account gets 403 {"errore":"chiuso"} everywhere but GET /profilo and
// POST /riapri. Every answer is `no-store`.
import domandeCfg from '../data/dimmi-domande.json' with { type: 'json' };
import tecnicheCfg from '../data/tecniche-altre.json' with { type: 'json' };
import { NOME_MAX } from '../lib/account.mjs';
import { LIMITI, limita } from '../lib/account-sync.mjs';
import { METODI_PAGAMENTO, SCELTE_CLIENTE, daPagare, pagamentoDaControllare, statoOfferta } from '../lib/offerte.mjs';
import { CAMPI_INDIRIZZO, controllaIndirizzo, luogoDi, mancaIndirizzo, modoDi, serveIndirizzo } from '../lib/indirizzo.mjs';
import { regaloDi } from '../lib/regalo.mjs';
import { progressi } from '../lib/sconti.mjs';
import { CAMPI_SCONTO, scontoLetto } from '../lib/sconti-prezzo.mjs';
import { CAMPI_SPEDIZIONE, spedizioneLetta, totaleDi } from '../lib/spedizioni.mjs';
import { percorsoCliente } from '../lib/tappe-cliente.mjs';
import { datiPagamento } from '../lib/posta-email.mjs';
import { TESTO_CLIENTE_MAX, TIPI, uuidValido } from '../lib/posta.mjs';
import { suPiuRighe, suUnaRiga } from '../lib/testo-visitatore.mjs';
import { ErroreServizio, leggiProfilo, verificaAccesso } from './account-auth.mjs';
import { PROJECT_REF, SECRET_ENV_NAME, contentTypeOf, createMemoryRateLimiter, isForeignOrigin, jsonResponse, parseJsonObject, plainResponse, readBodyCapped } from './api-common.mjs';
import { chatCliente } from './chat.mjs';
import { componiRispostaCliente, firmaFoto, linkPosta, spedisciAllArtista } from './email.mjs';

export const GIORNI_RIAPERTURA = 30;
export const MAX_RICHIESTE = 50;
/** How long the link to a commission's preview lasts, in seconds. */
export const ANTEPRIMA_S = 60 * 60;
export const MAX_BODY_PREFERENZE = 64 * 1024;
export const MAX_BODY_ACCOUNT = 16 * 1024;
const GIORNO_MS = 24 * 60 * 60 * 1000;
/** Answers of one account in an hour. */
const rispostePerOra = createMemoryRateLimiter({ max: 20, windowMs: 60 * 60 * 1000 });

const NO_STORE = { 'Cache-Control': 'no-store' };
const risposta = (status, body) => jsonResponse(status, body, NO_STORE);
const testo = (status, text) => {
  const response = plainResponse(status, text);
  response.headers.set('Cache-Control', 'no-store');
  return response;
};
const servizio = () => risposta(502, { errore: 'servizio' });

/** Where a commission for abroad goes is among its answers (D390). */
export const LUOGO_COMMISSIONE = 'paese:risposte->>paese,citta:risposte->>citta';

// path → allowed method
const ROTTE = {
  '/api/account/profilo': 'GET',
  '/api/account/nome': 'POST',
  '/api/account/preferenze': ['GET', 'PUT'],
  '/api/account/sconti': 'GET',
  '/api/account/collega': 'POST',
  '/api/account/richieste': 'GET',
  '/api/account/risposta': 'POST',
  '/api/account/chat': ['GET', 'POST'],
  '/api/account/indirizzo': ['GET', 'POST'],
  '/api/account/luogo': 'GET',
  '/api/account/regalo': ['GET', 'POST'],
  '/api/account/chiudi': 'POST',
  '/api/account/riapri': 'POST',
};

/** The name to store: the one given at registration, else the email's local part. */
export function nomeProfilo(nomeIndicato, email) {
  const pulito = String(nomeIndicato ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, 100).trim();
  return pulito || String(email).split('@')[0].slice(0, 100) || 'utente';
}

/** Until when a closed account can be reopened (ISO), or null when it is open. */
export function riapribileFino(chiusoIl) {
  if (!chiusoIl) return null;
  const t = new Date(chiusoIl).getTime();
  return Number.isFinite(t) ? new Date(t + GIORNI_RIAPERTURA * GIORNO_MS).toISOString() : null;
}

/**
 * The preferences to store: ♡ and `visti` only for published paintings
 * (`quadri`), the cart only for paintings that can be requested (`catalogo`),
 * `diario` only for pages of the diary (`pagine`) and only when sent;
 * no duplicates, capped. Null when the body is not these values.
 */
export function pulisciPreferenze(body, { quadri = {}, catalogo = {}, pagine = [] } = {}) {
  if (!body || !Array.isArray(body.piace) || !Array.isArray(body.carrello) || !Array.isArray(body.visti) || typeof body.aiuto_muro !== 'boolean' || (body.diario !== undefined && !Array.isArray(body.diario))) {
    return null;
  }
  const noti = (lista, mappa) => lista.filter((s) => typeof s === 'string' && Object.hasOwn(mappa, s));
  return {
    piace: limita(noti(body.piace, quadri), LIMITI.piace),
    carrello: limita(noti(body.carrello, catalogo), LIMITI.carrello),
    visti: limita(noti(body.visti, quadri), LIMITI.visti),
    ...(body.diario ? { diario: limita(body.diario.filter((p) => pagine.includes(p)), LIMITI.diario) } : {}),
    aiuto_muro: body.aiuto_muro,
  };
}

/** The line a request shows in the profile; nothing else of it leaves the Worker. */
export function sintesiRichiesta(tipo, riga, { testi = {}, domande = domandeCfg, tecnicheAltre = tecnicheCfg.tecniche } = {}) {
  if (tipo === 'messaggio') return Array.from(String(riga.message ?? '')).slice(0, 80).join('');
  if (tipo === 'acquisto') {
    return (Array.isArray(riga.items) ? riga.items : [])
      .map((item) => (typeof item?.titolo === 'string' ? item.titolo : ''))
      .filter(Boolean)
      .join(', ');
  }
  // The commission: the technique as the artist's email names it, and the canvas size.
  let tecnica = '';
  if (riga.tecnica === 'altra') {
    tecnica = tecnicheAltre.find((t) => t.id === riga.tecnica_altra)?.nome ?? String(riga.tecnica_altra ?? '');
  } else if (riga.tecnica) {
    const opzione = domande.domande.find((d) => d.tipo === 'tecnica')?.opzioni?.find((o) => o.valore === riga.tecnica);
    tecnica = (opzione && testi[opzione.testo]) ?? String(riga.tecnica);
  }
  const tela = riga.stima?.tela;
  const misura = tela && Number.isFinite(tela.larghezzaCm) && Number.isFinite(tela.altezzaCm) ? `${tela.larghezzaCm}×${tela.altezzaCm} cm` : '';
  return [tecnica, misura].filter(Boolean).join(', ');
}

/** How Marina said she delivers it and what that costs (D401); null before her answer. `totale_eur`: the price and the shipping, what they pay. */
const consegnaDi = (cosa) => (cosa.importo_eur === null || cosa.importo_eur === undefined ? null : { modo: modoDi(cosa), spedizione_eur: Number(cosa.spedizione_eur ?? 0), totale_eur: totaleDi(cosa) });
/** The paintings of a request, by id: what "Ho pagato" and the gift box name. */
const offerteValide = (offerte) => Array.isArray(offerte) && offerte.length > 0 && offerte.length <= 20 && offerte.every(uuidValido) && new Set(offerte).size === offerte.length;

/**
 * What the visitor sees of Marina's answers in the profile (0.7-T2, D208):
 * the decision on a commission or on each painting, and the words of each answer.
 */
export function esitoRichiesta(tipo, riga, ora) {
  return {
    stato: tipo === 'commissione' ? (riga.stato ?? 'inviata') : null,
    // The steps, worked out as in Marina's inbox (0.9.1-T7, D393).
    percorso: percorsoCliente(tipo, riga, ora),
    ...(tipo === 'commissione' ? { importo_eur: riga.importo_eur ?? null, consegna: consegnaDi(riga), pagamento_il: riga.pagamento_il ?? null, daPagare: ['accettata', 'controproposta'].includes(riga.stato) && !riga.pagamento_il, spedizione: spedizioneLetta(riga.spedizioni), regalo: regaloDi(tipo, riga), id_browser: riga.id_browser ?? null } : {}),
    ...(tipo === 'messaggio' ? {} : { numero: riga.numero }),
    // Whether the address is still needed and is there; the address itself is read one request at a time (D343).
    indirizzo:
      tipo === 'messaggio'
        ? null
        : { serve: serveIndirizzo(tipo === 'commissione' ? [riga] : (riga.offerte ?? []), ora), scritto: Boolean(riga.indirizzi), manca: mancaIndirizzo(tipo === 'commissione' ? [riga] : (riga.offerte ?? []), Boolean(riga.indirizzi)), luogo: luogoDi(riga) },
    quadri: (riga.offerte ?? []).map((o) => ({
      id: o.id,
      titolo: o.titolo,
      // Said to be paid and not checked within the 14 days: Marina still has to look, so it is not over for them.
      stato: pagamentoDaControllare(o) ? o.stato : statoOfferta(o, ora),
      importo_eur: o.importo_eur ?? null,
      consegna: consegnaDi(o),
      // The discount used on it, from the stored amounts (0.9-T3).
      sconto: scontoLetto(o.sconti_offerta),
      riservata_fino: o.riservata_fino ?? null,
      pagamento_il: o.pagamento_il ?? null,
      daPagare: daPagare(o, ora),
      spedizione: spedizioneLetta(o.spedizioni),
      quadro: o.quadro,
      regalo: regaloDi(tipo, o),
    })),
    risposte: (riga.inviate ?? [])
      // The steps say what a shipment's email says.
      .filter((r) => r.tipo !== 'superata' && r.tipo !== 'spedizione')
      .map((r) => ({
        data: r.creato_il,
        // The email as it was sent (D290); before 0.7-T12 only her words were kept.
        testo: r.corpo ?? r.testo ?? null,
        quadri: r.corpo ? [] : (r.esiti ?? []).filter((e) => e.testo).map((e) => ({ titolo: e.titolo, testo: e.testo })),
      }))
      .filter((r) => r.testo || r.quadri.length > 0),
    // Marina closed it (a support ticket, D411), and whether she wrote something they have not opened.
    chiusa: tipo === 'messaggio' && riga.status === 'archived',
    nuovo: (riga.inviate ?? []).some((r) => r.email_stato === 'chat' && !(new Date(r.creato_il) <= new Date(riga.conversazioni?.visto_cliente ?? NaN))),
    // What the customer wrote from here (D377).
    scritti: (riga.scritti ?? []).map((s) => ({ data: s.creato_il, testo: s.testo, scelta: s.scelta })),
  };
}

/** `email` as a PostgREST `ilike` pattern matching itself only up to `*`; the caller re-checks exact equality. */
function modelloEmail(email) {
  return email.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export async function handleAccount(request, env, deps = {}) {
  const { fetchImpl = globalThis.fetch, now = () => Date.now(), quadri = {}, catalogo = {}, pagine = [], diario = [], testi = {}, limiteRisposte = rispostePerOra } = deps;
  const { pathname } = new URL(request.url);

  const consentiti = ROTTE[pathname];
  if (!consentiti) return testo(404, 'Not found');
  if (isForeignOrigin(request)) return testo(403, 'Forbidden');
  if (![consentiti].flat().includes(request.method)) return testo(405, 'Method not allowed');

  let utente;
  try {
    utente = await verificaAccesso(request, env, deps, { profilo: pathname !== '/api/account/profilo', daConfermare: true });
  } catch {
    return servizio();
  }
  if (!utente) return risposta(401, { errore: 'accesso' });

  // JSON bodies only, with a cap.
  let body = null;
  if (request.method === 'POST' || request.method === 'PUT') {
    if (contentTypeOf(request) !== 'application/json') return risposta(415, { errore: 'formato' });
    const cap = pathname === '/api/account/preferenze' ? MAX_BODY_PREFERENZE : MAX_BODY_ACCOUNT;
    const bodyText = await readBodyCapped(request, cap);
    if (bodyText === null) return risposta(413, { errore: 'troppo' });
    body = parseJsonObject(bodyText);
    if (body === null) return risposta(400, { errore: 'dati' });
  }

  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  const secret = env[SECRET_ENV_NAME[target]];
  if (!secret) return servizio();
  const project = `https://${PROJECT_REF[target]}.supabase.co`;
  const rest = `${project}/rest/v1`;
  const leggi = { apikey: secret, Accept: 'application/json' };
  const scrivi = { apikey: secret, 'Content-Type': 'application/json' };

  async function json(url, options, etichetta) {
    const res = await fetchImpl(url, options);
    if (!res.ok) throw new ErroreServizio(etichetta);
    return res.status === 204 ? null : res.json();
  }

  /** Creates the profile if it is missing (the first call after sign-in). */
  async function creaProfilo() {
    const res = await fetchImpl(`${rest}/profili`, {
      method: 'POST',
      headers: { ...scrivi, Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({ id: utente.id, nome: nomeProfilo(utente.nomeIndicato, utente.email) }),
    });
    if (!res.ok) throw new ErroreServizio('profilo insert');
  }

  const chiuso = Boolean(utente.chiuso);
  if (chiuso && pathname !== '/api/account/riapri') return risposta(403, { errore: 'chiuso' });

  try {
    switch (pathname) {
      case '/api/account/profilo': {
        await creaProfilo();
        const riga = await leggiProfilo(utente.id, env, deps);
        if (!riga) throw new ErroreServizio('profilo read');
        return risposta(200, {
          nome: riga.nome,
          email: utente.email,
          ruolo: riga.ruolo,
          chiuso: Boolean(riga.chiuso_il),
          riapribile_fino: riapribileFino(riga.chiuso_il),
          da_confermare: utente.daConfermare === true,
        });
      }

      case '/api/account/nome': {
        const nome = suUnaRiga(body.nome);
        if (nome.length < 1 || nome.length > NOME_MAX) return risposta(400, { errore: 'nome' });
        if (!utente.profilo) await creaProfilo();
        const rows = await json(
          `${rest}/profili?id=eq.${encodeURIComponent(utente.id)}&select=nome`,
          { method: 'PATCH', headers: { ...scrivi, Prefer: 'return=representation' }, body: JSON.stringify({ nome }) },
          'profilo nome',
        );
        if (!rows?.[0]) throw new ErroreServizio('profilo nome');
        return risposta(200, { nome: rows[0].nome });
      }

      case '/api/account/preferenze': {
        if (request.method === 'GET') {
          const rows = await json(`${rest}/preferenze?id=eq.${encodeURIComponent(utente.id)}&select=piace,carrello,visti,diario,aiuto_muro`, { headers: leggi }, 'preferenze read');
          const riga = Array.isArray(rows) ? rows[0] : null;
          return risposta(200, {
            piace: riga?.piace ?? [],
            carrello: riga?.carrello ?? [],
            visti: riga?.visti ?? [],
            diario: riga?.diario ?? [],
            aiuto_muro: riga?.aiuto_muro === true,
          });
        }
        // A page Marina hides stays read: shown again, nobody has to read it twice (0.9-T12).
        const pulite = pulisciPreferenze(body, { quadri, catalogo, pagine: [...new Set([...pagine, ...diario.map((p) => p.id)])] });
        if (!pulite) return risposta(400, { errore: 'dati' });
        if (!utente.profilo) await creaProfilo();
        // No PostgREST merge upsert here: it puts the conflict key in DO UPDATE SET, and
        // the column grants (no update(id)) refuse that. Insert the row if it is missing
        // (ON CONFLICT DO NOTHING), then update the allowed columns.
        const creata = await fetchImpl(`${rest}/preferenze`, {
          method: 'POST',
          headers: { ...scrivi, Prefer: 'resolution=ignore-duplicates,return=minimal' },
          body: JSON.stringify({ id: utente.id }),
        });
        if (!creata.ok) throw new ErroreServizio('preferenze insert');
        const rows = await json(
          `${rest}/preferenze?id=eq.${encodeURIComponent(utente.id)}&select=piace,carrello,visti,diario,aiuto_muro`,
          {
            method: 'PATCH',
            headers: { ...scrivi, Prefer: 'return=representation' },
            body: JSON.stringify({ ...pulite, aggiornato_il: new Date(now()).toISOString() }),
          },
          'preferenze write',
        );
        const riga = Array.isArray(rows) ? rows[0] : null;
        if (!riga) throw new ErroreServizio('preferenze write');
        return risposta(200, { piace: riga.piace, carrello: riga.carrello, visti: riga.visti, diario: riga.diario, aiuto_muro: riga.aiuto_muro });
      }

      case '/api/account/sconti': {
        if (!utente.profilo) await creaProfilo();
        const [esito, righe] = await Promise.all([
          json(`${rest}/rpc/sblocca_sconti`, { method: 'POST', headers: scrivi, body: JSON.stringify({ p_utente: utente.id, p_quadri: Object.keys(quadri), p_pagine: pagine }) }, 'sconti'),
          json(`${rest}/preferenze?id=eq.${encodeURIComponent(utente.id)}&select=visti,diario`, { headers: leggi }, 'preferenze read'),
        ]);
        if (!Array.isArray(esito?.sconti)) throw new ErroreServizio('sconti');
        return risposta(200, { ...esito, ...progressi(righe?.[0], { quadri: Object.keys(quadri), pagine }) });
      }

      case '/api/account/collega': {
        // Nobody has proved yet that the email is theirs (0.9.1-T11, D406).
        if (utente.daConfermare) return risposta(200, { collegate: 0 });
        // D210: only the email Supabase Auth says is confirmed, and only when it is the token's.
        const user = await json(`${project}/auth/v1/admin/users/${encodeURIComponent(utente.id)}`, { headers: leggi }, 'admin user');
        const email = typeof user?.email === 'string' ? user.email : '';
        if (!user?.email_confirmed_at || !email || email.toLowerCase() !== utente.email.toLowerCase() || !utente.profilo) {
          return risposta(200, { collegate: 0 });
        }
        const pattern = encodeURIComponent(modelloEmail(email));
        let collegate = 0;
        for (const tabella of ['contact_messages', 'purchase_requests', 'commission_requests']) {
          const candidati = await json(`${rest}/${tabella}?select=id,email&utente_id=is.null&email=ilike.${pattern}`, { headers: leggi }, `${tabella} read`);
          const ids = (Array.isArray(candidati) ? candidati : [])
            .filter((r) => typeof r.email === 'string' && r.email.toLowerCase() === email.toLowerCase())
            .map((r) => r.id);
          if (ids.length === 0) continue;
          const aggiornate = await json(
            `${rest}/${tabella}?id=in.(${ids.map(encodeURIComponent).join(',')})&utente_id=is.null&select=id`,
            { method: 'PATCH', headers: { ...scrivi, Prefer: 'return=representation' }, body: JSON.stringify({ utente_id: utente.id }) },
            `${tabella} link`,
          );
          collegate += Array.isArray(aggiornate) ? aggiornate.length : 0;
        }
        return risposta(200, { collegate });
      }

      case '/api/account/richieste': {
        const id = encodeURIComponent(utente.id);
        const filtro = `utente_id=eq.${id}&order=created_at.desc&limit=${MAX_RICHIESTE}&inviate.order=creato_il.asc&scritti.order=creato_il.asc`;
        const inviate = 'inviate:risposte(creato_il,tipo,testo,corpo,esiti,email_stato),scritti:messaggi_cliente(creato_il,testo,scelta),conversazioni(visto_cliente)';
        const [messaggi, acquisti, commissioni] = await Promise.all([
          json(`${rest}/contact_messages?select=id,created_at,message,status,${inviate}&${filtro}`, { headers: leggi }, 'messaggi'),
          json(`${rest}/purchase_requests?select=id,numero,created_at,items,paese,citta,offerte(id,quadro,titolo,stato,regalo_aperto_il,importo_eur,consegna_modo,spedizione_eur,riservata_fino,pagabile_fino,pagamento_il,pagamento_metodo,${CAMPI_SCONTO},${CAMPI_SPEDIZIONE}),indirizzi(id),${inviate}&${filtro}`, { headers: leggi }, 'acquisti'),
          json(`${rest}/commission_requests?select=id,numero,created_at,tecnica,tecnica_altra,stima,stato,importo_eur,consegna_modo,spedizione_eur,pagamento_il,pagamento_metodo,regalo_aperto_il,id_browser,consegna,comune,cap,${LUOGO_COMMISSIONE},${CAMPI_SPEDIZIONE},indirizzi(id),${inviate}&${filtro}`, { headers: leggi }, 'commissioni'),
        ]);
        const voci = [
          ...(messaggi ?? []).map((r) => ['messaggio', r]),
          ...(acquisti ?? []).map((r) => ['acquisto', r]),
          ...(commissioni ?? []).map((r) => ['commissione', r]),
        ].map(([tipo, r]) => {
          const esito = esitoRichiesta(tipo, r, now());
          // Where to pay is told only to who has something to pay.
          const pagabile = esito.daPagare || esito.quadri.some((o) => o.daPagare);
          return { id: r.id, tipo, data: r.created_at, sintesi: sintesiRichiesta(tipo, r, { testi }), ...esito, pagamento: pagabile ? datiPagamento(testi) : null };
        });
        voci.sort((a, b) => new Date(b.data).getTime() - new Date(a.data).getTime());
        return risposta(200, voci.slice(0, MAX_RICHIESTE));
      }

      case '/api/account/risposta': {
        const { id, tipo, richiesta, metodo = null, offerte = null, testo: scritto = null, scelta = null } = body;
        const quadriValidi = metodo !== null && tipo === 'acquisto' ? offerteValide(offerte) : offerte === null;
        if (!uuidValido(id) || !uuidValido(richiesta) || !TIPI.includes(tipo) || !quadriValidi) return risposta(400, { errore: 'dati' });
        if (!(metodo === null || METODI_PAGAMENTO.includes(metodo)) || !(scelta === null || SCELTE_CLIENTE.includes(scelta))) return risposta(400, { errore: 'dati' });
        // A message has nothing to pay, and paying is already a yes. The address has its own call (D447): a page from before 0.9.1-T10 still sends it here.
        if ((tipo === 'messaggio' && metodo) || (metodo && scelta) || (body.indirizzo ?? null) !== null) return risposta(400, { errore: 'dati' });
        const pulito = suPiuRighe(scritto) || null;
        if (!metodo && !pulito && !scelta) return risposta(400, { errore: 'vuoto' });
        if (pulito && pulito.length > TESTO_CLIENTE_MAX) return risposta(400, { errore: 'lungo' });
        // The database limits the messages; this also limits the sends without words, each one an email.
        if (!limiteRisposte.check(utente.id, now())) return risposta(429, { errore: 'limite' });
        limiteRisposte.record(utente.id, now());
        const res = await fetchImpl(`${rest}/rpc/rispondi_da_cliente`, {
          method: 'POST',
          headers: scrivi,
          body: JSON.stringify({ p_id: id, p_utente: utente.id, p_tipo: tipo, p_richiesta: richiesta, p_metodo: metodo, p_offerte: offerte, p_testo: pulito, p_scelta: scelta }),
        });
        if (!res.ok) {
          const dettaglio = await res.json().catch(() => null);
          const rifiuto = dettaglio?.code === 'P0001' ? { stato: 409, indirizzo: 409, non_trovata: 404, risposta: 400, limite: 429 }[dettaglio.message] : null;
          if (!rifiuto) throw new ErroreServizio('risposta');
          return risposta(rifiuto, { errore: rifiuto === 400 ? 'dati' : dettaglio.message });
        }
        const fatto = await res.json();
        if (!fatto.gia) {
          const link = linkPosta(new URL(request.url).origin, tipo, richiesta);
          // Only what is new: said twice, it is not news.
          const novita = { ...fatto, metodo, ...(fatto.scritto ? { testo: pulito, scelta } : {}), link };
          const conNumero = async () => {
            if (tipo === 'messaggio') return novita;
            const [riga] = await json(`${rest}/${tipo === 'acquisto' ? 'purchase_requests' : 'commission_requests'}?id=eq.${richiesta}&select=numero${tipo === 'acquisto' ? ',offerte(titolo,stato)' : ''}`, { headers: leggi }, 'numero');
            // What a "rinuncio" has freed (D486).
            const lasciati = scelta === 'rinuncia' && fatto.scritto ? (riga?.offerte ?? []).filter((o) => o.stato === 'rinunciata').map((o) => o.titolo) : [];
            return { ...novita, numero: riga?.numero, lasciati };
          };
          const invio = spedisciAllArtista(env, async () => componiRispostaCliente(await conNumero(), testi), { fetchImpl, testi });
          if (deps.waitUntil) deps.waitUntil(invio);
          else await invio;
        }
        return risposta(200, { gia: fatto.gia });
      }

      case '/api/account/chat': {
        const rpc = async (nome, corpo) => {
          const res = await fetchImpl(`${rest}/rpc/${nome}`, { method: 'POST', headers: scrivi, body: JSON.stringify(corpo) });
          const dati = await res.json().catch(() => null);
          if (res.ok) return { dati };
          if (dati?.code === 'P0001') return { errore: dati.message };
          throw new ErroreServizio('chat');
        };
        return await chatCliente({ request, body, utente, rpc, env, deps, now });
      }

      case '/api/account/indirizzo': {
        const { tipo, id, dati } = request.method === 'GET' ? Object.fromEntries(new URL(request.url).searchParams) : body;
        const colonna = tipo === 'acquisto' ? 'richiesta_id' : tipo === 'commissione' ? 'commissione_id' : null;
        if (!colonna || !uuidValido(id)) return risposta(400, { errore: 'dati' });
        if (request.method === 'GET') {
          const righe = await json(`${rest}/indirizzi?${colonna}=eq.${id}&utente_id=eq.${encodeURIComponent(utente.id)}&select=${Object.keys(CAMPI_INDIRIZZO)}`, { headers: leggi }, 'indirizzo');
          return risposta(200, { indirizzo: righe[0] ?? null });
        }
        if (dati !== null && (typeof dati !== 'object' || Array.isArray(dati))) return risposta(400, { errore: 'dati' });
        const { valori, campi } = dati ? controllaIndirizzo(dati) : { valori: null, campi: {} };
        if (Object.keys(campi).length > 0) return risposta(400, { errore: 'indirizzo', campi });
        const res = await fetchImpl(`${rest}/rpc/salva_indirizzo`, {
          method: 'POST',
          headers: scrivi,
          body: JSON.stringify({ p_utente: utente.id, p_tipo: tipo, p_richiesta: id, p_dati: valori }),
        });
        if (!res.ok) {
          const dettaglio = await res.json().catch(() => null);
          if (dettaglio?.code === 'P0001' && dettaglio.message === 'non_trovata') return risposta(404, { errore: 'non_trovata' });
          if (dettaglio?.code === 'P0001' && ['stato', 'paese'].includes(dettaglio.message)) return risposta(409, { errore: dettaglio.message });
          throw new ErroreServizio('indirizzo');
        }
        return risposta(200, { indirizzo: valori });
      }

      case '/api/account/luogo': {
        const [indirizzo] = await json(`${rest}/indirizzi?utente_id=eq.${encodeURIComponent(utente.id)}&select=via,cap,citta,provincia,paese,telefono,note&order=aggiornato_il.desc&limit=1`, { headers: leggi }, 'luogo');
        if (indirizzo) return risposta(200, { luogo: indirizzo });
        const ultimo = `utente_id=eq.${encodeURIComponent(utente.id)}&order=created_at.desc&limit=1`;
        const righe = await Promise.all([
          json(`${rest}/purchase_requests?select=created_at,paese,citta&paese=not.is.null&${ultimo}`, { headers: leggi }, 'luogo'),
          json(`${rest}/commission_requests?select=created_at,consegna,comune,${LUOGO_COMMISSIONE}&or=(comune.not.is.null,risposte->>paese.not.is.null)&${ultimo}`, { headers: leggi }, 'luogo'),
        ]);
        const [ultima] = righe.flat().sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
        return risposta(200, { luogo: luogoDi(ultima) });
      }

      case '/api/account/regalo': {
        if (request.method === 'GET') {
          const id = new URL(request.url).searchParams.get('id');
          if (!uuidValido(id)) return risposta(400, { errore: 'dati' });
          const [riga] = await json(`${rest}/commission_requests?id=eq.${id}&utente_id=eq.${encodeURIComponent(utente.id)}&stato=eq.pagata&select=anteprima_path,stima`, { headers: leggi }, 'regalo');
          if (!riga) return risposta(404, { errore: 'non_trovata' });
          const anteprima = riga.anteprima_path ? await firmaFoto({ projectUrl: project, secret, path: riga.anteprima_path, scadeS: ANTEPRIMA_S }, { fetchImpl }) : null;
          return risposta(200, { anteprima, tondo: riga.stima?.tela?.forma === 'tondo' });
        }
        const { tipo, id, offerte = null } = body;
        if (!uuidValido(id) || !(tipo === 'acquisto' ? offerteValide(offerte) : tipo === 'commissione' && offerte === null)) return risposta(400, { errore: 'dati' });
        const suo = `id=eq.${id}&utente_id=eq.${encodeURIComponent(utente.id)}`;
        const [riga] = await json(tipo === 'commissione' ? `${rest}/commission_requests?${suo}&select=stato,${CAMPI_SPEDIZIONE}` : `${rest}/purchase_requests?${suo}&select=offerte(id,stato,${CAMPI_SPEDIZIONE})`, { headers: leggi }, 'regalo');
        const cose = riga ? (tipo === 'commissione' ? [riga] : (riga.offerte ?? []).filter((o) => offerte.includes(o.id))) : [];
        if (cose.length !== (offerte?.length ?? 1)) return risposta(404, { errore: 'non_trovata' });
        if (cose.some((c) => regaloDi(tipo, c) === null)) return risposta(409, { errore: 'stato' });
        for (const c of cose.filter((x) => regaloDi(tipo, x) === 'viaggio')) {
          const { modo, corriere, codice, link } = spedizioneLetta(c.spedizioni);
          // The same step Marina sets in Posta, without an email; she can set another one.
          await json(`${rest}/rpc/aggiorna_spedizione`, { method: 'POST', headers: scrivi, body: JSON.stringify({ p_id: crypto.randomUUID(), p_autore: utente.profilo ? utente.id : null, p_tipo: tipo, p_richiesta: id, p_offerte: offerte && [c.id], p_modo: modo, p_stato: 'consegnata', p_corriere: corriere, p_codice: codice, p_link: link }) }, 'arrivato');
        }
        const aperto = await json(`${rest}/rpc/apri_regalo`, { method: 'POST', headers: scrivi, body: JSON.stringify({ p_utente: utente.id, p_tipo: tipo, p_richiesta: id, p_offerte: offerte }) }, 'regalo');
        return risposta(200, { aperto });
      }

      case '/api/account/chiudi':
      case '/api/account/riapri': {
        const chiudi = pathname === '/api/account/chiudi';
        if (!utente.profilo) return risposta(404, { errore: 'profilo' });
        if (!chiudi) {
          if (!chiuso) return risposta(200, { chiuso: false, riapribile_fino: null });
          const fino = riapribileFino(utente.profilo.chiuso_il);
          if (!fino || new Date(fino).getTime() <= now()) return risposta(403, { errore: 'scaduto' });
        }
        const valore = chiudi ? new Date(now()).toISOString() : null;
        await json(
          `${rest}/profili?id=eq.${encodeURIComponent(utente.id)}`,
          { method: 'PATCH', headers: { ...scrivi, Prefer: 'return=minimal' }, body: JSON.stringify({ chiuso_il: valore }) },
          'profilo update',
        );
        return risposta(200, { chiuso: chiudi, riapribile_fino: riapribileFino(valore) });
      }
    }
  } catch {
    console.error('account request failed upstream');
    return servizio();
  }
  return testo(404, 'Not found');
}
