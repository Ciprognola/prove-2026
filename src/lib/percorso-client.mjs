// The journey in the browser (0.5-T3): draws the choice box, the nine questions
// and the end in the card of the studio, keeps the answers, and tells the studio
// what to show on the easel. The logic (steps, validity, stages) is in
// percorso.mjs, the delivery check in consegna-client.mjs, the questions in
// src/data/dimmi-domande.json. The photo never leaves the browser before the
// visitor taps "Invia la richiesta" on the end card (0.5-T4): until then the only
// request this file causes is the CAP check of Q8. A request that cannot reach
// the site is kept in the outbox, photo included, and sent later (0.6-T7, D211).
import { dettaglioPrezzo, formattaPrezzo } from './prezzo.mjs';
import { capValido, opzioniConsegna, verificaCap } from './consegna-client.mjs';
import { apriFoto } from './commissione-foto.mjs';
import { seedDellaFoto } from './dipinto-client.mjs';
import { TESTO_DELLO_STATO, inviaCommissione } from './commissione-client.mjs';
import { segnaAccount } from './account-dispositivo.mjs';
import { chiediAccesso, mostraInvito, ricordaNome, rinnovaSessione, utenteNoto, utenteSalvato } from './account-client.mjs';
import { componi } from './account.mjs';
import { validaContatto, validaRecapito, validaRisposte } from './commissione-validation.mjs';
import { creaControlla, offertaPartita } from './controlla-email-client.mjs';
import { CAMPI_INDIRIZZO, elencoPaesi, nomePaese, spedisceIn } from './indirizzo.mjs';
import { arrotonda, posizioneDaScala, predefinita, scalaDaPosizione } from './inquadratura.mjs';
import { creaFineScelte } from './fine-scelte.mjs';
import { nuovoId } from './posta-in-uscita.mjs';
import { EVENTO_POSTA, accoda, testoPosta } from './posta-in-uscita-client.mjs';
import { campagnaDellaVisita, contaRichiesta } from './visite-client.mjs';
import { EVENTO_QUADRO, leggiQuadro, quadroDaRiprendere, quadroInviato, salvaDopoInvio, salvaEdEsci, salvaQuadro, stessoQuadro, èRiprendibile } from './quadro-salvato.mjs';
import { browserStorage } from './quadri-preferenze.mjs';
import { cercaTecniche, notaSupplemento } from './tecniche-altre.mjs';
import { esempiTecniche, telaOffertaVicina, togliNonOfferte, èOfferta } from './offerta-dimmi.mjs';
import {
  FINE,
  SCELTA,
  TECNICA_ALTRA,
  TOTALE,
  chiamateStudio,
  creaRisposte,
  dataLunga,
  dataMinima,
  dimensioniCm,
  domandaDelPasso,
  domandaValida,
  faseDelPasso,
  numeroDelPasso,
  passoPrecedente,
  passoSuccessivo,
  riempi,
  risposteRipristinate,
  seguito,
  vistaDomanda,
} from './percorso.mjs';

/** A small element builder: `el('p', { class: 'x', hidden: true }, 'text', child)`. */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children) if (child) node.append(child);
  return node;
}

// Time the gift-message hint stays up, and the length from which its counter shows (D165).
const AIUTO_MESSAGGIO_MS = 7000;
const CONTA_DA = 250;
// How long the send form ignores "Invia" after it opens.
const DOPPIO_TOCCO_MS = 400;

/**
 * @param {HTMLElement} root the `[data-studio]` section
 * @param {{ domande: object, testi: Record<string, string>, config: object, studio: ReturnType<typeof import('./studio-client.mjs').initStudio>, tecnicheAltre?: { id: string, nome: string, aspetto: string, tono: string | null }[], fetch?: typeof fetch, salva?: (stato: 'bozza' | 'inviato' | 'in-coda', inCoda?: string, richiesta?: string, attende?: string) => Promise<boolean>, vaiAllIngresso?: () => void, ricomincia?: () => void, record?: object | null, avvio?: 'scelta' | 'riprendi' | 'nuovo', quadroPronto?: () => void }} options
 *   `salva`: keeps the journey in the browser and resolves to whether it was written (default: the studio's painting, the answers and the photo into IndexedDB, D159); `vaiAllIngresso`: leaves for the hall (0.5-T5)
 *   `tecnicheAltre`: the `tecniche` of src/data/tecniche-altre.json (D136)
 *   `record`: the saved painting read from the browser (quadro-salvato.mjs), or null; `avvio`: `riprendi` resumes it at once, `nuovo` starts Q1 (avvioDelloStudio)
 *   `quadroPronto`: called once the easel shows what it should: the saved painting, or nothing
 *   `ricomincia`: reloads the studio for a new painting (the read-only view of a sent request, where the studio still shows the old one)
 */
export function initPercorso(
  root,
  { domande: cfg, testi, config, studio, tecnicheAltre = [], fetch: doFetch, salva, vaiAllIngresso = () => window.location.assign('/ingresso'), ricomincia = () => window.location.assign('/dimmi-il-tuo-quadro/?nuovo'), record = null, avvio = 'scelta', quadroPronto = () => {} },
) {
  // The journey stays in the visitor's browser (D148, D159); it goes into a request only when the visitor sends it.
  // Just after a resume the canvas may still be repainting: the saved preview stands in for it until the visitor changes something.
  let anteprimaRipresa = null;
  /** The painted preview as the end card shows it: shared by saving and sending so they cannot drift. */
  const anteprimaDelQuadro = async () => {
    // "Avanti" does not wait for the drawing (D379), so a quick visitor can be here before the last stage is.
    if (!anteprimaRipresa) await studio.attendiDipinto();
    return (await studio.anteprimaFinale()) ?? anteprimaRipresa;
  };
  const salvaIlQuadro =
    salva ??
    (async (stato, inCoda, richiesta, attende) => {
      const anteprima = await anteprimaDelQuadro();
      // The photo is the one Q2 prepared (D161): kept as it is.
      const foto = fotoScelta;
      if (!anteprima || !foto) return false;
      const { immagine, forma, larghezzaCm, altezzaCm } = anteprima;
      const seme = studio.seme();
      return salvaQuadro({ immagine, forma, larghezzaCm, altezzaCm, stato, inCoda, attende, richiesta, utente: utenteSalvato(), percorso: { risposte: structuredClone(risposteCorrenti()), foto, ...(seme === null ? {} : { seme }) } });
    });

  const domande = cfg.domande;
  const card = root.querySelector('[data-card]');
  const progressoEl = card.querySelector('[data-progresso]');
  const corpo = card.querySelector('[data-corpo]');
  const piede = card.querySelector('[data-piede]');
  const t = (chiave) => testi[chiave] ?? chiave;
  const kmMano = config.consegnaManoKm;
  // The list keeps the methods Marina has switched off, for the names of older requests; the search offers only these (D270).
  const altreOfferte = tecnicheAltre.filter(èOfferta);

  const r = creaRisposte();
  /** The answers with the photo's framing as the canvas shows it now (the studio keeps it), at 4 decimals. */
  function risposteCorrenti() {
    const inq = studio.inquadratura();
    if (inq) r.inquadratura = arrotonda(inq);
    return r;
  }
  let passo = SCELTA;
  // The photo as Q2 prepared it (D161: JPEG, at most 3000 px and 2.5 MB, no metadata); sent only by the end card's form.
  let fotoScelta = null;
  // A photo is being prepared in Q2: Avanti waits for it.
  let preparando = false;
  // What the end card shows: the end itself, the send form, the thanks (0.5-T4), or a sent request reopened, read-only (`riletto`, D159).
  // 0.6-T7: `in-coda` the request kept to be sent later, `in-coda-riletto` such a painting reopened.
  let vistaFine = 'fine';
  // Someone is signing in over the send form (D373): the painting on the easel stays theirs.
  let inAccesso = false;
  /** The views of a request that has left the form: no step back into the journey changes them. */
  const SPEDITE = ['inviato', 'controlla', 'riletto', 'in-coda', 'in-coda-riletto'];
  // Why the request just kept was not delivered: `riprova` or `limite`.
  let motivoCoda = 'riprova';
  // The questions of a resumed draft whose answer Marina no longer offers (D271): asked again, with a line that says why.
  let daRifare = [];
  let idCoda = null;
  // When the journey began: a person has spent minutes on it, a script that posts the form has not (the Worker's too-fast check).
  const iniziataIl = Date.now();
  // Q8: the last CAP check, kept while the visitor moves between steps.
  let esitoCap = null; // { cap, esito }
  let tokenCap = 0;
  let aggiornaAvanti = () => {};

  const orientazione = () => (matchMedia('(orientation: portrait)').matches ? 'verticale' : 'orizzontale');
  const formaEffettiva = () => r.forma ?? orientazione();

  // --- Pieces ----------------------------------------------------------------

  let nextId = 0;
  const uid = (prefisso) => `${prefisso}-${++nextId}`;

  function titolo(testo) {
    return el('h2', { class: 'card__titolo', id: uid('titolo'), tabindex: '-1', text: testo });
  }

  /** A group of radio chips; `onChange(value)` runs when one is picked. */
  function gruppoRadio({ nome, opzioni, valore, onChange, etichetta, classe = '', conDescrizione = false }) {
    const fieldset = el('fieldset', { class: 'card__gruppo' });
    if (etichetta) fieldset.append(el('legend', { text: etichetta }));
    const lista = el('div', { class: `card__scelte ${classe}`.trim() });
    for (const o of opzioni) {
      const input = el('input', { type: 'radio', name: nome, value: o.valore });
      if (o.valore === valore) input.checked = true;
      input.addEventListener('change', () => {
        if (input.checked) onChange(o.valore);
      });
      const testo = el('span', { class: 'card__scelta-testo', text: o.testo });
      const contenuto = conDescrizione ? el('span', { class: 'card__scelta-corpo' }, testo, o.descrizione ? el('span', { class: 'card__scelta-descr', text: o.descrizione }) : null) : testo;
      lista.append(el('label', { class: 'card__scelta' }, input, contenuto));
    }
    fieldset.append(lista);
    return { fieldset, lista };
  }

  // --- Question types --------------------------------------------------------

  function disegnaTela(domanda) {
    const vista = vistaDomanda(domanda, { testi, config, forma: formaEffettiva() });
    const [gForma, gMisura] = vista.gruppi;
    // The sizes on offer can differ from shape to shape, so the chips are drawn again when the shape changes.
    const gruppoMisure = (g) => gruppoRadio({ nome: 'misura', opzioni: g.opzioni, valore: r.misura, etichetta: g.etichetta, onChange: (v) => { r.misura = v; applica(); } });
    const applica = () => {
      studio.setTela({ forma: r.forma, misura: r.misura });
      aggiornaAvanti();
    };
    let misure = gruppoMisure(gMisura);
    const forme = gruppoRadio({
      nome: 'forma',
      opzioni: gForma.opzioni,
      valore: r.forma,
      etichetta: gForma.etichetta,
      onChange: (v) => {
        r.forma = v;
        // The size chips tell their cm for the shape just picked.
        const aggiornata = vistaDomanda(domanda, { testi, config, forma: v }).gruppi[1];
        if (!aggiornata.opzioni.some((o) => o.valore === r.misura)) r.misura = null;
        const nuove = gruppoMisure(aggiornata);
        misure.fieldset.replaceWith(nuove.fieldset);
        misure = nuove;
        applica();
      },
    });
    return [forme.fieldset, misure.fieldset];
  }

  function disegnaFoto(domanda, titoloEl) {
    const vista = vistaDomanda(domanda, { testi, config });
    const errore = el('p', { class: 'card__errore', role: 'alert', hidden: true });
    // The photo is prepared the moment it is chosen (D161); this line says so, and is read out when it changes.
    const preparo = el('p', { class: 'card__nota card__preparo', 'aria-live': 'polite' });
    const testoCarica = el('span', { text: r.foto ? t('dimmi.foto.cambia') : t('dimmi.foto.carica') });
    const input = el('input', { type: 'file', accept: 'image/*,.heic,.heif,.dng,.cr2,.cr3,.nef,.arw,.orf,.rw2,.raf,.pef,.srw', class: 'card__file' });
    const zona = el('label', { class: 'card__carica' }, input, testoCarica);
    // Framing the photo on the canvas (D144): while it is open the controls are above the upload; after, a button reopens it.
    const controlli = el('div', { class: 'card__inquadra' });
    const riapri = el('div', { class: 'card__inquadra card__inquadra--riapri' });
    // Where the photo does not cover the canvas, the canvas stays white and Marina does not paint it (D170): a warning, read out when it appears. Avanti stays on.
    const bianco = el('p', { class: 'card__bianco card__bianco--avviso', role: 'status', hidden: true, text: t('dimmi.q2.inquadra.bianco') });
    let slider = null;
    let apertaMostrata = null;
    let viva = true; // this card is still on screen

    // The slider's position follows the scale piecewise (D162): the cover fit sits at the start, a quarter or the middle.
    const posizione = (scala) => posizioneDaScala(scala, studio.scalaMinima());

    function ridisegnaInquadra() {
      const aperta = studio.inInquadratura();
      apertaMostrata = aperta;
      slider = null;
      controlli.replaceChildren();
      riapri.replaceChildren();
      controlli.hidden = !aperta;
      riapri.hidden = aperta || !studio.hasPhoto();
      bianco.hidden = !(studio.hasPhoto() && studio.bianco());
      if (aperta) {
        const id = uid('zoom');
        slider = el('input', { type: 'range', id, min: 0, max: 1, step: 0.005, value: posizione(studio.inquadratura().scala) });
        slider.addEventListener('input', () => studio.impostaScala(scalaDaPosizione(Number(slider.value), studio.scalaMinima())));
        const centra = pulsante(t('dimmi.q2.inquadra.centra'), { onClick: () => studio.impostaInquadratura(predefinita()) });
        const fatto = pulsante(t('dimmi.q2.inquadra.ok'), {
          primario: true,
          onClick: () => {
            studio.chiudiInquadratura();
            riapri.querySelector('button')?.focus();
          },
        });
        controlli.append(
          el('p', { class: 'card__suggerimento', text: t('dimmi.q2.inquadra.aiuto') }),
          el('div', { class: 'card__zoom' }, el('label', { for: id, text: t('dimmi.q2.inquadra.zoom') }), slider),
          el('div', { class: 'card__inquadra-bottoni' }, centra, fatto),
        );
      } else if (studio.hasPhoto()) {
        riapri.append(
          pulsante(t('dimmi.q2.inquadra.cambia'), {
            onClick: () => {
              studio.apriInquadratura();
              studio.focusInquadratura();
            },
          }),
        );
      }
    }
    const alCambioInquadratura = (event) => {
      if (event.detail.aperta !== apertaMostrata) {
        ridisegnaInquadra();
        return;
      }
      bianco.hidden = !(studio.hasPhoto() && event.detail.bianco);
      // The slider already shows what the visitor is dragging it to: only a change from elsewhere (wheel, pinch, keys, "Rimetti al centro") moves it.
      if (slider && event.detail.inq && Math.abs(Number(slider.value) - posizione(event.detail.inq.scala)) > 0.0026) slider.value = String(posizione(event.detail.inq.scala));
    };
    root.addEventListener('studio:inquadratura', alCambioInquadratura);

    const mostraErrore = (chiave) => {
      errore.textContent = chiave ? t(chiave) : '';
      errore.hidden = !chiave;
    };
    let ultima = 0; // the last photo chosen: one chosen while another is still being prepared wins
    async function prendi(file) {
      const numero = ++ultima;
      preparando = true;
      mostraErrore(null);
      preparo.textContent = t('dimmi.foto.preparo');
      aggiornaAvanti();
      let pronta = null;
      let motivo = null;
      try {
        ({ blob: pronta } = await apriFoto(file));
      } catch (errore) {
        motivo = errore?.code === 'tipo' ? 'dimmi.foto.tipo' : errore?.code === 'grande' ? 'dimmi.foto.grande' : 'dimmi.foto.errore';
      }
      if (!viva || numero !== ultima) return;
      let ok = false;
      if (pronta) {
        // The brush seed comes from the file the visitor chose, so the same photo is painted the same way (D144).
        ok = await studio.takePhoto(pronta, { seme: seedDellaFoto(file) });
        if (!viva || numero !== ultima) return;
        if (!ok) motivo = 'dimmi.foto.errore';
      }
      preparando = false;
      preparo.textContent = '';
      // A photo that could not be used leaves the one already there (if any) as it was.
      mostraErrore(ok ? null : motivo);
      if (ok) {
        r.foto = true;
        fotoScelta = pronta;
        testoCarica.textContent = t('dimmi.foto.cambia');
        studio.setAvviso('pieno');
        // A new photo opens the framing; the keyboard goes to the canvas, which is not in the card.
        ridisegnaInquadra();
        studio.focusInquadratura();
      }
      aggiornaAvanti();
    }
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file) prendi(file);
      input.value = '';
    });
    const alTrascinamento = (event) => prendi(event.detail.file);
    root.addEventListener('studio:foto-trascinata', alTrascinamento);
    disegnaFoto.pulisci = () => {
      viva = false;
      preparando = false;
      root.removeEventListener('studio:foto-trascinata', alTrascinamento);
      root.removeEventListener('studio:inquadratura', alCambioInquadratura);
    };
    ridisegnaInquadra();
    return [controlli, bianco, el('p', { class: 'card__suggerimento', text: vista.suggerimento }), zona, preparo, errore, riapri];
  }

  /**
   * The gift message (D165): a growing textarea with a hint popup. The popup opens each time the field appears,
   * closes after 7 s, on a tap or on Escape, and an info button opens it again. It sits above the field in the flow,
   * so it never covers it; the same text, hidden, is the field's description for a screen reader.
   */
  function campoMessaggio(s, id, testoEtichetta, suggerimento) {
    const descrId = `${id}-descr`;
    const contaId = `${id}-conta`;
    const info = el('button', { type: 'button', class: 'card__info', 'aria-label': t('dimmi.q5.messaggio.info'), 'aria-expanded': 'false', text: 'i' });
    const riga = el('div', { class: 'card__riga-etichetta' }, el('label', { class: 'card__etichetta', for: id, text: testoEtichetta }), info);
    const descr = el('span', { id: descrId, class: 'card__esca', text: suggerimento });
    const aiuto = el('div', { class: 'card__nota-regalo', hidden: true, 'aria-hidden': 'true', text: suggerimento });
    const area = el('textarea', { id, class: 'card__campo card__campo--area card__campo--messaggio', maxlength: s.max, rows: 3, 'aria-describedby': `${descrId} ${contaId}` });
    area.value = r[s.campo] || '';
    const conta = el('p', { id: contaId, class: 'card__contatore', hidden: true });
    let timer = 0;
    const chiudi = () => {
      clearTimeout(timer);
      aiuto.hidden = true;
      info.setAttribute('aria-expanded', 'false');
      document.removeEventListener('keydown', alTasto);
    };
    function alTasto(event) {
      if (event.key === 'Escape' && !aiuto.hidden) {
        event.stopPropagation();
        chiudi();
      }
    }
    const apri = () => {
      clearTimeout(timer);
      aiuto.hidden = false;
      info.setAttribute('aria-expanded', 'true');
      document.addEventListener('keydown', alTasto);
      timer = setTimeout(chiudi, AIUTO_MESSAGGIO_MS);
    };
    const adatta = () => {
      const stile = getComputedStyle(area);
      const riga1 = parseFloat(stile.lineHeight) || parseFloat(stile.fontSize) * 1.3;
      const bordi = parseFloat(stile.paddingTop) + parseFloat(stile.paddingBottom) + parseFloat(stile.borderTopWidth) + parseFloat(stile.borderBottomWidth);
      area.style.height = 'auto';
      const voluto = Math.min(Math.max(area.scrollHeight, riga1 * 3 + bordi), riga1 * 6 + bordi);
      area.style.height = `${Math.ceil(voluto)}px`;
      area.style.overflowY = area.scrollHeight > voluto + 1 ? 'auto' : 'hidden';
    };
    const aggiornaConta = () => {
      const n = area.value.length;
      conta.hidden = n < CONTA_DA;
      conta.textContent = riempi(t('dimmi.q5.messaggio.conta'), { n });
    };
    aiuto.addEventListener('click', chiudi);
    info.addEventListener('click', () => (aiuto.hidden ? apri() : chiudi()));
    area.addEventListener('input', () => {
      r[s.campo] = area.value;
      aggiornaConta();
      adatta();
      aggiornaAvanti();
    });
    aggiornaConta();
    apri();
    requestAnimationFrame(adatta); // the height needs the card laid out
    disegnaScelta.pulisci = chiudi;
    return el('div', { class: 'card__messaggio' }, riga, aiuto, descr, area, conta);
  }

  function disegnaScelta(domanda) {
    const vista = vistaDomanda(domanda, { testi, config });
    const segue = el('div', { class: 'card__segue' });
    const mostraSegue = () => {
      disegnaScelta.pulisci?.();
      disegnaScelta.pulisci = null;
      segue.replaceChildren();
      const s = seguito(domanda, r);
      segue.hidden = !s;
      if (!s) return;
      const id = uid('segue');
      const etichetta = vista.opzioni.find((o) => o.valore === r[domanda.campo])?.segue.etichetta ?? '';
      if (s.tipo === 'testoLungo') {
        segue.append(campoMessaggio(s, id, etichetta, vista.opzioni.find((o) => o.valore === r[domanda.campo]).segue.suggerimento));
        return;
      }
      const input =
        s.tipo === 'data'
          ? el('input', { type: 'date', id, class: 'card__campo', min: dataMinima(new Date(), s.minGiorni ?? 0), value: r[s.campo] || null, required: s.obbligatorio !== false })
          : el('input', { type: 'text', id, class: 'card__campo', maxlength: s.max, value: r[s.campo] || null, autocomplete: 'off' });
      input.addEventListener('input', () => {
        r[s.campo] = input.value;
        aggiornaAvanti();
      });
      segue.append(el('label', { class: 'card__etichetta', for: id, text: etichetta }), input);
    };
    const gruppo = gruppoRadio({
      nome: domanda.campo,
      opzioni: vista.opzioni,
      valore: r[domanda.campo],
      onChange: (v) => {
        const prima = seguito(domanda, r);
        r[domanda.campo] = v;
        const dopo = seguito(domanda, r);
        if (prima && prima !== dopo) r[prima.campo] = '';
        mostraSegue();
        aggiornaAvanti();
      },
    });
    mostraSegue();
    return [gruppo.fieldset, segue];
  }

  /**
   * "Hai in mente uno stile preciso?" (D136): another painting method from the
   * list of tecniche-altre.json, in an ARIA 1.2 combobox. Only a listed method
   * can be chosen; text typed without picking one is discarded when the field
   * loses focus. The list opens below the input, in the card's flow, so it never
   * covers the canvas. Choosing a method excludes the cards and the other way
   * round (`schede()`: the cards' radios).
   * @returns {{ nodo: HTMLElement, aggiornaScelto: () => void }}
   */
  function campoAltra(schede) {
    const id = uid('altra');
    const aiutoId = `${id}-aiuto`;
    const listaId = `${id}-lista`;
    const etichettaId = `${id}-etichetta`;
    const etichetta = el('label', { class: 'card__etichetta', id: etichettaId, for: `${id}-campo`, text: t('dimmi.altra.etichetta') });
    const aiuto = el('p', { class: 'card__aiuto', id: aiutoId, text: riempi(t('dimmi.altra.aiuto'), { esempi: esempiTecniche(altreOfferte) }) });
    const input = el('input', {
      type: 'text',
      id: `${id}-campo`,
      class: 'card__campo card__campo--combo',
      role: 'combobox',
      'aria-autocomplete': 'list',
      'aria-expanded': 'false',
      'aria-controls': listaId,
      'aria-describedby': aiutoId,
      autocomplete: 'off',
      autocapitalize: 'off',
      spellcheck: 'false',
    });
    const lista = el('ul', { class: 'card__suggerimenti', id: listaId, role: 'listbox', 'aria-labelledby': etichettaId, hidden: true });
    const scelto = el('div', { class: 'card__altra-scelta', 'aria-live': 'polite' });
    let risultati = [];
    let attivo = -1;
    let puntando = false;

    const opzioni = () => [...lista.querySelectorAll('[role="option"]:not([aria-disabled="true"])')];

    // On desktop the card's body scrolls: keep `nodo` inside it. On a phone the
    // page scrolls instead (the body does not clip), so the page moves, as little as it can.
    function inVista(nodo, { inCima = false } = {}) {
      if (corpo.scrollHeight > corpo.clientHeight + 1) {
        const c = corpo.getBoundingClientRect();
        const n = nodo.getBoundingClientRect();
        if (inCima || n.top < c.top) corpo.scrollTop += n.top - c.top - (inCima ? 12 : 0);
        else if (n.bottom > c.bottom) corpo.scrollTop += n.bottom - c.bottom;
      } else if (!inCima) {
        nodo.scrollIntoView?.({ block: 'nearest' });
      }
    }

    function chiudi() {
      lista.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      attivo = -1;
    }

    function evidenzia(indice) {
      attivo = indice;
      opzioni().forEach((o, k) => {
        o.setAttribute('aria-selected', String(k === indice));
        o.classList.toggle('card__suggerimento--attivo', k === indice);
        if (k === indice) {
          input.setAttribute('aria-activedescendant', o.id);
          inVista(o);
        }
      });
      if (indice < 0) input.removeAttribute('aria-activedescendant');
    }

    function mostra() {
      if (input.value.trim() === '') {
        chiudi();
        return;
      }
      const eraChiusa = lista.hidden;
      risultati = cercaTecniche(input.value, altreOfferte);
      lista.replaceChildren();
      if (risultati.length === 0) {
        // One line that cannot be chosen.
        lista.append(el('li', { class: 'card__suggerimento card__suggerimento--nessuno', id: `${listaId}-nessuno`, role: 'option', 'aria-disabled': 'true', 'aria-selected': 'false', text: t('dimmi.altra.nessuno') }));
      } else {
        risultati.forEach((voce, k) => lista.append(el('li', { class: 'card__suggerimento', id: `${listaId}-${k}`, role: 'option', 'aria-selected': 'false', 'data-indice': k, text: voce.nome })));
      }
      lista.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      attivo = -1;
      input.removeAttribute('aria-activedescendant');
      // The field goes to the top of the card, so the list below it is in view.
      if (eraChiusa) inVista(etichetta, { inCima: true });
    }

    /** What the visitor typed without picking a method is dropped. */
    function scarta() {
      chiudi();
      input.value = '';
    }

    function disegnaScelto() {
      scelto.replaceChildren();
      const voce = r.tecnica === TECNICA_ALTRA ? tecnicheAltre.find((x) => x.id === r.tecnicaAltra) : null;
      if (!voce) return;
      const togli = el('button', { type: 'button', class: 'card__chip-togli', text: t('dimmi.altra.togli') });
      togli.addEventListener('click', () => {
        r.tecnica = null;
        r.tecnicaAltra = null;
        studio.setTecnica(null);
        disegnaScelto();
        aggiornaAvanti();
        input.focus();
      });
      scelto.append(
        el('div', { class: 'card__chip' }, el('span', { class: 'card__chip-testo', text: `${t('dimmi.altra.scelto')} ${voce.nome}` }), togli),
        el('p', { class: 'card__nota card__nota--altra', text: notaSupplemento(t('dimmi.altra.nota'), config) }),
      );
    }

    function scegli(voce) {
      r.tecnica = TECNICA_ALTRA;
      r.tecnicaAltra = voce.id;
      for (const radio of schede()) radio.checked = false;
      scarta();
      studio.setTecnica(TECNICA_ALTRA, { id: voce.id, aspetto: voce.aspetto, tono: voce.tono });
      disegnaScelto();
      aggiornaAvanti();
      if (scelto.lastElementChild) inVista(scelto.lastElementChild);
    }

    input.addEventListener('input', mostra);
    input.addEventListener('keydown', (event) => {
      const aperta = !lista.hidden;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!aperta) mostra();
        const n = opzioni().length;
        if (n === 0) return;
        const giu = event.key === 'ArrowDown';
        evidenzia(giu ? (attivo + 1) % n : attivo <= 0 ? n - 1 : attivo - 1);
      } else if (event.key === 'Enter' && aperta) {
        event.preventDefault();
        if (attivo >= 0 && risultati[attivo]) scegli(risultati[attivo]);
      } else if (event.key === 'Escape' && aperta) {
        // Closes the list only: the sheet's own Escape handlers stay out of it.
        event.preventDefault();
        event.stopPropagation();
        chiudi();
      }
    });
    input.addEventListener('blur', () => {
      // A press on the list keeps the field alive until it is a click (or is cancelled).
      if (!puntando) scarta();
    });
    // Keep the focus in the field while the list is pressed, so the field does not blur before the click.
    lista.addEventListener('mousedown', (event) => event.preventDefault());
    // After the click (a selection closes the list) or a cancelled press (a scroll), anything still typed is dropped if the field has lost focus.
    const finePuntatore = () => {
      setTimeout(() => {
        puntando = false;
        if (document.activeElement !== input) scarta();
      }, 0);
    };
    lista.addEventListener('pointerdown', () => {
      puntando = true;
      document.addEventListener('pointerup', finePuntatore, { once: true });
      document.addEventListener('pointercancel', finePuntatore, { once: true });
    });
    lista.addEventListener('click', (event) => {
      const voce = event.target instanceof Element ? event.target.closest('[data-indice]') : null;
      if (voce && risultati[Number(voce.dataset.indice)]) scegli(risultati[Number(voce.dataset.indice)]);
    });

    disegnaScelto();
    const nodo = el('div', { class: 'card__altra' }, etichetta, aiuto, el('div', { class: 'card__combo' }, input, lista), scelto);
    return { nodo, aggiornaScelto: disegnaScelto };
  }

  function disegnaTecnica(domanda) {
    const vista = vistaDomanda(domanda, { testi, config });
    performance.mark('dimmi-q4-start');
    let pronti = 0;
    const attesi = vista.opzioni.filter((o) => o.valore !== 'decidi').length;
    let altra = null;
    const gruppo = gruppoRadio({
      nome: 'tecnica',
      opzioni: vista.opzioni,
      valore: r.tecnica,
      conDescrizione: true,
      classe: 'card__scelte--carte',
      onChange: (v) => {
        // A card is the visitor's technique: the chosen method goes (D136).
        r.tecnica = v;
        r.tecnicaAltra = null;
        altra?.aggiornaScelto();
        studio.setTecnica(v);
        aggiornaAvanti();
      },
    });
    altra = campoAltra(() => gruppo.lista.querySelectorAll('input[type="radio"]'));
    const campioniOk = () => {
      pronti += 1;
      if (pronti === attesi) {
        performance.measure('dimmi-q4-miniature', 'dimmi-q4-start');
        root.dataset.miniature = 'pronte';
      }
    };
    root.dataset.miniature = 'attesa';
    // A sample of Marina's replaces the visitor's own photo in that technique (D124).
    gruppo.lista.querySelectorAll('.card__scelta').forEach((label, i) => {
      const id = vista.opzioni[i].valore;
      if (id === 'decidi') return;
      const voce = config.tecniche.find((x) => x.id === id);
      const area = el('span', { class: 'card__campione', 'aria-hidden': 'true' });
      label.prepend(area);
      if (voce?.campione) {
        const img = el('img', { src: voce.campione, alt: '', loading: 'lazy' });
        area.append(img);
        campioniOk();
        return;
      }
      studio.campione(id).then((bitmap) => {
        if (bitmap && area.isConnected) {
          const canvas = el('canvas', { width: bitmap.width, height: bitmap.height });
          try {
            canvas.getContext('2d').drawImage(bitmap, 0, 0);
            area.append(canvas);
          } catch {
            // The photo changed meanwhile and the bitmap was closed: the card is being redrawn.
          }
        }
        campioniOk();
      });
    });
    return altreOfferte.length > 0 ? [gruppo.fieldset, altra.nodo] : [gruppo.fieldset];
  }

  function disegnaConsegna() {
    const contenitore = el('div', { class: 'card__consegna' });
    const id = uid('cap');

    function esitoAttuale() {
      return esitoCap && esitoCap.cap === r.cap ? esitoCap.esito : null;
    }

    function ridisegna() {
      contenitore.replaceChildren();
      const estero = r.estero;

      if (!estero) {
        const input = el('input', {
          type: 'text',
          id,
          class: 'card__campo card__campo--cap',
          inputmode: 'numeric',
          autocomplete: 'postal-code',
          maxlength: 5,
          pattern: '[0-9]{5}',
          value: r.cap || null,
          'aria-describedby': `${id}-esito`,
        });
        input.addEventListener('input', () => {
          const cifre = input.value.replace(/\D/g, '').slice(0, 5);
          if (cifre !== input.value) input.value = cifre;
          if (cifre === r.cap) return;
          r.cap = cifre;
          r.comune = null;
          r.consegna = null;
          esitoCap = null;
          tokenCap += 1;
          if (capValido(cifre)) controlla(cifre);
          else ridisegnaOpzioni();
          aggiornaAvanti();
        });
        contenitore.append(el('label', { class: 'card__etichetta', for: id, text: t('dimmi.q8.dove') }), input);
      } else {
        // Abroad: the country and the town, for the shipping (D390).
        const paese = el('select', { id: `${id}-paese`, class: 'card__campo', autocomplete: 'country' }, el('option', { value: '', text: t('dimmi.q8.paese.scegli') }), ...elencoPaesi().filter(([codice]) => codice !== 'IT').map(([codice, nome]) => el('option', { value: codice, text: nome })));
        paese.value = r.paese;
        const citta = el('input', { type: 'text', id: `${id}-citta`, class: 'card__campo', autocomplete: 'address-level2', maxlength: CAMPI_INDIRIZZO.citta, value: r.citta || null });
        for (const [campo, input] of [['paese', paese], ['citta', citta]]) {
          input.addEventListener('input', () => {
            r[campo] = input.value;
            aggiornaAvanti();
          });
          contenitore.append(el('label', { class: 'card__etichetta', for: input.id, text: t(`dimmi.q8.${campo}`) }), input);
        }
      }

      // Abroad it says why the place is asked, so it comes before the two fields.
      contenitore[estero ? 'prepend' : 'append'](el('div', { id: `${id}-esito`, class: 'card__esito', 'aria-live': 'polite' }));
      const toggle = el('button', { type: 'button', class: 'card__link', 'aria-pressed': String(estero), text: t('dimmi.q8.estero') });
      toggle.addEventListener('click', () => {
        r.estero = !r.estero;
        r.consegna = null;
        ridisegna();
        contenitore.querySelector('.card__link').focus();
        aggiornaAvanti();
      });
      contenitore.append(toggle);
      contenitore.append(el('div', { class: 'card__opzioni', 'data-opzioni': true }));
      ridisegnaOpzioni();
    }

    function ridisegnaOpzioni() {
      const esitoEl = contenitore.querySelector('.card__esito');
      const zona = contenitore.querySelector('[data-opzioni]');
      if (!esitoEl || !zona) return;
      zona.replaceChildren();
      esitoEl.replaceChildren();
      const esito = esitoAttuale();
      if (r.estero) {
        esitoEl.append(el('p', { class: 'card__riga', text: t('dimmi.q8.estero.testo') }));
        return;
      }
      if (esito?.stato === 'sconosciuto') {
        esitoEl.append(el('p', { class: 'card__errore', role: 'alert', text: t('dimmi.q8.cap.errore') }));
        return;
      }
      if (esito?.stato === 'ok') esitoEl.append(el('p', { class: 'card__riga card__comune', text: `${t('dimmi.q8.cap')} ${r.cap} · ${esito.comune}` }));
      const { opzioni } = opzioniConsegna(esito, false);
      if (opzioni.length === 0) return;
      const gruppo = gruppoRadio({
        nome: 'consegna',
        opzioni: opzioni.map((o) => ({ valore: o.valore, testo: t(o.etichetta), descrizione: o.riga ? riempi(t(o.riga), { km: kmMano }) : null })),
        valore: r.consegna,
        conDescrizione: true,
        classe: 'card__scelte--colonna',
        onChange: (v) => {
          r.consegna = v;
          aggiornaAvanti();
        },
      });
      zona.append(gruppo.fieldset);
    }

    async function controlla(cap) {
      const mio = ++tokenCap;
      const esito = await verificaCap(cap, { fetch: doFetch });
      // A newer CAP, another step or the "abroad" toggle have moved on: this answer is stale.
      if (mio !== tokenCap || r.cap !== cap) return;
      esitoCap = { cap, esito };
      r.comune = esito.stato === 'ok' ? esito.comune : null;
      ridisegnaOpzioni();
      aggiornaAvanti();
    }

    ridisegna();
    if (!r.estero && capValido(r.cap) && !esitoAttuale()) controlla(r.cap);
    return [contenitore];
  }

  function disegnaPrezzo() {
    const { forma, misura } = r.forma && r.misura ? r : telaOffertaVicina(config, r.forma ?? orientazione(), r.misura ?? 'media');
    const altra = r.tecnica === TECNICA_ALTRA && r.tecnicaAltra ? r.tecnicaAltra : null;
    const d = dettaglioPrezzo(config, { forma, misura, tecnica: altra ? null : r.tecnica, tecnicaAltra: altra });
    const nomeForma = t(`dimmi.forma.${d.tela.forma}`);
    const nomeMisura = t(`dimmi.misura.${d.tela.misura}`).toLowerCase();
    const cm = dimensioniCm({ forma: d.tela.forma, larghezzaCm: d.tela.larghezzaCm, altezzaCm: d.tela.altezzaCm });
    const righe = [[`${t('dimmi.q9.tela')} · ${nomeForma} ${nomeMisura} (${cm})`, formattaPrezzo(d.tela.base)]];
    if (d.tecnica) {
      const prefisso = d.da ? `${root.dataset.testoDa} ` : '';
      const nome = d.tecnica.altra ? (tecnicheAltre.find((x) => x.id === d.tecnica.altra)?.nome ?? d.tecnica.altra) : t(`dimmi.tecnica.${d.tecnica.id}`);
      righe.push([`${t('dimmi.q9.tecnica')} · ${nome}`, `${prefisso}+ ${formattaPrezzo(d.tecnica.supplemento)}`]);
    }
    const lista = el('dl', { class: 'card__prezzi' });
    for (const [etichetta, valore] of righe) lista.append(el('dt', { text: etichetta }), el('dd', { text: valore }));
    const totale = el('dl', { class: 'card__prezzi card__prezzi--totale' }, el('dt', { text: t('dimmi.q9.totale') }), el('dd', { text: `${d.da ? `${root.dataset.testoDa} ` : ''}${formattaPrezzo(d.totale)}` }));
    const consegna = el('dl', { class: 'card__prezzi' }, el('dt', { text: t('dimmi.q9.consegna') }), el('dd', { text: t('dimmi.q9.daconcordare') }));
    const nodi = [lista, totale, consegna, el('p', { class: 'card__nota', text: t('dimmi.q9.nota') })];
    if (d.provvisorio) nodi.push(el('p', { class: 'card__nota card__nota--provvisori', text: t('dimmi.q9.provvisori') }));
    return nodi;
  }

  function disegnaTesto(domanda) {
    const vista = vistaDomanda(domanda, { testi, config });
    const id = uid('altro');
    const contatore = el('p', { class: 'card__contatore', 'aria-hidden': 'true', text: `${r.altro.length} / ${vista.max}` });
    const area = el('textarea', { id, class: 'card__campo card__campo--area', maxlength: vista.max, rows: 5, 'aria-labelledby': 'card-titolo-corrente' });
    area.value = r.altro;
    area.addEventListener('input', () => {
      r.altro = area.value;
      contatore.textContent = `${area.value.length} / ${vista.max}`;
    });
    return [vista.facoltativo ? el('p', { class: 'card__facoltativo', text: vista.facoltativo }) : null, area, contatore].filter(Boolean);
  }

  // --- The end card: the request (0.5-T4) -------------------------------------

  /** Shows the end card's `invio` (the form) or `fine` (the end itself) and puts the focus on its title. */
  function mostraFine(vista) {
    vistaFine = vista;
    disegna();
    const testata = corpo.querySelector('.card__titolo');
    testata?.focus();
    // On a phone the card is under the easel: what is to be filled in or read now goes to the top of the screen.
    if (['invio', 'controlla'].includes(vista) && globalThis.matchMedia?.('(max-width: 760px), (orientation: portrait), (max-height: 500px)').matches) testata?.scrollIntoView?.({ block: 'start' });
  }

  // The kept request left while its card is still up: the card says the thank-you, or goes back to the choices when it was refused.
  document.addEventListener(EVENTO_POSTA, (event) => {
    const { id, esito } = event.detail;
    if (vistaFine !== 'in-coda' || id !== idCoda) return;
    mostraFine(esito !== 'ok' ? 'fine' : event.detail.conferma ? 'controlla' : 'inviato');
  });

  /** The delivery address as typed, while the page is open. @type {Record<string, string>} */
  let indirizzoScritto = {};
  /** The order number of the request just sent (D403). */
  let numeroOrdine = null;
  /** Name and email as typed by someone signed out, while the page is open. */
  let contattoScritto = { name: '', email: '' };
  /** The offer that waits for the button in its email, the last one sent from here: { id, email } (D445). */
  let sospesa = null;

  /** A labelled text field of the send form, with a place for its error. */
  function campoModulo({ etichetta, tipo, autocomplete, nome, max, facoltativo = false }) {
    const id = uid('invio-campo');
    const input = el('input', { type: tipo, id, name: nome, class: 'card__campo', autocomplete, maxlength: max, required: !facoltativo, 'aria-describedby': `${id}-errore` });
    const errore = el('p', { class: 'card__errore', id: `${id}-errore`, role: 'alert', hidden: true });
    const nodo = el('div', { class: 'card__riga-campo' }, el('label', { class: 'card__etichetta', for: id, text: etichetta }), input, errore);
    const mostra = (testo) => {
      errore.textContent = testo ?? '';
      errore.hidden = !testo;
      if (testo) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    };
    return { nodo, input, mostra };
  }

  /** The canvas and the estimate this page showed, so Marina is told when her settings changed before the request arrived (D272). */
  function stimaVista() {
    const altra = r.tecnica === TECNICA_ALTRA ? r.tecnicaAltra : null;
    const { tela, totale } = dettaglioPrezzo(config, { forma: r.forma, misura: r.misura, tecnica: altra ? null : r.tecnica, tecnicaAltra: altra });
    return { larghezzaCm: tela.larghezzaCm, altezzaCm: tela.altezzaCm, totale };
  }

  function disegnaInvio() {
    const idModulo = uid('invio');
    corpo.append(titolo(t('dimmi.invio.titolo')));
    const nome = campoModulo({ etichetta: t('dimmi.invio.nome'), tipo: 'text', autocomplete: 'name', nome: 'name', max: 100 });
    // The delivery address (D400): Q8 has said the country, and in Italy the CAP. Only sent, never kept with the painting.
    const campi = Object.fromEntries(
      Object.entries({ via: 'address-line1', ...(r.estero ? { cap: 'postal-code' } : {}), citta: 'address-level2', provincia: 'address-level1', telefono: 'tel', note: 'off' }).map(([campo, autocomplete]) => [
        campo,
        campoModulo({
          etichetta: t(`account.indirizzo.campo.${r.estero ? ({ cap: 'cap_estero', provincia: 'regione' }[campo] ?? campo) : campo}`),
          tipo: campo === 'telefono' ? 'tel' : 'text',
          autocomplete,
          nome: campo,
          max: CAMPI_INDIRIZZO[campo],
          facoltativo: ['telefono', 'note'].includes(campo) || (r.estero && campo !== 'via' && campo !== 'citta'),
        }),
      ]),
    );
    for (const [campo, scritto] of Object.entries(indirizzoScritto)) if (campi[campo]) campi[campo].input.value = scritto;
    campi.citta.input.value ||= (r.estero ? r.citta : r.comune) ?? '';
    // Signed out: where the email with the button goes (D445).
    const email = campoModulo({ etichetta: t('dimmi.invio.email'), tipo: 'email', autocomplete: 'email', nome: 'email', max: 254 });
    nome.input.value = contattoScritto.name;
    email.input.value = contattoScritto.email;
    // Q8 has said the country: the rest only if they want (D446), and asked once before paying otherwise.
    const soloPaese = el('p', { class: 'card__nota', text: t('dimmi.invio.senza_indirizzo') });
    const dove = el('details', { class: 'card__indirizzo' }, el('summary', { class: 'card__etichetta', text: t('dimmi.invio.indirizzo') }), ...Object.values(campi).map((c) => c.nodo));
    const iniziato = () => validaRecapito(Object.fromEntries(Object.entries(campi).map(([campo, c]) => [campo, c.input.value])), risposteCorrenti(), 'x');
    const segnaIndirizzo = () => {
      const { valori, campi: sbagliati } = iniziato();
      soloPaese.hidden = r.consegna === 'ritiro' || valori !== null || Object.keys(sbagliati).length > 0;
    };
    dove.addEventListener('input', segnaIndirizzo);
    segnaIndirizzo();
    dove.open = soloPaese.hidden && r.consegna !== 'ritiro';
    const idEsca = uid('invio-sito');
    // Honeypot: invisible to sighted and screen-reader users alike; a script that fills every field is dropped by the Worker.
    const esca = el('div', { class: 'card__esca', 'aria-hidden': 'true' }, el('label', { for: idEsca, text: 'Sito web' }), el('input', { id: idEsca, name: 'website', type: 'text', tabindex: '-1', autocomplete: 'off' }));
    const mittente = el('p', { class: 'card__riga', hidden: true });
    const entra = el('p', { class: 'card__nota' }, `${t('carrello.entra')} `, el('button', { type: 'button', class: 'card__link', text: t('nav.accedi') }));
    entra.querySelector('button').addEventListener('click', () => accedi('sconti.prezzo.carrello.accedi'));
    const modulo = el('form', { id: idModulo, class: 'card__modulo', novalidate: true }, mittente, entra, nome.nodo, email.nodo, soloPaese, dove, el('p', { class: 'card__nota', text: t('dimmi.invio.privacy') }), esca);
    const esito = el('p', { class: 'card__errore card__esito-invio', role: 'alert', hidden: true });
    corpo.append(modulo, esito);

    const indietro = pulsante(t('dimmi.indietro'), { onClick: () => mostraFine('fine') });
    const invia = el('button', { type: 'submit', form: idModulo, class: 'card__bottone card__bottone--primario', text: t('dimmi.invio.invia') });
    piede.append(indietro, invia);

    /** Name and email come from the account and are not asked here, as in the cart (D298, D405); an account without a name is asked for it. */
    let daAccount = false;
    function aggiornaMittente() {
      const chi = utenteNoto();
      if (daAccount && !chi) nome.input.value = '';
      daAccount = chi !== null;
      if (chi?.nome) nome.input.value = chi.nome;
      nome.nodo.hidden = Boolean(chi?.nome);
      email.nodo.hidden = chi !== null;
      entra.hidden = chi !== null;
      mittente.hidden = !chi?.nome;
      mittente.textContent = chi?.nome ? componi(t('carrello.mittente'), chi) : '';
    }
    aggiornaMittente();
    const smetti = new AbortController();
    window.addEventListener('casa-di-marina:accesso', () => (modulo.isConnected ? aggiornaMittente() : smetti.abort()), { signal: smetti.signal });

    /** They sign in over the card, because their email has an account (D445) or because they ask to. The painting is kept first: on a phone the tab may be closed while the visitor looks for the password. */
    async function accedi(avviso = 'account.accedi.email_nota') {
      inAccesso = true;
      try {
        await salvaIlQuadro('bozza').catch(() => false);
        const entrato = await chiediAccesso({ avviso, email: utenteNoto()?.email ?? email.input.value.trim(), invio: { ritorno: { href: '/dimmi-il-tuo-quadro' } } });
        if (modulo.isConnected) aggiornaMittente();
        return entrato && modulo.isConnected;
      } finally {
        inAccesso = false;
      }
    }

    /** The copy key of a wrong field: empty, too long, or (the email) not an address. */
    const erroreDi = (valore, max, noto) => (valore.trim() === '' ? 'contact.required' : valore.trim().length > max ? 'contact.too_long' : noto);
    let inviando = false;
    const apertoIl = performance.now();
    const mostraEsito = (chiave) => {
      esito.textContent = chiave ? t(chiave) : '';
      esito.hidden = !chiave;
    };

    modulo.addEventListener('submit', async (event) => {
      event.preventDefault();
      // The second tap of a double tap on "Mandami il quadro" can land on "Invia": it must not send (D379).
      if (inviando || performance.now() - apertoIl < DOPPIO_TOCCO_MS) return;
      mostraEsito(null);
      aggiornaMittente(); // signed in or out meanwhile, in another tab too
      const chi = utenteNoto();
      indirizzoScritto = Object.fromEntries(Object.entries(campi).map(([campo, c]) => [campo, c.input.value]));
      const recapito = validaRecapito(indirizzoScritto, risposteCorrenti(), nome.input.value);
      for (const [campo, c] of Object.entries(campi)) {
        const motivo = recapito.campi[campo];
        c.mostra(motivo ? t({ manca: 'contact.required', lungo: 'contact.too_long', sbagliato: `account.indirizzo.sbagliato.${campo}` }[motivo]) : null);
      }
      if (!chi) contattoScritto = { name: nome.input.value, email: email.input.value };
      const contatto = validaContatto({ name: nome.input.value, email: chi?.email ?? email.input.value });
      const senza = (campo) => contatto.errori.includes(campo);
      nome.mostra(senza('name') ? t(erroreDi(nome.input.value, 100, 'contact.too_long')) : null);
      email.mostra(!chi && senza('email') ? t(erroreDi(email.input.value, 254, 'contact.email_invalid')) : null);
      const nellIndirizzo = Object.entries(campi).find(([campo]) => recapito.campi[campo])?.[1];
      if (nellIndirizzo) dove.open = true;
      const sbagliato = senza('name') ? nome : !chi && senza('email') ? email : nellIndirizzo;
      if (sbagliato) return sbagliato.input.focus();
      // The same rules as the Worker's: the journey cannot reach here with a wrong answer, so this only guards a bug.
      if (!validaRisposte(risposteCorrenti(), { domande: cfg, configuratore: config, tecnicheAltre, oggi: new Date() }).ok) {
        mostraEsito(TESTO_DELLO_STATO.errore);
        return;
      }

      inviando = true;
      invia.disabled = true;
      indietro.disabled = true;
      invia.textContent = t('dimmi.invio.invio');
      modulo.setAttribute('aria-busy', 'true');
      // The photo was prepared in Q2 (D161) and leaves the browser now: not before (D115).
      // The preview the visitor approved goes along (D164); a missing one never stops the request.
      let anteprima = null;
      try {
        anteprima = (await anteprimaDelQuadro())?.immagine ?? null;
      } catch {
        anteprima = null;
      }
      // One id per press of "Invia la richiesta", kept for every retry.
      const dati = { name: contatto.valori.name, email: contatto.valori.email, risposte: structuredClone(risposteCorrenti()), indirizzo: indirizzoScritto, website: modulo.elements.website.value, startedAt: iniziataIl, idBrowser: nuovoId(), precedente: sospesa?.id ?? null, vista: stimaVista(), ...campagnaDellaVisita() };
      const manda = () => inviaCommissione({ ...dati, foto: fotoScelta, anteprima }, { fetch: doFetch });
      let { stato, numero, conferma } = await manda();
      // Signed in here, but not for the Worker: the token may be from before a change of the account.
      if (stato === 'accesso' && chi && (await rinnovaSessione())) ({ stato, numero, conferma } = await manda());
      // The email has an account, the session is over, or the account is closed: the popup says which. Then it leaves by itself.
      if (stato === 'accesso' && (await accedi())) ({ stato, numero, conferma } = await manda());
      let accodata = false;
      if (stato === 'riprova' || stato === 'limite') {
        accodata = await accoda(
          { id: dati.idBrowser, tipo: 'commissione', esito: stato, dati, foto: fotoScelta, anteprima },
          // The painting waits with the request: reopened it is read-only, and it follows what happens to it.
          { lega: () => salvaIlQuadro('in-coda', dati.idBrowser) },
        );
      }
      inviando = false;
      modulo.removeAttribute('aria-busy');
      if (stato === 'ok' && conferma) {
        sospesa = { id: dati.idBrowser, email: dati.email };
        // Who leaves now finds the painting in the hall, waiting as the offer does.
        await salvaIlQuadro('in-coda', dati.idBrowser, undefined, dati.email).catch(() => false);
        mostraFine('controlla');
        return;
      }
      if (stato === 'ok') {
        ricordaNome(contatto.valori.name);
        contaRichiesta();
        segnaAccount(browserStorage()); // it was sent from one (D405)
        numeroOrdine = numero ?? null;
        indirizzoScritto = {};
        // A visitor who leaves without pressing "Esci" still finds the painting in the hall, now as a sent request. No gift-wrap here (D147).
        await salvaDopoInvio(stato, () => salvaIlQuadro('inviato', undefined, dati.idBrowser));
        mostraFine('inviato');
        return;
      }
      if (accodata) {
        motivoCoda = stato;
        idCoda = dati.idBrowser;
        mostraFine('in-coda');
        return;
      }
      // The form stays as it was filled in.
      invia.disabled = false;
      indietro.disabled = false;
      invia.textContent = t('dimmi.invio.invia');
      // Signing in was put off: the form waits.
      if (stato !== 'accesso' || utenteNoto()) mostraEsito(TESTO_DELLO_STATO[stato] ?? 'dimmi.invio.errore');
    });
  }

  function disegnaInviato() {
    corpo.append(titolo(t('dimmi.invio.ok')));
    if (numeroOrdine) corpo.append(el('p', { class: 'card__riga', text: riempi(t('carrello.numero'), { numero: numeroOrdine }) }));
    // The way to follow it, and that a new account's email is still to confirm (D406).
    const invito = el('p', { class: 'card__riga' });
    mostraInvito(invito, { segui: true });
    if (invito.childNodes.length > 0) corpo.append(invito);
    piede.append(pulsante(t('dimmi.fine.esci'), { primario: true, onClick: () => vaiAllIngresso() }));
  }

  /** "Controlla la tua email" (0.9.2-T3, D445). */
  function disegnaControlla() {
    const { id, email } = sospesa ?? { id: idCoda, email: contattoScritto.email };
    corpo.append(titolo(t('controlla.titolo')));
    const { nodi, ferma } = creaControlla({
      id,
      email,
      tx: t,
      classi: { testo: 'card__riga', link: 'card__link' },
      // The painting is theirs to change again, and the next send takes the place of this one.
      correggi: () => {
        sospesa = { id, email };
        salvaIlQuadro('bozza').catch(() => false);
        mostraFine('invio');
      },
      partita: async () => {
        await quadroInviato(id);
        contaRichiesta();
        if (vistaFine === 'controlla') mostraFine('inviato');
      },
    });
    corpo.append(...nodi);
    piede.append(pulsante(t('dimmi.fine.esci'), { primario: true, onClick: () => (ferma(), vaiAllIngresso()) }));
  }

  /** The request kept to be sent later (0.6-T7): the line says so, and the way out. */
  function disegnaInCoda() {
    corpo.append(titolo(t('dimmi.fine.titolo')), el('p', { class: 'card__riga', role: 'status', text: testoPosta(motivoCoda === 'limite' ? 'posta.coda.richiesta_limite' : 'posta.coda.richiesta') }));
    piede.append(pulsante(t('dimmi.fine.esci'), { primario: true, onClick: () => vaiAllIngresso() }));
  }

  /** A sent request reopened (D159), or one still waiting to be sent: the painting and nothing to change. */
  function disegnaRiletto() {
    const aspetta = vistaFine === 'in-coda-riletto' && record?.attende ? record : null;
    const testo = aspetta ? riempi(t('dimmi.invio.aspetta'), { email: aspetta.attende }) : vistaFine === 'in-coda-riletto' ? testoPosta('posta.coda.riletto') : riempi(t('dimmi.inviato.testo'), { data: dataLunga(record?.inviatoIl) });
    corpo.append(titolo(t('dimmi.fine.titolo')), el('p', { class: 'card__riga', text: testo }));
    piede.append(pulsante(t('dimmi.scelta.nuovo'), { primario: true, onClick: () => ricomincia() }), pulsante(t('dimmi.fine.esci'), { onClick: () => vaiAllIngresso() }));
    if (aspetta) {
      // Never confirmed, it must not stay closed for ever: they correct it and send it again (D445).
      const rifai = async () => {
        await quadroDaRiprendere(aspetta.inCoda);
        window.location.assign('/dimmi-il-tuo-quadro/?riprendi');
      };
      corpo.append(el('button', { type: 'button', class: 'card__link', text: t('dimmi.invio.rifai'), onClick: rifai }));
      offertaPartita(aspetta.inCoda).then(async (si) => {
        if (!si || vistaFine !== 'in-coda-riletto') return;
        await quadroInviato(aspetta.inCoda);
        record = { ...aspetta, stato: 'inviato', inviatoIl: new Date().toISOString(), attende: undefined };
        mostraFine('riletto');
      });
    }
    // Arrived meanwhile: the gift box, once (D168, D460).
    if (vistaFine === 'riletto') import('./regalo-client.mjs').then(({ offriRegaloSalvato }) => offriRegaloSalvato(record, () => passo === FINE && vistaFine === 'riletto')).catch(() => {});
  }

  /**
   * The end card (D160): three choices. One press carries a choice
   * out, on every device (D379). With a mouse the description shows on hover, with a keyboard on focus; on
   * touch the one of "Mandami il quadro" shows (fine-scelte.mjs). Every button also carries its own for a
   * screen reader.
   */
  function disegnaFine() {
    corpo.append(titolo(t('dimmi.fine.titolo')));
    const conHover = matchMedia('(hover: hover) and (pointer: fine)').matches;
    // Without hover no description would ever show: the main choice's is there from the start.
    const scelte = creaFineScelte({ base: conHover ? null : 'manda' });
    const descr = el('p', { class: 'card__nota card__nota--fine', 'aria-live': 'polite' });
    const errore = el('p', { class: 'card__errore card__errore--fine', role: 'alert', hidden: true });
    const bottoni = new Map();

    function aggiorna() {
      const scelta = scelte.scelta();
      descr.textContent = scelta ? t(`dimmi.fine.${scelta}.descr`) : '';
    }

    async function salvaEdEsciDalFine() {
      errore.hidden = true;
      for (const b of bottoni.values()) b.disabled = true;
      const uscito = await salvaEdEsci({ salva: () => salvaIlQuadro('bozza'), vai: vaiAllIngresso });
      if (uscito) return;
      // Nothing was kept: the visitor stays with the painting and can still send it.
      for (const b of bottoni.values()) b.disabled = false;
      errore.textContent = t('dimmi.fine.salva.errore');
      errore.hidden = false;
    }

    const voci = [
      { id: 'cambia', primario: false, azione: () => vai(passoPrecedente(domande, FINE)) },
      { id: 'salva', primario: false, azione: salvaEdEsciDalFine },
      { id: 'manda', primario: true, azione: () => mostraFine('invio') },
    ];
    for (const { id, primario, azione } of voci) {
      const descrId = uid(`fine-${id}`);
      const b = el('button', { type: 'button', class: `card__bottone${primario ? ' card__bottone--primario' : ''}`, 'aria-describedby': descrId, text: t(`dimmi.fine.${id}`) });
      b.addEventListener('pointerenter', (event) => {
        if (event.pointerType === 'touch') return;
        scelte.sopra(id);
        aggiorna();
      });
      b.addEventListener('pointerleave', () => {
        scelte.fuori(id);
        aggiorna();
      });
      // A tap focuses the button too, but only the keyboard's focus shows a description.
      b.addEventListener('focus', () => {
        if (!b.matches(':focus-visible')) return;
        scelte.fuoco(id);
        aggiorna();
      });
      b.addEventListener('blur', () => {
        scelte.sfuoco(id);
        aggiorna();
      });
      b.addEventListener('click', azione);
      bottoni.set(id, b);
      piede.append(b);
      corpo.append(el('span', { id: descrId, class: 'card__solo-lettori', text: t(`dimmi.fine.${id}.descr`) }));
    }
    piede.append(descr, errore);
    aggiorna();
  }

  // --- Resuming a saved painting (D159) -----------------------------------------

  /**
   * Puts the saved journey back: the answers, the canvas, the photo with its framing, the technique, then the
   * end card painted to the last stage. A draft opens the end card; a sent request opens it read-only.
   * Resolves to false (and changes nothing the visitor can see) when the photo cannot be opened.
   */
  let ripreso = false;
  async function riprendi() {
    if (!èRiprendibile(record)) return false;
    const { risposte, foto, seme } = record.percorso;
    const salvate = risposteRipristinate(risposte, { tecnicheAltre });
    // A draft is still to be sent: what Marina no longer offers is chosen again (D271). A sent painting stays as it was.
    const rifai = record.stato === 'bozza' ? togliNonOfferte(salvate, { config, tecnicheAltre }) : [];
    // Saved before the journey asked where abroad (D390), or for a country I do not ship to any more (D400).
    if (record.stato === 'bozza' && salvate.estero && !(spedisceIn(salvate.paese) && salvate.citta)) rifai.push('consegna');
    const c = chiamateStudio(salvate, { tecnicheAltre });
    // On the easel at once, as the hall showed it (D481): the stages are painted again under it.
    await studio.mostraAnteprima(record.immagine, c.tela);
    quadroPronto();
    studio.setTela(c.tela);
    const aperta = await studio.takePhoto(foto, { seme });
    if (!aperta) {
      studio.togliAnteprima();
      studio.setTela({});
      return false;
    }
    Object.assign(r, salvate);
    fotoScelta = foto;
    studio.impostaInquadratura(c.inquadratura);
    studio.setTecnica(c.tecnica.id, c.tecnica.altra);
    studio.chiudiInquadratura();
    anteprimaRipresa = { immagine: record.immagine, forma: record.forma, larghezzaCm: record.larghezzaCm, altezzaCm: record.altezzaCm };
    vistaFine = record.stato === 'inviato' ? 'riletto' : record.stato === 'in-coda' ? 'in-coda-riletto' : 'fine';
    ripreso = true;
    daRifare = rifai;
    vai(rifai.length > 0 ? passoDaRifare() : FINE);
    return true;
  }

  /** The step of the first question to ask again. */
  const passoDaRifare = () => `q${domande.findIndex((d) => d.tipo === daRifare[0]) + 1}`;

  // --- The steps -------------------------------------------------------------

  function pulsante(testo, { primario = false, onClick, disabilitato = false }) {
    const b = el('button', { type: 'button', class: `card__bottone${primario ? ' card__bottone--primario' : ''}`, disabled: disabilitato, text: testo });
    b.addEventListener('click', onClick);
    return b;
  }

  /** "Avanti": the next step; in a draft with answers to choose again, straight to the next of those, then to the end card. */
  function avantiDa(domanda) {
    if (!daRifare.includes(domanda.tipo)) return vai(passoSuccessivo(domande, passo));
    daRifare = daRifare.filter((tipo) => tipo !== domanda.tipo);
    vai(daRifare.length > 0 ? passoDaRifare() : FINE);
  }

  function vai(nuovo, { focus = true } = {}) {
    disegnaFoto.pulisci?.();
    disegnaFoto.pulisci = null;
    disegnaScelta.pulisci?.();
    disegnaScelta.pulisci = null;
    // Leaving Q2 (Avanti or Indietro) confirms the framing: the sketch starts from it (D144).
    studio.chiudiInquadratura();
    if (!SPEDITE.includes(vistaFine)) vistaFine = 'fine';
    if (nuovo !== FINE) anteprimaRipresa = null;
    passo = nuovo;
    root.dataset.passo = passo;
    studio.setDropAttivo(domandaDelPasso(domande, passo)?.tipo === 'foto');
    studio.setFase(faseDelPasso(passo));
    // The end card: the room zooms in on the finished painting; any other step zooms it back out (0.5-T5).
    studio.zooma(passo === FINE);
    const n = numeroDelPasso(passo);
    // The notice: in full at the photo question, a chip from then on (D123); an
    // open chip text closes when a step is taken (D131).
    studio.chiudiAvviso();
    const domanda = domandaDelPasso(domande, passo);
    if (domanda?.tipo === 'foto') studio.setAvviso('pieno');
    else if (n !== null && n > 2) studio.setAvviso('chip');
    else if (passo === FINE) studio.setAvviso('chip');
    else studio.setAvviso('nascosto');
    disegna();
    if (focus) corpo.querySelector('.card__titolo')?.focus();
  }

  function disegna() {
    corpo.replaceChildren();
    piede.replaceChildren();
    const n = numeroDelPasso(passo);
    progressoEl.hidden = n === null;
    progressoEl.textContent = n === null ? '' : riempi(t('dimmi.progresso'), { n, tot: TOTALE });
    card.classList.toggle('studio__card--scelta', passo === SCELTA);

    if (passo === SCELTA) {
      corpo.append(titolo(t('dimmi.benvenuto')));
      const scrivi = el('a', { class: 'card__bottone', href: '/contatti', text: t('dimmi.scelta.scrivi') });
      scrivi.addEventListener('click', (event) => {
        // The site's contact panel opens from the footer's link (contact-dialog-client.mjs).
        const footer = document.querySelector('[data-contattami]');
        if (footer) {
          event.preventDefault();
          footer.click();
        }
      });
      if (èRiprendibile(record)) {
        // A saved painting: the visitor picks it up again or starts another (D159).
        piede.append(pulsante(t('dimmi.scelta.riprendi'), {
            primario: true,
            onClick: async (event) => {
              const b = event.currentTarget;
              b.disabled = true;
              if (!(await riprendi())) b.disabled = false;
            },
          }), pulsante(t('dimmi.scelta.nuovo'), { onClick: () => vai('q1') }), scrivi);
      } else {
        piede.append(pulsante(t('dimmi.scelta.continua'), { primario: true, onClick: () => vai('q1') }), scrivi);
      }
      aggiornaAvanti = () => {};
      return;
    }

    if (passo === FINE) {
      aggiornaAvanti = () => {};
      if (vistaFine === 'inviato') return disegnaInviato();
      if (vistaFine === 'controlla') return disegnaControlla();
      if (vistaFine === 'in-coda') return disegnaInCoda();
      if (vistaFine === 'riletto' || vistaFine === 'in-coda-riletto') return disegnaRiletto();
      if (vistaFine === 'invio') return disegnaInvio();
      // The saved painting keeps the easel's `tono` (grey or sepia, D136), which is a filter on the canvas:
      // studio.anteprimaFinale() bakes it into the pixels.
      return disegnaFine();
    }

    const domanda = domandaDelPasso(domande, passo);
    const vista = vistaDomanda(domanda, { testi, config, forma: formaEffettiva() });
    const intestazione = titolo(vista.titolo);
    intestazione.id = 'card-titolo-corrente';
    corpo.append(intestazione);
    const disegnatori = {
      tela: () => disegnaTela(domanda),
      foto: () => disegnaFoto(domanda),
      scelta: () => disegnaScelta(domanda),
      tecnica: () => disegnaTecnica(domanda),
      consegna: () => disegnaConsegna(domanda),
      prezzo: () => disegnaPrezzo(domanda),
      testo: () => disegnaTesto(domanda),
    };
    if (daRifare.includes(domanda.tipo)) corpo.append(el('p', { class: 'card__nota card__nota--rifare', role: 'status', text: t(`dimmi.rifare.${domanda.tipo}`) }));
    corpo.append(...disegnatori[domanda.tipo]());

    const indietro = pulsante(t('dimmi.indietro'), { onClick: () => vai(passoPrecedente(domande, passo)) });
    const avanti = pulsante(t('dimmi.avanti'), {
      primario: true,
      onClick: () => avantiDa(domanda),
    });
    piede.append(indietro, avanti);
    // Ready as soon as the answer is: the drawing on the easel never holds it back (D379).
    aggiornaAvanti = () => {
      avanti.disabled = preparando || !domandaValida(domanda, r);
    };
    aggiornaAvanti();
  }

  root.dataset.passo = passo;
  disegna();
  if (avvio === 'riprendi' && èRiprendibile(record)) {
    // The choice box is skipped; the card shows once the painting is back (or the choice box, if it cannot be).
    riprendi().then(() => {
      card.hidden = false;
      studio.relayout();
    });
  } else {
    quadroPronto();
    card.hidden = false;
    if (avvio === 'nuovo') vai('q1', { focus: false });
    studio.relayout();
  }

  // Another account signed in from the menu (0.7-T9): the painting offered here, or resumed, is no longer its own.
  window.addEventListener(EVENTO_QUADRO, async () => {
    if (inAccesso) return;
    if (ripreso) return window.location.replace('/dimmi-il-tuo-quadro/');
    record = await leggiQuadro();
    // Their own painting came with the account: it goes on the easel (D480).
    if (passo === SCELTA && !(await riprendi())) disegna();
  });
  // The browser's back button can bring this page back as it was left: with another painting on the easel since then,
  // or none, it opens again (D480).
  window.addEventListener('pageshow', async (event) => {
    if (event.persisted && !stessoQuadro(record, await leggiQuadro())) window.location.reload();
  });

  return {
    getRisposte: () => structuredClone(risposteCorrenti()),
    passo: () => passo,
    vai,
  };
}
