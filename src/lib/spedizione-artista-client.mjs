// The delivery in Marina's inbox (0.8-T2, D307, D343; one press since 0.9.1-T8, D397):
// the address the buyer wrote, the next step with its one button, and the form that
// corrects everything, for one or several paintings together. The site writes the email.
// Used by posta-client.mjs, which gives its helpers.
import { componi } from './account.mjs';
import { righeIndirizzo } from './indirizzo.mjs';
import { momento } from './posta.mjs';
import { chiavePasso, conEmail } from './spedizione-email.mjs';
import { CORRIERI, CORRIERE_MAX, MODI, PASSI, ancoraDaLei, controllaSpedizione, nomeCorriere, passiDi } from './spedizioni.mjs';

const ALTRO = 'altro';

/** The next step to propose; the last one stays. */
export function prossimoPasso(spedizione, modo, tipo) {
  const passi = passiDi(modo, tipo);
  return passi[Math.min(passi.indexOf(spedizione?.stato) + 1, passi.length - 1)];
}

/**
 * @param {object} r the answer of /posta/apri
 * @param {object[]} cose what is bought: `{ id, titolo, stato, modo, passo, spedizione }`, `id` null for a commission
 * @param {{ el: Function, campo: Function, segno: Function, testi: Record<string, string>, registra: (dati: object, posto: HTMLElement, sbaglio: (testo: string) => void) => void }} aiuti
 *   `registra`: stores a step, after the few seconds to think again when it emails the buyer
 */
export function creaConsegna(r, cose, { el, campo, segno, testi, registra }) {
  const tx = (chiave, valori) => componi(testi[`area.spedizione.${chiave}`] ?? '', valori);
  const pagate = cose.filter((o) => o.stato === 'pagata');
  const largo = { inputmode: 'text', class: 'posta__oggetto' };
  const idsDi = (quali) => (r.commissione ? null : quali.map((o) => o.id));

  /** The address; a request from before D400 may have none, and then she asks for it. */
  function indirizzo() {
    if (!r.indirizzo) {
      const serve = cose.some((o) => ['accettata', 'controproposta', 'pagata'].includes(o.stato) && o.modo !== 'ritiro' && !['spedita', 'consegnata'].includes(o.passo));
      return serve ? el('p', {}, tx('indirizzo.manca', { nome: r.nome })) : null;
    }
    const righe = righeIndirizzo(r.indirizzo).join('\n');
    const esito = el('span', { role: 'status', class: 'posta__meta' });
    const copia = async () => {
      try {
        await navigator.clipboard.writeText([righe, r.indirizzo.telefono].filter(Boolean).join('\n'));
        esito.textContent = tx('indirizzo.copiato');
      } catch {
        esito.textContent = tx('indirizzo.copia_no');
      }
    };
    return el(
      'div',
      { class: 'posta__scheda' },
      el('p', { class: 'posta__meta' }, tx('indirizzo')),
      el('p', { class: 'posta__scritto' }, righe),
      r.indirizzo.telefono ? el('p', {}, tx('indirizzo.telefono', { telefono: r.indirizzo.telefono })) : null,
      r.indirizzo.note ? el('p', { class: 'posta__scritto' }, tx('indirizzo.note', { note: r.indirizzo.note })) : null,
      el('div', { class: 'posta__azioni' }, el('button', { type: 'button', class: 'posta__link', onclick: copia }, tx('indirizzo.copia')), esito),
    );
  }

  /** The carrier, with the parcel's code or, for one the site does not know, its name and link. */
  function campiCorriere(s) {
    const noto = CORRIERI.some((c) => c.id === s?.corriere);
    const id = `spedizione-corriere-${crypto.randomUUID()}`;
    const corriere = el('select', { id, onchange: () => disegna() }, el('option', { value: '' }, tx('corriere.niente')), CORRIERI.map((c) => el('option', { value: c.id }, c.nome)), el('option', { value: ALTRO }, tx('corriere.altro')));
    corriere.value = noto ? s.corriere : s?.corriere ? ALTRO : '';
    const nome = campo(tx('corriere.nome'), { valore: noto ? '' : (s?.corriere ?? ''), max: CORRIERE_MAX, ...largo });
    const codice = campo(tx('codice'), { valore: s?.codice ?? '', max: 60, ...largo, autocapitalize: 'characters', aiuto: tx('codice.aiuto') });
    const link = campo(tx('link'), { valore: s?.link ?? '', max: 500, ...largo, inputmode: 'url', aiuto: tx('link.aiuto') });
    const nodo = el('div', { class: 'posta__blocco' }, el('div', { class: 'posta__campo' }, el('label', { for: id }, tx('corriere')), corriere), nome.nodo, codice.nodo, link.nodo);
    function disegna() {
      nome.nodo.hidden = corriere.value !== ALTRO;
      codice.nodo.hidden = corriere.value === '';
      link.nodo.hidden = corriere.value !== ALTRO;
    }
    disegna();
    const pieno = (c) => (c.nodo.hidden || nodo.hidden ? null : c.input.value.trim() || null);
    return {
      nodo,
      leggi: () => ({ corriere: nodo.hidden || !corriere.value ? null : corriere.value === ALTRO ? pieno(nome) : corriere.value, codice: pieno(codice), link: pieno(link) }),
      /** Shows what is wrong next to its field; true when it can go. */
      controlla(dati) {
        for (const c of [nome, codice, link]) c.sbaglio('');
        const sbagliato = !nodo.hidden && corriere.value === ALTRO && !dati.corriere ? 'corriere' : controllaSpedizione(dati);
        if (!sbagliato) return true;
        const dove = { corriere: nome, codice, link }[sbagliato];
        dove.sbaglio(tx(`errore.${sbagliato}`));
        dove.input.focus();
        return false;
      },
    };
  }

  /**
   * The next step of what is at the same point, with its one button. The step that
   * matters to the buyer emails them; getting ready and arriving do not.
   */
  function avanti(quali) {
    const { modo, spedizione } = quali[0];
    const stato = prossimoPasso(spedizione, modo, r.tipo);
    const avvisa = conEmail(stato);
    const corriere = stato === 'spedita' ? campiCorriere(spedizione) : null;
    const errore = el('p', { class: 'posta__errore', role: 'alert' });
    const premi = () => {
      errore.textContent = '';
      const viaggio = corriere?.leggi() ?? { corriere: spedizione?.corriere ?? null, codice: spedizione?.codice ?? null, link: spedizione?.link ?? null };
      const dati = { tipo: r.tipo, richiesta: r.id, offerte: idsDi(quali), modo, stato, ...viaggio, avvisa };
      if (corriere && !corriere.controlla(dati)) return;
      registra(dati, nodo, (parole) => (errore.textContent = parole));
    };
    const nodo = el(
      'div',
      { class: 'posta__blocco' },
      corriere?.nodo,
      errore,
      el('div', { class: 'posta__azioni' }, el('button', { type: 'button', class: 'posta__pulsante', onclick: premi }, tx(`avanti.${ancoraDaLei(stato) ? stato : `${stato}.${modo}`}${spedizione?.stato === 'pittura' ? '.dipinto' : ''}`))),
      avvisa ? el('p', { class: 'posta__meta' }, testi['area.posta.avviso_breve'].replace('{nome}', () => r.nome)) : null,
    );
    return nodo;
  }

  const dove = (o) => {
    const s = o.spedizione;
    return el(
      'li',
      {},
      pagate.length > 1 ? el('strong', {}, `«${o.titolo}» `) : null,
      segno(tx(`passo.${s ? chiavePasso(s.modo, s.stato) : r.commissione ? 'niente.commissione' : 'niente'}`), s?.stato === 'consegnata' ? 'fatto' : ''),
      s ? el('span', { class: 'posta__meta' }, ` ${momento(s.eventi.at(-1)?.creato_il)}`) : null,
      s?.corriere || s?.codice ? el('p', { class: 'posta__meta' }, [s.corriere && nomeCorriere(s.corriere), s.codice].filter(Boolean).join(' · ')) : null,
    );
  };

  /** Everything about the delivery, to look at or put right: any step, also an earlier one; null when nothing is paid. */
  function correggi() {
    if (pagate.length === 0) return null;
    // What she most likely moves now: the furthest behind, and what is at its same point.
    const quanto = (o) => passiDi(o.modo, r.tipo).indexOf(o.passo);
    const prima = pagate.reduce((a, b) => (quanto(b) < quanto(a) ? b : a));
    const caselle = pagate.map((o) => {
      const casella = el('input', { type: 'checkbox', value: o.id });
      casella.checked = o.modo === prima.modo && o.passo === prima.passo;
      return casella;
    });
    const scelte = () => (pagate.length > 1 ? pagate.filter((_, i) => caselle[i].checked) : pagate);
    let { modo } = prima;
    let stato = prima.passo ?? passiDi(modo, r.tipo)[0];
    const corriere = campiCorriere(prima.spedizione);
    const avvisa = el('input', { type: 'checkbox' });
    const errore = el('p', { class: 'posta__errore', role: 'alert' });
    const radio = (gruppo, valori, scelto, etichetta, cambia) =>
      valori.map((valore) => {
        const input = el('input', { type: 'radio', name: gruppo, value: valore, onchange: () => cambia(valore) });
        input.checked = valore === scelto;
        return el('label', { class: 'posta__scelta' }, input, el('span', {}, etichetta(valore)));
      });
    const passi = el('div');
    const conEmailAnche = el('label', { class: 'posta__scelta' }, avvisa, el('span', {}, tx('email', { nome: r.nome })));
    /** The step that matters to the buyer, when it is news; putting something right is silent, unless she says. Painting has no email (D512). */
    function sceglie() {
      avvisa.checked = conEmail(stato) && stato !== prima.passo;
      conEmailAnche.hidden = stato === 'pittura';
      corriere.nodo.hidden = modo !== 'spedizione' || ancoraDaLei(stato);
    }
    function disegna() {
      sceglie();
      passi.replaceChildren(
        ...radio('spedizione-passo', passiDi(modo, r.tipo), stato, (v) => tx(`passo.${chiavePasso(modo, v)}`), (v) => {
          stato = v;
          sceglie();
        }),
      );
    }
    disegna();
    const form = el(
      'form',
      {
        class: 'posta__blocco',
        novalidate: true,
        onsubmit: (e) => {
          e.preventDefault();
          errore.textContent = '';
          if (scelte().length === 0) return void (errore.textContent = tx('errore.quadri'));
          const dati = { tipo: r.tipo, richiesta: r.id, offerte: idsDi(scelte()), modo, stato, ...corriere.leggi(), avvisa: avvisa.checked };
          if (corriere.controlla(dati)) registra(dati, form, (parole) => (errore.textContent = parole));
        },
      },
      pagate.length > 1 ? el('fieldset', { class: 'posta__scelte' }, el('legend', {}, tx('quali')), pagate.map((o, i) => el('label', { class: 'posta__scelta' }, caselle[i], el('span', {}, o.titolo)))) : null,
      el('fieldset', { class: 'posta__scelte' }, el('legend', {}, tx('modo')), radio('spedizione-modo', MODI, modo, (v) => tx(`modo.${v}`), (v) => {
        modo = v;
        if (!passiDi(modo, r.tipo).includes(stato)) stato = PASSI[modo][1];
        disegna();
      })),
      el('fieldset', { class: 'posta__scelte' }, el('legend', {}, tx('passo')), passi),
      corriere.nodo,
      conEmailAnche,
      errore,
      el('div', { class: 'posta__azioni' }, el('button', { type: 'submit', class: 'posta__pulsante' }, tx('salva'))),
    );
    return el('div', { class: 'posta__blocco', 'data-spedizione': true }, el('ul', { class: 'posta__risposte' }, pagate.map(dove)), form);
  }

  return { indirizzo, avanti, correggi, comeArriva: (modo) => tx(`modo.${modo}`) };
}
