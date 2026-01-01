// The request emails to the artist (0.5-T7, D154, ADR-004): pure composers
// (plain text, Italian; the layout is added when they leave, ADR-021) plus the two small REST calls, Resend to send and
// Supabase Storage to sign the reference photo's link. No network at import
// time; every call takes an injectable `fetchImpl`. Nothing here logs, and
// nothing reads the photo itself (Workers Free CPU limit).
import { formattaImporto } from '../lib/prezzo.mjs';
import { totaleCarrello } from '../lib/carrello.mjs';
import { formatPrezzo } from '../lib/quadro-dettagli.mjs';
import { nomePerSaluto, suUnaRiga } from '../lib/testo-visitatore.mjs';
import { vesti } from '../lib/veste-email.mjs';
import { archivioDi, linkDisiscrizione, sitoDi } from './disiscrizione.mjs';

export const MITTENTE = 'Casa di Marina <avvisi@posta.marinaesempio.com>';
export const RESEND_URL = 'https://api.resend.com/emails';
export const TIMEOUT_MS = 10_000;
export const FOTO_VALIDITA_S = 30 * 24 * 60 * 60;
export const BUCKET_FOTO = 'foto-commissioni';

/** Every `email.*` key the code reads; the build fails if docs/copy-it.md lacks one. */
export const CHIAVI_EMAIL = [
  'email.contatto.oggetto',
  'email.richiesta.oggetto',
  'email.richiesta.oggetto_aggiornata',
  'email.commissione.oggetto',
  'email.contatto.intro',
  'email.richiesta.intro',
  'email.richiesta.intro_aggiornata',
  'email.richiesta.offre',
  'email.richiesta.domanda',
  'email.richiesta.totale_offerte',
  'email.sconti.prezzo.richiesta',
  'email.sconti.prezzo.totale',
  'email.commissione.intro',
  'email.campo.nome',
  'email.campo.numero',
  'email.campo.email',
  'email.campo.messaggio',
  'email.campo.pagina',
  'email.campo.quadri',
  'email.campo.totale',
  'email.campo.risposte',
  'email.campo.biglietto',
  'email.campo.stima',
  'email.campo.consegna',
  'email.campo.foto',
  'email.campo.anteprima',
  'email.prezzo_su_richiesta',
  'email.prezzi_provvisori',
  'email.stima_vista',
  'email.entro.si',
  'email.entro.no',
  'email.entro.sconosciuto',
  'email.foto_link_nota',
  'email.foto_non_disponibile',
  'email.anteprima_non_inviata',
  'email.anteprima_non_disponibile',
  'email.pagato.oggetto',
  'email.pagato.intro',
  'email.pagato.importo',
  'email.pagato.metodo',
  'email.pagato.metodo.iban',
  'email.pagato.metodo.paypal',
  'email.pagato.cosa_fare',
  'email.pagamento.intestatario',
  'email.pagamento.iban',
  'email.pagamento.paypal',
  'email.rispondi',
  'email.scritto.oggetto',
  'email.scritto.intro',
  'email.scritto.accetta',
  'email.scritto.rinuncia',
  'email.rinunciato.oggetto',
  'email.rinunciato.intro',
  'email.rinunciato.cosa_fare',
  'email.firma',
];

const NOME_MAX = 60;
const CONSEGNA_CHIAVE = {
  spedizione: 'dimmi.q8.spedizione',
  ritiro: 'dimmi.q8.ritiro',
  mano: 'dimmi.q8.mano',
  'mano-straordinaria': 'dimmi.q8.mano.chiedi2',
};

const euro = (n) => `${formattaImporto(n)} €`;
const sostituisci = (testo, vars) => testo.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
const riga = (etichetta, valore) => `${etichetta}: ${valore}`;

/** One line, trimmed, at most 60 characters: safe inside a subject. */
export function nomePerOggetto(nome) {
  return suUnaRiga(nome).slice(0, NOME_MAX);
}

/** The first line of an email to an address its owner may not have typed: with the name only when it reads as one. */
export function salutoSicuro(nome, conNome, senzaNome) {
  const pulito = nomePerSaluto(nome).slice(0, NOME_MAX);
  return pulito ? sostituisci(conNome, { nome: pulito }) : senzaNome;
}

const oggetto = (chiave, nome, testi) => sostituisci(testi[chiave], { nome: nomePerOggetto(nome) });

/** The request in Marina's inbox, or the inbox when its id is not known. */
export const linkPosta = (origin, tipo, id) => `${origin}/area-artista/posta/${id ? `#${tipo}/${id}` : ''}`;

/** The closing lines: where to reply (on the site, so the request keeps every answer, D377), then the signature. */
function chiusura(nome, link, testi) {
  return [sostituisci(testi['email.rispondi'], { nome: nomePerOggetto(nome), link }), '', testi['email.firma']].join('\n');
}

/** The order number, name, email and, when the form sent one, the page it came from. */
function datiVisitatore(valori, testi, numero = null) {
  const righe = [...(numero ? [riga(testi['email.campo.numero'], numero)] : []), riga(testi['email.campo.nome'], valori.name), riga(testi['email.campo.email'], valori.email)];
  if (valori.page) righe.push(riga(testi['email.campo.pagina'], valori.page));
  return righe.join('\n');
}

const unisci = (blocchi) => `${blocchi.join('\n\n')}\n`;

/** A new support ticket: who, and where to read it. The words are only on the site (D413). */
export function componiContatto(valori, testi, link) {
  const blocchi = [
    testi['email.contatto.intro'],
    datiVisitatore({ name: valori.name, email: valori.email }, testi),
    chiusura(valori.name, link, testi),
  ];
  return { subject: oggetto('email.contatto.oggetto', valori.name, testi), text: unisci(blocchi) };
}

/**
 * `aggiornata` (D251): the paintings were added to a request Marina has not opened yet; the email lists this send's only.
 * `sconto`: what `invia_richiesta_con_sconti` took off, on any painting of the request (D360).
 */
export function componiRichiesta(valori, items, totale, testi, { aggiornata = false, sconto = null, numero = null, link } = {}) {
  const quadri = items.map((it) => {
    const prezzo = typeof it.prezzo_eur === 'number' ? euro(it.prezzo_eur) : testi['email.prezzo_su_richiesta'];
    const offerta = typeof it.offerta_eur === 'number' ? ` · ${sostituisci(testi['email.richiesta.offre'], { importo: formatPrezzo(it.offerta_eur) })}` : '';
    const domanda = it.domanda ? `\n   ${riga(testi['email.richiesta.domanda'], it.domanda)}` : '';
    return `n. ${it.numero} · ${it.titolo} · ${prezzo}${offerta}${domanda}`;
  });
  const blocchi = [
    testi[aggiornata ? 'email.richiesta.intro_aggiornata' : 'email.richiesta.intro'],
    datiVisitatore(valori, testi, numero),
    `${testi['email.campo.quadri']}:\n${quadri.join('\n')}`,
  ];
  if (typeof totale === 'number') blocchi.push(riga(testi['email.campo.totale'], euro(totale)));
  // An offer keeps its cents: it is what the visitor wrote.
  const conOfferte = items.some((it) => typeof it.offerta_eur === 'number') ? totaleCarrello(items) : null;
  if (conOfferte !== null) blocchi.push(riga(testi['email.richiesta.totale_offerte'], formatPrezzo(conOfferte)));
  if (sconto) {
    const righe = [sostituisci(testi['email.sconti.prezzo.richiesta'], { percento: String(sconto.percento), titolo: sconto.titolo, prezzo: formatPrezzo(sconto.prezzo_eur), totale: formatPrezzo(sconto.totale_eur) })];
    // The total of this email's paintings, so only when the discounted one is among them.
    const intero = conOfferte ?? totale;
    if (typeof intero === 'number' && items.length > 1 && items.some((it) => it.slug === sconto.quadro)) {
      righe.push(riga(testi['email.sconti.prezzo.totale'], formatPrezzo(Math.round((intero - sconto.sconto_eur) * 100) / 100)));
    }
    blocchi.push(righe.join('\n'));
  }
  if (valori.message) blocchi.push(`${testi['email.campo.messaggio']}:\n${valori.message}`);
  blocchi.push(chiusura(valori.name, link, testi));
  return { subject: oggetto(aggiornata ? 'email.richiesta.oggetto_aggiornata' : 'email.richiesta.oggetto', valori.name, testi), text: unisci(blocchi) };
}

/**
 * What a customer sent from their request, all in one email (0.9.1-T4, D389): the payment she
 * has to check (D292), their yes or no, their words (D377).
 * `importo_eur` is all they paid, the shipping too (D401). `lasciati`: the paintings a "rinuncio" has freed (D486).
 */
export function componiRispostaCliente({ nome, email, pagato = false, importo_eur, quadri = [], metodo, numero = null, testo, scelta, lasciati = [], link }, testi) {
  const rinunciato = lasciati.length > 0;
  const tipo = pagato ? 'pagato' : rinunciato ? 'rinunciato' : 'scritto';
  const blocchi = [
    sostituisci(testi[`email.${tipo}.intro`], { nome: nomePerOggetto(nome) }),
    [
      ...(numero ? [riga(testi['email.campo.numero'], numero)] : []),
      riga(testi['email.campo.nome'], nome),
      riga(testi['email.campo.email'], email),
      ...(pagato && quadri.length > 0 ? [riga(testi['email.campo.quadri'], quadri.join(', '))] : []),
      ...(rinunciato ? [riga(testi['email.campo.quadri'], lasciati.join(', '))] : []),
      ...(pagato ? [riga(testi['email.pagato.importo'], formatPrezzo(Number(importo_eur))), riga(testi['email.pagato.metodo'], testi[`email.pagato.metodo.${metodo}`])] : []),
    ].join('\n'),
    ...(pagato || rinunciato ? [testi[`email.${tipo}.cosa_fare`]] : []),
    ...(scelta && !rinunciato ? [testi[`email.scritto.${scelta}`]] : []),
    ...(testo ? [`${testi['email.campo.messaggio']}:\n${testo}`] : []),
    chiusura(nome, link, testi),
  ];
  return { subject: oggetto(`email.${tipo}.oggetto`, nome, testi), text: unisci(blocchi), replyTo: email };
}

/** The Italian label of an answer: a text key's value, or the raw value when it has none. */
function etichetta(domanda, valore, testi) {
  const opzione = domanda.opzioni?.find((o) => o.valore === valore);
  return opzione && testi[opzione.testo] !== undefined ? testi[opzione.testo] : String(valore);
}

/** The answers of a commission as [question, answer], in the journey's order; then those to questions now on hold, which only older requests have (D515). */
export function coppieRisposte(risposte, domande, tecnicheAltre, testi) {
  const out = [];
  const aggiungi = (domanda, valore) => out.push([testi[domanda.titolo] ?? domanda.id, String(valore)]);
  for (const domanda of [...domande.domande, ...(domande.sospese ?? [])]) {
    switch (domanda.tipo) {
      case 'tela': {
        const forma = domanda.forme.find((o) => o.valore === risposte.forma);
        const misura = domanda.misure.find((o) => o.valore === risposte.misura);
        aggiungi(domanda, `${testi[forma?.testo] ?? risposte.forma}, ${testi[misura?.testo] ?? risposte.misura}`);
        break;
      }
      case 'scelta': {
        const valore = risposte[domanda.campo];
        if (valore === undefined || valore === null || valore === '') break;
        let testo = etichetta(domanda, valore, testi);
        const seguito = domanda.opzioni.find((o) => o.valore === valore)?.segue;
        if (seguito && seguito.tipo !== 'testoLungo' && risposte[seguito.campo]) testo += ` (${risposte[seguito.campo]})`;
        aggiungi(domanda, testo);
        break;
      }
      case 'tecnica': {
        if (!risposte.tecnica) break;
        if (risposte.tecnica === 'altra') {
          const altra = tecnicheAltre.find((t) => t.id === risposte.tecnicaAltra);
          aggiungi(domanda, altra ? altra.nome : String(risposte.tecnicaAltra));
        } else {
          aggiungi(domanda, etichetta(domanda, risposte.tecnica, testi));
        }
        break;
      }
      case 'testo': {
        const valore = risposte[domanda.campo];
        if (valore) aggiungi(domanda, valore);
        break;
      }
      default:
        // 'foto', 'consegna' and 'prezzo' have their own blocks.
        break;
    }
  }
  return out;
}

export function bloccoStima(stima, provvisorio, testi, tecnicheAltre) {
  const righe = [`${testi['email.campo.stima']}:`];
  righe.push(`${testi[`dimmi.forma.${stima.tela.forma}`] ?? stima.tela.forma} ${stima.tela.larghezzaCm}×${stima.tela.altezzaCm} cm: ${euro(stima.tela.base)}`);
  if (stima.tecnica) {
    const nome = stima.tecnica.altra
      ? (tecnicheAltre.find((t) => t.id === stima.tecnica.altra)?.nome ?? stima.tecnica.altra)
      : (testi[`dimmi.tecnica.${stima.tecnica.id}`] ?? stima.tecnica.id);
    righe.push(`${nome}: ${euro(stima.tecnica.supplemento)}`);
  }
  righe.push(`${testi['email.campo.totale']}: ${stima.da ? 'da ' : ''}${euro(stima.totale)}`);
  if (provvisorio) righe.push(testi['email.prezzi_provvisori']);
  if (stima.vista) righe.push(sostituisci(testi['email.stima_vista'], { cm: `${stima.vista.larghezzaCm}×${stima.vista.altezzaCm} cm`, prezzo: euro(stima.vista.totale) }));
  return righe.join('\n');
}

export function bloccoConsegna({ consegna, cap, comune, entro }, estero, testi) {
  const righe = [];
  if (estero) {
    righe.push(riga(testi['email.campo.consegna'], testi['dimmi.q8.estero']));
  } else {
    righe.push(riga(testi['email.campo.consegna'], testi[CONSEGNA_CHIAVE[consegna]] ?? String(consegna)));
    righe.push(`CAP ${cap}${comune ? ` · ${comune}` : ''}`);
  }
  righe.push(testi[`email.entro.${entro === true ? 'si' : entro === false ? 'no' : 'sconosciuto'}`]);
  return righe.join('\n');
}

/** The photo's line, the preview's line (D164), and the validity note once, after both, when any link exists. */
function bloccoFotoEAnteprima(fotoUrl, anteprima, testi) {
  const anteprimaTesto = !anteprima.salvata
    ? testi['email.anteprima_non_inviata']
    : (anteprima.url ?? testi['email.anteprima_non_disponibile']);
  const righe = [
    `${testi['email.campo.foto']}: ${fotoUrl ?? testi['email.foto_non_disponibile']}`,
    `${testi['email.campo.anteprima']}: ${anteprimaTesto}`,
  ];
  if (fotoUrl || anteprima.url) righe.push(testi['email.foto_link_nota']);
  return righe.join('\n');
}

export function componiCommissione(
  { contatto, risposte, stima, comune, entro, consegna, cap, fotoUrl, anteprima = { salvata: false, url: null }, provvisorio, numero = null, link },
  { testi, domande, tecnicheAltre },
) {
  const righe = coppieRisposte(risposte, domande, tecnicheAltre, testi).map(([domanda, valore]) => `${domanda}: ${valore}`);
  const blocchi = [
    testi['email.commissione.intro'],
    datiVisitatore(contatto, testi, numero),
    `${testi['email.campo.risposte']}:\n${righe.join('\n')}`,
    ...(risposte.messaggio ? [`${testi['email.campo.biglietto']}:\n${risposte.messaggio}`] : []),
    bloccoStima(stima, provvisorio === true, testi, tecnicheAltre),
    bloccoConsegna({ consegna, cap, comune, entro }, risposte.estero === true, testi),
    bloccoFotoEAnteprima(fotoUrl, anteprima, testi),
    chiusura(contatto.name, link, testi),
  ];
  return { subject: oggetto('email.commissione.oggetto', contatto.name, testi), text: unisci(blocchi) };
}

/** An email for the artist in the site's layout: { subject, text, html }. Its footer has no "Disiscriviti": these are her customers' requests. */
export const vestiPerArtista = (email, env, testi) => vesti(email, { per: 'artista', sito: sitoDi(env), altriSiti: [archivioDi(env)] }, testi);

/** An email for anyone else, not a newsletter: its "Disiscriviti" stops the news of that address (D381). `origin`: the site the body's links lead to. */
export async function vestiPerPersona({ to, subject, text }, env, testi, origin = sitoDi(env)) {
  return vesti({ subject, text }, { sito: sitoDi(env), altriSiti: [origin], ferma: await linkDisiscrizione(to, env) }, testi);
}

/** Sends one email through Resend, as HTML and plain text; true on a 2xx. A throw is the caller's to catch. */
export async function inviaEmail({ apiKey, to, replyTo, subject, text, html }, { fetchImpl = globalThis.fetch } = {}) {
  const res = await fetchImpl(RESEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: MITTENTE, to: [to], reply_to: replyTo, subject, text, html }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return res.status >= 200 && res.status < 300;
}

/** A signed link (30 days, or `scadeS` seconds) to a photo in the private bucket, or null on any failure. */
export async function firmaFoto({ projectUrl, secret, path, scadeS = FOTO_VALIDITA_S }, { fetchImpl = globalThis.fetch } = {}) {
  try {
    const res = await fetchImpl(`${projectUrl}/storage/v1/object/sign/${BUCKET_FOTO}/${path}`, {
      method: 'POST',
      headers: { apikey: secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn: scadeS }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const { signedURL } = await res.json();
    if (typeof signedURL !== 'string' || signedURL === '') return null;
    return `${projectUrl}/storage/v1${signedURL.startsWith('/') ? '' : '/'}${signedURL}`;
  } catch {
    return null;
  }
}

/**
 * Sends one email after a stored request, never failing the request: missing
 * configuration or any failure is one fixed log line (no personal data).
 * `build` may return a promise (the commission signs its photo link first).
 */
export async function spedisciAllArtista(env, build, { fetchImpl, testi = {} }) {
  if (!env.RESEND_API_KEY || !env.EMAIL_ARTISTA) {
    console.error('email non configurata');
    return;
  }
  let status = 0;
  const conStato = async (...args) => {
    const res = await fetchImpl(...args);
    status = res.status;
    return res;
  };
  try {
    const { replyTo, ...email } = await build();
    const { subject, text, html } = vestiPerArtista(email, env, testi);
    const ok = await inviaEmail({ apiKey: env.RESEND_API_KEY, to: env.EMAIL_ARTISTA, replyTo, subject, text, html }, { fetchImpl: conStato });
    if (!ok) console.error(`email non inviata (${status})`);
  } catch {
    console.error('email non inviata (errore)');
  }
}
