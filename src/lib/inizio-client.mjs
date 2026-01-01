// The artist area's home (0.8-T11, D347, D348). Marina: what she can do, with how
// many people wait for each thing, and how her paintings are going. The gestore:
// the visits and what the advertising brings. The names and the titles were typed
// by visitors: they enter the page as text.
import { sessioneSalvata } from './account-client.mjs';
import { componi } from './account.mjs';
import { apiArtista, areaAperta } from './area-artista-client.mjs';
import { daFare, piuAmati, statoVendite, totalePubblicita } from './inizio.mjs';
import { creaDisegno } from './visite-disegno.mjs';
import { oggiInItalia, periodo, riepilogo } from './visite.mjs';

const RIGHE = 3;
/** The step of an open request each group goes to (posta-client.mjs). */
const PASSO = { rispondi: '', pagamenti: '/pagamento', consegne: '/spedizione' };
const GRUPPI = Object.keys(PASSO);

export function initInizio() {
  const root = document.querySelector('[data-inizio]');
  if (!root) return;
  const { testi, miniature, titoli, vendite } = JSON.parse(root.dataset.inizio);
  const tx = (chiave, valori) => componi(testi[`area.inizio.${chiave}`] ?? '', valori);
  const tanti = (chiave, n) => tx(`${chiave}.${n === 0 ? 'zero' : n === 1 ? 'uno' : 'tanti'}`, { n });
  const q = (nome, valore) => root.querySelector(valore ? `[data-inizio-${nome}="${valore}"]` : `[data-inizio-${nome}]`);
  const { el, numero, confrontoIn, grafico, riga, nomeFonte } = creaDisegno(testi);
  let gruppi = null;
  let giro = 0; // the newest load wins

  const pubblico = async (percorso) => {
    const risposta = await fetch(percorso, { cache: 'no-store' });
    if (!risposta.ok) throw new Error(percorso);
    return risposta.json();
  };

  // ---- Marina: what she can do ----

  const linkA = (gruppo, r) => `/area-artista/posta#${r.tipo}/${r.id}${PASSO[gruppo]}`;

  async function caricaPosta(mio) {
    q('errore').hidden = true;
    try {
      const letti = daFare(await apiArtista('posta'));
      if (mio !== giro) return;
      gruppi = letti;
      for (const gruppo of GRUPPI) {
        const n = letti[gruppo].length;
        const azione = q('azione', gruppo);
        azione.toggleAttribute('data-aspetta', n > 0);
        azione.href = n === 1 ? linkA(gruppo, letti[gruppo][0]) : '/area-artista/posta';
        q('quanti', gruppo).textContent = n > 0 ? numero(n) : '';
        q('stato', gruppo).textContent = gruppo === 'consegne' && n === 0 && letti.inViaggio > 0 ? tanti('viaggio', letti.inViaggio) : tanti(gruppo, n);
      }
    } catch {
      if (mio !== giro) return;
      for (const gruppo of GRUPPI) q('stato', gruppo).textContent = '';
      q('errore').hidden = false;
    }
  }

  // With several people waiting, she chooses who, without leaving the page.
  const foglio = q('foglio');
  for (const gruppo of GRUPPI) {
    q('azione', gruppo).addEventListener('click', (event) => {
      const righe = gruppi?.[gruppo] ?? [];
      if (righe.length < 2 || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      q('foglio-titolo').textContent = tx(`${gruppo}.chi`);
      q('foglio-lista').replaceChildren(
        ...righe.map((r) => {
          const link = el('a', '', el('strong', '', r.nome), r.perche ? el('span', '', tx(`perche.${r.perche}`)) : null, r.sintesi ? el('small', '', r.sintesi) : null);
          link.href = linkA(gruppo, r);
          return el('li', '', link);
        }),
      );
      foglio.showModal();
    });
  }
  foglio.addEventListener('click', (event) => {
    if (event.target === foglio || event.target.closest('[data-inizio-chiudi]')) foglio.close();
  });

  // ---- Marina: how it is going ----

  function disegnaVendite(adesso) {
    const conta = statoVendite(vendite, adesso);
    for (const [stato, n] of Object.entries(conta)) q('vendite', stato).textContent = numero(n);
  }

  async function caricaQuadri(mio) {
    // Without the live answer the published numbers stay.
    disegnaVendite({});
    const [stati, cuori] = await Promise.allSettled([pubblico('/api/disponibilita'), pubblico('/api/cuori')]);
    if (mio !== giro) return;
    if (stati.value?.quadri) disegnaVendite(stati.value.quadri);
    const amati = piuAmati(cuori.value?.cuori ?? {}, RIGHE).filter(({ slug }) => titoli[slug]);
    q('amati').hidden = amati.length === 0;
    q('amati-lista').replaceChildren(
      ...amati.map(({ slug, n }) => {
        const foto = el('img');
        foto.src = miniature[slug] ?? '';
        foto.alt = '';
        return el('li', '', foto, el('span', '', titoli[slug]), el('strong', '', `♡ ${numero(n)}`));
      }),
    );
  }

  // ---- The gestore ----

  const vista = q('numeri');

  function elenco(id, voci, descrivi) {
    const massimo = Math.max(1, ...voci.map((v) => v.n));
    q('elenco', id).replaceChildren(...voci.slice(0, RIGHE).map((v) => riga(v, massimo, descrivi(v.chiave))));
    q('vuoto', id).hidden = voci.length > 0;
  }

  async function caricaVisite(mio) {
    const { da, a } = periodo(vista.elements.giorni.value, oggiInItalia(new Date()));
    q('visite-errore').hidden = true;
    q('visite-dati').setAttribute('aria-busy', 'true');
    try {
      const risposta = await apiArtista(`visite?da=${da}&a=${a}`);
      if (mio !== giro) return;
      const r = riepilogo(risposta, da, a);
      for (const nome of ['visite', 'inviate']) {
        q('totale', nome).textContent = numero(r[nome]);
        q('confronto', nome).replaceChildren();
        delete q('confronto', nome).dataset.verso;
        if (risposta.prima) confrontoIn(q('confronto', nome), r[nome], risposta.prima[nome]);
      }
      q('grafico').hidden = r.visite === 0;
      q('grafico').replaceChildren(...grafico(r.colonne));
      const p = totalePubblicita(r);
      q('pubblicita').hidden = r.campagne.length === 0;
      q('pubblicita-visite').textContent = numero(p.visite);
      q('pubblicita-parte').textContent = tx('pubblicita.parte', { n: p.percento });
      q('pubblicita-richieste').textContent = numero(p.richieste);
      elenco('campagne', r.campagne, (codice) => ({ nome: codice, unita: 'visite' }));
      elenco('provenienze', r.provenienze, (chiave) => ({ ...nomeFonte(chiave), nota: '' })); // the notes are in "Visite"
      elenco('quadri', r.quadri, (slug) => ({ nome: risposta.titoli[slug] ?? slug, unita: 'volte', foto: miniature[slug] ?? null }));
      q('visite-dati').hidden = false;
    } catch {
      if (mio !== giro) return;
      q('visite-dati').hidden = true;
      q('visite-errore').hidden = false;
    }
    q('visite-dati').removeAttribute('aria-busy');
  }

  // ---- Whose home it is ----

  function carica(chi) {
    const mio = ++giro;
    if (chi.ruolo === 'gestore') return caricaVisite(mio);
    caricaPosta(mio);
    return caricaQuadri(mio);
  }

  areaAperta.then((chi) => {
    let adesso = chi;
    carica(adesso);
    for (const pulsante of root.querySelectorAll('[data-inizio-riprova]')) pulsante.addEventListener('click', () => carica(adesso));
    vista.addEventListener('change', () => carica(adesso));
    // Signed out, or someone else signed in: nothing of the area stays in the page.
    window.addEventListener('casa-di-marina:accesso', async () => {
      giro++;
      gruppi = null;
      if (foglio.open) foglio.close();
      q('foglio-lista').replaceChildren();
      q('visite-dati').hidden = true;
      if (!sessioneSalvata()) return;
      try {
        adesso = await apiArtista('accesso');
        carica(adesso);
      } catch {
        // The frame already shows why the area is closed.
      }
    });
  });
}
