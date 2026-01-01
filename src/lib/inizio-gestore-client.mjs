// The gestore's home in the browser (0.9.5-T1): the next step and one number for
// each of his jobs. The rules are in gestione.mjs.
import { apiArtista } from './area-artista-client.mjs';
import { campagneCon, conti, cosaFare } from './gestione.mjs';
import { disegnaPassi, euro, nomeMese, numero, pagina, strumenti } from './area-comune.mjs';
import { oggiInItalia, periodo, riepilogo } from './visite.mjs';

const DOVE = {
  fermo: (f) => `/area-artista/pubblicita#campagna/${f.campagna.codice}`,
  spesa: (f) => `/area-artista/conti#spesa/${f.campagna.codice}`,
  senza: (f) => `/area-artista/pubblicita#campagna/${f.campagna.codice}`,
  migliore: () => '/area-artista/pubblicita#crea',
  primo: () => '/area-artista/pubblicita#crea',
  newsletter: () => '/area-artista/newsletter#nuova',
};

export function initInizioGestore() {
  const root = document.querySelector('[data-inizio="gestore"]');
  if (!root) return;
  const { tx, tanti, q } = strumenti(root);
  const inizio = strumenti(root, { prefisso: 'inizio' });
  const metti = (id, n, riga) => {
    q(`n-${id}`).textContent = n;
    q(`riga-${id}`).textContent = riga;
  };
  const passo = (f) => ({
    titolo: tx(`fare.${f.cosa}`, { nome: f.campagna?.nome, n: numero(f.n ?? 0), tutte: numero(f.tutte ?? 0), giorni: f.giorni, visite: numero(f.campagna?.visite ?? 0), spesa: euro(f.campagna?.spesa ?? 0) }),
    premi: tx(`fare.${f.cosa}.premi`),
    href: DOVE[f.cosa](f),
  });

  pagina(root, {
    ruolo: 'gestore',
    async carica() {
      const oggi = oggiInItalia(new Date());
      const mese = periodo('30', oggi);
      const [gestione, visite, novita] = await Promise.all([apiArtista('gestione'), apiArtista(`visite?da=${mese.da}&a=${mese.a}`), apiArtista('novita').catch(() => null)]);
      const r = riepilogo(visite, mese.da, mese.a);
      const campagne = campagneCon(gestione, r.campagne, mese);
      const ultima = novita?.lettere.map((l) => l.inviata_il).filter(Boolean).sort().at(-1) ?? null;
      disegnaPassi(q('passi'), {
        passi: cosaFare({ campagne, newsletter: novita && { iscritti: novita.iscritti, ultima }, ora: Date.now() }).map(passo),
        tx: inizio.tx,
        tanti: inizio.tanti,
        tutti: '/area-artista/pubblicita',
        niente: { titolo: inizio.tx('niente.gestore'), premi: tx('fare.primo.premi'), href: '/area-artista/pubblicita#crea' },
      });
      const portate = campagne.reduce((s, c) => s + c.richieste, 0);
      metti('pubblicita', numero(portate), tanti('tessera.pubblicita', portate));
      metti('conti', euro(conti(gestione, { da: `${oggi.slice(0, 7)}-01`, a: oggi }).restano), tx('tessera.conti', { mese: nomeMese(oggi.slice(0, 7)) }));
      metti('visite', numero(r.visite), tanti('tessera.visite', r.visite));
      if (novita) metti('newsletter', numero(novita.iscritti), inizio.tanti('tessera.newsletter', novita.iscritti));
    },
  });
}
