// The visit counts (0.8-T5, D309, ADR-016); on the gestore's menu, open to Marina too (0.9.5-T1):
//   GET /api/artista/visite?da=YYYY-MM-DD&a=YYYY-MM-DD → { totali, giorni, titoli, prima }
// `titoli`: slug → title of the paintings named, where they are still published.
// `prima`: the totals of as many days before, or null when the site was not
// counting yet at the start of them: a comparison would show growth that is not there.
import { meseFinoA, periodoPrima, periodoValido, totaliDi } from '../lib/visite.mjs';
import { risposta } from './artista-handler.mjs';

async function leggiVisite({ url, rest, scrivi, json, deps }) {
  const da = url.searchParams.get('da');
  const a = url.searchParams.get('a');
  if (!periodoValido(da, a)) return risposta(400, { errore: 'periodo' });
  const conteggi = (p) => json(`${rest}/rpc/leggi_conteggi`, { method: 'POST', headers: scrivi, body: JSON.stringify({ p_da: p.da, p_a: p.a }) });
  const precedente = periodoPrima(da, a);
  const [{ totali, giorni }, prima, inizio] = await Promise.all([conteggi({ da, a }), conteggi(precedente), conteggi(meseFinoA(precedente.da))]);
  const quadri = deps.quadri ?? {};
  const slugs = totali.filter((t) => t.tipo === 'quadro' && Object.hasOwn(quadri, t.chiave)).map((t) => t.chiave);
  return risposta(200, { totali, giorni, titoli: Object.fromEntries(slugs.map((slug) => [slug, quadri[slug].titolo])), prima: inizio.giorni.length > 0 ? totaliDi(prima.totali) : null });
}

export const ROTTE_VISITE = [{ metodo: 'GET', percorso: '/api/artista/visite', gestisci: leggiVisite }];
