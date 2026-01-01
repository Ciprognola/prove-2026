// The "Dimmi il tuo quadro" settings in the browser (0.7-T5, D270). The page
// (src/pages/area-artista/dimmi.astro) holds the form without values; this
// module fills it after the Worker has confirmed the role, checks it with the
// Worker's own rules (editor-dimmi.mjs) and saves it.
import { ErroreArea, apiArtista, areaAperta } from './area-artista-client.mjs';
import { EURO_MAX, erroriConfiguratore, erroriTecnicheAltre, leggiNumero, uguali } from './editor-dimmi.mjs';
import { formattaImporto } from './prezzo.mjs';
import { riempi } from './percorso.mjs';

const RILEGGI_MS = 30_000;
/** After this many looks (20 minutes) the list stops refreshing by itself. */
const RILETTURE_MAX = 40;
const IN_CAMMINO = ['attesa', 'corso', 'costruzione'];

export function initEditorDimmi() {
  const root = document.querySelector('[data-dimmi]');
  if (!root) return;
  const $ = (s) => root.querySelector(s);
  const testi = JSON.parse(document.getElementById('area-dimmi-testi')?.textContent ?? '{}');
  const t = (chiave, valori = {}) => riempi(testi[`area.dimmi.${chiave}`] ?? '', valori);

  const modulo = $('[data-modulo]');
  const attesa = $('[data-attesa]');
  const nonLetto = $('[data-non-letto]');
  const messaggio = $('[data-messaggio]');
  const ricarica = $('[data-ricarica]');
  const annulla = $('[data-annulla]');
  const elenco = $('[data-altre]');
  const modello = $('[data-altra-modello]');
  const riassunto = (nome) => $(`[data-riassunto="${nome}"]`);
  const campo = (nome) => modulo.querySelector(`[data-campo="${nome}"]`);
  const erroreDi = (nome) => modulo.querySelector(`[data-errore="${nome}"]`);

  /** The settings as last read or saved: { versioni, configuratore, tecnicheAltre }. */
  let salvate = null;
  let modifiche = [];
  let nuove = 0;

  // --- The form ↔ the values --------------------------------------------------

  const mostraNumero = (nome, n) => {
    campo(nome).value = nome.endsWith('Cm') ? String(n) : formattaImporto(n);
  };

  /** The method's row; `voce.id` missing for a new one. */
  function rigaAltra(voce) {
    const riga = modello.content.firstElementChild.cloneNode(true);
    const id = `altra-${voce.id ?? `nuova-${++nuove}`}`;
    riga.dataset.id = voce.id ?? '';
    for (const el of riga.querySelectorAll('[data-id]')) el.id = `${id}-${el.dataset.id}`;
    for (const el of riga.querySelectorAll('[data-per]')) el.htmlFor = `${id}-${el.dataset.per}`;
    const parte = (nome) => riga.querySelector(`[data-parte="${nome}"]`);
    parte('nome').setAttribute('aria-describedby', `${id}-errore ${id}-aiuto`);
    parte('offerta').checked = voce.offerta;
    parte('nome').value = voce.nome;
    parte('aspetto').value = voce.aspetto;
    parte('tono').value = voce.tono ?? '';
    const titolo = () => {
      const nome = parte('nome').value.trim() || t('altre.nuova');
      riga.querySelector('[data-nome-mostrato]').textContent = nome;
      riga.querySelector('summary').setAttribute('aria-label', t('altre.cambia_nome', { nome }));
    };
    titolo();
    parte('nome').addEventListener('input', titolo);
    const togli = riga.querySelector('[data-togli]');
    // One already on the site is switched off, never removed: older requests use its name.
    togli.hidden = Boolean(voce.id);
    riga.querySelector('[data-aiuto-nome]').hidden = !voce.id;
    togli.addEventListener('click', () => {
      riga.remove();
      aggiorna();
      $('[data-aggiungi]').focus();
    });
    return riga;
  }

  function riempiModulo() {
    const c = salvate.configuratore;
    c.tele.forEach((tela) => {
      const nome = `tele.${tela.forma}.${tela.misura}`;
      campo(`${nome}.offerta`).checked = tela.offerta;
      mostraNumero(`${nome}.larghezzaCm`, tela.larghezzaCm);
      if (tela.forma !== 'tondo') mostraNumero(`${nome}.altezzaCm`, tela.altezzaCm);
      mostraNumero(`${nome}.base`, tela.base);
    });
    for (const tecnica of c.tecniche) {
      campo(`tecniche.${tecnica.id}.offerta`).checked = tecnica.offerta;
      if (tecnica.supplemento !== null) mostraNumero(`tecniche.${tecnica.id}.supplemento`, tecnica.supplemento);
    }
    mostraNumero('altra', c.supplementoAltraTecnica);
    mostraNumero('minimo', c.minimo);
    campo('provvisorio').checked = c.provvisorio;
    elenco.replaceChildren(...salvate.tecnicheAltre.map(rigaAltra));
    pulisciErrori();
    aggiorna();
  }

  /** What the form says now. Something switched off keeps its saved values, so a half-typed one never blocks the rest. */
  function valori() {
    const numero = (nome) => leggiNumero(campo(nome).value);
    const c = salvate.configuratore;
    const righe = [...elenco.children];
    return {
      configuratore: {
        provvisorio: campo('provvisorio').checked,
        minimo: numero('minimo'),
        supplementoAltraTecnica: numero('altra'),
        tele: c.tele.map((tela) => {
          const nome = `tele.${tela.forma}.${tela.misura}`;
          if (!campo(`${nome}.offerta`).checked) return { ...tela, offerta: false };
          const larghezzaCm = numero(`${nome}.larghezzaCm`);
          return { forma: tela.forma, misura: tela.misura, larghezzaCm, altezzaCm: tela.forma === 'tondo' ? larghezzaCm : numero(`${nome}.altezzaCm`), base: numero(`${nome}.base`), offerta: true };
        }),
        tecniche: c.tecniche.map((x) => {
          const offerta = campo(`tecniche.${x.id}.offerta`).checked;
          return { id: x.id, supplemento: offerta && x.id !== 'decidi' ? numero(`tecniche.${x.id}.supplemento`) : x.supplemento, offerta };
        }),
      },
      tecnicheAltre: righe.map((riga) => {
        const parte = (nome) => riga.querySelector(`[data-parte="${nome}"]`);
        const offerta = parte('offerta').checked;
        const prima = salvate.tecnicheAltre.find((x) => x.id === riga.dataset.id);
        if (prima && !offerta) return { ...prima, offerta: false };
        return { ...(prima ? { id: prima.id } : {}), nome: parte('nome').value.replace(/\s+/g, ' ').trim(), aspetto: parte('aspetto').value, tono: parte('tono').value || null, offerta };
      }),
    };
  }

  const cambiato = (v) => !uguali(v.configuratore, salvate.configuratore) || !uguali(v.tecnicheAltre, salvate.tecnicheAltre);

  /** What follows from the fields: rows switched off, the counts, the note under a price below the minimum, the save bar. */
  function aggiorna() {
    for (const riga of modulo.querySelectorAll('[data-riga]')) {
      const offerta = riga.querySelector('[data-offerta]').checked;
      riga.classList.toggle('riga--spenta', !offerta);
      for (const input of riga.querySelectorAll('[data-numero]')) input.disabled = !offerta;
    }
    const minimo = leggiNumero(campo('minimo').value);
    for (const nota of modulo.querySelectorAll('[data-sotto-minimo]')) {
      const base = campo(`${nota.dataset.sottoMinimo}.base`);
      const n = leggiNumero(base.value);
      nota.hidden = base.disabled || n === null || minimo === null || minimo > EURO_MAX || n >= minimo;
      nota.textContent = nota.hidden ? '' : t('sotto_minimo', { minimo: formattaImporto(minimo) });
    }
    // What each closed section holds.
    for (const [nome, caselle] of [
      ['tele', [...modulo.querySelectorAll('[data-campo^="tele."][data-offerta]')]],
      ['tecniche', [...modulo.querySelectorAll('[data-campo^="tecniche."][data-offerta]')]],
      ['altre', [...elenco.querySelectorAll('[data-parte="offerta"]')]],
    ]) {
      riassunto(nome).textContent = t('conta', { n: caselle.filter((x) => x.checked).length, tot: caselle.length });
    }
    riassunto('generali').textContent = minimo === null ? '' : t('generali.riassunto', { minimo: formattaImporto(minimo) });
    const daSalvare = cambiato(valori());
    root.dataset.daSalvare = String(daSalvare);
    annulla.hidden = !daSalvare;
  }

  // --- Errors -----------------------------------------------------------------

  /** An error's field in the form: the rules count the canvases and techniques, the form names them. */
  function nomeCampo(nome) {
    const [gruppo, i, parte] = nome.split('.');
    const c = salvate.configuratore;
    if (gruppo === 'tele' && parte) return `tele.${c.tele[i].forma}.${c.tele[i].misura}.${parte}`;
    if (gruppo === 'tecniche' && parte) return `tecniche.${c.tecniche[i].id}.${parte}`;
    return nome;
  }

  function pulisciErrori() {
    for (const el of modulo.querySelectorAll('[data-errore], [data-errore-nome]')) el.textContent = '';
    for (const el of modulo.querySelectorAll('[aria-invalid]')) el.removeAttribute('aria-invalid');
  }

  /** Writes each error next to its field and moves to the first one. */
  function mostraErrori(errori) {
    pulisciErrori();
    const segnati = [];
    for (const { campo: nome, errore, valori: v = {} } of errori) {
      const testo = t(`errore.${errore}`, Object.fromEntries(Object.entries(v).map(([k, n]) => [k, formattaImporto(n)])));
      const [gruppo, i, parte] = nome.split('.');
      let input = null;
      let posto = null;
      if (gruppo === 'altre' && parte) {
        const riga = elenco.children[i];
        riga.querySelector('details').open = true;
        input = riga.querySelector('[data-parte="nome"]');
        posto = riga.querySelector('[data-errore-nome]');
      } else if (nome) {
        input = campo(nomeCampo(nome));
        posto = erroreDi(nomeCampo(nome));
      }
      if (!posto || posto.textContent) continue;
      posto.textContent = testo;
      input?.setAttribute('aria-invalid', 'true');
      segnati.push(input ?? posto);
    }
    if (segnati.length === 0) return dici(t('errore.dati'), { errore: true });
    dici(segnati.length === 1 ? t('controlla_uno') : t('controlla', { n: segnati.length }), { errore: true });
    segnati.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    for (const x of segnati) {
      for (let d = x.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
    }
    segnati[0].focus();
    segnati[0].scrollIntoView({ block: 'center' });
  }

  function dici(testo, { errore = false, conRicarica = false } = {}) {
    messaggio.textContent = testo;
    messaggio.classList.toggle('barra__messaggio--errore', errore);
    ricarica.hidden = !conRicarica;
  }

  // --- The latest changes -----------------------------------------------------

  function disegnaModifiche() {
    const lista = $('[data-modifiche]');
    $('[data-ultime]').hidden = modifiche.length === 0;
    lista.replaceChildren(
      ...modifiche.map((m) => {
        const li = document.createElement('li');
        const quando = document.createElement('time');
        quando.dateTime = m.creato_il;
        quando.textContent = new Date(m.creato_il).toLocaleString('it-IT', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
        const stato = document.createElement('strong');
        stato.textContent = testi[`area.pubblica.stato.${m.mostra}`] ?? '';
        li.append(quando, ` · ${t(`riga.${m.chiave.replace('-', '_')}`)} · `, stato, m.esito ? `: ${m.esito}` : '');
        return li;
      }),
    );
  }

  let riletture = 0;
  let orologio = 0;
  /** While something is on its way, looks again now and then. */
  function programmaRilettura() {
    clearTimeout(orologio);
    if (riletture >= RILETTURE_MAX || !modifiche.some((m) => IN_CAMMINO.includes(m.mostra))) return;
    orologio = setTimeout(async () => {
      riletture += 1;
      if (!document.hidden && !modulo.inert) {
        try {
          const dati = await apiArtista('dimmi');
          if (!modulo.inert) {
            modifiche = dati.modifiche;
            disegnaModifiche();
            // Changed elsewhere, or refused: shown at once, unless she is in the middle of something (saving then says so).
            if (!uguali(dati.versioni, salvate.versioni) && !cambiato(valori())) prendi(dati);
          }
        } catch {
          /* the next look tries again */
        }
      }
      programmaRilettura();
    }, RILEGGI_MS);
  }

  function prendi({ versioni, configuratore, tecnicheAltre }) {
    salvate = { versioni, configuratore, tecnicheAltre };
    riempiModulo();
  }

  // --- Reading and saving -----------------------------------------------------

  async function leggi() {
    attesa.hidden = false;
    nonLetto.hidden = true;
    modulo.hidden = true;
    try {
      const dati = await apiArtista('dimmi');
      modifiche = dati.modifiche;
      prendi(dati);
      disegnaModifiche();
      dici('');
      modulo.hidden = false;
      programmaRilettura();
    } catch {
      nonLetto.hidden = false;
    } finally {
      attesa.hidden = true;
    }
  }

  async function invia() {
    if (modulo.inert) return;
    const v = valori();
    if (!cambiato(v)) {
      pulisciErrori();
      return dici(t('niente'));
    }
    const errori = [...erroriConfiguratore(v.configuratore), ...erroriTecnicheAltre(v.tecnicheAltre)];
    if (errori.length > 0) return mostraErrori(errori);
    pulisciErrori();
    dici(t('salvo'));
    modulo.inert = true;
    try {
      const dati = await apiArtista('dimmi', { method: 'PUT', body: { versioni: salvate.versioni, ...v } });
      prendi(dati);
      modifiche = [...dati.modifiche, ...modifiche].slice(0, 5);
      disegnaModifiche();
      dici(testi[dati.avviata ? 'area.pubblica.salvata' : 'area.pubblica.salvata_stanotte']);
      riletture = 0;
      programmaRilettura();
    } catch (errore) {
      if (!(errore instanceof ErroreArea)) throw errore;
      if (errore.errore === 'cambiate') dici(t('cambiate'), { errore: true, conRicarica: true });
      // The same rules ran above, so this is a page older than the site: reloading helps.
      else if (errore.errore === 'valori') dici(t('errore.dati'), { errore: true });
      else dici(t('non_salvato'), { errore: true });
    } finally {
      modulo.inert = false;
      messaggio.focus();
    }
  }

  modulo.addEventListener('submit', (event) => {
    event.preventDefault();
    invia();
  });
  modulo.addEventListener('input', () => {
    aggiorna();
    dici(root.dataset.daSalvare === 'true' ? t('da_salvare') : '');
  });
  annulla.addEventListener('click', () => {
    riempiModulo();
    dici(t('annullate'));
    messaggio.focus();
  });
  ricarica.addEventListener('click', leggi);
  $('[data-riprova]').addEventListener('click', leggi);
  $('[data-aggiungi]').addEventListener('click', () => {
    const riga = rigaAltra({ nome: '', aspetto: 'acrilico', tono: null, offerta: true });
    elenco.append(riga);
    riga.querySelector('details').open = true;
    aggiorna();
    dici(t('da_salvare'));
    riga.querySelector('[data-parte="nome"]').focus();
  });
  for (const [selettore, valore] of [['[data-tutte]', true], ['[data-nessuna]', false]]) {
    $(selettore).addEventListener('click', () => {
      for (const casella of elenco.querySelectorAll('[data-parte="offerta"]')) casella.checked = valore;
      aggiorna();
      dici(root.dataset.daSalvare === 'true' ? t('da_salvare') : '');
    });
  }
  window.addEventListener('beforeunload', (event) => {
    if (root.dataset.daSalvare === 'true') event.preventDefault();
  });

  areaAperta.then(leggi);
}
