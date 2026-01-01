// In the buyer's open request (0.8-T2, D307, D343): the steps of the shipment, and
// the delivery address, a part of the form of the request (0.9.1-T4, D389), which is read only here, one request at a time, and kept
// nowhere in the browser. Used by richieste-client.mjs, which gives its helpers.
import { CAMPI_INDIRIZZO, controllaIndirizzo, elencoPaesi, righeIndirizzo } from './indirizzo.mjs';
import { momento } from './posta.mjs';
import { chiavePasso } from './spedizione-email.mjs';
import { nomeCorriere, paginaCorriere, passiSpedizione } from './spedizioni.mjs';

const AUTOCOMPLETE = { destinatario: 'name', via: 'address-line1', cap: 'postal-code', citta: 'address-level2', provincia: 'address-level1', paese: 'country', telefono: 'tel', note: 'off' };

/** @param {{ el: Function, testa: Function, testo: (chiave: string, valori?: object) => string, occupato: Function, chiama: Function, nomeCliente: () => string, prefisso: string }} aiuti */
export function creaConsegna({ el, testa, testo, occupato, chiama, nomeCliente, prefisso }) {
  const p = (parole, classe = '') => el('p', { class: classe }, parole);

  /** One block for what travels together, once Marina has begun; before, the steps at the top say it. `pagate`: the paid paintings, or the commission. */
  function blocchiSpedizione(pagate) {
    const gruppi = raggruppa(pagate);
    return [...gruppi.values()].filter(([prima]) => prima.spedizione).map((cose) => {
      const { spedizione } = cose[0];
      const titoli = gruppi.size > 1 ? cose.map((o) => `«${o.titolo}»`).join(', ') : '';
      const titolo = testa(titoli ? testo('spedizione.titolo_di', { titoli }) : testo('spedizione.titolo'));
      const pagina = spedizione.modo === 'spedizione' ? paginaCorriere(spedizione) : null;
      return el(
        'div',
        { class: 'richiesta__blocco' },
        titolo,
        el(
          'ol',
          { class: 'richiesta__passi' },
          passiSpedizione(spedizione, spedizione.eventi).map((passo) =>
            el(
              'li',
              { class: passo.fatto ? 'richiesta__passo richiesta__passo--fatto' : 'richiesta__passo', 'aria-current': passo.attuale ? 'step' : null },
              el('span', {}, testo(`spedizione.passo.${chiavePasso(spedizione.modo, passo.stato)}`), passo.fatto ? null : el('span', { class: 'richiesta__nascosto' }, ` ${testo('spedizione.non_ancora')}`)),
              passo.il ? el('span', { class: 'account__voce-meta' }, momento(passo.il)) : null,
            ),
          ),
        ),
        spedizione.corriere ? p(testo('spedizione.corriere', { corriere: nomeCorriere(spedizione.corriere) })) : null,
        spedizione.codice ? p([testo('spedizione.codice'), ' ', el('strong', {}, spedizione.codice)]) : null,
        pagina ? el('a', { class: 'richiesta__segui', href: pagina, target: '_blank', rel: 'noopener noreferrer' }, testo('spedizione.segui')) : null,
      );
    });
  }

  function raggruppa(cose) {
    const gruppi = new Map();
    for (const o of cose) {
      const chiave = JSON.stringify(o.spedizione);
      gruppi.set(chiave, [...(gruppi.get(chiave) ?? []), o]);
    }
    return gruppi;
  }

  const nomi = Object.keys(CAMPI_INDIRIZZO);

  /**
   * The address inside the form of the request (0.9.1-T4): the fields while none is saved,
   * then the saved one, which can be changed or taken away. `bozza.indirizzo` holds what is
   * being typed, or null while the saved one is shown.
   * `leggi()`: what to send, null when there is nothing new, false when a field is wrong.
   */
  function sezioneIndirizzo(r, bozza) {
    const { estero } = r.indirizzo;
    const corpo = el('div', { class: 'richiesta__indirizzo' });
    const esito = el('p', { role: 'status', class: 'account__voce-meta' });
    const errore = el('p', { class: 'richiesta__errore', role: 'alert' });
    const legenda = el('legend', { tabindex: '-1' }, testo('indirizzo.titolo'));
    const pulsante = (parole, azione) => el('button', { type: 'button', class: 'richiesta__apri', onclick: (e) => azione(e.currentTarget) }, parole);
    let campi = null;
    let salvato = null;
    // The parcel is usually for them, and goes where they said they live (D390); all of it stays theirs to change.
    const iniziale = { ...Object.fromEntries(nomi.map((nome) => [nome, ''])), destinatario: nomeCliente(), paese: r.tipo === 'commissione' ? '' : 'IT', ...r.indirizzo.luogo };

    function mostraScritto() {
      campi = null;
      bozza.indirizzo = null;
      corpo.replaceChildren(
        recapito(salvato),
        nota(testo('indirizzo.cambiabile')),
        el(
          'div',
          { class: 'richiesta__azioni' },
          pulsante(testo('indirizzo.cambia'), () => {
            bozza.toccata = true;
            bozza.indirizzo = Object.fromEntries(nomi.map((nome) => [nome, salvato[nome] ?? '']));
            mostraCampi();
            campi.destinatario.input.focus();
          }),
          pulsante(testo('indirizzo.togli'), (b) => occupato(b, () => togli(r, errore, () => {
            salvato = null;
            bozza.indirizzo = null;
            mostraCampi();
            esito.textContent = testo('indirizzo.tolto');
            legenda.focus();
          }))),
        ),
      );
    }

    /** Kept as typed; what was wrong with the field is no longer said. */
    function scrive(nome, valore) {
      bozza.indirizzo[nome] = valore;
      campi[nome].sbaglio.textContent = '';
      campi[nome].input.removeAttribute('aria-invalid');
      if (nome === 'paese') secondoPaese();
    }

    function mostraCampi() {
      esito.textContent = '';
      errore.textContent = '';
      bozza.indirizzo ??= { ...iniziale };
      campi = {};
      // The country comes first: the other fields depend on it.
      const righe = (estero ? ['paese', ...nomi.filter((nome) => nome !== 'paese')] : nomi.filter((nome) => nome !== 'paese'))
        .map((nome) => {
          const max = CAMPI_INDIRIZZO[nome];
          const id = `${prefisso}-indirizzo-${nome}`;
          const comuni = { id, name: nome, autocomplete: AUTOCOMPLETE[nome], 'aria-describedby': `${id}-errore`, oninput: (e) => scrive(nome, e.target.value) };
          const input =
            nome === 'paese'
              ? el('select', comuni, el('option', { value: '' }, testo('indirizzo.paese_scegli')), elencoPaesi().map(([codice, paese]) => el('option', { value: codice }, paese)))
              : el('input', { ...comuni, type: nome === 'telefono' ? 'tel' : 'text', maxlength: max });
          input.value = bozza.indirizzo[nome];
          const sbaglio = el('span', { class: 'richiesta__errore', id: `${id}-errore` });
          const etichetta = el('label', { for: id }, testo(`indirizzo.campo.${nome}`));
          campi[nome] = { input, sbaglio, etichetta };
          return el('div', { class: `richiesta__campo richiesta__campo--${nome}` }, etichetta, input, sbaglio);
        });
      corpo.replaceChildren(
        ...(salvato ? [] : [el('p', {}, testo('indirizzo.intro'))]),
        ...righe,
        el('p', { class: 'account__voce-meta' }, testo('indirizzo.privacy'), ' ', el('a', { href: '/note-legali#indirizzo', target: '_blank' }, testo('indirizzo.privacy_link'))),
        ...(salvato
          ? [pulsante(testo('indirizzo.annulla'), () => {
              errore.textContent = '';
              mostraScritto();
              legenda.focus();
            })]
          : []),
      );
      secondoPaese();
    }

    /** An address in Italy has a CAP of five digits and a "provincia"; elsewhere they may not exist. */
    function secondoPaese() {
      const italia = !estero || ['IT', ''].includes(bozza.indirizzo.paese);
      campi.cap.input.inputMode = italia ? 'numeric' : 'text';
      for (const [nome, altrove] of [['cap', 'cap_estero'], ['provincia', 'regione']]) campi[nome].etichetta.textContent = testo(`indirizzo.campo.${italia ? nome : altrove}`);
    }

    function leggi() {
      if (!campi) return null;
      const scritti = Object.fromEntries(Object.entries(campi).map(([nome, { input }]) => [nome, input.value]));
      const { valori, campi: controllati } = controllaIndirizzo(scritti, { estero });
      // Left for later: only what was there from the start.
      const vuoto = !salvato && Object.entries(scritti).every(([nome, valore]) => !valore.trim() || valore === iniziale[nome]);
      const sbagliati = vuoto ? {} : controllati;
      for (const [nome, { input, sbaglio }] of Object.entries(campi)) {
        const motivo = sbagliati[nome];
        sbaglio.textContent = motivo ? testo(motivo === 'sbagliato' ? `indirizzo.sbagliato.${nome}` : `indirizzo.${motivo}`) : '';
        if (motivo) input.setAttribute('aria-invalid', 'true');
        else input.removeAttribute('aria-invalid');
      }
      const primo = Object.keys(campi).find((nome) => sbagliati[nome]);
      if (primo) {
        campi[primo].input.focus();
        return false;
      }
      if (vuoto || (salvato && nomi.every((nome) => (salvato[nome] ?? null) === valori[nome]))) return null;
      return valori;
    }

    async function carica() {
      corpo.replaceChildren(nota(testo('indirizzo.carico')));
      errore.textContent = '';
      try {
        ({ indirizzo: salvato } = await leggiSalvato(r));
      } catch {
        corpo.replaceChildren(pulsante(testo('indirizzo.riprova'), carica));
        errore.textContent = testo('indirizzo.non_letto');
        return;
      }
      // Drawn again while they were changing it: what they typed stays.
      if (salvato && !bozza.indirizzo) mostraScritto();
      else mostraCampi();
    }

    if (r.indirizzo.scritto) carica();
    else mostraCampi();
    return { nodo: el('fieldset', { class: 'richiesta__sezione' }, legenda, corpo, errore, esito), leggi };
  }

  /** An address still there when nothing is to be sent any more: read it, or take it away. */
  function bloccoIndirizzo(r) {
    if (r.indirizzo?.serve || !r.indirizzo?.scritto) return null;
    const corpo = el('div', { class: 'richiesta__indirizzo' });
    const errore = el('p', { class: 'richiesta__errore', role: 'alert' });
    const esito = el('p', { role: 'status', class: 'account__voce-meta' });
    const titolo = testa(testo('indirizzo.titolo'));
    titolo.setAttribute('tabindex', '-1');
    const bottone = (parole, azione) => el('button', { type: 'button', class: 'richiesta__apri', onclick: (e) => azione(e.currentTarget) }, parole);
    async function carica() {
      corpo.replaceChildren(nota(testo('indirizzo.carico')));
      errore.textContent = '';
      try {
        const { indirizzo } = await leggiSalvato(r);
        if (!indirizzo) return corpo.replaceChildren();
        const via = () => {
          corpo.replaceChildren();
          esito.textContent = testo('indirizzo.tolto');
          titolo.focus();
        };
        corpo.replaceChildren(recapito(indirizzo), bottone(testo('indirizzo.togli'), (b) => occupato(b, () => togli(r, errore, via))));
      } catch {
        corpo.replaceChildren(bottone(testo('indirizzo.riprova'), carica));
        errore.textContent = testo('indirizzo.non_letto');
      }
    }
    carica();
    return el('div', { class: 'richiesta__blocco' }, titolo, corpo, errore, esito);
  }

  const nota = (parole) => p(parole, 'account__voce-meta');
  const leggiSalvato = (r) => chiama(`indirizzo?${new URLSearchParams({ tipo: r.tipo, id: r.id })}`);
  const recapito = (indirizzo) =>
    el('address', { class: 'richiesta__recapito' }, [...righeIndirizzo(indirizzo), indirizzo.telefono && testo('indirizzo.tel', { telefono: indirizzo.telefono }), indirizzo.note].filter(Boolean).join('\n'));

  /** Taking it away is a right, not an answer: at once, and it emails nobody. */
  async function togli(r, errore, fatto) {
    errore.textContent = '';
    try {
      await chiama('indirizzo', { method: 'POST', body: { tipo: r.tipo, id: r.id, dati: null } });
    } catch (sbaglio) {
      errore.textContent = testo(sbaglio.status ? 'indirizzo.errore' : 'indirizzo.errore_rete');
      return;
    }
    r.indirizzo.scritto = false;
    fatto();
  }

  return { blocchiSpedizione, sezioneIndirizzo, bloccoIndirizzo };
}
