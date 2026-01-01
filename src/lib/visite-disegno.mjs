// How the visit counts are drawn, for the gestore's home and for "Visite"
// (0.8-T11, D349): the numbers, the comparison, the columns and the rows with a
// bar. The look is src/styles/area-visite.css. Everything enters the page as text.
import { componi } from './account.mjs';
import { confronto, tettoScala } from './visite.mjs';

/** @param {Record<string, string>} testi the `area.visite.*` strings */
export function creaDisegno(testi) {
  const tx = (chiave, valori) => componi(testi[`area.visite.${chiave}`] ?? '', valori);
  const numero = (n) => n.toLocaleString('it-IT');
  const formato = (quando, opzioni) => new Intl.DateTimeFormat('it-IT', { timeZone: 'UTC', ...opzioni }).format(Date.parse(`${quando.length === 7 ? `${quando}-01` : quando}T00:00:00Z`));
  const intera = (giorno) => formato(giorno, { day: 'numeric', month: 'long', year: 'numeric' });
  const lunga = (quando) => formato(quando, quando.length === 7 ? { month: 'long', year: 'numeric' } : { weekday: 'long', day: 'numeric', month: 'long' });
  const corta = (quando) => formato(quando, quando.length === 7 ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' });

  function el(nome, classe, ...figli) {
    const nodo = document.createElement(nome);
    if (classe) nodo.className = classe;
    nodo.append(...figli.filter((f) => f !== null));
    return nodo;
  }

  /** What moved since the days before; the numbers are words too, never only an arrow. */
  function confrontoIn(riga, n, prima) {
    const { verso, differenza, percento } = confronto(n, prima);
    riga.dataset.verso = verso;
    const quanto = percento === null ? numero(differenza) : `${numero(differenza)} (${percento}%)`;
    riga.replaceChildren(el('strong', '', tx(`confronto.${verso}`, { n: quanto })));
    if (verso !== 'pari') riga.append(el('span', '', tx('confronto.prima', { n: numero(prima) })));
  }

  /** The columns with their scale and dates; a finger or the mouse on a column says its number. */
  function grafico(colonne) {
    const tetto = tettoScala(Math.max(...colonne.map((c) => c.n)));
    const scala = el('div', 'visite__scala', ...[tetto, tetto / 2, 0].map((n) => el('span', '', numero(n))));
    const fumetto = el('span', 'visite__fumetto');
    fumetto.hidden = true;
    const barre = colonne.map(({ n }) => {
      const barra = el('i');
      barra.style.height = `${(n / tetto) * 100}%`;
      return el('span', 'visite__colonna', barra);
    });
    const area = el('div', 'visite__colonne', ...barre, fumetto);
    const scegli = (indice) => {
      barre.forEach((b, i) => b.toggleAttribute('data-scelta', i === indice));
      fumetto.hidden = indice < 0;
      if (indice < 0) return;
      const { quando, n } = colonne[indice];
      fumetto.replaceChildren(el('strong', '', numero(n)), ` · ${lunga(quando)}`);
      const centro = barre[indice].offsetLeft + barre[indice].offsetWidth / 2;
      fumetto.style.left = `${Math.max(0, Math.min(area.clientWidth - fumetto.offsetWidth, centro - fumetto.offsetWidth / 2))}px`;
    };
    const sotto = (event) => scegli(Math.min(barre.length - 1, Math.max(0, Math.floor(((event.clientX - area.getBoundingClientRect().left) / area.clientWidth) * barre.length))));
    area.addEventListener('pointermove', sotto);
    area.addEventListener('pointerdown', sotto);
    area.addEventListener('pointerleave', (event) => {
      if (event.pointerType === 'mouse') scegli(-1); // after a tap it stays
    });
    const date = colonne.length > 4 ? [colonne[0], colonne[Math.floor((colonne.length - 1) / 2)], colonne.at(-1)] : [colonne[0], colonne.at(-1)];
    return [scala, area, el('div', 'visite__date-grafico', ...date.map((c) => el('span', '', corta(c.quando))))];
  }

  /** `foto`: the list shows a picture beside each row, or its empty place. */
  function riga({ n, richieste = 0 }, massimo, { nome, nota, unita, foto }) {
    const barra = el('i');
    barra.style.width = `${(n / massimo) * 100}%`;
    barra.toggleAttribute('data-zero', n === 0);
    const testo = el(
      'span',
      'visite__nome',
      nome,
      nota ? el('small', '', nota) : null,
      richieste > 0 ? el('span', 'visite__porta', el('span', '', richieste === 1 ? tx('porta.una') : tx('porta.tante', { n: numero(richieste) }))) : null,
    );
    const quanti = el('span', 'visite__quanti', numero(n));
    quanti.title = tx(`unita.${unita}`);
    const traccia = el('span', 'visite__barra', barra);
    traccia.setAttribute('aria-hidden', 'true');
    let figura = null;
    if (foto) {
      figura = el('img');
      figura.src = foto;
      figura.alt = '';
      figura.loading = 'lazy';
    } else if (foto === null) figura = el('span', 'visite__senza-foto');
    return el('li', `visite__riga${figura ? ' visite__riga--foto' : ''}`, figura, testo, quanti, traccia);
  }

  /** The name a source, a painting or a page is shown with. */
  const nomeFonte = (chiave) => ({ nome: tx(`fonte.${chiave}`) || tx(`sito.${chiave}`) || chiave, nota: tx(`fonte.${chiave}.nota`), unita: 'visite' });

  return { tx, el, numero, intera, lunga, confrontoIn, grafico, riga, nomeFonte };
}
