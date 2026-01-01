// The gift box (0.8-T3, 0.9.2-T7, D147, D168, D308, D460): pure pieces, no DOM. Used by the
// Worker, the buyer's request page and the box itself (regalo-client.mjs).

/** What arrives in a gift box: take one out and its orders have none. */
export const CON_REGALO = ['acquisto', 'commissione'];

/**
 * The gift box of something sold: `viaggio` while it is on its way or ready to be handed over,
 * `chiuso` once it has arrived, `aperto` after its owner opened it; null before it leaves.
 * @param {'acquisto' | 'commissione'} tipo
 * @param {{ stato?: string, regalo_aperto_il?: string | null, spedizioni?: { stato: string } | null }} cosa
 */
export function regaloDi(tipo, cosa) {
  if (!CON_REGALO.includes(tipo) || cosa.stato !== 'pagata') return null;
  const passo = cosa.spedizioni?.stato;
  if (passo === 'spedita' || passo === 'pronta') return 'viaggio';
  return passo === 'consegnata' ? (cosa.regalo_aperto_il ? 'aperto' : 'chiuso') : null;
}

/** The opening, in ms from the press: the box shakes, the lid flies, the painting jumps out, the box leaves. */
export const TEMPI = { scossa: 750, coperchio: 850, salto: 850, posa: 800, coriandoli: 1500 };

/**
 * Where the painting is inside the box and at the top of its jump, as a shift from its own place
 * (px, down is positive) and a scale. All sizes are in px; `y` is from the top of the scene.
 * @param {{ quadro: { l: number, a: number, y: number }, scatola: { l: number, a: number, y: number } }} misure
 *   `l` and `a`: width and height; `y`: the top
 * @param {number} orlo where the rim is on the box, 0 at its top and 1 at its foot
 */
export function salto({ quadro, scatola }, orlo) {
  const centro = quadro.y + quadro.a / 2;
  const rim = scatola.y + scatola.a * orlo;
  const alta = scatola.a * (1 - orlo);
  const dentro = Math.min((scatola.l * 0.66) / quadro.l, (alta * 0.7) / quadro.a);
  const fuori = Math.max(dentro, Math.min(0.8, (rim * 0.95) / quadro.a, (scatola.l * 0.95) / quadro.l));
  return {
    dentro: { y: rim + alta * 0.48 - centro, scala: dentro },
    fuori: { y: rim - (quadro.a * fuori) / 2 + alta * 0.06 - centro, scala: fuori },
  };
}

/**
 * The paper bits that burst out with the lid: where each lands from the rim, in box widths, its
 * turn in degrees, its delay in ms and its colour (an index). The same `seme` gives the same burst.
 */
export function coriandoli(quanti = 26, seme = 7) {
  let stato = seme;
  const caso = () => (stato = (stato * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: quanti }, (_, i) => ({
    x: ((i + caso()) / quanti - 0.5) * 2.4,
    su: 0.45 + caso() * 0.65,
    giu: 0.35 + caso() * 0.5,
    gira: (caso() - 0.5) * 1080,
    attesa: Math.round(caso() * 120),
    colore: i % 5,
  }));
}

/** The paid commission of a painting saved in this browser that has arrived and that nobody has opened yet, or null. */
export function regaloDelQuadro(record, richieste, utente) {
  if (record?.stato !== 'inviato' || !record.richiesta || !utente || (record.utente && record.utente !== utente)) return null;
  return (Array.isArray(richieste) ? richieste : []).find((r) => r.tipo === 'commissione' && r.id_browser === record.richiesta && r.regalo === 'chiuso') ?? null;
}
