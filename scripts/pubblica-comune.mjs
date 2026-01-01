// Shared by the scripts that publish the artist area's changes (0.7-T4, ADR-013).

/**
 * A change that cannot be published, for a reason Marina can read: the change is
 * marked `rifiutata` and the others go on. `chiave` is a text of docs/copy-it.md
 * without the prefix `area.pubblica.rifiuto.`; `testo`, a sentence already made.
 */
export class ErroreModifica extends Error {
  constructor(chiave, { testo = null, valori = {} } = {}) {
    super(testo ?? chiave);
    this.chiave = chiave;
    this.testo = testo;
    this.valori = valori;
  }
}
