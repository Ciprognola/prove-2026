// What a visitor typed, before it is stored or put in an email (0.9-T8, ADR-014).
// Pure, used by the browser and the Worker.

// Control characters, line separators, and the marks that turn the direction of the
// text round, with which "gpj.exe" reads as "exe.jpg".
const A_CAPO = /[\p{Cc}\u2028\u2029]+/gu;
const INVISIBILI = /[\u202a-\u202e\u2066-\u2069]/g;
const CONTROLLO = /[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g;
// Half of an emoji: Postgres refuses it.
const SPAIATI = /\p{Cs}/gu;

const testo = (valore) => (typeof valore === 'string' ? valore.replace(SPAIATI, '\ufffd').replace(INVISIBILI, '') : '');

/** One line: a name with a line break in it could write a false "Email:" line in the artist's email. */
export const suUnaRiga = (valore) => testo(valore).replace(A_CAPO, ' ').trim();

/** Longer text: line breaks and tabs stay, the other control characters go. */
export const suPiuRighe = (valore) => testo(valore).replace(CONTROLLO, '').trim();

export const EMAIL_MAX = 254;
// One plain address. What some programs read as a list or as a name with an address
// inside ("a<b@c.it>", "a@b.it,c@d.it") is not one: the same inbox could sign up many
// times under different texts. The CHECKs of the database are wider, so what passes
// here is never refused there.
const ETICHETTA = String.raw`[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}-]*[\p{L}\p{M}\p{N}])?`;
const EMAIL = new RegExp(String.raw`^[^\s\p{C}@<>()[\]\\,;:"]+@(?:${ETICHETTA}\.)+${ETICHETTA}$`, 'u');

/** @param {unknown} email already trimmed or not */
export function emailValida(email) {
  const valore = typeof email === 'string' ? email.trim() : '';
  return valore.length <= EMAIL_MAX && EMAIL.test(valore);
}

const NON_UN_NOME = /[/\\@:\d]|\p{L}\.\p{L}{2,}/u;

/**
 * The name for the greeting of an email to an address nobody has confirmed yet, or
 * '' when it looks like a link, an address or a number: whoever typed the address
 * may not be its owner, and must not be able to write to them through the site.
 */
export function nomePerSaluto(nome) {
  const pulito = suUnaRiga(nome);
  return NON_UN_NOME.test(pulito) ? '' : pulito;
}
