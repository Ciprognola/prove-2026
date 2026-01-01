// Shared contact-form validation (0.2-T17): the single source of truth for
// field limits, used by both the browser (ContactForm's client script) and
// the Worker (`src/worker/contact-handler.mjs`), so the two can never drift.
// Mirrors the DB CHECK constraints in
// supabase/migrations/20261009170000_contact_messages.sql: same lengths, and an
// email rule at least as strict (`testo-visitatore.mjs`), so a value this
// module accepts can never be rejected by the database.
//
// Error codes (not localized text) are returned so callers map them to
// `docs/copy-it.md` keys (`contact.required`, `contact.email_invalid`,
// `contact.too_long`) themselves — this module has no UI-language concerns.

import { emailValida, suPiuRighe, suUnaRiga } from './testo-visitatore.mjs';

export const LIMITS = {
  name: { min: 1, max: 100 },
  email: { min: 1, max: 254 },
  message: { min: 1, max: 4000 },
  page: { max: 200 },
};

/** Validates one required text field against `{min, max}`. Returns an error
 * code (`'required'` | `'too_long'`) or `undefined` when valid. */
function validateRequired(value, { min, max }) {
  if (value.length < min) return 'required';
  if (value.length > max) return 'too_long';
  return undefined;
}

/**
 * @param {{name?: string, email?: string, message?: string, page?: string}} input
 * @returns {{
 *   valid: boolean,
 *   errors: Record<'name'|'email'|'message'|'page', 'required'|'too_long'|'email_invalid'|undefined>,
 *   values: {name: string, email: string, message: string, page: string|null}
 * }}
 */
export function validateContact(input = {}) {
  const name = suUnaRiga(input.name);
  const email = typeof input.email === 'string' ? input.email.trim() : '';
  const message = suPiuRighe(input.message);
  const page = suUnaRiga(input.page);

  const errors = {
    name: validateRequired(name, LIMITS.name),
    email: validateRequired(email, LIMITS.email),
    message: validateRequired(message, LIMITS.message),
    page: page.length > LIMITS.page.max ? 'too_long' : undefined,
  };

  if (!errors.email && !emailValida(email)) {
    errors.email = 'email_invalid';
  }

  const valid = Object.values(errors).every((code) => code === undefined);

  return {
    valid,
    errors,
    values: { name, email, message, page: page.length > 0 ? page : null },
  };
}
