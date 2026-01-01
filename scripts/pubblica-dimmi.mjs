// The "Dimmi il tuo quadro" part of the publishing lane (0.7-T5, ADR-013): one
// row of `modifiche_contenuti` with `tipo` "impostazioni-dimmi" → the new text of
// its data file, or the reason it is refused. `preparaDimmi` is pure;
// `applicaDimmi`, the one scripts/pubblica-contenuti.mjs calls, reads and writes
// the file. The Worker has checked the values already; they
// are checked again here because the row, not the Worker, is what is published.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ID_RISERVATI, validateTecnicheAltre } from '../src/lib/tecniche-altre.mjs';
import {
  componiConfiguratore,
  componiTecnicheAltre,
  erroriConfiguratore,
  erroriTecnicheAltre,
  parteConfiguratore,
  parteTecnicheAltre,
  uguali,
  versioneDi,
} from '../src/lib/editor-dimmi.mjs';
import { ErroreModifica } from './pubblica-comune.mjs';

export const FILE_DIMMI = {
  configuratore: 'src/data/dimmi-configuratore.json',
  'tecniche-altre': 'src/data/tecniche-altre.json',
};

/** The file's text in the layout it is kept in: one line per canvas, technique and method. */
export function testoDimmi(dati) {
  const riga = (o) => `{ ${Object.entries(o).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ')} }`;
  const campi = Object.entries(dati).map(([k, v]) => {
    const valore = Array.isArray(v) ? `[\n${v.map((o) => `    ${riga(o)}`).join(',\n')}\n  ]` : JSON.stringify(v);
    return `  ${JSON.stringify(k)}: ${valore}`;
  });
  return `{\n${campi.join(',\n')}\n}\n`;
}

const NON_VALIDA = 'Le impostazioni non sono valide.';

/**
 * @param {{ chiave: string, dati: object }} riga
 * @param {object} attuale the parsed current file on the branch
 * @returns {{ file: string, testo: string } | { rifiuto: string }}
 */
export function preparaDimmi({ chiave, dati }, attuale) {
  if (!Object.hasOwn(FILE_DIMMI, chiave)) return { rifiuto: NON_VALIDA };
  if (versioneDi(dati) <= versioneDi(attuale)) return { rifiuto: 'Nel frattempo le impostazioni sono cambiate: ripeti la modifica.' };
  let nuovo = null;
  try {
    if (chiave === 'configuratore') {
      const parte = parteConfiguratore(dati);
      if (erroriConfiguratore(parte, { massimo: attuale.massimo ?? null }).length === 0) nuovo = componiConfiguratore(attuale, parte);
    } else {
      const attuali = new Set(attuale.tecniche.map((t) => t.id));
      const voci = parteTecnicheAltre(dati);
      if (erroriTecnicheAltre(voci).length === 0 && validateTecnicheAltre(dati, { riservati: [...ID_RISERVATI, 'altra'] }).length === 0) {
        nuovo = componiTecnicheAltre(attuale, voci.map((v) => (attuali.has(v.id) ? v : { ...v, id: null })));
      }
    }
  } catch {
    nuovo = null;
  }
  if (!nuovo) return { rifiuto: NON_VALIDA };
  nuovo.versione = dati.versione;
  // What she may not change must be as it is on the branch, and nothing may be extra.
  if (!uguali(nuovo, dati)) return { rifiuto: NON_VALIDA };
  return { file: FILE_DIMMI[chiave], testo: testoDimmi(nuovo) };
}

/**
 * Writes the change into the checkout.
 * @param {{ chiave: string, dati: object }} riga
 * @param {{ radice: string }} ctx
 * @throws {ErroreModifica} when it cannot be published
 */
export function applicaDimmi(riga, { radice }) {
  if (!Object.hasOwn(FILE_DIMMI, riga.chiave)) throw new ErroreModifica(null, { testo: NON_VALIDA });
  const attuale = JSON.parse(readFileSync(join(radice, FILE_DIMMI[riga.chiave]), 'utf8'));
  // Already there: a run that pushed and stopped before it could say so.
  if (uguali(attuale, riga.dati)) return;
  const esito = preparaDimmi(riga, attuale);
  if (esito.rifiuto) throw new ErroreModifica(null, { testo: esito.rifiuto });
  writeFileSync(join(radice, esito.file), esito.testo);
}
