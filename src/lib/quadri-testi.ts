// What "I miei quadri" and the white wall prepare the same way at build time
// for "Vedi" and "Salta a…" (0.6-T8): the filters' labels and the panel's texts.
import filtriQuadri from '../data/filtri-quadri.json';
import { limitiMisura, opzioniOfferte } from './filtri-quadri.mjs';
import { t } from './strings';

export interface GruppoFiltri {
  id: 'tecnica' | 'misura';
  titolo: string;
  opzioni: { id: string; etichetta: string; nome: string }[];
}

/** The filters a room offers (D174, D188): only the options some painting has, a group only with two or more. */
export function gruppiFiltriOfferti(gruppiQuadri: { tecnica: string[]; misura: string | null }[]): GruppoFiltri[] {
  const offerte = opzioniOfferte(gruppiQuadri, filtriQuadri);
  return (
    [
      { id: 'tecnica', titolo: t('filtri.tecnica'), opzioni: filtriQuadri.tecnica },
      { id: 'misura', titolo: t('filtri.misura'), opzioni: filtriQuadri.misura },
    ] as const
  )
    .map((g) => ({
      id: g.id,
      titolo: g.titolo,
      opzioni: g.opzioni
        .filter((o) => offerte[g.id].includes(o.id))
        .map((o) => {
          const lim = g.id === 'misura' ? limitiMisura(o.id, filtriQuadri) : null;
          const etichetta = t(`filtri.${g.id}.${o.id}`)
            .replace('{da}', String(lim?.da ?? ''))
            .replace('{fino}', String(lim?.fino ?? ''));
          // The pill names a choice without its cm part ("Olio, Grande").
          return { id: o.id, etichetta, nome: etichetta.split(' · ')[0] };
        }),
    }))
    .filter((g) => g.opzioni.length > 0);
}

/** The texts quadro-pannello-client.mjs needs, on the dialog around QuadroPannello.astro. */
export const etichettePannello = () => ({
  'data-label-template': t('quadro.dialogo'),
  'data-label-mi-piace': t('quadro.mi_piace'),
  'data-label-non-mi-piace': t('quadro.non_mi_piace'),
  'data-label-cuori': t('cuori.numero'),
  'data-label-aggiungi': t('quadro.aggiungi'),
  'data-label-aggiungi-breve': t('quadro.aggiungi_breve'),
  'data-label-nel-carrello': t('quadro.nel_carrello'),
  'data-label-riservato': t('quadro.riservato'),
  'data-label-venduto': t('quadro.venduto'),
  'data-testo-riservato': t('riservato.spiega'),
  'data-testo-venduto': t('riservato.venduto'),
  ...Object.fromEntries(['nota', 'nota_account', 'fatto', 'tuo', 'libero', 'troppi', 'errore'].map((k) => [`data-avviso-${k.replace('_', '-')}`, t(`riservato.${k}`)])),
  'data-avviso-email': t('account.errore.email'),
  'data-prezzo-template': t('quadro.prezzo'),
});
