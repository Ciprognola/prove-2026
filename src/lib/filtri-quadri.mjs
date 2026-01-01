// The filters of "I miei quadri" (0.5.6-T2, D174, D188). Pure functions: which
// groups a painting belongs to, whether it matches a choice, the choice in
// the page address and back, which options the room offers. The groups and
// their limits come from src/data/filtri-quadri.json; the labels from
// docs/copy-it.md (filtri.*).

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ID = /^[a-z]+$/;

/** Errors in the filters file; [] when valid. */
export function validateFiltri(f) {
  if (!f || typeof f !== 'object') return ['filtri-quadri.json must be an object'];
  const errors = [];
  const ids = (list, where) => {
    if (!Array.isArray(list) || list.length === 0) {
      errors.push(`${where} must be a non-empty list`);
      return false;
    }
    const seen = new Set();
    for (const x of list) {
      if (!x || typeof x.id !== 'string' || !ID.test(x.id)) errors.push(`${where}: every id must be lower-case letters only`);
      else if (seen.has(x.id)) errors.push(`${where}: duplicate id "${x.id}"`);
      else seen.add(x.id);
    }
    return true;
  };
  if (ids(f.tecnica, 'tecnica')) {
    f.tecnica.forEach((x, i) => {
      if (!Array.isArray(x.parole) || x.parole.some((w) => typeof w !== 'string' || w.trim() === '')) {
        errors.push(`tecnica "${x.id}": parole must be a list of words`);
        return;
      }
      // The last option takes every technique with none of the listed words.
      const last = i === f.tecnica.length - 1;
      if (last && x.parole.length > 0) errors.push(`tecnica "${x.id}": the last option is the catch-all and has no words`);
      if (!last && x.parole.length === 0) errors.push(`tecnica "${x.id}": only the last option may have no words`);
    });
  }
  if (ids(f.misura, 'misura')) {
    let previous = 0;
    f.misura.forEach((x, i) => {
      const last = i === f.misura.length - 1;
      if (last) {
        if ('finoA' in x) errors.push(`misura "${x.id}": the last option has no limit`);
      } else if (!isNum(x.finoA) || x.finoA <= previous) {
        errors.push(`misura "${x.id}": finoA must be a number above the previous limit`);
      } else previous = x.finoA;
    });
  }
  return errors;
}

/** Lower-case words without accents: "Olio ed acrilico, su tela" → ['olio', 'ed', 'acrilico', 'su', 'tela']. */
function parole(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** The long side (cm) of a painting's stated size, or null without one. */
export function latoLungo(dimensioni) {
  const w = dimensioni?.larghezza;
  const h = dimensioni?.altezza;
  return isNum(w) && isNum(h) && w > 0 && h > 0 ? Math.max(w, h) : null;
}

/**
 * The groups of a painting: `tecnica` (every option whose words appear as
 * whole words in `q.tecnica`, else the catch-all) and `misura` (the first
 * option whose limit holds the long side; null without a size).
 */
export function gruppiQuadro(q, filtri) {
  const words = new Set(parole(q?.tecnica));
  const tecnica = filtri.tecnica.filter((o) => o.parole.some((w) => words.has(parole(w)[0]))).map((o) => o.id);
  if (tecnica.length === 0) {
    const rest = filtri.tecnica.find((o) => o.parole.length === 0);
    if (rest) tecnica.push(rest.id);
  }
  const lato = latoLungo(q?.dimensioni_cm);
  const opzione = lato === null ? null : filtri.misura.find((o) => !isNum(o.finoA) || lato <= o.finoA);
  return { tecnica, misura: opzione ? opzione.id : null };
}

/** An empty choice: `{ tecnica: [], misura: [] }`. */
export const nessunaScelta = () => ({ tecnica: [], misura: [] });

/** Whether a choice has anything chosen. */
export const haScelta = (scelta) => scelta.tecnica.length > 0 || scelta.misura.length > 0;

/** A painting's groups against a choice: OR inside a group, AND across groups, an empty group is no condition. */
export function corrisponde(gruppi, scelta) {
  if (scelta.tecnica.length > 0 && !scelta.tecnica.some((id) => gruppi.tecnica.includes(id))) return false;
  if (scelta.misura.length > 0 && !(gruppi.misura !== null && scelta.misura.includes(gruppi.misura))) return false;
  return true;
}

/** The ids of `list` that are options of `group`, in the order of the data file. */
function inOrdine(list, group) {
  return group.map((o) => o.id).filter((id) => list.includes(id));
}

/** The choice in a page address (`?tecnica=olio,acrilico&misura=grande`); unknown ids are dropped. */
export function daIndirizzo(search, filtri) {
  const params = new URLSearchParams(search);
  const read = (key, group) => inOrdine((params.get(key) ?? '').split(','), group);
  return { tecnica: read('tecnica', filtri.tecnica), misura: read('misura', filtri.misura) };
}

/** The address form of a choice, without the "?" ('' when nothing is chosen); ids keep the data file's order when `filtri` is given. */
export function inIndirizzo(scelta, filtri) {
  const tecnica = filtri ? inOrdine(scelta.tecnica, filtri.tecnica) : scelta.tecnica;
  const misura = filtri ? inOrdine(scelta.misura, filtri.misura) : scelta.misura;
  const parts = [];
  if (tecnica.length > 0) parts.push(`tecnica=${tecnica.join(',')}`);
  if (misura.length > 0) parts.push(`misura=${misura.join(',')}`);
  return parts.join('&');
}

/**
 * The options the room offers: those that at least one painting has, a group
 * only with two or more of them (one option would filter nothing). Empty
 * lists for a group that is not shown.
 */
export function opzioniOfferte(tuttiGruppi, filtri) {
  const offered = (group, has) => {
    const ids = group.map((o) => o.id).filter((id) => tuttiGruppi.some((g) => has(g, id)));
    return ids.length >= 2 ? ids : [];
  };
  return {
    tecnica: offered(filtri.tecnica, (g, id) => g.tecnica.includes(id)),
    misura: offered(filtri.misura, (g, id) => g.misura === id),
  };
}

/**
 * The limits an option of Misura shows in its label (filtri.misura.*), in cm:
 * `fino` is its own limit (none for the last), `da` the first whole cm of the
 * option (the previous limit + 1) or, for the last, the previous limit itself
 * ("oltre 70 cm"). Piccolo, the first, has no `da`.
 */
export function limitiMisura(id, filtri) {
  const i = filtri.misura.findIndex((o) => o.id === id);
  if (i === -1) return null;
  const o = filtri.misura[i];
  const prima = i > 0 ? filtri.misura[i - 1].finoA : null;
  const ultimo = i === filtri.misura.length - 1;
  return { da: prima === null ? null : ultimo ? prima : prima + 1, fino: isNum(o.finoA) ? o.finoA : null };
}
