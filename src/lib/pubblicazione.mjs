// The state of a saved change as Marina sees it (0.7-T4, ADR-013). Pure.
// The labels are `area.pubblica.stato.<state>` in docs/copy-it.md.

export const STATI_MOSTRATI = ['attesa', 'corso', 'costruzione', 'online', 'rifiutata'];

/**
 * A published change is on `dev` or `main`, but the site shows it only once
 * Cloudflare has rebuilt it. This build has it when it was made from the
 * change's own commit or from a later one.
 * @param {{ stato: string, commit_sha?: string | null, aggiornata_il?: string }} riga a row of `modifiche_contenuti`
 * @param {{ sha?: string | null, data?: string | null }} build the commit this site was built from
 * @returns {'attesa' | 'corso' | 'costruzione' | 'online' | 'rifiutata'}
 */
export function statoMostrato(riga, build = {}) {
  if (riga.stato === 'rifiutata') return 'rifiutata';
  if (riga.stato === 'in-corso') return 'corso';
  if (riga.stato !== 'pubblicata') return 'attesa';
  if (build.sha && riga.commit_sha === build.sha) return 'online';
  // `aggiornata_il` is written right after the push, so a later commit contains it.
  return Date.parse(build.data ?? '') >= Date.parse(riga.aggiornata_il ?? '') ? 'online' : 'costruzione';
}

/** True while the change can still move by itself, so the page should look again. */
export const inMovimento = (mostra) => mostra === 'attesa' || mostra === 'corso' || mostra === 'costruzione';
