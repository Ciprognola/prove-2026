// Shared tuning for the home brush reveal and the "Entra" transition
// (0.2-T10, 0.2-T12, 0.8-T7c). One config keeps both in step and gives the zoom
// focal point a single place to live.
export const HOME_REVEAL = {
  seed: 'home-esterno-reveal-v1',
  // Seconds (0.8-T7c, D346): the pencil; when the colour starts under it; the
  // colour; and, at its end, how long the pencil takes to fade.
  tempi: { linee: 4, coloreDa: 2.3, colore: 3.7, sfuma: 1.6 },
  // The pencil: its colour, and its thickness as a share of the picture's width, between two values in CSS px.
  matita: { colore: '#4a3f39', quota: 0.0011, minimo: 1.3, massimo: 2 },
  // The middle of the house in the picture (0..1): the garden and the colour spread from here.
  casa: { x: 0.5, y: 0.35 },
  // The corridors' geckos and butterflies on the first screen (0.8-T7, D350),
  // sketched with the house and coloured with it. Looks and gait are the
  // corridor's (src/data/corridoio-scena.json).
  animali: {
    colorateDa: 1, // seconds after the colour starts
    // Butterflies cross from left to right, one after the other, each on a
    // height of its own (`y`, in shares of the screen); `da` and `secondi`:
    // when each starts and how long it takes. A calmer wing beat than the corridor's.
    farfalle: {
      sizePx: { orizzontale: 58, verticale: 42 },
      waveAmpPx: { orizzontale: 16, verticale: 11 },
      waveHz: 0.28,
      flap: { hz: 2.6, irregularity: 0.2, closed: 0.3, halfOpen: 0.75, glideShare: 0.4 },
      voli: [
        { da: 0.2, secondi: 6.4, y: { orizzontale: 0.57, verticale: 0.5 }, colore: 2 },
        { da: 1.3, secondi: 6.4, y: { orizzontale: 0.2, verticale: 0.23 }, colore: 0 },
        { da: 2.3, secondi: 6.4, y: { orizzontale: 0.76, verticale: 0.72 }, colore: 1 },
      ],
    },
    // A gecko's length and the routes of its middle, in % of the picture's width
    // and height, measured on the Esterno master: a new master needs them again.
    // On a wide screen they climb the side wall, seen at an angle (`scorcio`
    // narrows them); a phone does not show it, so there they climb the front.
    // Each goes its own way and out of view: past the edge of the wall (`muri`),
    // so under the roof or round the corner, or before that off the screen.
    geco: 3.3,
    gechiDa: [0.5, 0.9], // seconds after the pencil starts; each then waits `attesaMs` and climbs
    muri: {
      orizzontale: [[13.1, 40], [15, 39.9], [39.8, 31.7], [39.8, 71.7], [13.1, 71.7]],
      verticale: [[39.8, 31.9], [41.7, 29.9], [60.9, 13.4], [75.8, 34], [77, 36.1], [76.4, 71.7], [39.8, 71.7]],
    },
    percorsi: {
      orizzontale: [
        { colore: 1, attesaMs: 1200, verso: 95, scorcio: 0.8, punti: [[26.2, 61], [25.8, 50.4], [24.1, 41.5], [11.1, 41.9]] },
        { colore: 0, attesaMs: 1500, verso: 110, scorcio: 0.8, punti: [[32, 58.2], [31, 50.4], [34.2, 43.1], [36.2, 28.2]] },
      ],
      verticale: [
        { colore: 1, attesaMs: 1200, verso: 95, scorcio: 1, punti: [[47.4, 47], [47.2, 37.5], [51.6, 29.3], [56.9, 27.1], [62.5, 21.3], [66.2, 15.5]] },
        { colore: 0, attesaMs: 1500, verso: 95, scorcio: 1, punti: [[70, 51], [69.2, 43.1], [70.8, 38.6], [80.6, 37.8]] },
      ],
    },
  },
  transitionSeconds: 1.5, // "Entra" zoom
  zoomBrightness: 2.6, // how far the zoom brightens before navigating
  // % position of the zoom's focal point on the screen.
  focal: { x: 47, y: 42 },
  // The object-position that crops the Esterno on narrow screens (0.8-T7b): on a
  // phone it keeps the gable's peak in view, so what is left still reads as a house.
  crop: { x: 62, y: 42 },
  // The Esterno master's real pixel dimensions (0.2-T15).
  sourceSize: { width: 5504, height: 3072 },
};
