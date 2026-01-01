// The journey of "Dimmi il tuo quadro" (0.5-T3), without a DOM: the steps, the
// answers, when "Avanti" is allowed, which stage of the painting each step
// shows, and the view model of a question. The questions themselves are in
// src/data/dimmi-domande.json (order and wording change there and in
// docs/copy-it.md only); percorso-client.mjs draws them.
import { capValido } from './consegna-client.mjs';
import { predefinita } from './inquadratura.mjs';
import { formeOfferte, èOfferta } from './offerta-dimmi.mjs';

export const SCELTA = 'scelta';
export const FINE = 'fine';
export const TOTALE = 9;
/** The stages of the painting (STAGE_COUNT of dipinto-tecniche.mjs). */
const FASI = 9;

const TIPI = ['tela', 'foto', 'scelta', 'tecnica', 'consegna', 'prezzo', 'testo'];
// The keys of the answers object. A question's `campo` must be one of these.
const CAMPI_SCELTA = ['soggetto', 'perChi', 'quando'];
const CAMPI_SEGUE = ['messaggio', 'data'];
const CAMPO_TESTO = 'altro';
const CAMPO_CONSEGNA = 'consegna';
export const CONSEGNE = ['spedizione', 'ritiro', 'mano', 'mano-straordinaria'];
/** The answer `tecnica` when the visitor picked a method from tecniche-altre.json; `tecnicaAltra` holds its id. */
export const TECNICA_ALTRA = 'altra';

/** The steps in order: the choice box, one per question, the end. */
export function passi(domande) {
  return [SCELTA, ...domande.map((_, i) => `q${i + 1}`), FINE];
}

/** `q3` → 3; null for the choice box and the end. */
export function numeroDelPasso(passo) {
  const m = /^q(\d+)$/.exec(passo);
  return m ? Number(m[1]) : null;
}

/** "Domanda n di 9": n for a question step, null otherwise. */
export function progresso(passo) {
  return numeroDelPasso(passo);
}

/** The stage on the easel at a step: from 1 at Q2 to the finished painting at the last question (the end keeps it); before Q2, none (0). */
export function faseDelPasso(passo) {
  if (passo === FINE) return FASI;
  const n = numeroDelPasso(passo);
  return n === null ? 0 : Math.min(FASI, Math.round(((n - 1) * FASI) / (TOTALE - 1)));
}

export function passoSuccessivo(domande, passo) {
  const lista = passi(domande);
  const i = lista.indexOf(passo);
  return i < 0 || i >= lista.length - 1 ? passo : lista[i + 1];
}

export function passoPrecedente(domande, passo) {
  const lista = passi(domande);
  const i = lista.indexOf(passo);
  return i <= 0 ? passo : lista[i - 1];
}

export function domandaDelPasso(domande, passo) {
  const n = numeroDelPasso(passo);
  return n === null ? null : (domande[n - 1] ?? null);
}

/** The answers, all empty. */
export function creaRisposte() {
  return {
    forma: null,
    misura: null,
    foto: false,
    inquadratura: predefinita(),
    soggetto: null,
    tecnica: null,
    tecnicaAltra: null,
    perChi: null,
    messaggio: '',
    quando: null,
    data: '',
    cap: '',
    comune: null,
    consegna: null,
    estero: false,
    paese: '',
    citta: '',
    altro: '',
  };
}

/**
 * The answers of a saved journey (D159): every answer the journey has, with the saved values over the empty
 * ones and anything unknown left out. A painting method that is no longer in the list is dropped, so the
 * answer stays one the journey can send.
 * @param {object} salvate `percorso.risposte` of a saved record
 * @param {{ tecnicheAltre?: { id: string }[] }} [opzioni]
 */
export function risposteRipristinate(salvate, { tecnicheAltre = [] } = {}) {
  const r = creaRisposte();
  for (const chiave of Object.keys(r)) if (salvate && chiave in salvate && salvate[chiave] !== undefined) r[chiave] = structuredClone(salvate[chiave]);
  // A journey saved before 0.5.5-T4 kept the gift's occasion; it becomes the message (D165).
  if (!r.messaggio && typeof salvate?.occasione === 'string') r.messaggio = salvate.occasione;
  r.foto = true;
  if (r.tecnica === TECNICA_ALTRA && !tecnicheAltre.some((x) => x.id === r.tecnicaAltra)) {
    r.tecnica = null;
    r.tecnicaAltra = null;
  }
  return r;
}

/**
 * What the studio is told to show a journey that is already answered: the answers → the studio's calls
 * (canvas, technique with another method's look and tone, framing) and the stage of the end card.
 * @param {ReturnType<typeof creaRisposte>} r
 * @param {{ tecnicheAltre?: { id: string, aspetto: string, tono: string | null }[] }} [opzioni]
 * @returns {{ tela: { forma: string | null, misura: string | null }, tecnica: { id: string | null, altra: { id: string, aspetto: string, tono: string | null } | null }, inquadratura: { cx: number, cy: number, scala: number }, fase: number }}
 */
export function chiamateStudio(r, { tecnicheAltre = [] } = {}) {
  const voce = r.tecnica === TECNICA_ALTRA ? tecnicheAltre.find((x) => x.id === r.tecnicaAltra) : null;
  const tecnica = voce ? { id: TECNICA_ALTRA, altra: { id: voce.id, aspetto: voce.aspetto, tono: voce.tono } } : { id: r.tecnica === TECNICA_ALTRA ? null : (r.tecnica ?? null), altra: null };
  return {
    tela: { forma: r.forma ?? null, misura: r.misura ?? null },
    tecnica,
    inquadratura: r.inquadratura ?? predefinita(),
    fase: faseDelPasso(FINE),
  };
}

/** An ISO date-time as an Italian long date in local time ("26 ottobre 2026"); '' when it is not a date. */
export function dataLunga(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
}

const pad = (n) => String(n).padStart(2, '0');

/** `YYYY-MM-DD` of `oggi` plus `giorni`, in local time (what a native date input compares with). */
export function dataMinima(oggi, giorni) {
  const d = new Date(oggi.getFullYear(), oggi.getMonth(), oggi.getDate() + giorni);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const isoData = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00`));

/** The follow-up an option asks for, when it is the chosen one. */
export function seguito(domanda, risposte) {
  const scelta = domanda.opzioni?.find((o) => o.valore === risposte[domanda.campo]);
  return scelta?.segue ?? null;
}

/**
 * Whether "Avanti" is allowed at a question.
 * @param {object} domanda
 * @param {ReturnType<typeof creaRisposte>} r
 * @param {{ oggi?: Date }} [ctx]
 */
export function domandaValida(domanda, r, { oggi = new Date() } = {}) {
  switch (domanda.tipo) {
    case 'tela':
      return Boolean(r.forma && r.misura);
    case 'foto':
      return r.foto === true;
    case 'tecnica':
      // A card, or another painting method picked from the list (D136): `tecnica` is then "altra".
      return r.tecnica === TECNICA_ALTRA ? Boolean(r.tecnicaAltra) : Boolean(r.tecnica);
    case 'scelta': {
      if (!r[domanda.campo]) return false;
      const s = seguito(domanda, r);
      if (s?.tipo === 'data' && s.obbligatorio !== false) {
        const min = dataMinima(oggi, s.minGiorni ?? 0);
        return isoData(r[s.campo]) && r[s.campo] >= min;
      }
      if ((s?.tipo === 'testo' || s?.tipo === 'testoLungo') && s.obbligatorio === true) return String(r[s.campo] ?? '').trim() !== '';
      return true;
    }
    case 'consegna':
      // Abroad, the country and the town (D390).
      return r.estero === true ? Boolean(r.paese && r.citta.trim()) : capValido(r.cap) && CONSEGNE.includes(r.consegna);
    case 'prezzo':
    case 'testo':
      return true;
    default:
      return false;
  }
}

/** Replaces `{n}`-style placeholders in a copy string. */
export function riempi(testo, valori) {
  return testo.replace(/\{(\w+)\}/g, (tutto, nome) => (nome in valori ? String(valori[nome]) : tutto));
}

/** "Media · 70 × 50 cm", the tondo's "Ø 60 cm". */
export function dimensioniCm(tela) {
  return tela.forma === 'tondo' ? `Ø ${tela.larghezzaCm} cm` : `${tela.larghezzaCm} × ${tela.altezzaCm} cm`;
}

/**
 * What a question shows, in the config's order. `testi`: string key → Italian.
 * @param {object} domanda
 * @param {{ testi: Record<string, string>, config: { tele: object[] }, forma?: string | null }} ctx
 *   `forma`: the shape the size chips show their cm for
 * Only what Marina offers now is shown (D270): a shape with no canvas on offer, a size or a technique she has switched off is left out.
 */
export function vistaDomanda(domanda, { testi, config, forma = null }) {
  const testo = (chiave) => testi[chiave] ?? chiave;
  const base = { id: domanda.id, tipo: domanda.tipo, titolo: testo(domanda.titolo) };
  switch (domanda.tipo) {
    case 'tela': {
      const offerte = formeOfferte(config);
      const forme = domanda.forme.filter((o) => offerte.includes(o.valore));
      const effettiva = offerte.includes(forma) ? forma : forme[0].valore;
      return {
        ...base,
        gruppi: [
          { nome: 'forma', etichetta: testo(domanda.etichettaForma), opzioni: forme.map((o) => ({ valore: o.valore, testo: testo(o.testo) })) },
          {
            nome: 'misura',
            etichetta: testo(domanda.etichettaMisura),
            opzioni: domanda.misure.flatMap((o) => {
              const tela = config.tele.find((x) => x.forma === effettiva && x.misura === o.valore);
              return tela && èOfferta(tela) ? [{ valore: o.valore, testo: `${testo(o.testo)} · ${dimensioniCm(tela)}` }] : [];
            }),
          },
        ],
      };
    }
    case 'foto':
      return { ...base, suggerimento: testo(domanda.suggerimento) };
    case 'scelta':
    case 'tecnica':
      return {
        ...base,
        campo: domanda.campo,
        opzioni: domanda.opzioni.filter((o) => domanda.tipo !== 'tecnica' || èOfferta(config.tecniche?.find((x) => x.id === o.valore))).map((o) => ({
          valore: o.valore,
          testo: testo(o.testo),
          ...(o.descrizione ? { descrizione: testo(o.descrizione) } : {}),
          ...(o.segue ? { segue: { ...o.segue, etichetta: testo(o.segue.etichetta), ...(o.segue.suggerimento ? { suggerimento: testo(o.segue.suggerimento) } : {}) } } : {}),
        })),
      };
    case 'testo':
      return { ...base, campo: domanda.campo, max: domanda.max, facoltativo: domanda.facoltativo ? testo(domanda.facoltativo) : null };
    default:
      return { ...base, campo: domanda.campo ?? null };
  }
}

/**
 * Errors in dimmi-domande.json; [] when valid. The build fails on any.
 * @param {object} cfg
 * @param {{ tele: object[], tecniche: { id: string }[], haChiave?: (key: string) => boolean }} ctx
 *   `haChiave`: whether a string key exists in docs/copy-it.md
 */
export function validateDomande(cfg, { tele, tecniche, haChiave = () => true }) {
  const errors = [];
  const e = (m) => errors.push(m);
  if (!cfg || !Array.isArray(cfg.domande)) return ['"domande" must be an array'];
  const { domande } = cfg;
  if (domande.length !== TOTALE) e(`there must be exactly ${TOTALE} questions, found ${domande.length}`);
  const chiave = (dove, k) => {
    if (typeof k !== 'string' || !k) e(`${dove}: a string key is missing`);
    else if (!haChiave(k)) e(`${dove}: "${k}" is not in docs/copy-it.md`);
  };
  const ids = new Set();
  const campi = new Set();
  const conta = {};
  domande.forEach((d, i) => {
    const dove = `domande[${i}]${d?.id ? ` (${d.id})` : ''}`;
    if (!d || typeof d !== 'object') return e(`${dove}: not an object`);
    if (typeof d.id !== 'string' || !d.id) e(`${dove}: id is missing`);
    else if (ids.has(d.id)) e(`${dove}: duplicate id`);
    else ids.add(d.id);
    if (!TIPI.includes(d.tipo)) return e(`${dove}: unknown tipo "${d.tipo}"`);
    conta[d.tipo] = (conta[d.tipo] ?? 0) + 1;
    chiave(`${dove}.titolo`, d.titolo);
    const campo = (consentiti) => {
      if (!consentiti.includes(d.campo)) e(`${dove}: campo "${d.campo}" must be one of ${consentiti.join(', ')}`);
      else if (campi.has(d.campo)) e(`${dove}: campo "${d.campo}" is used twice`);
      else campi.add(d.campo);
    };
    const valori = (lista, dove2) => {
      if (!Array.isArray(lista) || lista.length < 2) return e(`${dove2}: needs at least two options`);
      const visti = new Set();
      lista.forEach((o, j) => {
        if (typeof o?.valore !== 'string' || !o.valore) e(`${dove2}[${j}]: valore is missing`);
        else if (visti.has(o.valore)) e(`${dove2}[${j}]: duplicate valore "${o.valore}"`);
        else visti.add(o.valore);
        chiave(`${dove2}[${j}].testo`, o?.testo);
      });
    };
    switch (d.tipo) {
      case 'tela': {
        valori(d.forme, `${dove}.forme`);
        valori(d.misure, `${dove}.misure`);
        chiave(`${dove}.etichettaForma`, d.etichettaForma);
        chiave(`${dove}.etichettaMisura`, d.etichettaMisura);
        for (const f of d.forme ?? []) for (const m of d.misure ?? []) {
          if (!tele.some((x) => x.forma === f.valore && x.misura === m.valore)) e(`${dove}: ${f.valore} × ${m.valore} is not a canvas of dimmi-configuratore.json`);
        }
        break;
      }
      case 'foto':
        chiave(`${dove}.suggerimento`, d.suggerimento);
        break;
      case 'scelta': {
        campo(CAMPI_SCELTA);
        valori(d.opzioni, `${dove}.opzioni`);
        (d.opzioni ?? []).forEach((o, j) => {
          if (!o.segue) return;
          const s = o.segue;
          const dove2 = `${dove}.opzioni[${j}].segue`;
          if (!CAMPI_SEGUE.includes(s.campo)) e(`${dove2}: campo "${s.campo}" must be one of ${CAMPI_SEGUE.join(', ')}`);
          else if (campi.has(s.campo)) e(`${dove2}: campo "${s.campo}" is used twice`);
          else campi.add(s.campo);
          if (!['testo', 'testoLungo', 'data'].includes(s.tipo)) e(`${dove2}: tipo must be "testo", "testoLungo" or "data"`);
          if ((s.tipo === 'testo' || s.tipo === 'testoLungo') && !(Number.isInteger(s.max) && s.max > 0)) e(`${dove2}: max must be a positive integer`);
          if (s.tipo === 'data' && !(Number.isInteger(s.minGiorni) && s.minGiorni >= 0)) e(`${dove2}: minGiorni must be a non-negative integer`);
          chiave(`${dove2}.etichetta`, s.etichetta);
          if (s.suggerimento !== undefined) chiave(`${dove2}.suggerimento`, s.suggerimento);
        });
        break;
      }
      case 'tecnica': {
        if (d.campo !== 'tecnica') e(`${dove}: campo must be "tecnica"`);
        else campi.add('tecnica');
        valori(d.opzioni, `${dove}.opzioni`);
        const ids2 = (d.opzioni ?? []).map((o) => o.valore);
        for (const id of ids2) if (!tecniche.some((x) => x.id === id)) e(`${dove}: technique "${id}" is not in dimmi-configuratore.json`);
        for (const x of tecniche) if (!ids2.includes(x.id)) e(`${dove}: technique "${x.id}" of dimmi-configuratore.json is missing`);
        (d.opzioni ?? []).forEach((o, j) => chiave(`${dove}.opzioni[${j}].descrizione`, o.descrizione));
        break;
      }
      case 'consegna':
        if (d.campo !== CAMPO_CONSEGNA) e(`${dove}: campo must be "${CAMPO_CONSEGNA}"`);
        else campi.add(CAMPO_CONSEGNA);
        break;
      case 'testo':
        if (d.campo !== CAMPO_TESTO) e(`${dove}: campo must be "${CAMPO_TESTO}"`);
        else campi.add(CAMPO_TESTO);
        if (!(Number.isInteger(d.max) && d.max > 0)) e(`${dove}: max must be a positive integer`);
        if (d.facoltativo !== undefined) chiave(`${dove}.facoltativo`, d.facoltativo);
        break;
      default:
        break;
    }
  });
  // On hold (D515): never asked, kept so that older requests show their answer with its words.
  (cfg.sospese ?? []).forEach((d, i) => {
    const dove = `sospese[${i}]${d?.id ? ` (${d.id})` : ''}`;
    if (d?.tipo !== 'scelta' || !Array.isArray(d.opzioni)) return e(`${dove}: must be a "scelta" with its options`);
    if (ids.has(d.id)) e(`${dove}: duplicate id`);
    if (typeof d.campo !== 'string' || campi.has(d.campo)) e(`${dove}: campo "${d.campo}" is missing or asked by another question`);
    chiave(`${dove}.titolo`, d.titolo);
    d.opzioni.forEach((o, j) => chiave(`${dove}.opzioni[${j}].testo`, o?.testo));
  });
  if (domande[0]?.tipo !== 'tela') e('the first question must be the canvas (tipo "tela")');
  if (domande[1]?.tipo !== 'foto') e('the second question must be the photo (tipo "foto")');
  for (const tipo of ['tela', 'foto', 'tecnica', 'consegna', 'prezzo']) {
    if (conta[tipo] !== 1) e(`there must be exactly one question of tipo "${tipo}", found ${conta[tipo] ?? 0}`);
  }
  const iTecnica = domande.findIndex((d) => d?.tipo === 'tecnica');
  if (iTecnica >= 0 && iTecnica < 2) e('the technique question must come after the photo');
  return errors;
}
