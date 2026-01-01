// Which of the end card's three choices has its description showing (0.5.5-T1,
// D160), without a DOM: the one under the mouse, then the one with the keyboard's
// focus, then `base`. One click, tap, Enter or Space always carries a choice out
// (D379), so a press is not handled here. percorso-client.mjs wires the events.

export const SCELTE_FINE = ['cambia', 'salva', 'manda'];

/**
 * @param {{ base?: string | null }} [opzioni] `base`: the choice described when none is pointed at (touch has no hover)
 */
export function creaFineScelte({ base = null } = {}) {
  let sopraId = null;
  let fuocoId = null;
  return {
    /** The choice whose description shows now, or null. */
    scelta: () => sopraId ?? fuocoId ?? base,
    /** A mouse enters a choice. */
    sopra(id) {
      sopraId = id;
    },
    /** The mouse leaves a choice. */
    fuori(id) {
      if (sopraId === id) sopraId = null;
    },
    /** A choice gets the keyboard focus (focus-visible). */
    fuoco(id) {
      fuocoId = id;
    },
    /** A choice loses the focus. */
    sfuoco(id) {
      if (fuocoId === id) fuocoId = null;
    },
  };
}
