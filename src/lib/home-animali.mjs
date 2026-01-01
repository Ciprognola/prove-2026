// The geckos and butterflies of the first screen (0.8-T7, D350): where they
// are. Pure functions, no DOM. For the geckos the painted house is a flat wall
// in the cm of gechi.mjs, z to the right and h upwards from the bottom of the
// picture.

/**
 * The butterflies' crossing, for startPlan() of farfalle-passaggio-client.mjs:
 * each from the left edge to the right one in its own time, at its own height.
 */
export function pianoFarfalle(c, colours, orientamento, { width, height }, rng) {
  const size = c.sizePx[orientamento];
  return c.voli.map((v) => ({
    delayMs: v.da * 1000,
    spec: {
      dir: 1,
      y0: v.y[orientamento] * height,
      speed: (width + 2 * size) / v.secondi,
      size,
      seed: Math.floor(rng() * 2 ** 31),
      phase: rng() * Math.PI * 2,
      amp: c.waveAmpPx[orientamento],
      hz: c.waveHz,
      flap: c.flap,
      colours: colours[v.colore % colours.length],
    },
  }));
}

/**
 * The geckos' `percorsi` (home-reveal-config.mjs) in wall cm. A gecko is
 * `lengthCm` long and `geco` % of the picture's width, which gives the
 * picture's size in cm.
 */
export function gechiSulDipinto(geco, percorsi, lengthCm, sourceSize) {
  const larghezzaCm = (lengthCm * 100) / geco;
  const altezzaCm = (larghezzaCm * sourceSize.height) / sourceSize.width;
  const routes = percorsi.map((p) => ({
    points: p.punti.map(([x, y]) => ({ z: (x / 100) * larghezzaCm, h: (1 - y / 100) * altezzaCm })),
    waitMs: p.attesaMs,
    heading: (p.verso * Math.PI) / 180,
    colour: p.colore,
    scorcio: p.scorcio,
  }));
  return { larghezzaCm, altezzaCm, lengthCm, routes };
}

/** The CSS clip-path of a wall given in % of the picture, with the picture painted at `posto` (px). */
export function ritaglio(posto, muro) {
  return `polygon(${muro.map(([x, y]) => `${(posto.x + (x / 100) * posto.width).toFixed(1)}px ${(posto.y + (y / 100) * posto.height).toFixed(1)}px`).join(', ')})`;
}

/** The view gechi-client.mjs asks for, with the picture painted at `posto` (px) on a screen of `size`. */
export function vistaDipinto(posto, size, { larghezzaCm, altezzaCm, lengthCm, routes }) {
  const kx = posto.width / larghezzaCm;
  const ky = posto.height / altezzaCm;
  const px = (z, h) => [posto.x + z * kx, posto.y + (altezzaCm - h) * ky];
  // Each route keeps to its own wall: the nearest one tells how that wall is seen.
  const scorcio = (z) => {
    const lontano = (r) => Math.min(...r.points.map((p) => Math.abs(p.z - z)));
    return routes.reduce((a, b) => (lontano(b) < lontano(a) ? b : a)).scorcio;
  };
  return {
    project: (z, h) => [...px(z, h), 1000],
    picture: { left: 0, top: 0, right: size.width, bottom: size.height },
    occluders: [],
    marginPx: 0,
    nearCm: 1,
    env: { R: lengthCm / 2 },
    quad(z, h, R) {
      const s = R * scorcio(z);
      return [px(z - s, h + R), px(z + s, h + R), px(z + s, h - R), px(z - s, h - R)];
    },
    cameraZ: 0,
    moving: false,
  };
}
