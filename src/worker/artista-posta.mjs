// Marina's inbox, /api/artista/posta* (0.7-T2, D247, D248, D251, D252, ADR-015).
// The gate of artista-handler.mjs has already checked the role.
//
//   GET  /posta?archivio=1   → { voci, troncata, consegne }, newest or last updated first; `consegne`: paid, not delivered (0.8-T2)
//   POST /posta/apri         ← { tipo, id }: marks it read, answers everything about it
//   POST /posta/rispondi     ← an answer (controllaRisposta in src/lib/posta.mjs)
//   POST /posta/annulla      ← { id, tipo, richiesta, offerte }: a payment confirmed by mistake (0.9.1-T8, D398)
//   POST /posta/email        ← { risposta }: sends an email that did not leave
//   POST /posta/spedizione   ← a step of a shipment; with `avvisa` the buyer gets a short email (0.8-T2, D307, D397)
//   POST /posta/archivia     ← { tipo, id, archivia }
//
// Answers are stored only by the database functions; the emails follow.
import domandeCfg from '../data/dimmi-domande.json' with { type: 'json' };
import tecnicheCfg from '../data/tecniche-altre.json' with { type: 'json' };
import configuratore from '../data/dimmi-configuratore.json' with { type: 'json' };
import costi from '../data/spedizione-costi.json' with { type: 'json' };
import { altrePersone, controllaRisposta, giornoItaliano, haScritto, statoVoce, TIPI, uuidValido } from '../lib/posta.mjs';
import { domandaAperta, pagamentoDaControllare } from '../lib/offerte.mjs';
import { CAMPI_INDIRIZZO, luogoDi, modoDi } from '../lib/indirizzo.mjs';
import { CAMPI_SPEDIZIONE, controllaSpedizione, spedizioneLetta } from '../lib/spedizioni.mjs';
import { componiSpedizione } from '../lib/spedizione-email.mjs';
import { stimaSpedizione } from '../lib/spedizione-stima.mjs';
import { coseDi } from '../lib/tappe.mjs';
import { CAMPI_SCONTO, regaloPossibile, scontoLetto } from '../lib/sconti-prezzo.mjs';
import { LUOGO_COMMISSIONE, sintesiRichiesta } from './account-handler.mjs';
import { jsonResponse } from './api-common.mjs';
import { bloccoConsegna, bloccoStima, coppieRisposte, firmaFoto } from './email.mjs';
import { distanzaDalConfineKm } from './consegna-handler.mjs';
import { inviaRisposte, linkRichiesta, rispondeDalSito } from './email-risposte.mjs';
import { pubblica } from './pubblica.mjs';

export const MAX_VOCI = 200;
export const FOTO_BREVE_S = 60 * 60;
/** After this long an email still `da-inviare` is not on its way any more. */
export const EMAIL_IN_VOLO_MS = 60 * 1000;

const TABELLA = { messaggio: 'contact_messages', acquisto: 'purchase_requests', commissione: 'commission_requests' };
const OFFERTA = 'id,quadro,titolo,prezzo_eur,offerta_eur,domanda,domanda_chiusa_il,stato,importo_eur,consegna_modo,spedizione_eur,risposta_il,riservata_fino,pagabile_fino,pagata_il,pagamento_il,pagamento_metodo';
const CAMPI_ELENCO = {
  messaggio: 'id,created_at,name,status,message,inviate:risposte(tipo,email_stato,creato_il),scritti:messaggi_cliente(creato_il,scelta,testo),conversazioni(gestita_il)',
  acquisto: `id,numero,created_at,aggiornata_il,name,status,items,paese,citta,indirizzi(id),offerte(${OFFERTA},spedizioni(modo,stato)),inviate:risposte(tipo,email_stato,creato_il),scritti:messaggi_cliente(creato_il,scelta,testo),conversazioni(gestita_il)`,
  commissione: `id,numero,created_at,name,status,stato,pagamento_il,pagamento_metodo,importo_eur,consegna_modo,spedizione_eur,stima_eur,consegna,comune,${LUOGO_COMMISSIONE},tecnica,tecnica_altra,stima,indirizzi(id),spedizioni(modo,stato),inviate:risposte(tipo,email_stato,creato_il),scritti:messaggi_cliente(creato_il,scelta,testo),conversazioni(gestita_il)`,
};

const risposta = (status, body) => jsonResponse(status, body, { 'Cache-Control': 'no-store' });
const emailFerma = (r, ora) => r.email_stato === 'errore' || (r.email_stato === 'da-inviare' && ora - new Date(r.creato_il).getTime() > EMAIL_IN_VOLO_MS);

/** The payments the buyer says they sent and she has not confirmed (D292). */
const daControllare = (riga) => [riga, ...(riga.offerte ?? [])].filter(pagamentoDaControllare);

/** One line of the list; a payment to check, or what the customer writes, brings it back up. */
export function voceElenco(tipo, riga, ora, testi) {
  const pagamenti = daControllare(riga);
  return {
    tipo,
    id: riga.id,
    data: [riga.aggiornata_il ?? riga.created_at, ...pagamenti.map((p) => p.pagamento_il), ...(riga.scritti ?? []).map((s) => s.creato_il)].reduce((a, b) => (new Date(b) > new Date(a) ? b : a)),
    nome: riga.name,
    sintesi: sintesiRichiesta(tipo, riga, { testi }),
    posta: statoVoce(riga),
    domande: (riga.offerte ?? []).filter(domandaAperta).length,
    ...(tipo === 'messaggio' ? {} : { numero: riga.numero, cose: coseDi(tipo, riga), indirizzo: Boolean(riga.indirizzi), luogo: luogoDi(riga) }),
    pagamento: pagamenti.length > 0,
    scritto: haScritto(riga),
    stato: riga.stato ?? null,
    emailFerma: (riga.inviate ?? []).some((r) => emailFerma(r, ora)),
  };
}

/** What is paid and not delivered yet, one entry per request, the oldest payment first; archived ones too (D316). */
export function daConsegnare(offerte, commissioni, testi) {
  const cose = [
    ...offerte.map((o) => ({ tipo: 'acquisto', richiesta: o.purchase_requests, titolo: o.titolo, riga: o })),
    ...commissioni.map((c) => ({ tipo: 'commissione', richiesta: c, titolo: sintesiRichiesta('commissione', c, { testi }), riga: c })),
  ].filter(({ riga }) => riga.spedizioni?.stato !== 'consegnata');
  const consegne = new Map();
  for (const { tipo, richiesta, titolo, riga } of cose) {
    const voce = consegne.get(richiesta.id) ?? { tipo, id: richiesta.id, nome: richiesta.name, cose: [], indirizzo: null, dal: riga.pagata_il };
    const modo = modoDi(riga);
    voce.cose.push({ titolo, modo, stato: riga.spedizioni?.stato ?? null });
    if (modo === 'spedizione') voce.indirizzo = Boolean(richiesta.indirizzi);
    if (new Date(riga.pagata_il) < new Date(voce.dal)) voce.dal = riga.pagata_il;
    consegne.set(richiesta.id, voce);
  }
  return [...consegne.values()].sort((a, b) => new Date(a.dal).getTime() - new Date(b.dal).getTime());
}

async function elenco({ url, rest, leggi, json, deps, now }) {
  const archivio = url.searchParams.get('archivio') === '1';
  const pagate = (tabella, campi) => json(`${rest}/${tabella}?stato=eq.pagata&select=${campi},pagata_il,spedizioni(modo,stato)&order=pagata_il.desc&limit=${MAX_VOCI}`, { headers: leggi });
  const [offerte, commissioni, ...righe] = await Promise.all([
    archivio ? [] : pagate('offerte', 'titolo,consegna_modo,purchase_requests(id,name,indirizzi(id))'),
    archivio ? [] : pagate('commission_requests', 'id,name,tecnica,tecnica_altra,stima,consegna,consegna_modo,indirizzi(id)'),
    ...TIPI.map((tipo) =>
      json(`${rest}/${TABELLA[tipo]}?select=${CAMPI_ELENCO[tipo]}&status=${archivio ? 'eq' : 'neq'}.archived&order=created_at.desc&limit=${MAX_VOCI}`, { headers: leggi }),
    ),
  ]);
  const voci = TIPI.flatMap((tipo, i) => righe[i].map((riga) => voceElenco(tipo, riga, now(), deps.testi ?? {})));
  voci.sort((a, b) => new Date(b.data).getTime() - new Date(a.data).getTime());
  return risposta(200, { voci, troncata: righe.some((r) => r.length === MAX_VOCI), consegne: daConsegnare(offerte, commissioni, deps.testi ?? {}) });
}

/** What a payment or a shipment is about: some paintings of a purchase, or the whole commission. */
const cosePagate = (tipo, offerte) =>
  tipo === 'acquisto' ? Array.isArray(offerte) && offerte.length > 0 && offerte.length <= 20 && offerte.every(uuidValido) && new Set(offerte).size === offerte.length : tipo === 'commissione' && offerte === null;

const richiestaValida = (body) => TIPI.includes(body.tipo) && uuidValido(body.id);

/**
 * The offers whose discounts were also used by another email from the same
 * connection (D244): a note for her, never a block. A failure is no reason to keep the request closed.
 */
async function scontiDaGuardare(ids, { rest, scrivi, json }) {
  if (ids.length === 0) return [];
  try {
    return await json(`${rest}/rpc/sconti_da_guardare`, { method: 'POST', headers: scrivi, body: JSON.stringify({ p_offerte: ids }) });
  } catch {
    console.error('sconti da guardare: lettura non riuscita');
    return [];
  }
}

/** True when the address is where Marina delivers by hand (D119): only a hint, the choice is hers. */
function vicino(indirizzo, { capData = {}, confine = [] }) {
  if (indirizzo?.paese !== 'IT' || !Object.hasOwn(capData, indirizzo.cap)) return false;
  const [, lat, lon] = capData[indirizzo.cap];
  return distanzaDalConfineKm(lat, lon, confine) <= configuratore.consegnaManoKm;
}

async function apri(ctx) {
  const { body, rest, project, leggi, scrivi, json, deps, now } = ctx;
  if (!richiestaValida(body)) return risposta(400, { errore: 'dati' });
  const { tipo, id } = body;
  const tabella = `${rest}/${TABELLA[tipo]}?id=eq.${id}`;
  // First read, then load: from here on a new send makes a new request (D251), so what she reads does not change.
  const nuova = await json(`${tabella}&status=eq.new&select=id`, {
    method: 'PATCH',
    headers: { ...scrivi, Prefer: 'return=representation' },
    body: JSON.stringify({ status: 'read' }),
  });
  const parti = { acquisto: `,offerte(${OFFERTA},${CAMPI_SCONTO},${CAMPI_SPEDIZIONE})`, commissione: `,${CAMPI_SPEDIZIONE}` }[tipo] ?? '';
  const [riga] = await json(
    `${tabella}&select=*,profili!utente_id(chiuso_il)${parti},inviate:risposte(id,creato_il,tipo,esiti,testo,corpo,importo_eur,consegna,email_stato,profili(nome)),scritti:messaggi_cliente(id,creato_il,testo,scelta),conversazioni(gestita_il)&inviate.order=creato_il.asc&scritti.order=creato_il.asc`,
    { headers: leggi },
  );
  if (!riga) return risposta(404, { errore: 'non_trovata' });

  const ora = now();
  const testi = deps.testi ?? {};
  const fuori = {
    tipo,
    id,
    data: riga.created_at,
    aggiornata_il: riga.aggiornata_il ?? null,
    nuova: nuova.length > 0,
    posta: statoVoce(riga),
    nome: riga.name,
    email: riga.email,
    // A closed account opens nothing: she writes to its owner as to someone without one.
    conAccount: await rispondeDalSito(riga, ctx),
    accountChiuso: Boolean(riga.profili?.chiuso_il),
    messaggio: riga.message ?? null,
    risposte: riga.inviate.map(({ profili, ...r }) => ({ ...r, autore: profili?.nome ?? null, emailFerma: emailFerma(r, ora) })),
    scritti: riga.scritti ?? [],
    gestita_il: riga.conversazioni?.gestita_il ?? null,
  };

  if (tipo !== 'messaggio') {
    const [indirizzo] = await json(`${rest}/indirizzi?${tipo === 'acquisto' ? 'richiesta_id' : 'commissione_id'}=eq.${id}&select=${Object.keys(CAMPI_INDIRIZZO)}`, { headers: leggi });
    fuori.indirizzo = indirizzo ?? null;
    // Where they said they live when they asked (D390): of a commission for abroad, among its answers.
    const { paese, citta } = tipo === 'commissione' ? riga.risposte : riga;
    fuori.luogo = luogoDi({ ...riga, paese, citta });
    fuori.numero = riga.numero;
    fuori.vicino = vicino(indirizzo, deps);
    fuori.costiProvvisori = costi.provvisorio;
  }
  const dove = fuori.indirizzo?.paese ?? fuori.luogo?.paese;
  if (tipo === 'acquisto') {
    const tele = Object.fromEntries((deps.editor ?? []).map((q) => [q.slug, q.dimensioni_cm]));
    const numeri = Object.fromEntries((riga.items ?? []).map((i) => [i.slug, i.numero]));
    const slugs = riga.offerte.map((o) => `"${o.quadro.replace(/["\\]/g, '\\$&')}"`).join(',');
    const altre = slugs
      ? await json(
          `${rest}/offerte?quadro=in.(${encodeURIComponent(slugs)})&richiesta_id=neq.${id}&stato=in.(inviata,accettata,controproposta,pagata)&select=quadro,stato,riservata_fino,pagabile_fino,richiesta_id`,
          { headers: leggi },
        )
      : [];
    const guardare = await scontiDaGuardare(riga.offerte.filter((o) => o.sconti_offerta).map((o) => o.id), ctx);
    fuori.offerte = riga.offerte
      .map(({ spedizioni, sconti_offerta: sconto, ...o }) => ({ ...o, sconto: sconto ? { ...scontoLetto(sconto), guarda: guardare.includes(o.id) } : null, spedizione: spedizioneLetta(spedizioni), stimaSpedizione: stimaSpedizione({ paese: dove, larghezzaCm: tele[o.quadro]?.larghezza, altezzaCm: tele[o.quadro]?.altezza }, costi), altre: altrePersone(altre.filter((a) => a.quadro === o.quadro), ora) }))
      .sort((a, b) => (numeri[a.quadro] ?? 0) - (numeri[b.quadro] ?? 0));
    fuori.regalo = regaloPossibile(fuori.offerte);
  }
  if (tipo === 'commissione') {
    const { fetchImpl = globalThis.fetch } = deps;
    const firma = (path) => (path ? firmaFoto({ projectUrl: project, secret: leggi.apikey, path, scadeS: FOTO_BREVE_S }, { fetchImpl }) : null);
    const [foto, anteprima] = await Promise.all([firma(riga.foto_path), firma(riga.anteprima_path)]);
    fuori.commissione = {
      sintesi: sintesiRichiesta('commissione', riga, { testi }),
      stato: riga.stato,
      stima_eur: riga.stima_eur,
      importo_eur: riga.importo_eur,
      consegna_modo: riga.consegna_modo,
      spedizione_eur: riga.spedizione_eur,
      stimaSpedizione: stimaSpedizione({ paese: dove, larghezzaCm: riga.stima.tela?.larghezzaCm, altezzaCm: riga.stima.tela?.altezzaCm }, costi),
      pagamento_il: riga.pagamento_il,
      pagamento_metodo: riga.pagamento_metodo,
      risposte: coppieRisposte(riga.risposte, domandeCfg, tecnicheCfg.tecniche, testi),
      biglietto: riga.risposte.messaggio || null,
      stima: bloccoStima(riga.stima, riga.stima.provvisorio === true, testi, tecnicheCfg.tecniche),
      consegna: bloccoConsegna(riga, riga.consegna === 'estero', testi),
      foto,
      anteprima,
      modo: modoDi(riga),
      spedizione: spedizioneLetta(riga.spedizioni),
      conAnteprima: Boolean(riga.anteprima_path),
    };
  }
  return risposta(200, fuori);
}

/**
 * A painting just paid is `venduto` on the site too, through the publishing lane
 * (ADR-013); a payment taken back makes it `disponibile` again, if it had been
 * published as sold. Asked again, it does not queue it twice; a painting sold before
 * and put back on sale since is queued again. Never throws: the state is already
 * stored, and the site reads who holds the painting from the database.
 */
async function pubblicaStato(slugs, stato, ctx) {
  if (slugs.length === 0) return true;
  const { rest, leggi, json, now } = ctx;
  try {
    const ultime = await Promise.all(
      slugs.map((slug) =>
        json(`${rest}/modifiche_contenuti?tipo=eq.quadro&chiave=eq.${encodeURIComponent(slug)}&dati->>stato=not.is.null&stato=neq.rifiutata&select=messo:dati->>stato&order=creato_il.desc,id.desc&limit=1`, { headers: leggi }),
      ),
    );
    const venduto = stato === 'venduto';
    const modifiche = slugs
      .filter((_, i) => (ultime[i][0]?.messo === 'venduto') !== venduto)
      .map((chiave) => ({ tipo: 'quadro', chiave, dati: { stato, venduto_il: venduto ? giornoItaliano(now()) : null } }));
    if (modifiche.length > 0) await pubblica(ctx, modifiche);
    return true;
  } catch {
    console.error('stato del quadro non messo in coda');
    return false;
  }
}

/** The emails finish even if Marina closes the page meanwhile. */
function spedisci(ids, ctx) {
  const { deps } = ctx;
  const invio = inviaRisposte(ids, { ...ctx, testi: deps.testi ?? {}, fetchImpl: deps.fetchImpl ?? globalThis.fetch });
  deps.waitUntil?.(invio);
  return invio;
}

async function rispondi(ctx) {
  const { body, rest, scrivi, json, utente } = ctx;
  const { errore, offerta } = controllaRisposta(body);
  if (errore) return risposta(400, { errore, ...(offerta ? { offerta } : {}) });
  const { id, tipo, richiesta, risposta: scelta = null, esiti = [] } = body;
  const fatto = await json(`${rest}/rpc/rispondi_con_consegna`, {
    method: 'POST',
    headers: scrivi,
    body: JSON.stringify({
      p_id: id,
      p_tipo: tipo,
      p_richiesta: richiesta,
      p_autore: utente.id,
      p_testo: body.testo?.trim() || null,
      p_esiti:
        esiti.length === 0
          ? null
          : esiti.map((e) => ({
              offerta: e.offerta,
              risposta: e.risposta,
              testo: e.testo?.trim() || null,
              ...(e.risposta === 'controproposta' ? { importo_eur: e.importo_eur } : {}),
              ...(e.sconto ? { sconto: e.sconto } : {}),
            })),
      p_risposta: scelta,
      p_importo: scelta === 'controproposta' ? body.importo_eur : null,
      p_consegna: body.consegna ? { modo: body.consegna.modo, spedizione_eur: body.consegna.spedizione_eur } : null,
    }),
  });

  const pagate = new Set(esiti.filter((e) => e.risposta === 'pagata').map((e) => e.offerta));
  const venduti = (fatto.offerte ?? []).filter((o) => pagate.has(o.id) && o.stato === 'pagata').map((o) => o.quadro);
  const [email, vetrina] = await Promise.all([spedisci(fatto.risposte, ctx), pubblicaStato(venduti, 'venduto', ctx)]);
  const avvisi = fatto.risposte.filter((r) => r !== id);
  return risposta(200, {
    gia: fatto.gia,
    email: email[id] === true,
    avvisi: avvisi.length,
    avvisiFermi: avvisi.filter((r) => !email[r]).length,
    vetrina,
  });
}

/** The short email about a step, for the owner of the request; null when the request is gone. */
async function emailSpedizione({ tipo, richiesta, offerte, ...passo }, ctx) {
  const { rest, leggi, json, env, deps } = ctx;
  const [r] = await json(`${rest}/${TABELLA[tipo]}?id=eq.${richiesta}&select=numero,name,email,utente_id,profili!utente_id(chiuso_il)${tipo === 'acquisto' ? ',offerte(id,titolo)' : ''}`, { headers: leggi });
  if (!r) return null;
  const titoli = (r.offerte ?? []).filter((o) => offerte.includes(o.id)).map((o) => o.titolo);
  return componiSpedizione(passo, { nome: r.name, numero: r.numero, titoli, link: (await rispondeDalSito(r, ctx)) ? linkRichiesta(env, richiesta) : null }, deps.testi ?? {});
}

/** One step for one or several paintings, or a commission; with `avvisa`, the buyer gets a short email (D307, D397). */
async function spedizione(ctx) {
  const { body, rest, scrivi, json, utente } = ctx;
  const { id, tipo, richiesta, offerte = null, modo, stato, corriere = null, codice = null, link = null, avvisa = false } = body;
  if (!uuidValido(id) || !uuidValido(richiesta) || !cosePagate(tipo, offerte) || typeof avvisa !== 'boolean' || (avvisa && stato === 'pittura')) return risposta(400, { errore: 'dati' });
  const sbaglio = controllaSpedizione({ tipo, modo, stato, corriere, codice, link });
  if (sbaglio) return risposta(400, { errore: sbaglio });
  const email = avvisa ? await emailSpedizione({ tipo, richiesta, offerte, modo, stato, corriere, codice, link }, ctx) : null;
  if (avvisa && !email) return risposta(404, { errore: 'non_trovata' });
  const fatto = await json(`${rest}/rpc/aggiorna_spedizione`, {
    method: 'POST',
    headers: scrivi,
    body: JSON.stringify({
      p_id: id,
      p_autore: utente.id,
      p_tipo: tipo,
      p_richiesta: richiesta,
      p_offerte: offerte,
      p_modo: modo,
      p_stato: stato,
      p_corriere: corriere,
      p_codice: codice,
      p_link: link,
      p_oggetto: email?.oggetto ?? null,
      p_corpo: email?.corpo ?? null,
    }),
  });
  const inviate = fatto.risposta ? await spedisci([fatto.risposta], ctx) : null;
  return risposta(200, { gia: fatto.gia, email: inviate && inviate[fatto.risposta] === true });
}

/** A payment confirmed by mistake: back to where it was, and the buyer is told (D398). */
async function annulla(ctx) {
  const { body, rest, scrivi, json, utente, deps } = ctx;
  const { id, tipo, richiesta, offerte = null } = body;
  if (!uuidValido(id) || !uuidValido(richiesta) || !cosePagate(tipo, offerte)) return risposta(400, { errore: 'dati' });
  const fatto = await json(`${rest}/rpc/annulla_pagamento`, {
    method: 'POST',
    headers: scrivi,
    body: JSON.stringify({ p_id: id, p_autore: utente.id, p_tipo: tipo, p_richiesta: richiesta, p_offerte: offerte, p_testo: (deps.testi ?? {})['email.risposta.annullato'] }),
  });
  const [email, vetrina] = await Promise.all([spedisci(fatto.risposte, ctx), pubblicaStato(fatto.quadri, 'disponibile', ctx)]);
  return risposta(200, { gia: fatto.gia, email: email[id] === true, vetrina });
}

async function rimandaEmail(ctx) {
  const { body } = ctx;
  if (!uuidValido(body.risposta)) return risposta(400, { errore: 'dati' });
  const email = await spedisci([body.risposta], ctx);
  return risposta(200, { email: email[body.risposta] === true });
}

async function archivia({ body, rest, leggi, scrivi, json }) {
  if (!richiestaValida(body) || typeof body.archivia !== 'boolean') return risposta(400, { errore: 'dati' });
  const riga = `${rest}/${TABELLA[body.tipo]}?id=eq.${body.id}`;
  let status = 'archived';
  if (!body.archivia) {
    const [trovata] = await json(`${riga}&select=id${body.tipo === 'acquisto' ? ',offerte(stato)' : ''},inviate:risposte(tipo,creato_il),scritti:messaggi_cliente(creato_il,scelta,testo),conversazioni(gestita_il)`, { headers: leggi });
    if (!trovata) return risposta(404, { errore: 'non_trovata' });
    // A "you missed it" notice is not an answer to the request.
    status = trovata.inviate.some((r) => r.tipo !== 'superata') && !haScritto(trovata) ? 'answered' : 'read';
  }
  const cambiate = await json(`${riga}&select=id`, { method: 'PATCH', headers: { ...scrivi, Prefer: 'return=representation' }, body: JSON.stringify({ status }) });
  return cambiate.length > 0 ? risposta(200, { archiviata: body.archivia }) : risposta(404, { errore: 'non_trovata' });
}

export const ROTTE_POSTA = [
  { metodo: 'GET', percorso: '/api/artista/posta', gestisci: elenco },
  { metodo: 'POST', percorso: '/api/artista/posta/apri', gestisci: apri },
  { metodo: 'POST', percorso: '/api/artista/posta/rispondi', gestisci: rispondi },
  { metodo: 'POST', percorso: '/api/artista/posta/annulla', gestisci: annulla },
  { metodo: 'POST', percorso: '/api/artista/posta/spedizione', gestisci: spedizione },
  { metodo: 'POST', percorso: '/api/artista/posta/email', gestisci: rimandaEmail },
  { metodo: 'POST', percorso: '/api/artista/posta/archivia', gestisci: archivia },
];
