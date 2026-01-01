// Marina's first page (0.8-T11, 0.9.5-T1): who waits for her, one person at a time,
// then one number for each of her jobs. The rules are in inizio.mjs. The names and
// the titles were typed by visitors: they enter the page as text.
import { apiArtista } from './area-artista-client.mjs';
import { disegnaPassi, el, numero, pagina, riga, strumenti } from './area-comune.mjs';
import { aspettano, daFare, passi, piuAmati, statoVendite } from './inizio.mjs';

const AMATI = 3;
/** The step of an open request each group goes to (posta-client.mjs). */
const PASSO = { rispondi: '', pagamenti: '/pagamento', consegne: '/spedizione', inizia: '/spedizione', dipingi: '/spedizione' };

export function initInizioArtista() {
  const root = document.querySelector('[data-inizio="artista"]');
  if (!root) return;
  const { tx, tanti, q } = strumenti(root, { prefisso: 'inizio' });
  const { miniature, titoli, vendite } = JSON.parse(root.dataset.dati);

  const pubblico = async (percorso) => {
    const risposta = await fetch(percorso, { cache: 'no-store' });
    if (!risposta.ok) throw new Error(percorso);
    return risposta.json();
  };
  const metti = (id, n, detto) => {
    q(`n-${id}`).textContent = n;
    q(`riga-${id}`).textContent = detto;
  };

  function disegnaQuadri(adesso) {
    const { disponibile, riservato } = statoVendite(vendite, adesso);
    metti('quadri', numero(disponibile), [tanti('tessera.quadri', disponibile), riservato > 0 ? tanti('tessera.riservati', riservato) : null].filter(Boolean).join(', '));
  }

  function disegnaAmati(cuori) {
    const amati = piuAmati(cuori, AMATI).filter(({ slug }) => titoli[slug]);
    q('amati').hidden = amati.length === 0;
    q('amati-lista').replaceChildren(
      ...amati.map(({ slug, n }) => {
        const foto = el('img');
        foto.src = miniature[slug] ?? '';
        foto.alt = '';
        return riga({ nome: titoli[slug], valore: `♡ ${numero(n)}`, foto });
      }),
    );
  }

  pagina(root, {
    ruolo: 'artista',
    async carica() {
      // Without these answers the published numbers stay.
      disegnaQuadri({});
      const altri = Promise.all([
        pubblico('/api/disponibilita').then((r) => disegnaQuadri(r.quadri ?? {}), () => {}),
        pubblico('/api/cuori').then((r) => disegnaAmati(r.cuori ?? {}), () => {}),
        apiArtista('novita').then((r) => metti('newsletter', numero(r.iscritti), tanti('tessera.newsletter', r.iscritti)), () => {}),
      ]);
      const gruppi = daFare(await apiArtista('posta'));
      const n = aspettano(gruppi);
      metti('posta', numero(n), tanti('tessera.posta', n));
      disegnaPassi(q('passi'), {
        passi: passi(gruppi).map(({ gruppo, ...r }) => ({
          titolo: tx(`passo.${gruppo}`, { nome: r.nome }),
          sotto: [r.perche && tx(`perche.${r.perche}`), r.sintesi].filter(Boolean).join(' · '),
          premi: tx(`passo.${gruppo}.premi`),
          href: `/area-artista/posta#${r.tipo}/${r.id}${PASSO[gruppo]}`,
        })),
        tx,
        tanti,
        tutti: '/area-artista/posta',
        niente: { titolo: tx('niente.artista'), premi: tx('niente.artista.premi'), href: '/area-artista/quadri#aggiungi' },
      });
      await altri;
    },
  });
}
