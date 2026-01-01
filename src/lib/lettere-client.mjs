// Marina's letters in the browser (0.8-T6, D311, ADR-017): the list, the letter she
// writes, and the same text as it will arrive, composed by the module the Worker
// uses. Only from there can she send it: first to herself, then to everyone. The
// letter's id is made here, so a tap repeated after a lost answer sends it once.
import { componi } from './account.mjs';
import { ErroreArea, apiArtista, areaAperta } from './area-artista-client.mjs';
import { GETTONE_PROVA, componiNovita, erroreLettera, pulisciLettera } from './novita-email.mjs';
import { momento } from './posta.mjs';

/** The letters of one day (`prendi_novita`). */
export const LETTERE_AL_GIORNO = 40;
const ERRORI = ['oggetto', 'testo', 'doppia', 'nessuno', 'stato', 'limite', 'email'];

export function initLettere() {
  const root = document.querySelector('[data-lettere]');
  if (!root) return;
  const testi = JSON.parse(root.dataset.testi);
  const tx = (chiave, valori) => componi(testi[`area.newsletter.${chiave}`], valori);
  const q = (nome) => root.querySelector(`[data-${nome}]`);
  const viste = [...root.querySelectorAll('[data-vista]')];
  const messaggio = q('messaggio');
  const form = q('modulo');
  const { oggetto, testo } = form.elements;
  const domanda = q('domanda');

  let dati = { iscritti: 0, cuori: 0, lettere: [] };
  let id = null; // the letter on the desk
  let prova = null; // the trial of the text as it is now
  let salvata = ''; // what the draft holds, to know if something would be lost

  const scritta = () => JSON.stringify([oggetto.value, testo.value]);
  const inizioLettera = () => `${tx('lettera_inizio')}\n\n\n\n${tx('lettera_fine')}`;

  function avvisa(frase, { errore = false } = {}) {
    messaggio.textContent = frase;
    messaggio.dataset.tono = errore ? 'errore' : 'info';
    if (frase) messaggio.focus();
  }

  function mostra(nome) {
    for (const vista of viste) vista.hidden = vista.dataset.vista !== nome;
    domanda.hidden = true;
    q('invia').hidden = dati.iscritti === 0;
    window.scrollTo(0, 0);
  }

  function erroreDi(e) {
    const parola = e instanceof ErroreArea ? e.errore : null;
    avvisa(tx(`errore.${ERRORI.includes(parola) ? parola : 'rete'}`), { errore: true });
  }

  /** Runs one action at a time, with its button saying so. */
  async function occupa(pulsante, lavoro) {
    const etichetta = pulsante.textContent;
    const tutti = [...root.querySelectorAll('button')].filter((b) => !b.disabled);
    for (const b of tutti) b.disabled = true;
    pulsante.textContent = tx('attendi');
    try {
      return await lavoro();
    } catch (e) {
      erroreDi(e);
      return null;
    } finally {
      pulsante.textContent = etichetta;
      for (const b of tutti) b.disabled = false;
    }
  }

  // ---- The list ----

  function pulsanteDi(etichetta, fai) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'link';
    b.textContent = etichetta;
    b.addEventListener('click', () => fai(b));
    return b;
  }

  function voce(l) {
    const li = document.createElement('li');
    const titolo = document.createElement('strong');
    titolo.textContent = l.oggetto.trim() || tx('senza_oggetto');
    li.append(titolo);
    if (!l.inviata_il) {
      // Two taps: a draft deleted by mistake cannot come back.
      const elimina = pulsanteDi(tx('elimina'), (b) => {
        if (b.dataset.sicura !== 'si') {
          b.dataset.sicura = 'si';
          b.textContent = tx('elimina_conferma');
          return;
        }
        occupa(b, async () => {
          await apiArtista('novita/elimina', { method: 'POST', body: { id: l.id } });
          await carica();
          avvisa(tx('eliminata'));
        });
      });
      li.append(pulsanteDi(tx('apri'), () => scrivi(l)), elimina);
      return li;
    }
    const righe = [tx('arrivata', { data: momento(l.inviata_il), consegnate: l.consegnate, destinatari: l.destinatari })];
    if (l.in_coda > 0) righe.push(tx('in_coda', { n: l.in_coda }));
    if (l.perse > 0) righe.push(tx('perse', { n: l.perse }));
    const p = document.createElement('p');
    p.textContent = righe.join(' ');
    const dettagli = document.createElement('details');
    const sommario = document.createElement('summary');
    sommario.textContent = tx('rileggi');
    const corpo = document.createElement('p');
    corpo.className = 'foglio';
    corpo.textContent = l.testo;
    dettagli.append(sommario, corpo);
    li.append(p, dettagli);
    return li;
  }

  function disegna() {
    const { iscritti, cuori, lettere } = dati;
    q('iscritti').textContent = iscritti;
    q('cuori').textContent = cuori;
    const bozze = lettere.filter((l) => !l.inviata_il);
    const inviate = lettere.filter((l) => l.inviata_il);
    q('bozze-vista').hidden = bozze.length === 0;
    q('bozze').replaceChildren(...bozze.map(voce));
    q('inviate').replaceChildren(...inviate.map(voce));
    q('inviate-nessuna').hidden = inviate.length > 0;
  }

  async function carica() {
    dati = await apiArtista('novita');
    disegna();
    mostra('elenco');
  }

  async function apri() {
    mostra('attesa');
    try {
      await carica();
    } catch {
      mostra('non-letto');
    }
  }

  // ---- The letter ----

  function scrivi(l = null) {
    id = l?.id ?? crypto.randomUUID();
    oggetto.value = l?.oggetto ?? '';
    testo.value = l?.testo ?? inizioLettera();
    salvata = scritta();
    avvisa('');
    mostra('scrivi');
    oggetto.focus();
  }

  async function salvaBozza() {
    const foglio = scritta();
    await apiArtista('novita/salva', { method: 'POST', body: { id, oggetto: oggetto.value, testo: testo.value } });
    salvata = foglio;
  }

  function anteprima() {
    const lettera = pulisciLettera({ oggetto: oggetto.value, testo: testo.value });
    const errore = pulisciLettera({ testo: inizioLettera() }).testo === lettera.testo ? 'testo' : erroreLettera(lettera);
    if (errore) {
      avvisa(tx(`errore.${errore}`), { errore: true });
      form.elements[errore].focus();
      return;
    }
    // The reader's own link is not shown: this one opens a page that says so.
    const email = componiNovita({ tipo: 'lettera', email: '', gettone: GETTONE_PROVA, ...lettera }, testi, location.origin);
    q('anteprima-oggetto').textContent = tx('anteprima_oggetto', { oggetto: email.subject });
    q('anteprima-testo').srcdoc = email.html;
    const n = dati.iscritti;
    q('invia').textContent = n === 1 ? tx('invia_una') : tx('invia', { n });
    q('lenta').textContent = n > LETTERE_AL_GIORNO ? tx('lenta', { giorni: Math.ceil(n / LETTERE_AL_GIORNO) }) : '';
    q('nessuno').hidden = n > 0;
    prova = crypto.randomUUID();
    avvisa('');
    mostra('anteprima');
    q('anteprima-titolo').focus();
    // Kept while she reads it: a page closed by mistake loses nothing.
    if (scritta() !== salvata) salvaBozza().catch(() => {});
  }

  const corpo = (chiave) => ({ id: chiave, ...pulisciLettera({ oggetto: oggetto.value, testo: testo.value }) });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    anteprima();
  });
  const alTocco = {
    nuova: () => scrivi(),
    riprova: apri,
    salva: (b) =>
      occupa(b, async () => {
        await salvaBozza();
        avvisa(tx('salvata'));
      }),
    torna: (b) =>
      occupa(b, async () => {
        const nuovaVuota = testo.value === inizioLettera() && !oggetto.value.trim();
        if (scritta() !== salvata && !nuovaVuota) await salvaBozza();
        avvisa('');
        await carica();
      }),
    modifica: () => {
      avvisa('');
      mostra('scrivi');
      testo.focus();
    },
    prova: (b) =>
      occupa(b, async () => {
        const { email } = await apiArtista('novita/prova', { method: 'POST', body: corpo(prova) });
        prova = crypto.randomUUID();
        avvisa(tx('prova_fatta', { email }));
      }),
    invia: () => {
      domanda.hidden = false;
      q('conferma').focus();
    },
    annulla: () => {
      domanda.hidden = true;
      q('invia').focus();
    },
    conferma: (b) =>
      occupa(b, async () => {
        const { destinatari } = await apiArtista('novita/invia', { method: 'POST', body: corpo(id) });
        salvata = scritta();
        // The letter has left, whatever happens to the list.
        await carica().catch(() => mostra('non-letto'));
        avvisa(destinatari === 1 ? tx('inviata_una') : tx('inviata', { n: destinatari }));
      }),
  };
  root.addEventListener('click', (event) => {
    const pulsante = event.target.closest('button[data-tocca]');
    if (pulsante) alTocco[pulsante.dataset.tocca](pulsante);
  });
  window.addEventListener('beforeunload', (event) => {
    const sulTavolo = !root.querySelector('[data-vista="scrivi"]').hidden || !root.querySelector('[data-vista="anteprima"]').hidden;
    if (sulTavolo && scritta() !== salvata) event.preventDefault();
  });

  areaAperta.then(async () => {
    await apri();
    // From the home's "Scrivi una newsletter".
    if (location.hash === '#nuova' && !root.querySelector('[data-vista="elenco"]').hidden) scrivi();
  });
}
