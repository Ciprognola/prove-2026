// What a commission request may hold (0.5-T4, D141), checked the same way in
// the browser before sending and in the Worker (`src/worker/commissione-handler.mjs`)
// before storing. Pure: no DOM, no network. The answers are checked against
// the journey's own data files, so a new option in src/data/dimmi-domande.json
// is accepted here without a code change.
//
// The Worker stores `valori` (the cleaned answers), never the object it was
// given: unknown keys are dropped, and the fields that belong to a follow-up
// ("messaggio", "data") are kept only while their option is the chosen one.
import { validateContact } from './contact-validation.mjs';
import { controllaIndirizzo, controllaLuogo, indirizzoIniziato } from './indirizzo.mjs';
import { suPiuRighe } from './testo-visitatore.mjs';
import { CONSEGNE, TECNICA_ALTRA, dataMinima } from './percorso.mjs';
import { SCALA_MAX, SCALA_MIN_VALIDA, predefinita } from './inquadratura.mjs';

const CAP = /^\d{5}$/;
const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isString = (v) => typeof v === 'string';
const isNumero = (v) => typeof v === 'number' && Number.isFinite(v);

/** The photo's framing (D144): numbers only, no other keys. Missing means the centre crop. */
function inquadraturaValida(dato) {
  if (dato === undefined) return { ok: true, valore: predefinita() };
  if (!isObject(dato)) return { ok: false };
  const { cx, cy, scala } = dato;
  const chiavi = Object.keys(dato);
  const ok =
    chiavi.length === 3 &&
    [cx, cy, scala].every(isNumero) &&
    cx >= 0 &&
    cx <= 1 &&
    cy >= 0 &&
    cy <= 1 &&
    scala >= SCALA_MIN_VALIDA &&
    scala <= SCALA_MAX;
  return ok ? { ok: true, valore: { cx, cy, scala } } : { ok: false };
}

/** A date (`YYYY-MM-DD`) that exists in the calendar. */
function dataEsiste(s) {
  if (!DATA_ISO.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const data = new Date(Date.UTC(y, m - 1, d));
  return data.getUTCFullYear() === y && data.getUTCMonth() === m - 1 && data.getUTCDate() === d;
}

/**
 * @param {unknown} risposte the answers as `getRisposte()` of percorso-client.mjs returns them
 * @param {{ domande: { domande: object[] }, configuratore: { tele: { forma: string, misura: string }[] }, tecnicheAltre: { id: string }[], oggi?: Date, luogoFacoltativo?: boolean }} ctx
 *   `domande`: src/data/dimmi-domande.json; `configuratore`: dimmi-configuratore.json;
 *   `tecnicheAltre`: the `tecniche` of tecniche-altre.json
 *   `luogoFacoltativo`: a request kept by a browser from before D390 does not say where abroad
 * @returns {{ ok: boolean, errori: string[], valori: object | null }}
 *   `errori`: the names of the answers that are wrong; `valori`: the cleaned answers when `ok`
 */
export function validaRisposte(risposte, { domande, configuratore, tecnicheAltre, oggi = new Date(), luogoFacoltativo = false }) {
  if (!isObject(risposte)) return { ok: false, errori: ['risposte'], valori: null };
  const errori = [];
  const sbaglia = (campo) => {
    if (!errori.includes(campo)) errori.push(campo);
  };
  const valori = {};

  for (const domanda of domande.domande) {
    switch (domanda.tipo) {
      case 'tela': {
        const { forma, misura } = risposte;
        const formaOk = domanda.forme.some((o) => o.valore === forma);
        const misuraOk = domanda.misure.some((o) => o.valore === misura);
        if (!formaOk) sbaglia('forma');
        if (!misuraOk) sbaglia('misura');
        if (formaOk && misuraOk && !configuratore.tele.some((t) => t.forma === forma && t.misura === misura)) sbaglia('misura');
        valori.forma = forma;
        valori.misura = misura;
        break;
      }
      case 'scelta': {
        const valore = risposte[domanda.campo];
        const opzione = domanda.opzioni.find((o) => o.valore === valore);
        if (!opzione) sbaglia(domanda.campo);
        valori[domanda.campo] = valore;
        // The follow-ups of every option: kept only for the chosen one, empty otherwise.
        for (const o of domanda.opzioni) {
          const s = o.segue;
          if (!s) continue;
          const dato = risposte[s.campo];
          if (o !== opzione) {
            valori[s.campo] = '';
            continue;
          }
          if (s.tipo === 'data') {
            // One day of slack on the journey's own minimum, for time zones.
            const minimo = dataMinima(oggi, Math.max(0, (s.minGiorni ?? 0) - 1));
            const ok = isString(dato) && dataEsiste(dato) && dato >= minimo;
            if (!ok && s.obbligatorio !== false) sbaglia(s.campo);
            valori[s.campo] = ok ? dato : '';
          } else {
            const testo = suPiuRighe(dato);
            const ok = (dato === undefined || isString(dato)) && testo.length <= s.max && (s.obbligatorio !== true || testo !== '');
            if (!ok) sbaglia(s.campo);
            valori[s.campo] = testo;
          }
        }
        break;
      }
      case 'tecnica': {
        const { tecnica, tecnicaAltra } = risposte;
        if (tecnica === TECNICA_ALTRA) {
          const ok = isString(tecnicaAltra) && tecnicheAltre.some((x) => x.id === tecnicaAltra);
          if (!ok) sbaglia('tecnicaAltra');
          valori.tecnica = TECNICA_ALTRA;
          valori.tecnicaAltra = tecnicaAltra;
        } else {
          if (!domanda.opzioni.some((o) => o.valore === tecnica)) sbaglia('tecnica');
          valori.tecnica = tecnica;
          valori.tecnicaAltra = null;
        }
        break;
      }
      case 'consegna': {
        const estero = risposte.estero;
        if (typeof estero !== 'boolean') sbaglia('estero');
        if (estero === true) {
          valori.estero = true;
          // Which country and town, for the shipping (D390).
          if (!luogoFacoltativo || risposte.paese || risposte.citta) {
            const { luogo, campi } = controllaLuogo({ paese: risposte.paese, citta: risposte.citta }, { facoltativo: true });
            for (const campo of Object.keys(campi)) sbaglia(campo);
            if (luogo?.paese === 'IT') sbaglia('paese');
            valori.paese = luogo?.paese;
            valori.citta = luogo?.citta;
          }
          valori.cap = '';
          valori.consegna = null;
        } else {
          if (!isString(risposte.cap) || !CAP.test(risposte.cap)) sbaglia('cap');
          if (!CONSEGNE.includes(risposte.consegna)) sbaglia('consegna');
          valori.estero = false;
          valori.cap = risposte.cap;
          valori.consegna = risposte.consegna;
        }
        break;
      }
      case 'testo': {
        const dato = risposte[domanda.campo];
        const testo = suPiuRighe(dato);
        if ((dato !== undefined && !isString(dato)) || testo.length > domanda.max) sbaglia(domanda.campo);
        valori[domanda.campo] = testo;
        break;
      }
      default:
        // 'foto' and 'prezzo' hold no answer of their own: the photo travels apart, the price is computed.
        break;
    }
  }

  const inquadratura = inquadraturaValida(risposte.inquadratura);
  if (inquadratura.ok) valori.inquadratura = inquadratura.valore;
  else sbaglia('inquadratura');

  return errori.length === 0 ? { ok: true, errori, valori } : { ok: false, errori, valori: null };
}

/**
 * The visitor's name and email, by the contact form's rules.
 * @returns {{ ok: boolean, errori: ('name' | 'email')[], valori: { name: string, email: string } }}
 */
export function validaContatto({ name, email } = {}) {
  // The contact rules also require a message; a commission has none, so a placeholder stands in.
  const { errors, values } = validateContact({ name, email, message: '-' });
  const errori = ['name', 'email'].filter((campo) => errors[campo]);
  return { ok: errori.length === 0, errori, valori: { name: values.name, email: values.email } };
}

/**
 * The delivery address of a commission (D400): the form asks what Q8 did not. The country,
 * and in Italy the CAP, are those of the answers, so the two never disagree.
 * It may be missing (D446): Q8 has said enough to weigh the request, so `valori` is null while nothing
 * but the town, which the form fills in from Q8, is written.
 * @param {{ via?: string, citta?: string, provincia?: string, cap?: string, telefono?: string, note?: string } | null | undefined} dati
 * @param {{ estero: boolean, paese?: string, cap: string }} risposte the cleaned answers @param {string} nome who the parcel is for
 * @returns {{ valori: ReturnType<typeof controllaIndirizzo>['valori'] | null, campi: ReturnType<typeof controllaIndirizzo>['campi'] }}
 */
export function validaRecapito(dati, { estero, paese, cap }, nome) {
  if (!indirizzoIniziato({ ...dati, citta: null, ...(estero ? {} : { cap: null }) })) return { valori: null, campi: {} };
  return controllaIndirizzo({ ...(isObject(dati) ? dati : {}), destinatario: nome, ...(estero ? { paese } : { paese: 'IT', cap }) });
}
