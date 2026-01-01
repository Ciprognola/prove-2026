// Remembers, per browser, that a visitor has already seen the home reveal
// (0.2-T10). Wrapped in try/catch throughout: with storage blocked (private
// browsing, quota, a locked-down iframe), the reveal simply plays every time
// instead of throwing.
const STORAGE_KEY = 'casa-marina:home-reveal-seen';

function safeStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function hasSeenReveal(storage = safeStorage()) {
  if (!storage) return false;
  try {
    return storage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markRevealSeen(storage = safeStorage()) {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, '1');
  } catch {
    // Storage blocked or full: nothing to do, the reveal just plays again.
  }
}
