/**
 * Gives the focus back to what opened a dialog. A link of the "Altro" panel is
 * gone by then (the dialog closed the panel): the footer's "Altro" gets it (0.9.2-T1).
 */
export function ridaiFuoco(el) {
  if (!(el instanceof HTMLElement)) return;
  const pannello = el.closest('[popover]');
  const chiuso = pannello && !pannello.matches(':popover-open');
  (chiuso ? document.querySelector(`[popovertarget="${pannello.id}"]`) : el)?.focus();
}
