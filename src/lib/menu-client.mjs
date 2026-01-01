// The header's menu behind the "Menu" button (Nav.astro). It closes when one of its
// links is chosen: "Accedi" opens the sign-in popup over the page, so without this the
// menu was still open underneath once signed in (0.9.6-T1).

/**
 * @param {HTMLElement} toggle
 * @param {HTMLElement} list
 */
export function initMenu(toggle, list) {
  /** @param {boolean} aperto */
  function imposta(aperto) {
    toggle.setAttribute('aria-expanded', String(aperto));
    list.classList.toggle('nav-list--open', aperto);
    const etichetta = toggle.querySelector('[data-nav-etichetta]');
    if (etichetta) etichetta.textContent = (aperto ? toggle.dataset.labelClose : toggle.dataset.labelOpen) ?? '';
  }

  toggle.addEventListener('click', () => imposta(toggle.getAttribute('aria-expanded') !== 'true'));
  list.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('a')) imposta(false);
  });
  // Also when the popup was opened from somewhere else on the page.
  window.addEventListener('casa-di-marina:accesso', () => imposta(false));
}
