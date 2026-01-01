// The address that did not come with the offer (0.9.2-T3, D446, D447): asked once on the
// customer's open request, in the payment's place, because the parcel needs it. The country is
// the one the shipping was worked out for, so it is not asked again. Whether it is missing is
// the Worker's word (`r.indirizzo.manca`), and the database refuses "Ho pagato" without it.
// Used by richieste-client.mjs, which gives its helpers.
import { CAMPI_INDIRIZZO, controllaIndirizzo, nomePaese } from './indirizzo.mjs';

const AUTOCOMPLETE = { destinatario: 'name', via: 'street-address', cap: 'postal-code', citta: 'address-level2', provincia: 'address-level1', telefono: 'tel', note: 'off' };
/** The words of a field abroad, where not every address has it. */
const ESTERO = { cap: 'account.indirizzo.campo.cap_estero', provincia: 'account.indirizzo.campo.regione' };
const TESTO_MOTIVO = { manca: 'contact.required', lungo: 'contact.too_long' };

/**
 * @param {{ el: Function, testa: Function, tx: (chiave: string, valori?: object) => string, occupato: Function, chiama: Function,
 *   prefisso: string, nome: () => string, ricarica: () => Promise<void>, apri: (id: string, opzioni?: object) => void }} aiuti
 *   `nome`: the account's, first proposal for who receives it
 */
export function creaIndirizzoManca({ el, testa, tx, occupato, chiama, prefisso, nome, ricarica, apri }) {
  /** What is typed for each request, while the page is open. @type {Map<string, Record<string, string>>} */
  const bozze = new Map();

  const serve = (r) => r.indirizzo?.manca === true;

  /** `sotto`: what closes the form, for who no longer wants it. */
  function modulo(r, sotto = null) {
    const { paese, citta, cap } = r.indirizzo.luogo ?? { paese: 'IT' };
    const italia = paese === 'IT';
    const scritto = bozze.get(r.id) ?? { destinatario: nome(), citta: citta ?? '', cap: cap ?? '' };
    const errore = el('p', { class: 'richiesta__errore', role: 'alert' });
    const pulsante = el('button', { type: 'submit', class: 'richiesta__primario' }, tx('account.indirizzo.manca.salva'));

    const campi = Object.entries(AUTOCOMPLETE).map(([campo, autocomplete]) => {
      const id = `${prefisso}-manca-${campo}`;
      const facoltativo = ['telefono', 'note'].includes(campo) || (!italia && ['cap', 'provincia'].includes(campo));
      const etichetta = `account.indirizzo.campo.${campo}`;
      const input = el('input', { id, name: campo, type: campo === 'telefono' ? 'tel' : 'text', autocomplete, maxlength: CAMPI_INDIRIZZO[campo], required: !facoltativo, value: scritto[campo] ?? '', 'aria-describedby': `${id}-errore` });
      const sbaglio = el('span', { class: 'richiesta__errore', id: `${id}-errore` });
      return {
        campo,
        input,
        nodo: el('div', { class: 'richiesta__campo' }, el('label', { for: id }, tx((!italia && ESTERO[campo]) || etichetta)), input, sbaglio),
        segna(motivo) {
          sbaglio.textContent = motivo ? tx(TESTO_MOTIVO[motivo] ?? `account.indirizzo.sbagliato.${campo}`) : '';
          input.toggleAttribute('aria-invalid', Boolean(motivo));
        },
      };
    });
    const valori = () => Object.fromEntries(campi.map(({ campo, input }) => [campo, input.value]));

    async function salva() {
      errore.textContent = '';
      const dati = { ...valori(), paese };
      const { campi: sbagliati } = controllaIndirizzo(dati);
      for (const c of campi) c.segna(sbagliati[c.campo]);
      const primo = campi.find((c) => sbagliati[c.campo]);
      if (primo) return primo.input.focus();
      try {
        await chiama('indirizzo', { method: 'POST', body: { tipo: r.tipo, id: r.id, dati } });
      } catch (e) {
        errore.textContent = tx(e.status ? 'account.indirizzo.manca.errore' : 'account.errore.rete');
        pulsante.focus();
        return;
      }
      bozze.delete(r.id);
      await ricarica();
      apri(r.id, { detto: true });
    }

    return el(
      'form',
      {
        class: 'richiesta__blocco richiesta__modulo richiesta__blocco--paga',
        'data-scrivi': true,
        novalidate: true,
        oninput: () => bozze.set(r.id, valori()),
        onsubmit: (e) => {
          e.preventDefault();
          e.stopPropagation();
          occupato(pulsante, salva);
        },
      },
      testa(tx('account.indirizzo.manca')),
      campi.map((c) => c.nodo),
      el('p', { class: 'account__voce-meta' }, tx('account.indirizzo.manca.paese', { paese: nomePaese(paese) })),
      errore,
      pulsante,
      sotto,
    );
  }

  return { serve, modulo, inCorso: (id) => bozze.has(id), svuota: () => bozze.clear() };
}
