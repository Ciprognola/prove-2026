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
// 0.9-T15 (D373): as in the cart (D301), a request sent signed out by an email that
// has an account is a 409 `accesso` with nothing stored, and a new email gets its
// account with the request. `differita` marks a send with nobody at the form.
// Nothing logged here carries the email or the photo's path.
import config from '../data/dimmi-configuratore.json' with { type: 'json' };
import domandeCfg from '../data/dimmi-domande.json' with { type: 'json' };
import tecnicheCfg from '../data/tecniche-altre.json' with { type: 'json' };
import { dettaglioPrezzo } from '../lib/prezzo.mjs';
import { validaContatto, validaRisposte } from '../lib/commissione-validation.mjs';
import { honeypotTripped, submittedTooFast } from '../lib/contact-spam-checks.mjs';
import { componiCommissione, firmaFoto, linkPosta, spedisciAllArtista } from './email.mjs';
import { distanzaDalConfineKm } from './consegna-handler.mjs';
import { accountCollegabile } from './account-auth.mjs';
import { accessoRichiesto } from './accesso-richiesto.mjs';
import { creaAccountOspite, registraOspite } from './account-provvisorio.mjs';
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
  if (fields && (honeypotTripped(fields.website) || (submittedTooFast(fields.started_at, now()) && !(await accountCollegabile(request, env, deps))))) {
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

  // 0.6-T6 (D210): a valid token of an open account links the request; a token problem never refuses it.
  const account = await accountCollegabile(request, env, deps);
  const utenteId = account?.id ?? null;
  // As in the cart (0.9-T8): an account writes with its own email. Marina answers there.
  if (account) contatto.valori.email = account.email;

  try {
    if (idBrowser && (await giaRicevuta(ricerca))) return risposta(201, { ok: true });
    const sinceGlobalCap = new Date(now() - GLOBAL_CAP_WINDOW_MS).toISOString();
    const countRes = await fetchImpl(`${rest}/commission_requests?select=id&created_at=gte.${encodeURIComponent(sinceGlobalCap)}&limit=1`, {
      headers: { apikey: secret, Prefer: 'count=exact' },
    });
    const count = parseContentRangeTotal(countRes.headers.get('Content-Range'));
    if (count !== null && count >= COMMISSIONE_GLOBAL_CAP_MAX) {
      return risposta(429, { ok: false, errore: 'troppi' });
    }
    // Last, so that asking about an unknown email always costs a stored request, and those are capped.
    if (!utenteId && fields.differita !== true) {
      const accesso = await accessoRichiesto({ fetchImpl, base: rest, secret, email: contatto.valori.email, clientIp, ora: now(), rateLimiter: rateLimiterAccesso });
      if (accesso === 'limite') return risposta(429, { ok: false, errore: 'troppi' });
      if (accesso === 'accesso') return risposta(409, { ok: false, errore: 'accesso' });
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

  let inserted = false;
  let doppione = false;
  let nuova = null;
  try {
    const { url, options } = richiestaInserimento({
      base: rest,
      tabella: 'commission_requests',
      secret,
      idBrowser,
      riga: {
        name: contatto.valori.name,
        email: contatto.valori.email,
        risposte: v,
        tecnica: v.tecnica,
        tecnica_altra: altra,
        stima_eur: stima.totale,
        stima,
        consegna: v.estero ? 'estero' : v.consegna,
        cap: v.estero ? null : v.cap,
        comune,
        entro,
        foto_path: fotoPath,
        // Only when stored, so a request without one still works if the Worker runs before the migration.
        ...(anteprimaSalvata ? { anteprima_path: anteprimaPath } : {}),
        ...(utenteId ? { utente_id: utenteId } : {}),
      },
    });
    const insert = await fetchImpl(url, options);
    inserted = insert.ok;
    if (!inserted) console.error('commissione insert failed upstream');
    else ({ doppione, id: nuova } = await esitoInserimento(insert, idBrowser));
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

  // D154: sign the photo's link, then email the artist — after the answer, never instead of the stored row.
  waitUntil(
    spedisciAllArtista(
      env,
      async () => {
        const [fotoUrl, anteprimaLink] = await Promise.all([
          firmaFoto({ projectUrl, secret, path: fotoPath }, { fetchImpl }),
          anteprimaSalvata ? firmaFoto({ projectUrl, secret, path: anteprimaPath }, { fetchImpl }) : null,
        ]);
        const { subject, text } = componiCommissione(
          { contatto: contatto.valori, risposte: v, stima, comune, entro, consegna: v.estero ? 'estero' : v.consegna, cap: v.estero ? null : v.cap, fotoUrl, anteprima: { salvata: anteprimaSalvata, url: anteprimaLink }, provvisorio: stima.provvisorio, link: linkPosta(new URL(request.url).origin, 'commissione', nuova) },
          { testi, domande, tecnicheAltre },
        );
        return { subject, text, replyTo: contatto.valori.email };
      },
      { fetchImpl, testi },
    ),
  );
  // D373: a guest gets an account, with a temporary password by email (D295).
  if (!utenteId) {
    const { email, name: nome } = contatto.valori;
    const creaAccount = async () => {
      if (await registraOspite({ email, nome }, env, { fetchImpl })) await creaAccountOspite({ email, nome, origin: new URL(request.url).origin, richiesta: nuova }, env, { fetchImpl, now, testi });
    };
    waitUntil(creaAccount());
  }
  return risposta(201, { ok: true });
}
