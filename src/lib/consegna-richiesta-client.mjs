// In the buyer's open request (0.8-T2, D307, D343): the steps of the shipment, how Marina
// delivers it (0.9.1-T10, D401) and the address that came with the offer (D400), which is
// read only here, one request at a time, and kept nowhere in the browser. Used by
// richieste-client.mjs, which gives its helpers.
import { righeIndirizzo } from './indirizzo.mjs';
import { momento } from './posta.mjs';
import { chiavePasso } from './spedizione-email.mjs';
import { nomeCorriere, paginaCorriere, passiSpedizione } from './spedizioni.mjs';

/** @param {{ el: Function, testa: Function, testo: (chiave: string, valori?: object) => string, occupato: Function, chiama: Function }} aiuti */
export function creaConsegna({ el, testa, testo, occupato, chiama }) {
  const p = (parole, classe = '') => el('p', { class: classe }, parole);

  /** Who carries it, its code and the link to follow it. */
  function viaggio(spedizione) {
    const pagina = spedizione.modo === 'spedizione' ? paginaCorriere(spedizione) : null;
    return [
      spedizione.corriere ? p(testo('spedizione.corriere', { corriere: nomeCorriere(spedizione.corriere) })) : null,
      spedizione.codice ? p([testo('spedizione.codice'), ' ', el('strong', {}, spedizione.codice)]) : null,
      pagina ? el('a', { class: 'richiesta__segui', href: pagina, target: '_blank', rel: 'noopener noreferrer' }, testo('spedizione.segui'), el('span', { class: 'richiesta__nascosto' }, ` ${testo('spedizione.segui_nota')}`)) : null,
    ].filter(Boolean);
  }

  /** What travels together; its paintings are named only when there is more than one lot. `pagate`: the paid paintings, or the commission. */
  function lotti(pagate) {
    const gruppi = [...raggruppa(pagate).values()];
    return gruppi.filter(([prima]) => prima.spedizione).map((cose) => ({ spedizione: cose[0].spedizione, titoli: gruppi.length > 1 ? cose.map((o) => `«${o.titolo}»`).join(', ') : '' }));
  }

  /** While it is on its way, how to follow it: the steps at the top say the rest (0.9.2-T4). */
  const blocchiSpedizione = (pagate) =>
    lotti(pagate)
      .filter(({ spedizione }) => spedizione.stato === 'spedita')
      .map(({ spedizione, titoli }) => ({ titoli, righe: viaggio(spedizione) }))
      .filter(({ righe }) => righe.length > 0)
      .map(({ titoli, righe }) => el('div', { class: 'richiesta__blocco' }, titoli ? testa(titoli) : null, righe));

  /** The steps of the shipment, with their days. */
  const passi = (pagate, tipo) =>
    lotti(pagate).map(({ spedizione, titoli }) => [
      titoli ? testa(titoli) : null,
      el(
        'ol',
        { class: 'richiesta__passi' },
        passiSpedizione(spedizione, spedizione.eventi, tipo).map((passo) =>
          el(
            'li',
            { class: passo.fatto ? 'richiesta__passo richiesta__passo--fatto' : 'richiesta__passo', 'aria-current': passo.attuale ? 'step' : null },
            el('span', {}, testo(`spedizione.passo.${chiavePasso(spedizione.modo, passo.stato)}`), passo.fatto ? null : el('span', { class: 'richiesta__nascosto' }, ` ${testo('spedizione.non_ancora')}`)),
            passo.il ? el('span', { class: 'account__voce-meta' }, momento(passo.il)) : null,
          ),
        ),
      ),
      spedizione.stato === 'consegnata' ? viaggio(spedizione) : null,
    ]);

  function raggruppa(cose) {
    const gruppi = new Map();
    for (const o of cose) {
      const chiave = JSON.stringify(o.spedizione);
      gruppi.set(chiave, [...(gruppi.get(chiave) ?? []), o]);
    }
    return gruppi;
  }

  const nota = (parole) => p(parole, 'account__voce-meta');

  /** The address of a request, read when it is on screen. `fatto(indirizzo)`: once it is there. */
  function recapito(r, fatto = () => {}) {
    const corpo = el('div', { class: 'richiesta__indirizzo' });
    const errore = el('p', { class: 'richiesta__errore', role: 'alert' });
    async function carica() {
      corpo.replaceChildren(nota(testo('indirizzo.carico')));
      errore.textContent = '';
      try {
        const { indirizzo } = await chiama(`indirizzo?${new URLSearchParams({ tipo: r.tipo, id: r.id })}`);
        corpo.replaceChildren();
        if (!indirizzo) return;
        const righe = [...righeIndirizzo(indirizzo), indirizzo.telefono && testo('indirizzo.tel', { telefono: indirizzo.telefono }), indirizzo.note].filter(Boolean);
        corpo.append(el('address', { class: 'richiesta__recapito' }, righe.join('\n')));
        fatto();
      } catch {
        corpo.replaceChildren(el('button', { type: 'button', class: 'richiesta__apri', onclick: carica }, testo('indirizzo.riprova')));
        errore.textContent = testo('indirizzo.non_letto');
      }
    }
    carica();
    return { corpo, errore };
  }

  /** How Marina delivers it (D401), and where. The address came with the offer (D400), so it is only read here. */
  function comeArriva(r, cose) {
    return [...new Set(cose.map((o) => o.consegna.modo))].map((modo) => {
      const conIndirizzo = modo !== 'ritiro' && r.indirizzo?.scritto;
      const dove = conIndirizzo ? recapito(r) : null;
      return [p(testo(`consegna.${modo}${modo === 'ritiro' ? '' : conIndirizzo ? '.a' : ''}`)), dove && [dove.corpo, dove.errore, nota(testo('indirizzo.sbagliato'))]];
    });
  }

  /**
   * Everything about the delivery, for the folded "Consegna" (0.9.2-T4): its steps, how it
   * arrives, or the address, which can be taken away once nothing waits for it. Null when there
   * is nothing to say; otherwise a function, because the address is read only when it is opened.
   */
  function consegna(r, pagate) {
    const { serve, scritto } = r.indirizzo ?? {};
    const cose = (r.quadri.length > 0 ? r.quadri : [r]).filter((o) => o.consegna && ['accettata', 'controproposta', 'pagata'].includes(o.stato) && !['spedita', 'consegnata'].includes(o.spedizione?.stato));
    const arriva = r.indirizzo && cose.length > 0 && (serve || cose.some((o) => o.daPagare));
    if (!arriva && !scritto && lotti(pagate).length === 0) return null;
    return () => [passi(pagate, r.tipo), arriva ? comeArriva(r, cose) : scritto ? bloccoIndirizzo(r, serve) : null];
  }

  function bloccoIndirizzo(r, serve) {
    const esito = el('p', { role: 'status', class: 'account__voce-meta' });
    const titolo = testa(testo('indirizzo.titolo'));
    titolo.setAttribute('tabindex', '-1');
    const azioni = el('div');
    const { corpo, errore } = recapito(r, () => {
      if (!serve) azioni.replaceChildren(el('button', { type: 'button', class: 'richiesta__apri', onclick: (e) => occupato(e.currentTarget, togli) }, testo('indirizzo.togli')));
    });
    /** Taking it away is a right, not an answer: at once, and it emails nobody. */
    async function togli() {
      errore.textContent = '';
      try {
        await chiama('indirizzo', { method: 'POST', body: { tipo: r.tipo, id: r.id, dati: null } });
      } catch (sbaglio) {
        errore.textContent = testo(sbaglio.status === 409 ? 'indirizzo.serve' : sbaglio.status ? 'indirizzo.errore' : 'indirizzo.errore_rete');
        return;
      }
      r.indirizzo.scritto = false;
      corpo.replaceChildren();
      azioni.replaceChildren();
      esito.textContent = testo('indirizzo.tolto');
      titolo.focus();
    }
    return [titolo, corpo, azioni, errore, serve ? nota(testo('indirizzo.sbagliato')) : null, esito];
  }

  return { blocchiSpedizione, consegna };
}
