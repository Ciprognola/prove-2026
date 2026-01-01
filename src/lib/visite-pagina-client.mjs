// The gestore's view of the visit counts (0.8-T5, D253, D309): a period, the
// visits and the requests beside the days before, the visits over time and four
// lists. The rules are in visite.mjs. The names of the other sites were sent by
// browsers: they enter the page as text.
import { apiArtista, areaAperta } from './area-artista-client.mjs';
import { creaDisegno } from './visite-disegno.mjs';
import { codiceDaNome, oggiInItalia, periodo, periodoValido, riepilogo } from './visite.mjs';

/** Rows of a list before "Mostra tutti". */
const RIGHE = 5;
/** Under this many visits the page says that the numbers move a lot by chance. */
const POCHE = 30;

export function initVisitePagina() {
  const root = document.querySelector('[data-visite]');
  if (!root) return;
  const testi = JSON.parse(root.dataset.visiteTesti);
  const miniature = JSON.parse(root.dataset.visiteMiniature);
  const { tx, el, numero, intera, lunga, confrontoIn, grafico, riga, nomeFonte } = creaDisegno(testi);
  const q = (nome, valore) => root.querySelector(valore ? `[data-visite-${nome}="${valore}"]` : `[data-visite-${nome}]`);
  const form = q('periodo');
  const stato = q('stato');
  const riprova = q('riprova');
  const dati = q('dati');
  let giro = 0; // the newest load wins

  // ---- The totals ----

  /** What moved since the days before; for one day only the number of the day before, since today is not over. */
  function disegnaConfronto(nome, n, prima, unGiorno) {
    const dove = q('confronto', nome);
    dove.replaceChildren();
    delete dove.dataset.verso;
    if (!prima) {
      if (nome === 'visite') dove.append(el('span', '', tx('confronto.no')));
      return;
    }
    if (unGiorno) {
      dove.append(el('span', '', tx('confronto.ieri', { n: numero(prima[nome]) })));
      return;
    }
    confrontoIn(dove, n, prima[nome]);
  }

  function disegnaTotali(r, prima, { da, a }) {
    const unGiorno = da === a;
    q('intervallo').textContent = unGiorno ? intera(da) : tx('intervallo', { da: intera(da), a: intera(a) });
    q('con-visite').hidden = r.visite === 0;
    q('senza-visite').hidden = r.visite > 0;
    q('totale', 'visite').textContent = numero(r.visite);
    disegnaConfronto('visite', r.visite, prima, unGiorno);
    const giorni = (Date.parse(a) - Date.parse(da)) / 86_400_000 + 1;
    const media = Math.round(r.visite / giorni);
    q('media').hidden = unGiorno || media < 2;
    q('media').textContent = tx('visite.media', { n: numero(media) });
    q('poche').hidden = r.visite >= POCHE || unGiorno;

    q('con-inviate').hidden = r.inviate === 0;
    q('senza-inviate').hidden = r.inviate > 0;
    q('totale', 'inviate').textContent = numero(r.inviate);
    disegnaConfronto('inviate', r.inviate, prima, unGiorno);
    const ogni = Math.round(r.visite / r.inviate);
    q('ogni').hidden = !(r.visite >= POCHE && ogni >= 2);
    q('ogni').textContent = tx('inviate.ogni', { n: numero(ogni) });
    q('tipi').replaceChildren(...r.richieste.map(({ chiave, n }) => el('li', '', el('span', '', tx(`richiesta.${chiave}`) || chiave), el('strong', '', numero(n)))));
  }

  // ---- The visits over time ----

  function disegnaGrafico({ colonne, perMese }) {
    // One column says nothing that the number above does not.
    q('andamento').hidden = colonne.length < 2;
    if (colonne.length < 2) return;
    q('grafico-titolo').textContent = tx(perMese ? 'grafico.mese' : 'grafico.giorno');
    q('quando').textContent = tx(perMese ? 'colonna.mese' : 'colonna.giorno');
    q('grafico').replaceChildren(...grafico(colonne));
    q('giorni').replaceChildren(
      ...[...colonne].reverse().map((c) => {
        const th = el('th', '', lunga(c.quando));
        th.scope = 'row';
        return el('tr', '', th, el('td', '', numero(c.n)));
      }),
    );
  }

  // ---- The lists ----

  function disegnaElenco(id, voci, descrivi) {
    const elenco = q('elenco', id);
    const massimo = Math.max(1, ...voci.map((v) => v.n));
    const righe = voci.map((v) => riga(v, massimo, descrivi(v.chiave)));
    q('vuoto', id).hidden = voci.length > 0;
    elenco.replaceChildren(...righe.slice(0, RIGHE));
    elenco.parentElement.querySelector('[data-visite-tutti]')?.remove();
    if (righe.length <= RIGHE) return;
    const tutti = el('button', 'visite__link', tx('tutti', { n: numero(righe.length) }));
    tutti.type = 'button';
    tutti.dataset.visiteTutti = '';
    tutti.addEventListener('click', () => {
      tutti.remove();
      elenco.append(...righe.slice(RIGHE));
      righe[RIGHE].tabIndex = -1; // the button is gone: the focus goes on from here
      righe[RIGHE].focus();
    });
    elenco.after(tutti);
  }

  function disegna(risposta, quando) {
    const r = riepilogo(risposta, quando.da, quando.a);
    disegnaTotali(r, risposta.prima, quando);
    disegnaGrafico(r);
    // With no visit at all, empty lists would only repeat it.
    for (const id of ['provenienze', 'quadri', 'pagine']) q('scheda', id).hidden = r.visite === 0 && r[id].length === 0;
    disegnaElenco('provenienze', r.provenienze, nomeFonte);
    disegnaElenco('quadri', r.quadri, (slug) => ({ nome: risposta.titoli[slug] ?? slug, unita: 'volte', foto: miniature[slug] ?? null }));
    disegnaElenco('campagne', r.campagne, (codice) => ({ nome: codice, unita: 'visite' }));
    q('nota', 'campagne').hidden = r.campagne.length === 0;
    disegnaElenco('pagine', r.pagine, (pagina) => ({ nome: tx(`pagina.${pagina.replaceAll('-', '_')}`) || pagina, unita: 'volte' }));
    dati.hidden = false;
  }

  // ---- The period ----

  function scelto() {
    const quale = form.elements.periodo.value;
    return quale === 'altro' ? { da: form.elements.da.value, a: form.elements.a.value } : periodo(quale, oggiInItalia(new Date()));
  }

  async function carica() {
    const questo = ++giro;
    const quando = scelto();
    riprova.hidden = true;
    dati.removeAttribute('aria-busy');
    if (!periodoValido(quando.da, quando.a)) {
      dati.hidden = true;
      stato.textContent = tx('periodo_no');
      return;
    }
    stato.textContent = dati.hidden ? tx('carico') : '';
    dati.setAttribute('aria-busy', 'true');
    try {
      const risposta = await apiArtista(`visite?da=${quando.da}&a=${quando.a}`);
      if (questo !== giro) return;
      stato.textContent = '';
      disegna(risposta, quando);
    } catch {
      if (questo !== giro) return;
      dati.hidden = true;
      stato.textContent = tx('errore');
      riprova.hidden = false;
    }
    dati.removeAttribute('aria-busy');
  }

  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('change', (event) => {
    const libero = form.elements.periodo.value === 'altro';
    if (event.target.name === 'periodo' && libero) {
      // The free dates start from the last month.
      const { da, a } = periodo('30', oggiInItalia(new Date()));
      form.elements.da.value ||= da;
      form.elements.a.value ||= a;
    }
    q('date').hidden = !libero;
    carica();
  });
  riprova.addEventListener('click', carica);

  // ---- A link for a flyer or an ad ----

  const crea = q('crea').querySelector('form');
  const copiato = q('copiato');
  function aggiornaLink() {
    const codice = codiceDaNome(crea.elements.nome.value);
    copiato.textContent = '';
    q('link-pronto').hidden = codice === null;
    q('link').value = codice === null ? '' : `${location.origin}/${crea.elements.pagina.value}?da=${codice}`;
  }
  crea.addEventListener('input', aggiornaLink);
  crea.addEventListener('submit', async (event) => {
    event.preventDefault();
    const link = q('link').value;
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      copiato.textContent = tx('campagne.copiato');
    } catch {
      copiato.textContent = tx('campagne.copia_no');
    }
  });

  areaAperta.then(async () => {
    await carica();
    // From the home's "Crea un link".
    if (location.hash !== '#crea') return;
    q('crea').open = true;
    q('crea').scrollIntoView({ block: 'center' });
    crea.elements.nome.focus({ preventScroll: true });
  });
}
