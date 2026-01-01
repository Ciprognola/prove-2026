// The ways into Marina's diary (0.9-T2, D242): every link to it marked with
// `data-diario` notes where the visitor was, and the diary offers the way back
// (the contract is in docs/releases/0.9.md).
export const CHIAVE_DIARIO_DA = 'casa-di-marina.diario-da';

/**
 * The address the diary leads back to, or null when the visitor is already in it.
 * `n`: the painting in view, for a room whose address does not follow the walk.
 */
export function diarioDa({ pathname, search = '' }, n) {
  if (/^\/diario\/?$/.test(pathname)) return null;
  const query = new URLSearchParams(search);
  if (n) query.set('n', String(n));
  const testo = query.toString();
  return `${pathname}${testo ? `?${testo}` : ''}`;
}

/** Listens for the whole page, so an entry point only needs the attribute. */
export function initIngressiDiario() {
  document.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[data-diario]') : null;
    if (!link) return;
    const da = diarioDa(window.location, link.dataset.diarioN);
    if (!da) return;
    try {
      sessionStorage.setItem(CHIAVE_DIARIO_DA, da);
    } catch {
      // No storage: the diary leads back to the hall.
    }
  });
}
