// Lights the stars of Stelle.astro (0.9.1-T2, D385).

/**
 * Lights the first `accese` stars. The ones after `da` glow, one after the other; without
 * `da`, the ones that were not lit before.
 * @param {Element | null} root where the stars are
 * @param {number} accese
 * @param {number} [da]
 */
export function accendi(root, accese, da) {
  const stelle = root?.querySelector('[data-stelle]');
  if (!stelle) return;
  const prima = da ?? Number(stelle.dataset.accese);
  stelle.dataset.accese = String(accese);
  [...stelle.querySelectorAll('svg')].forEach((stella, i) => {
    stella.toggleAttribute('data-accesa', i < accese);
    // Only a star that has just been lit moves, and one still glowing goes on.
    if (i >= accese || da !== undefined) stella.removeAttribute('data-nuova');
    if (i < prima || i >= accese) return;
    stella.getBoundingClientRect(); // so the glow starts again when the popup opens again
    stella.style.setProperty('--turno', String(i - prima));
    stella.setAttribute('data-nuova', '');
  });
}

/** `chiuse`: no other star can be lit any more, so the ones still off are not shown (D402). */
export const chiudiSpente = (root, chiuse) => root?.querySelector('[data-stelle]')?.toggleAttribute('data-chiuse', chiuse);
