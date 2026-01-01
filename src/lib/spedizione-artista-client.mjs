// The delivery in Marina's inbox (0.8-T2, D307, D343): the address the buyer wrote,
// where each paid painting is, and the form that moves it, for one or several
// together, with the email she can edit before it leaves. Used by posta-client.mjs,
// which gives its helpers.
import { componi } from './account.mjs';
import { ErroreArea, apiArtista } from './area-artista-client.mjs';
import { righeIndirizzo } from './indirizzo.mjs';
import { CORPO_MAX, OGGETTO_MAX, emailSbagliata, momento } from './posta.mjs';
import { chiavePasso, componiSpedizione, conEmail } from './spedizione-email.mjs';
import { CORRIERI, CORRIERE_MAX, MODI, PASSI, controllaSpedizione, nomeCorriere } from './spedizioni.mjs';

const ALTRO = 'altro';

/** The next step to propose; the last one stays. */
export function prossimoPasso(spedizione, modo) {
  const passi = PASSI[modo];
  return passi[Math.min(passi.indexOf(spedizione?.stato) + 1, passi.length - 1)];
}

/**
 * The block for one open request, or null when nothing is accepted, paid or written.
 * @param {object} r the answer of /posta/apri
 * @param {{ el: Function, campo: Function, segno: Function, testi: Record<string, string>, fatto: (parole: string, errore: boolean) => Promise<void>, ricarica: (parole: string) => Promise<void> }} aiuti
 */
export function bloccoSpedizione(r, { el, campo, segno, testi, fatto, ricarica }) {
  const tx = (chiave, valori) => componi(testi[`area.spedizione.${chiave}`] ?? '', valori);
  const cose = r.commissione ? [{ ...r.commissione, id: null, titolo: tx('commissione') }] : (r.offerte ?? []);
  const pagate = cose.filter((o) => o.stato === 'pagata');
  const attese = cose.filter((o) => ['accettata', 'controproposta'].includes(o.stato));
  if (pagate.length === 0 && attese.length === 0 && !r.indirizzo) return null;
  const modoOra = (o) => o.spedizione?.modo ?? o.modo ?? 'spedizione';
  const passo = (o) => tx(`passo.${o.spedizione ? chiavePasso(o.spedizione.modo, o.spedizione.stato) : 'niente'}`);

  function indirizzo() {
    if (!r.indirizzo) {
      const serve = [...pagate, ...attese].some((o) => modoOra(o) === 'spedizione' && !['spedita', 'consegnata'].includes(o.spedizione?.stato));
      if (!serve) return null;
      return el('p', {}, pagate.length > 0 ? [segno(tx('indirizzo.manca'), 'domanda'), ' '] : null, tx(r.conAccount ? 'indirizzo.manca_testo' : 'indirizzo.senza_account'));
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
      el('h4', {}, tx('indirizzo')),
      el('p', { class: 'posta__scritto' }, righe),
      r.indirizzo.telefono ? el('p', {}, tx('indirizzo.telefono', { telefono: r.indirizzo.telefono })) : null,
      r.indirizzo.note ? el('p', { class: 'posta__scritto' }, tx('indirizzo.note', { note: r.indirizzo.note })) : null,
      el('div', { class: 'posta__azioni' }, el('button', { type: 'button', class: 'posta__link', onclick: copia }, tx('indirizzo.copia')), esito),
    );
  }

  const dove = (o) => {
    const s = o.spedizione;
    return el(
      'li',
      {},
      pagate.length > 1 ? el('strong', {}, `«${o.titolo}» `) : null,
      segno(passo(o), s?.stato === 'consegnata' ? 'fatto' : ''),
      s ? el('span', { class: 'posta__meta' }, ` ${momento(s.eventi.at(-1)?.creato_il)}`) : null,
      s?.corriere || s?.codice ? el('p', { class: 'posta__meta' }, [s.corriere && nomeCorriere(s.corriere), s.codice].filter(Boolean).join(' · ')) : null,
    );
  };

  return el(
    'div',
    { class: 'posta__blocco', 'data-spedizione': true },
    el('h3', {}, tx('titolo')),
    indirizzo(),
    pagate.length > 0 ? [el('ul', { class: 'posta__risposte' }, pagate.map(dove)), modulo()] : null,
  );

  // ---- The form ----

  function modulo() {
    // What she most likely moves now: the furthest behind, and what is at its same point.
    const quanto = (o) => PASSI[modoOra(o)].indexOf(o.spedizione?.stato);
    const prima = pagate.reduce((a, b) => (quanto(b) < quanto(a) ? b : a));
    const insieme = JSON.stringify([modoOra(prima), prima.spedizione?.stato ?? null]);
    const caselle = pagate.map((o) => {
      const casella = el('input', { type: 'checkbox', value: o.id });
      casella.checked = JSON.stringify([modoOra(o), o.spedizione?.stato ?? null]) === insieme;
      return casella;
    });
    const scelte = () => (pagate.length > 1 ? pagate.filter((_, i) => caselle[i].checked) : pagate);
    let modo = modoOra(prima);
    let stato = prossimoPasso(prima.spedizione, modo);
    let ultima = { impronta: null, id: null };

    const s = prima.spedizione;
    const noto = CORRIERI.some((c) => c.id === s?.corriere);
    const idCorriere = 'spedizione-corriere';
    const corriere = el('select', { id: idCorriere, onchange: () => disegna() }, el('option', { value: '' }, tx('corriere.niente')), CORRIERI.map((c) => el('option', { value: c.id }, c.nome)), el('option', { value: ALTRO }, tx('corriere.altro')));
    corriere.value = noto ? s.corriere : s?.corriere ? ALTRO : '';
    const largo = { inputmode: 'text', class: 'posta__oggetto' };
    const nome = campo(tx('corriere.nome'), { valore: noto ? '' : (s?.corriere ?? ''), max: CORRIERE_MAX, ...largo });
    const codice = campo(tx('codice'), { valore: s?.codice ?? '', max: 60, ...largo, autocapitalize: 'characters', aiuto: tx('codice.aiuto') });
    const link = campo(tx('link'), { valore: s?.link ?? '', max: 500, ...largo, inputmode: 'url', aiuto: tx('link.aiuto') });
    const viaggio = el('div', { class: 'posta__blocco' }, el('div', { class: 'posta__campo' }, el('label', { for: idCorriere }, tx('corriere')), corriere), nome.nodo, codice.nodo, link.nodo);
    const conPosta = el('input', { type: 'checkbox' });
    const errore = el('p', { class: 'posta__errore', role: 'alert' });
    const avanti = el('button', { type: 'submit', class: 'posta__pulsante' });

    const radio = (gruppo, valori, scelto, etichetta, cambia) =>
      valori.map((valore) => {
        const input = el('input', { type: 'radio', name: gruppo, value: valore, onchange: () => cambia(valore) });
        input.checked = valore === scelto;
        return el('label', { class: 'posta__scelta' }, input, el('span', {}, etichetta(valore)));
      });
    const passi = el('div');
    const proponiEmail = () => (conPosta.checked = conEmail(stato));

    function disegnaPassi() {
      passi.replaceChildren(
        ...radio('spedizione-passo', PASSI[modo], stato, (v) => tx(`passo.${chiavePasso(modo, v)}`), (v) => {
          stato = v;
          proponiEmail();
          disegna();
        }),
      );
    }
    function disegna() {
      viaggio.hidden = modo !== 'spedizione' || stato === 'preparazione';
      nome.nodo.hidden = corriere.value !== ALTRO;
      codice.nodo.hidden = corriere.value === '';
      link.nodo.hidden = corriere.value !== ALTRO;
      avanti.textContent = tx(conPosta.checked ? 'controlla' : 'salva');
    }
    conPosta.addEventListener('change', disegna);

    function leggi() {
      const pieno = (c) => (c.nodo.hidden || viaggio.hidden ? null : c.input.value.trim() || null);
      return {
        tipo: r.tipo,
        richiesta: r.id,
        offerte: r.commissione ? null : scelte().map((o) => o.id),
        modo,
        stato,
        corriere: viaggio.hidden || !corriere.value ? null : corriere.value === ALTRO ? pieno(nome) : corriere.value,
        codice: pieno(codice),
        link: pieno(link),
      };
    }

    const form = el(
      'form',
      {
        class: 'posta__blocco',
        novalidate: true,
        onsubmit: (e) => {
          e.preventDefault();
          errore.textContent = '';
          for (const c of [nome, codice, link]) c.sbaglio('');
          const dati = leggi();
          if (scelte().length === 0) return void (errore.textContent = tx('errore.quadri'));
          const senzaNome = !viaggio.hidden && corriere.value === ALTRO && !dati.corriere;
          const sbagliato = senzaNome ? 'corriere' : controllaSpedizione(dati);
          if (sbagliato) {
            const dove = { corriere: nome, codice, link }[sbagliato];
            dove.sbaglio(tx(`errore.${sbagliato}`));
            return dove.input.focus();
          }
          if (conPosta.checked) mostraEmail(dati);
          else registra({ ...dati, email: null }, { pulsante: avanti, errore });
        },
      },
      pagate.length > 1 ? el('fieldset', { class: 'posta__scelte' }, el('legend', {}, tx('quali')), pagate.map((o, i) => el('label', { class: 'posta__scelta' }, caselle[i], el('span', {}, o.titolo)))) : null,
      el('fieldset', { class: 'posta__scelte' }, el('legend', {}, tx('modo')), radio('spedizione-modo', MODI, modo, (v) => tx(`modo.${v}`), (v) => {
        modo = v;
        if (!PASSI[modo].includes(stato)) stato = PASSI[modo][1];
        proponiEmail();
        disegnaPassi();
        disegna();
      })),
      el('fieldset', { class: 'posta__scelte' }, el('legend', {}, tx('passo')), passi),
      viaggio,
      el('label', { class: 'posta__scelta' }, conPosta, el('span', {}, tx('email'))),
      errore,
      el('div', { class: 'posta__azioni' }, avanti),
    );
    const anteprima = el('div', { class: 'posta__blocco', hidden: true });
    proponiEmail();
    disegnaPassi();
    disegna();

    function mostraEmail(dati) {
      const pronta = componiSpedizione(dati, { nome: r.nome, titoli: r.commissione ? [] : scelte().map((o) => o.titolo), link: r.conAccount ? `${location.origin}/accedi/#richiesta=${r.id}` : null }, testi);
      const titolo = el('h4', { tabindex: '-1' }, tx('email.titolo'));
      const oggetto = campo(tx('email.oggetto'), { valore: pronta.oggetto, max: OGGETTO_MAX, ...largo });
      const corpo = campo(tx('email.testo'), { valore: pronta.corpo, max: CORPO_MAX, righe: 12, class: 'posta__email' });
      const sbaglio = el('p', { class: 'posta__errore', role: 'alert' });
      const invia = el('button', { type: 'button', class: 'posta__pulsante', onclick: () => {
        const email = { oggetto: oggetto.input.value.trim(), corpo: corpo.input.value.trim() };
        const no = emailSbagliata(email);
        if (no) return void (sbaglio.textContent = tx(no === 'lungo' ? 'errore.lungo' : 'errore.email'));
        registra({ ...dati, email }, { pulsante: invia, errore: sbaglio, blocca: [torna, oggetto.input, corpo.input] });
      } }, tx('email.invia'));
      const torna = el('button', { type: 'button', class: 'posta__pulsante posta__pulsante--secondario', onclick: () => {
        anteprima.hidden = true;
        form.hidden = false;
        avanti.focus();
      } }, tx('email.torna'));
      anteprima.replaceChildren(titolo, el('p', {}, tx('email.intro')), el('p', { class: 'posta__meta' }, tx('email.a', { email: r.email })), oggetto.nodo, corpo.nodo, sbaglio, el('div', { class: 'posta__azioni' }, invia, torna));
      form.hidden = true;
      anteprima.hidden = false;
      titolo.focus();
    }

    async function registra(dati, { pulsante, errore: dove, blocca = [] }) {
      // The same update keeps its id: pressed again after a lost connection, it counts once.
      const impronta = JSON.stringify(dati);
      if (ultima.impronta !== impronta) ultima = { impronta, id: crypto.randomUUID() };
      const nodi = [pulsante, ...blocca];
      const parole = pulsante.textContent;
      nodi.forEach((n) => (n.disabled = true));
      pulsante.textContent = tx('attendi');
      dove.textContent = '';
      try {
        const { email } = await apiArtista('posta/spedizione', { method: 'POST', body: { id: ultima.id, ...dati } });
        await fatto(tx(email === null ? 'fatto' : email ? 'fatto.email' : 'fatto.email_no'), email === false);
      } catch (sbaglio) {
        if (sbaglio instanceof ErroreArea && ['stato', 'non_trovata'].includes(sbaglio.errore)) return ricarica(tx('errore.cambiata'));
        nodi.forEach((n) => (n.disabled = false));
        pulsante.textContent = parole;
        const incerto = !(sbaglio instanceof ErroreArea) || sbaglio.stato === 0 || sbaglio.stato >= 500;
        dove.textContent = tx(incerto ? 'errore.invio' : 'errore.risposta');
        pulsante.focus();
      }
    }

    return [form, anteprima];
  }
}
