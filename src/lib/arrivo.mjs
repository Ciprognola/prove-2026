// The end of the walk in from the hall, in "I miei quadri" (0.9.3-T3, D477): the paintings and their
// controls, unseen until now, come into focus (src/styles/arrivo.css).
const DURATA_MS = 1200;

export function svela(html = document.documentElement) {
  if (!html.classList.contains('arrivo-attesa')) return;
  html.classList.replace('arrivo-attesa', 'arrivo-sfuma');
  setTimeout(() => html.classList.remove('arrivo-sfuma'), DURATA_MS);
}
