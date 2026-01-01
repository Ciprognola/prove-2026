// Core logic for POST /api/commissione (0.5-T4, ADR-009, D140–D142): the end of
// the "Dimmi il tuo quadro" journey. A visitor's name, email, answers and
// reference photo arrive as multipart/form-data; the photo goes into the private
// Storage bucket `foto-commissioni` and the request into `commission_requests`.
// Same model as `richiesta-handler.mjs` — injectable `fetchImpl`, `now`,
// `rateLimiter` — and the same Supabase access (the secret key held by the
// Worker, the table open to `service_role` only).
//
// The estimate and the delivery check are recomputed here from the configurator
// and the committed CAP data, never taken from the request (D141): a visitor can
// only say *what* they chose, not what it costs or whether they are in range.
// 0.9.1-T11, 0.9.2-T3 (D405, D445): as in the cart, only an account whose owner chose its
// password can send. From anyone else the offer waits, photo included, until they press
// the button in their email (answer `conferma: true`); an email whose account has a
// password gets a 409 `accesso` with nothing stored. `registraCommissione()` is the last
// step, for both ways. `differita` marks a send with nobody at the form.
// 0.9.1-T10 (D400, D403), 0.9.2-T3 (D446): the delivery address may come with it, and the answer has the order
// number. Without a browser id no number is told: such a request comes from no page of ours.
// Nothing logged here carries the email or the photo's path.
import config from '../data/dimmi-configuratore.json' with { type: 'json' };
import domandeCfg from '../data/dimmi-domande.json' with { type: 'json' };
import tecnicheCfg from '../data/tecniche-altre.json' with { type: 'json' };
import { dettaglioPrezzo } from '../lib/prezzo.mjs';
import { validaContatto, validaRecapito, validaRisposte } from '../lib/commissione-validation.mjs';
import { honeypotTripped, submittedTooFast } from '../lib/contact-spam-checks.mjs';
import { componiCommissione, firmaFoto, linkPosta, spedisciAllArtista } from './email.mjs';
import { distanzaDalConfineKm } from './consegna-handler.mjs';
import { accountPerInviare } from './account-auth.mjs';
import { deveEntrare, sospendi } from './offerta-sospesa.mjs';
import { codiceCampagna } from '../lib/visite.mjs';
import { segnaCampagna } from './artista-gestione.mjs';
import {
  GLOBAL_CAP_WINDOW_MS,
  PROJECT_REF,
  SECRET_ENV_NAME,
  createMemoryRateLimiter,
  giaRicevuta,
  idBrowserValido,
  esitoInserimento,
  isForeignOrigin,
  jsonResponse,
  parseContentRangeTotal,
  parseJsonObject,
  richiestaInserimento,
  connessioneDi,
} from './api-common.mjs';

export const MAX_REQUEST_BYTES = 4 * 1024 * 1024;
export const MAX_FOTO_BYTES = 2_621_440; // 2.5 MiB, the bucket's own limit
export const MAX_ANTEPRIMA_BYTES = 1_048_576; // the painted preview (D164)
export const MAX_DATI_BYTES = 16 * 1024;
export const COMMISSIONE_LIMIT_MAX = 3;
export const COMMISSIONE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
export const COMMISSIONE_GLOBAL_CAP_MAX = 20;
export const BUCKET = 'foto-commissioni';

// Its own limiter instance: a commission is rarer than a contact message.
const sharedRateLimiter = createMemoryRateLimiter({ max: COMMISSIONE_LIMIT_MAX, windowMs: COMMISSIONE_LIMIT_WINDOW_MS });

const risposta = (status, body, headers = {}) => jsonResponse(status, body, { 'Cache-Control': 'no-store', ...headers });
const nonDisponibile = () => risposta(503, { ok: false, errore: 'nondisponibile' });

function isMultipart(request) {
  return (request.headers.get('Content-Type') || '').toLowerCase().startsWith('multipart/form-data');
}

/** A `File`/`Blob` from the form, not a string. */
function isBlob(value) {
  return value !== null && typeof value === 'object' && typeof value.size === 'number' && typeof value.slice === 'function';
}

/**
 * What the visitor's page showed, when it is not what the settings give now
 * (D272): Marina changed a size or a price meanwhile. Only told to her; the
 * estimate stays the Worker's own (D141). null when it is the same or not valid.
 */
export function vistaDiversa(vista, stima) {
  const { larghezzaCm, altezzaCm, totale } = vista ?? {};
  const ok = [larghezzaCm, altezzaCm].every((n) => Number.isInteger(n) && n > 0 && n <= 1000) && Number.isInteger(totale) && totale >= 0 && totale <= 1_000_000;
  if (!ok || (larghezzaCm === stima.tela.larghezzaCm && altezzaCm === stima.tela.altezzaCm && totale === stima.totale)) return null;
  return { larghezzaCm, altezzaCm, totale };
}

async function startsWithJpegMarker(blob) {
  const head = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
  return head.length === 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
}

export async function handleCommissione(request, env, deps = {}) {
  const {
    fetchImpl = globalThis.fetch,
    now = () => Date.now(),
    rateLimiter = sharedRateLimiter,
    rateLimiterAccesso,
    uuid = () => crypto.randomUUID(),
    capData = {},
    confine = [],
    configuratore = config,
    domande = domandeCfg,
    tecnicheAltre = tecnicheCfg.tecniche,
    waitUntil = () => {},
    testi = {},
  } = deps;

  if (env.IS_COMING_SOON) {
    return risposta(404, { ok: false, errore: 'non-trovato' });
  }
  if (request.method !== 'POST') {
    return risposta(405, { ok: false, errore: 'metodo' }, { Allow: 'POST' });
  }
  if (isForeignOrigin(request)) {
    return risposta(403, { ok: false, errore: 'origine' });
  }
  // A body of unknown length is refused like an oversized one: the browser always sends the length.
  const declared = request.headers.get('Content-Length');
  const length = declared === null || declared.trim() === '' ? NaN : Number(declared);
  if (!Number.isFinite(length) || length > MAX_REQUEST_BYTES) {
    return risposta(413, { ok: false, errore: 'richiesta' });
  }
  if (!isMultipart(request)) {
    return risposta(400, { ok: false, errore: 'dati', campi: [] });
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return risposta(400, { ok: false, errore: 'dati', campi: [] });
  }
  const datiText = form.get('dati');
  const fields =
    typeof datiText === 'string' && new TextEncoder().encode(datiText).length <= MAX_DATI_BYTES ? parseJsonObject(datiText) : null;

  // Honeypot and too-fast submissions get a success-shaped response with
  // nothing stored, as on the other forms: a probe can't tell "dropped" from "kept".
  // Signed in there is nothing to fill in, so a quick send is a real one, as in the cart (0.8-T9).
  const accesso = !fields || honeypotTripped(fields.website) ? null : await accountPerInviare(request, env, deps);
  if (fields && (!accesso || (submittedTooFast(fields.started_at, now()) && !accesso.account))) {
    return risposta(201, { ok: true });
  }

  const clientIp = connessioneDi(request);
  if (!rateLimiter.check(clientIp, now())) {
    return risposta(429, { ok: false, errore: 'troppi' });
  }
  rateLimiter.record(clientIp, now());

  if (!fields) {
    return risposta(400, { ok: false, errore: 'dati', campi: [] });
  }
  const contatto = validaContatto(fields);
  const risposte = validaRisposte(fields.risposte, { domande, configuratore, tecnicheAltre, oggi: new Date(now()), luogoFacoltativo: fields.differita === true });
  if (!contatto.ok || !risposte.ok) {
    return risposta(400, { ok: false, errore: 'dati', campi: [...contatto.errori, ...risposte.errori] });
  }
  const v = risposte.valori;
  // Whole, or none: then it is asked before paying (D446).
  const { valori: recapito, campi: sbagliati } = validaRecapito(fields.indirizzo, v, contatto.valori.name);
  if (Object.keys(sbagliati).length > 0) return risposta(400, { ok: false, errore: 'dati', campi: Object.keys(sbagliati).map((c) => `indirizzo.${c}`) });

  // D141: the delivery check from the committed data. An unknown CAP leaves `entro` null.
  let comune = null;
  let entro = null;
  if (!v.estero && Object.hasOwn(capData, v.cap)) {
    const [nome, lat, lon] = capData[v.cap];
    comune = nome;
    entro = distanzaDalConfineKm(lat, lon, confine) <= configuratore.consegnaManoKm;
  }
  // Hand delivery is only offered in range; beyond it the visitor asks for it as an exception.
  if (v.consegna === 'mano' && entro !== true) {
    return risposta(400, { ok: false, errore: 'dati', campi: ['consegna'] });
  }

  const foto = form.get('foto');
  if (!isBlob(foto) || foto.size === 0 || foto.size > MAX_FOTO_BYTES || !(await startsWithJpegMarker(foto))) {
    return risposta(400, { ok: false, errore: 'foto' });
  }

  // D164: the painted preview is a bonus. Anything wrong with it is dropped, never a reason to refuse the request.
  let anteprima = form.get('anteprima');
  if (anteprima !== null && !(isBlob(anteprima) && anteprima.size > 0 && anteprima.size <= MAX_ANTEPRIMA_BYTES && (await startsWithJpegMarker(anteprima)))) {
    console.error('commissione anteprima scartata');
    anteprima = null;
  }

  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  const secret = env[SECRET_ENV_NAME[target]];
  if (!secret) {
    return nonDisponibile();
  }

  // D141: the estimate from the configurator.
  const altra = v.tecnica === 'altra' ? v.tecnicaAltra : null;
  const stima = dettaglioPrezzo(configuratore, { forma: v.forma, misura: v.misura, tecnica: altra ? null : v.tecnica, tecnicaAltra: altra });
  const vista = vistaDiversa(fields.vista, stima);
  if (vista) stima.vista = vista;

  const projectUrl = `https://${PROJECT_REF[target]}.supabase.co`;
  const rest = `${projectUrl}/rest/v1`;
  const mese = new Date(now()).toISOString().slice(0, 7);
  const base = `${mese}/${uuid()}`;
  const fotoPath = `${base}.jpg`;
  const anteprimaPath = `${base}-anteprima.jpg`;
  const objectUrl = `${projectUrl}/storage/v1/object/${BUCKET}/${fotoPath}`;
  const anteprimaUrl = `${projectUrl}/storage/v1/object/${BUCKET}/${anteprimaPath}`;

  // 0.6-T7 (D211): a request sent again is already here: no upload, no row, no email.
  const idBrowser = idBrowserValido(fields.id_browser);
  const ricerca = { fetchImpl, base: rest, tabella: 'commission_requests', secret, idBrowser };

  try {
    if (idBrowser && (await giaRicevuta(ricerca))) return risposta(201, { ok: true });
    // D405, before the photo goes up. Not known is not refused: the browser tries again.
    if (accesso.errore === 'servizio') return nonDisponibile();
    if (accesso.errore === 'chiuso') return risposta(409, { ok: false, errore: 'chiuso' });
    // As in the cart (0.9-T8): an account writes with its own email. Marina answers there.
    if (accesso.account) contatto.valori.email = accesso.account.email;
    const sinceGlobalCap = new Date(now() - GLOBAL_CAP_WINDOW_MS).toISOString();
    const countRes = await fetchImpl(`${rest}/commission_requests?select=id&created_at=gte.${encodeURIComponent(sinceGlobalCap)}&limit=1`, {
      headers: { apikey: secret, Prefer: 'count=exact' },
    });
    const count = parseContentRangeTotal(countRes.headers.get('Content-Range'));
    if (count !== null && count >= COMMISSIONE_GLOBAL_CAP_MAX) {
      return risposta(429, { ok: false, errore: 'troppi' });
    }
    if (!accesso.account) {
      const come = await deveEntrare({ email: contatto.valori.email, clientIp, ora: now(), rateLimiter: rateLimiterAccesso }, env, { fetchImpl });
      if (come === 'limite') return risposta(429, { ok: false, errore: 'troppi' });
      if (come === 'accesso') return risposta(409, { ok: false, errore: 'accesso' });
    }
  } catch {
    console.error('commissione count threw');
    return nonDisponibile();
  }

  // The photo goes up as the `File` itself, never copied into JS arrays: the
  // Workers Free plan allows little CPU time per request. No upsert.
  try {
    const upload = await fetchImpl(objectUrl, {
      method: 'POST',
      headers: { apikey: secret, 'Content-Type': 'image/jpeg', 'x-upsert': 'false' },
      body: foto,
    });
    if (!upload.ok) {
      console.error('commissione upload failed upstream');
      return nonDisponibile();
    }
  } catch {
    console.error('commissione upload threw');
    return nonDisponibile();
  }

  // The preview goes up the same way, after the photo. If it fails the request carries on without it.
  let anteprimaSalvata = false;
  if (anteprima !== null) {
    try {
      const upload = await fetchImpl(anteprimaUrl, {
        method: 'POST',
        headers: { apikey: secret, 'Content-Type': 'image/jpeg', 'x-upsert': 'false' },
        body: anteprima,
      });
      anteprimaSalvata = upload.ok;
      if (!anteprimaSalvata) console.error('commissione anteprima upload failed upstream');
    } catch {
      console.error('commissione anteprima upload threw');
    }
  }

  /** Best effort: an orphan photo is harmless but is not left behind on purpose. */
  const togliCaricati = async () => {
    for (const url of anteprimaSalvata ? [objectUrl, anteprimaUrl] : [objectUrl]) {
      try {
        await fetchImpl(url, { method: 'DELETE', headers: { apikey: secret } });
      } catch {
        console.error('commissione cleanup threw');
      }
    }
  };

  const { origin } = new URL(request.url);
  const dati = { risposte: v, recapito, stima, comune, entro, campagna: codiceCampagna(fields.campagna) };
  if (!accesso.account) {
    // The estimate is the one they were shown; the photo waits in the bucket with the rest.
    const { esito, gia, tenuta } = await sospendi(
      { idBrowser: idBrowser ?? uuid(), tipo: 'commissione', email: contatto.valori.email, nome: contatto.valori.name, dati, precedente: idBrowserValido(fields.precedente), foto: fotoPath, anteprima: anteprimaSalvata ? anteprimaPath : null },
      env,
      { fetchImpl, testi, origin },
    );
    // Sent again, it already has its photo. Not kept, it needs none.
    if (gia || (esito !== 'sospesa' && !tenuta)) await togliCaricati();
    if (esito === 'limite') return risposta(429, { ok: false, errore: 'troppi' });
    if (esito === 'errore') return nonDisponibile();
    return risposta(201, esito === 'inviata' ? { ok: true } : { ok: true, conferma: true });
  }

  const res = await registraCommissione(
    { ...dati, contatto: contatto.valori, fotoPath, anteprimaPath: anteprimaSalvata ? anteprimaPath : null, idBrowser, account: accesso.account, origin, togliCaricati },
    env,
    { fetchImpl, waitUntil, testi, domande, tecnicheAltre },
  );
  const { richiesta, ...corpo } = await res.json();
  return risposta(res.status, corpo);
}

/**
 * Stores the commission of an account, its photo already in the bucket, and emails Marina.
 * @param {{ contatto: { name: string, email: string }, risposte: object, recapito: object | null, stima: object, comune: string | null, entro: boolean | null, fotoPath: string, anteprimaPath: string | null, idBrowser: string | null, campagna?: string | null, account: { id: string }, origin: string, togliCaricati?: () => Promise<void> }} commissione
 *   `togliCaricati`: takes away a photo uploaded by this very request; one that waited is the row's
 */
export async function registraCommissione(
  { contatto, risposte: v, recapito, stima, comune, entro, fotoPath, anteprimaPath, idBrowser, campagna = null, account, origin, togliCaricati = async () => {} },
  env,
  { fetchImpl = globalThis.fetch, waitUntil = () => {}, testi = {}, domande = domandeCfg, tecnicheAltre = tecnicheCfg.tecniche },
) {
  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  const secret = env[SECRET_ENV_NAME[target]];
  const projectUrl = `https://${PROJECT_REF[target]}.supabase.co`;
  const rest = `${projectUrl}/rest/v1`;
  const ricerca = { fetchImpl, base: rest, tabella: 'commission_requests', secret, idBrowser };
  let inserted = false;
  let doppione = false;
  let nuova = null;
  let numero = null;
  try {
    const { url, options } = richiestaInserimento({
      base: rest,
      tabella: 'commission_requests',
      secret,
      idBrowser,
      campi: 'id,numero',
      riga: {
        name: contatto.name,
        email: contatto.email,
        risposte: v,
        tecnica: v.tecnica,
        tecnica_altra: v.tecnica === 'altra' ? v.tecnicaAltra : null,
        stima_eur: stima.totale,
        stima,
        consegna: v.estero ? 'estero' : v.consegna,
        cap: v.estero ? null : v.cap,
        comune,
        entro,
        foto_path: fotoPath,
        ...(recapito ? { recapito } : {}),
        // Only when stored, so a request without one still works if the Worker runs before the migration.
        ...(anteprimaPath ? { anteprima_path: anteprimaPath } : {}),
        utente_id: account.id,
      },
    });
    const insert = await fetchImpl(url, options);
    inserted = insert.ok;
    if (!inserted) console.error('commissione insert failed upstream');
    else ({ doppione, id: nuova, numero } = await esitoInserimento(insert, idBrowser));
  } catch {
    console.error('commissione insert threw');
  }

  if (!inserted) {
    // With a browser id the retry is answered from the stored row, so a row
    // written despite the failure must keep its photo: delete only when the
    // table confirms there is none.
    let forseScritta = false;
    if (idBrowser) {
      try {
        forseScritta = await giaRicevuta(ricerca);
      } catch {
        forseScritta = true;
      }
    }
    if (!forseScritta) await togliCaricati();
    return nonDisponibile();
  }
  // A parallel retry stored its own photo first: these two are not needed, and it sends the email.
  if (doppione) {
    await togliCaricati();
    return risposta(201, { ok: true });
  }

  if (campagna && nuova) waitUntil(segnaCampagna({ tipo: 'commissione', richiesta: nuova, campagna }, env, { fetchImpl }));

  // D154: sign the photo's link, then email the artist — after the answer, never instead of the stored row.
  waitUntil(
    spedisciAllArtista(
      env,
      async () => {
        const [fotoUrl, anteprimaLink] = await Promise.all([
          firmaFoto({ projectUrl, secret, path: fotoPath }, { fetchImpl }),
          anteprimaPath ? firmaFoto({ projectUrl, secret, path: anteprimaPath }, { fetchImpl }) : null,
        ]);
        const { subject, text } = componiCommissione(
          { contatto, risposte: v, stima, comune, entro, consegna: v.estero ? 'estero' : v.consegna, cap: v.estero ? null : v.cap, fotoUrl, anteprima: { salvata: Boolean(anteprimaPath), url: anteprimaLink }, provvisorio: stima.provvisorio, numero, link: linkPosta(origin, 'commissione', nuova) },
          { testi, domande, tecnicheAltre },
        );
        return { subject, text, replyTo: contatto.email };
      },
      { fetchImpl, testi },
    ),
  );
  return risposta(201, { ok: true, richiesta: nuova, ...(numero ? { numero } : {}) });
}
