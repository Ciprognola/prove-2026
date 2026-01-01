// The gestore's campaigns in the browser (0.9.5-T1). The names were typed, or came
// with a link: they enter the page as text.
import { apiArtista } from './area-artista-client.mjs';
import { campagneCon } from './gestione.mjs';
import { copia, euro, linkDi, numero, pagina, riga, strumenti } from './area-comune.mjs';
import { codiceDaNome, oggiInItalia, periodo, riepilogo } from './visite.mjs';

export function initPubblicita() {
  const root = document.querySelector('[data-pubblicita]');
  if (!root) return;
  const { testi, tx, tanti, q } = strumenti(root);
  const modulo = q('modulo');
  let campagne = [];
  let aperta = null;
  let creata = null;

  function disegnaElenco() {
    q('campagne').parentElement.hidden = campagne.length === 0;
    q('nota').textContent = campagne.length > 0 ? tx('campagne.nota') : testi['area.visite.campagne.vuoto'];
    q('campagne').replaceChildren(
      ...campagne.map((c) =>
        riga({ nome: c.nome, sotto: [tanti('visite', c.visite), c.spesa > 0 ? tx('spesi', { spesa: euro(c.spesa) }) : null].filter(Boolean).join(' · '), valore: numero(c.richieste), parola: tx(`richieste.${c.richieste === 1 ? 'uno' : 'tanti'}`), href: `#campagna/${c.codice}` }),
      ),
    );
  }

  function disegnaCampagna(c) {
    aperta = c;
    q('nome').textContent = c.nome;
    q('c-visite').textContent = numero(c.visite);
    q('c-richieste').textContent = numero(c.richieste);
    q('c-ricavi').textContent = euro(c.ricavi);
    q('frasi').textContent = [c.spesa > 0 ? tx('campagna.speso', { spesa: euro(c.spesa) }) : tx('campagna.speso_zero'), c.costoRichiesta ? tx('campagna.costo', { costo: euro(c.costoRichiesta) }) : null].filter(Boolean).join(' ');
    q('spesa').href = `/area-artista/conti#spesa/${c.codice}`;
  }

  const { ricarica } = pagina(root, {
    async carica() {
      const mese = periodo('30', oggiInItalia(new Date()));
      const [gestione, visite] = await Promise.all([apiArtista('gestione'), apiArtista(`visite?da=${mese.da}&a=${mese.a}`)]);
      campagne = campagneCon(gestione, riepilogo(visite, mese.da, mese.a).campagne, mese);
      disegnaElenco();
    },
    mostra(nome, codice) {
      if (nome === 'campagna') {
        const c = campagne.find((x) => x.codice === codice);
        if (c) disegnaCampagna(c);
        return c ? 'campagna' : '';
      }
      if (nome === 'crea') {
        modulo.reset();
        q('male').textContent = '';
        return 'crea';
      }
      if (nome === 'fatto' && creata) {
        q('link').value = linkDi(creata);
        return 'fatto';
      }
      return '';
    },
    errore: () => (q('stato').textContent = testi['area.visite.errore']),
  });

  q('copia').addEventListener('click', () => copia(linkDi(aperta), q('copia'), testi));
  q('copia-nuovo').addEventListener('click', () => copia(linkDi(creata), q('copia-nuovo'), testi));
  modulo.addEventListener('submit', async (event) => {
    event.preventDefault();
    const { nome, pagina: dove, a_pagamento, canale } = modulo.elements;
    const codice = codiceDaNome(nome.value.trim());
    if (codice === null) {
      nome.focus();
      q('male').textContent = tx('link.nome_no');
      return;
    }
    const nuova = { codice, nome: nome.value.trim(), pagina: dove.value, canale: canale.value, a_pagamento: a_pagamento.checked };
    try {
      await apiArtista('gestione/link', { method: 'POST', body: nuova });
    } catch (errore) {
      q('male').textContent = errore.errore === 'doppia' ? tx('link.doppio') : tx('salva_no');
      return;
    }
    creata = nuova;
    await ricarica().catch(() => {});
    location.replace('#fatto');
  });
}
