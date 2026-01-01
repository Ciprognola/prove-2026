// Pure rules of the chat (0.9.1-T12, D410, ADR-023), shared by the two pages and the
// Worker: how lines join, and how often an open page asks. No DOM, no network.

/** The longest line, for both sides. */
export const CHAT_MAX = 2000;

const S = 1000;
/** Lines this much older than the last one are asked for again: two stored together may show in either order. */
const SOVRAPPOSTE_MS = 10 * S;

/** A moment as the database writes it. */
export const dopoValido = (valore) => typeof valore === 'string' && valore.length <= 40 && /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(valore) && Number.isFinite(Date.parse(valore));

/**
 * How long an open page waits before it asks again, from how long ago something last
 * happened there (a line, a key pressed). Each question is one of the 100,000 the free
 * plan answers in a day: 15 a minute while two people talk, 2 when nobody does.
 */
export function attesa(fermaDa) {
  if (fermaDa < 2 * 60 * S) return 4 * S;
  return fermaDa < 10 * 60 * S ? 10 * S : 30 * S;
}

/** From when to ask: a little before the last line known; null for everything. */
export function daQuando(righe) {
  const ultima = Math.max(...righe.map((r) => Date.parse(r.data)));
  return Number.isFinite(ultima) ? new Date(ultima - SOVRAPPOSTE_MS).toISOString() : null;
}

/**
 * The lines with the new ones in, each once, the oldest first.
 * @template {{ id: string, data: string }} R
 * @param {R[]} righe
 * @param {R[]} nuove
 * @returns {{ righe: R[], arrivate: R[] }} `arrivate`: those that were not there
 */
export function unisci(righe, nuove) {
  const note = new Set(righe.map((r) => r.id));
  const arrivate = nuove.filter((r) => !note.has(r.id));
  if (arrivate.length === 0) return { righe, arrivate };
  // A stable sort: two of the same moment stay as the database gave them.
  return { righe: [...righe, ...arrivate].sort((a, b) => Date.parse(a.data) - Date.parse(b.data)), arrivate };
}
