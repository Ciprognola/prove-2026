// The "Salta a…" menu (0.3-T9, D47; a picture grid since 0.5.6-T2, D173): a
// modal dialog listing the room's paintings, each as its picture with its
// number and title (the filters inside it, D189, narrow the grid). The page renders one button per entry with the
// Italian labels of its states; this only sets the state, opens and closes
// the dialog, keeps Tab inside it and hands the choice back.
import { isChoosable } from './salta-a.mjs';

/**
 * Keeps Tab inside a modal dialog (a modal dialog alone lets it reach the
 * browser's own controls). `heading` is the dialog's title, focusable by
 * script only: Shift+Tab from it wraps to the last control.
 */
export function keepTabInside(dialog, heading) {
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    const focusable = [...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled)')].filter(
      (el) => !el.hidden && !el.closest('[hidden]') && el.getClientRects().length > 0,
    );
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === heading || !dialog.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  });
}

/**
 * `getEntries()` returns menuEntries() (salta-a.mjs) for the moment the menu
 * opens: the paintings that hang. A tile is matched to its entry by the room
 * number; a painting that doesn't hang (a filter is on) is a plain choosable
 * tile. `onOpen()` runs just before the dialog opens; `onChoose(posizione)`
 * runs after the dialog has closed, with the room number of the tile chosen.
 */
export function createSaltaMenu({ dialog, button, getEntries, onChoose, onOpen, progressive = false }) {
  const items = [...dialog.querySelectorAll('[data-salta-voce]')];
  const heading = dialog.querySelector('[data-salta-titolo]');
  const list = dialog.querySelector('[data-salta-lista]');
  const panel = dialog.querySelector('.salta-menu__panel');
  let chosen = null;

  // 0.5.6-T4 (D79): with a hundred tiles the browser's own lazy loading fetches
  // several screens of thumbnails on open. Each tile's picture is held without
  // an address until the tile is within one screen of what the list shows.
  const held = new Map();
  for (const li of items) {
    const parts = [];
    for (const el of li.querySelectorAll('picture source, picture img')) {
      for (const attr of ['srcset', 'src']) {
        if (!el.hasAttribute(attr)) continue;
        parts.push([el, attr, el.getAttribute(attr)]);
        el.removeAttribute(attr);
      }
    }
    if (parts.length) held.set(li, parts);
  }

  function releaseNear() {
    if (!dialog.open || held.size === 0) return;
    // The list scrolls on its own, or the whole panel does while the filters are open.
    const scroller = list && list.scrollHeight > list.clientHeight + 1 ? list : panel;
    const box = scroller.getBoundingClientRect();
    for (const [li, parts] of held) {
      if (li.hidden) continue;
      const r = li.getBoundingClientRect();
      if (r.bottom < box.top - box.height || r.top > box.bottom + box.height) continue;
      for (const [el, attr, value] of parts) el.setAttribute(attr, value);
      held.delete(li);
    }
  }

  function render() {
    const entries = new Map(getEntries().map((e) => [String(e.posizione), e]));
    for (const li of items) {
      const e = entries.get(li.dataset.posizione) ?? { state: progressive ? 'locked' : 'seen' };
      li.dataset.state = e.state;
      const choose = li.querySelector('[data-salta-scelta]');
      // The current painting is marked and cannot be chosen; a locked one
      // (the progressive unlock, off since D172) neither.
      choose.disabled = !isChoosable(e.state);
      const label = e.state === 'current' ? choose.dataset.labelAttuale : e.state === 'locked' ? choose.dataset.labelBloccata : choose.dataset.label;
      if (label) choose.setAttribute('aria-label', label);
      const qui = li.querySelector('[data-salta-qui]');
      if (qui) qui.hidden = e.state !== 'current';
      const chiusa = li.querySelector('[data-salta-chiusa]');
      if (chiusa) chiusa.hidden = e.state !== 'locked';
    }
  }

  function open() {
    if (dialog.open) return;
    render();
    onOpen?.();
    chosen = null;
    dialog.showModal();
    // The current painting in view, without moving the page behind.
    const current = items.find((li) => li.dataset.state === 'current');
    if (current && list) {
      list.scrollTop = Math.max(0, current.offsetTop - list.offsetTop - (list.clientHeight - current.offsetHeight) / 2);
    }
    releaseNear();
    heading?.focus();
  }

  function close() {
    if (dialog.open) dialog.close();
  }

  items.forEach((li) => {
    li.querySelector('[data-salta-scelta]')?.addEventListener('click', () => {
      chosen = Number(li.dataset.posizione);
      dialog.close();
    });
  });
  dialog.querySelector('[data-salta-chiudi]')?.addEventListener('click', close);
  // A click on the backdrop (the dialog itself, outside its panel) closes it.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  // Escape closes it (the browser's own `cancel`); focus goes back to the
  // button, then the choice, if any, starts.
  dialog.addEventListener('close', () => {
    button.focus();
    const posizione = chosen;
    chosen = null;
    if (posizione !== null) onChoose(posizione);
  });
  keepTabInside(dialog, heading);
  // More thumbnails as the list or the panel scrolls, a filter narrows the grid, or the filter section opens or closes.
  list?.addEventListener('scroll', releaseNear, { passive: true });
  panel?.addEventListener('scroll', releaseNear, { passive: true });
  for (const type of ['change', 'click']) dialog.addEventListener(type, () => requestAnimationFrame(releaseNear));

  return {
    open,
    close,
    get isOpen() {
      return dialog.open;
    },
  };
}
