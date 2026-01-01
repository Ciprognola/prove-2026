// The gestore's money in the browser (0.9.5-T1): a month, its costs and sales, and
// writing, correcting or deleting a cost. Rules in gestione.mjs.
import { apiArtista } from './area-artista-client.mjs';
import { conti, euroDaTesto } from './gestione.mjs';
import { el, euro, nomeGiorno, nomeMese, pagina, riga, strumenti } from './area-comune.mjs';
import { oggiInItalia } from './visite.mjs';

/** Campaigns offered as an answer; the others are reached from their own page. */
const SCELTE = 4;
/** Not a campaign: a code never starts with a hyphen. */
const ALTRO = '-altro';

export function initConti() {
  const root = document.querySelector('[data-conti]');
  if (!root) return;
  const { tx, testi, q } = strumenti(root);
  const modulo = q('modulo');
  const oggi = () => oggiInItalia(new Date());
  const ieri = () => oggiInItalia(new Date(Date.now() - 86_400_000));
  const spostaMese = (m, di) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + di, 1)).toISOString().slice(0, 7);
  let gestione = { campagne: [], spese: [], vendite: [] };
  let mese = oggi().slice(0, 7);
  let id = null; // the cost being written: sent twice, it is stored once
  let fissa = null; // the campaign it is for, when he came from there
  let nuova = null;

  const perScelto = () => q('scelte').querySelector('input:checked')?.value ?? null;
  const nomeDi = (codice) => gestione.campagne.find((c) => c.codice === codice)?.nome ?? codice;

  function disegnaMese() {
    q('mese').textContent = nomeMese(mese, mese.slice(0, 4) !== oggi().slice(0, 4));
    q('dopo').disabled = mese >= oggi().slice(0, 7);
    const c = conti(gestione, { da: `${mese}-01`, a: `${mese}-31` });
    for (const nome of ['ricavi', 'spese', 'restano']) q(`c-${nome}`).textContent = euro(c[nome]);
    const del = (r) => r.giorno.startsWith(mese);
    const perGiorno = (a, b) => b.giorno.localeCompare(a.giorno);
    const metti = (dove, righe) => {
      q(dove).replaceChildren(...righe);
      q(`${dove}-carta`).hidden = righe.length === 0;
      q(`${dove}-zero`).hidden = righe.length > 0;
    };
    metti('spese', gestione.spese.filter(del).sort(perGiorno).map((s) => riga({ nome: s.codice ? nomeDi(s.codice) : s.voce, sotto: nomeGiorno(s.giorno), valore: euro(s.importo_eur), href: `#modifica/${s.id}`, nuova: s.id === nuova })));
    metti('vendite', gestione.vendite.filter(del).sort(perGiorno).map((v) => riga({ nome: v.titolo ?? tx('conti.su_richiesta'), sotto: [nomeGiorno(v.giorno), v.codice ? nomeDi(v.codice) : tx('conti.senza')].join(' · '), valore: euro(v.importo_eur) })));
  }

  function aggiorna() {
    const { quando, giorno } = modulo.elements;
    q('voce').hidden = fissa !== null || perScelto() !== ALTRO;
    giorno.hidden = quando.value !== 'altro';
  }

  function apriSpesa(codice, vecchia = null) {
    modulo.reset();
    id = vecchia?.id ?? crypto.randomUUID();
    fissa = codice || null;
    q('titolo').textContent = fissa ? nomeDi(fissa) : tx(vecchia ? 'spesa.correggi' : 'spesa');
    q('per').hidden = fissa !== null;
    const scelta = (valore, nome) => {
      const radio = el('input');
      Object.assign(radio, { type: 'radio', name: 'per', value: valore });
      return el('label', '', radio, el('span', '', nome));
    };
    q('scelte').replaceChildren(...gestione.campagne.slice(0, SCELTE).map((c) => scelta(c.codice, c.nome)), scelta(ALTRO, tx('spesa.altro')));
    const { quando, giorno, importo, voce } = modulo.elements;
    if (vecchia && !fissa) for (const r of q('scelte').querySelectorAll('input')) r.checked = r.value === ALTRO;
    voce.value = vecchia?.voce ?? '';
    importo.value = vecchia ? String(vecchia.importo_eur).replace('.', ',') : '';
    giorno.max = oggi();
    giorno.value = vecchia?.giorno ?? oggi();
    quando.value = giorno.value === oggi() ? 'oggi' : giorno.value === ieri() ? 'ieri' : 'altro';
    q('elimina').hidden = !vecchia;
    q('male').textContent = '';
    aggiorna();
  }

  const { ricarica, vai } = pagina(root, {
    async carica() {
      gestione = await apiArtista('gestione');
    },
    mostra(nome, resto) {
      if (nome) q('stato').replaceChildren();
      if (nome === 'spesa') {
        apriSpesa(resto);
        return 'spesa';
      }
      const vecchia = nome === 'modifica' && gestione.spese.find((s) => s.id === resto);
      if (vecchia) {
        apriSpesa(vecchia.codice, vecchia);
        return 'spesa';
      }
      disegnaMese();
      return '';
    },
    errore: () => (q('stato').textContent = testi['area.visite.errore']),
  });

  async function manda(percorso, body, detto) {
    try {
      await apiArtista(percorso, { method: 'POST', body });
      await ricarica();
    } catch {
      q('male').textContent = tx('salva_no');
      return;
    }
    nuova = body.id;
    history.replaceState(null, '', location.pathname);
    vai();
    q('stato').textContent = detto;
  }

  modulo.addEventListener('change', aggiorna);
  modulo.addEventListener('submit', (event) => {
    event.preventDefault();
    const { importo, voce, quando, giorno } = modulo.elements;
    const no = (testo, campo) => {
      q('male').textContent = tx(testo);
      campo?.focus();
    };
    const per = fissa ?? perScelto();
    if (per === null) return no('spesa.per_no', q('scelte').querySelector('input'));
    if (per === ALTRO && !voce.value.trim()) return no('spesa.voce_no', voce);
    const importo_eur = euroDaTesto(importo.value);
    if (importo_eur === null) return no('spesa.importo_no', importo);
    const quel = { oggi: oggi(), ieri: ieri() }[quando.value] ?? giorno.value;
    if (!quel || quel > oggi()) return no('spesa.giorno_no', giorno);
    mese = quel.slice(0, 7);
    const nome = per === ALTRO ? voce.value.trim() : nomeDi(per);
    return manda('gestione/spesa', { id, giorno: quel, importo_eur, codice: per === ALTRO ? null : per, voce: per === ALTRO ? nome : null }, tx('spesa.salvata', { importo: euro(importo_eur), nome }));
  });
  q('elimina').addEventListener('click', () => {
    // The second press deletes: no question from the browser, no other page.
    if (!q('elimina').dataset.sicuro) {
      q('elimina').dataset.sicuro = '1';
      q('elimina').textContent = tx('spesa.elimina_si');
      return;
    }
    manda('gestione/spesa/elimina', { id }, tx('spesa.eliminata'));
  });
  modulo.addEventListener('reset', () => {
    delete q('elimina').dataset.sicuro;
    q('elimina').textContent = tx('spesa.elimina');
  });
  q('prima').addEventListener('click', () => {
    mese = spostaMese(mese, -1);
    disegnaMese();
  });
  q('dopo').addEventListener('click', () => {
    mese = spostaMese(mese, 1);
    disegnaMese();
  });
}
