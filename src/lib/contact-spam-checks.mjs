// Spam heuristics shared between the Worker (`src/worker/contact-handler.mjs`)
// and the client form (honeypot field + fill-time timestamp). Deliberately
// simple: these are a deterrent against unsophisticated bots, not a security
// boundary — the per-IP rate limit and the DB's global hourly cap are the
// real backstops (ADR-009).

export const MIN_FILL_MS = 3000;

/** The `started_at` of the server-rendered contact form: "time unknown, no
 * JavaScript". It passes the too-fast check exactly as the build's timestamp
 * did before, and never changes between builds, so the pages (and with them
 * the service-worker version) change only when the content does (0.6-T7,
 * D226). With JavaScript the form writes the real time over it. */
export const STARTED_AT_SENZA_JS = 1;

/** True when the honeypot field was filled in — a real visitor never sees or
 * fills it (hidden from sighted and screen-reader users alike), so any value
 * here means a bot that fills every field blindly. */
export function honeypotTripped(value) {
  return trimmedLength(value) > 0;
}

/** True when the submission arrived suspiciously fast after the form was
 * rendered. `startedAtMs` is a client-set timestamp (`Date.now()` when the
 * dialog opened, or when /contatti's inline script ran); a missing or
 * malformed value fails open as "too fast" — a bot that strips the field
 * gets no benefit of the doubt. */
export function submittedTooFast(startedAtMs, now = Date.now()) {
  const started = Number(startedAtMs);
  if (!Number.isFinite(started) || started <= 0) return true;
  return now - started < MIN_FILL_MS;
}

/** How long a quick but real visitor's form still waits before it is sent, so
 * that the Worker does not take it for a bot's and drop it (0.8-T9). The half
 * second over covers a clock slightly ahead of the server's. */
export function attesaMinima(startedAtMs, now = Date.now()) {
  const passati = now - Number(startedAtMs);
  return passati >= 0 && passati < MIN_FILL_MS + 500 ? MIN_FILL_MS + 500 - passati : 0;
}

function trimmedLength(value) {
  return typeof value === 'string' ? value.trim().length : 0;
}
