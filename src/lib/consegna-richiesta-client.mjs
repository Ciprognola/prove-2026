// In the buyer's open request (0.8-T2, D307, D343): the steps of the shipment, and
// the delivery address, which is read only here, one request at a time, and kept
// nowhere in the browser. Used by richieste-client.mjs, which gives its helpers.
import { CAMPI_INDIRIZZO, controllaIndirizzo, elencoPaesi, righeIndirizzo } from './indirizzo.mjs';
import { momento } from './posta.mjs';
import { chiavePasso } from './spedizione-email.mjs';
import { nomeCorriere, paginaCorriere, passiSpedizione } from './spedizioni.mjs';

const AUTOCOMPLETE = { destinatario: 'name', via: 'address-line1', cap: 'postal-code', citta: 'address-level2', provincia: 'address-level1', paese: 'country', telefono: 'tel', note: 'off' };

/** @param {{ el: Function, testa: Function, testo: (chiave: string, valori?: object) => string, occupato: Function, chiama: Function, ricarica: Function, prefisso: string }} aiuti */
export function creaConsegna({ el, testa, testo, occupato, chiama, ricarica, prefisso }) {
  const p = (parole, classe = '') => el('p', { class: classe }, parole);

  /** One block for what travels together; `pagate`: the paid paintings, or the commission. */
  function blocchiSpedizione(pagate) {
    const gruppi = raggruppa(pagate);
    return [...gruppi.values()].map((cose) => {
      const { spedizione } = cose[0];
      const titoli = gruppi.size > 1 ? cose.map((o) => `«${o.titolo}»`).join(', ') : '';
      const titolo = testa(titoli ? testo('spedizione.titolo_di', { titoli }) : testo('spedizione.titolo'));
      if (!spedizione) return el('div', { class: 'richiesta__blocco' }, titolo, p(testo('spedizione.attesa')));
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

  /** The address block, or null when there is nothing to ask and nothing written. */
  function bloccoIndirizzo(r) {
    if (!r.indirizzo?.serve && !r.indirizzo?.scritto) return null;
    const { serve, estero } = r.indirizzo;
    const corpo = el('div', { class: 'richiesta__indirizzo' });
    const esito = el('p', { role: 'status', class: 'account__voce-meta' });
    const errore = el('p', { class: 'richiesta__errore', role: 'alert' });
    const pulsante = (parole, azione, classe = 'richiesta__apri') => el('button', { type: 'button', class: classe, onclick: (e) => azione(e.currentTarget) }, parole);
    const titolo = testa(testo('indirizzo.titolo'));
    titolo.setAttribute('tabindex', '-1');

    const invia = (dati) => chiama('indirizzo', { method: 'POST', body: { tipo: r.tipo, id: r.id, dati } });
    /** Not saved: what to say; when the request changed meanwhile, it is loaded again. */
    async function nonSalvato(sbaglio) {
      if (sbaglio.status === 409 || sbaglio.status === 404) return ricarica(r.id, 'account.indirizzo.partito');
      errore.textContent = testo(sbaglio.status ? 'indirizzo.errore' : 'indirizzo.errore_rete');
    }

    function mostraVuoto() {
      corpo.replaceChildren(p(testo('indirizzo.intro')), pulsante(testo('indirizzo.scrivi'), () => mostraModulo(null), 'richiesta__primario'));
    }

    function mostraScritto(indirizzo) {
      corpo.replaceChildren(
        el('address', { class: 'richiesta__recapito' }, [...righeIndirizzo(indirizzo), indirizzo.telefono && testo('indirizzo.tel', { telefono: indirizzo.telefono }), indirizzo.note].filter(Boolean).join('\n')),
        el(
          'div',
          { class: 'richiesta__azioni' },
          serve ? pulsante(testo('indirizzo.cambia'), () => mostraModulo(indirizzo)) : null,
          pulsante(testo('indirizzo.togli'), (b) => occupato(b, togli)),
        ),
      );
    }

    async function togli() {
      errore.textContent = '';
      try {
        await invia(null);
      } catch (sbaglio) {
        return nonSalvato(sbaglio);
      }
      r.indirizzo.scritto = false;
      esito.textContent = testo('indirizzo.tolto');
      if (serve) mostraVuoto();
      else corpo.replaceChildren();
      titolo.focus();
    }

    function mostraModulo(indirizzo) {
      esito.textContent = '';
      errore.textContent = '';
      const campi = {};
      const righe = Object.entries(CAMPI_INDIRIZZO)
        .filter(([nome]) => nome !== 'paese' || estero)
        .map(([nome, max]) => {
          const id = `${prefisso}-indirizzo-${nome}`;
          const comuni = { id, name: nome, autocomplete: AUTOCOMPLETE[nome], 'aria-describedby': `${id}-errore`, 'aria-required': ['telefono', 'note'].includes(nome) ? null : 'true' };
          const input =
            nome === 'paese'
              ? el('select', comuni, el('option', { value: '' }, testo('indirizzo.paese_scegli')), elencoPaesi().map(([codice, paese]) => el('option', { value: codice }, paese)))
              : el('input', { ...comuni, type: nome === 'telefono' ? 'tel' : 'text', maxlength: max, inputmode: nome === 'cap' && !estero ? 'numeric' : null });
          input.value = indirizzo?.[nome] ?? '';
          const sbaglio = el('span', { class: 'richiesta__errore', id: `${id}-errore` });
          campi[nome] = { input, sbaglio };
          return el('div', { class: `richiesta__campo richiesta__campo--${nome}` }, el('label', { for: id }, testo(nome === 'provincia' && estero ? 'indirizzo.campo.regione' : `indirizzo.campo.${nome}`)), input, sbaglio);
        });
      const salva = el('button', { type: 'submit', class: 'richiesta__primario' }, testo('indirizzo.salva'));
      const modulo = el(
        'form',
        {
          class: 'richiesta__modulo',
          novalidate: true,
          onsubmit: (e) => {
            e.preventDefault();
            const { valori, campi: sbagliati } = controllaIndirizzo(Object.fromEntries(Object.entries(campi).map(([nome, { input }]) => [nome, input.value])), { estero });
            for (const [nome, { input, sbaglio }] of Object.entries(campi)) {
              const motivo = sbagliati[nome];
              sbaglio.textContent = motivo ? testo(motivo === 'sbagliato' ? `indirizzo.sbagliato.${nome}` : `indirizzo.${motivo}`) : '';
              if (motivo) input.setAttribute('aria-invalid', 'true');
              else input.removeAttribute('aria-invalid');
            }
            const primo = Object.keys(campi).find((nome) => sbagliati[nome]);
            if (primo) return campi[primo].input.focus();
            occupato(salva, () => registra(valori));
          },
        },
        righe,
        p([testo('indirizzo.privacy'), ' ', el('a', { href: '/note-legali#indirizzo', target: '_blank' }, testo('indirizzo.privacy_link'))], 'account__voce-meta'),
        el('div', { class: 'richiesta__azioni' }, salva, pulsante(testo('indirizzo.annulla'), () => {
          if (indirizzo) mostraScritto(indirizzo);
          else mostraVuoto();
          errore.textContent = '';
          titolo.focus();
        })),
      );
      corpo.replaceChildren(modulo);
      campi.destinatario.input.focus();
    }

    async function registra(valori) {
      errore.textContent = '';
      try {
        await invia(valori);
      } catch (sbaglio) {
        return nonSalvato(sbaglio);
      }
      r.indirizzo.scritto = true;
      mostraScritto(valori);
      esito.textContent = testo('indirizzo.salvato');
      titolo.focus();
    }

    async function leggi() {
      corpo.replaceChildren(p(testo('indirizzo.carico'), 'account__voce-meta'));
      errore.textContent = '';
      try {
        const { indirizzo } = await chiama(`indirizzo?${new URLSearchParams({ tipo: r.tipo, id: r.id })}`);
        if (indirizzo) mostraScritto(indirizzo);
        else if (serve) mostraVuoto();
        else corpo.replaceChildren();
      } catch {
        corpo.replaceChildren(pulsante(testo('indirizzo.riprova'), leggi));
        errore.textContent = testo('indirizzo.non_letto');
      }
    }

    if (r.indirizzo.scritto) leggi();
    else mostraVuoto();
    return el('div', { class: 'richiesta__blocco' }, titolo, corpo, errore, esito);
  }

  return { blocchiSpedizione, bloccoIndirizzo };
}
