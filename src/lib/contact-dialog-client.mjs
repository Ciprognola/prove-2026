import { ridaiFuoco } from './fuoco.mjs';

// Opens/closes the global contact `<dialog>` from the nav's "Contatti"
// link and the footer's "Contattami" (0.2-T17). With JS disabled the link is left alone and just
// navigates to /contatti — a `<dialog>` never shows itself without
// `.showModal()`, so none of this runs. `prefers-reduced-motion` needs no
// special handling here: `showModal()`/`close()` have no animation of
// their own; any open/close transition would be added in CSS, not here.
export function initContactDialog(root = document) {
  const dialog = root.querySelector('[data-contact-dialog]');
  if (!(dialog instanceof HTMLDialogElement)) return;

  const triggers = root.querySelectorAll('a[href="/contatti"]');
  const closeButton = dialog.querySelector('[data-contact-dialog-close]');
  let returnFocusTo = null;

  function open(event) {
    event.preventDefault();
    returnFocusTo = event.currentTarget;
    dialog.showModal();
  }

  function close() {
    dialog.close();
  }

  // Native <dialog> already returns focus roughly to where it was, but not
  // reliably across browsers — this makes the "closes → focus back on the
  // Contatti link" requirement explicit and consistent.
  dialog.addEventListener('close', () => {
    ridaiFuoco(returnFocusTo);
  });

  // A click that lands on the <dialog> element itself (not inside
  // .contact-dialog__panel) is a click on the ::backdrop.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });

  for (const trigger of triggers) trigger.addEventListener('click', open);
  if (closeButton) closeButton.addEventListener('click', close);
}
