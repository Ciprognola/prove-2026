// The gift-wrap in the browser (0.8-T3, D147, D168, D308), loaded only when there is
// a parcel. RegaloDialog.astro has the dialog and its look; the paper and the
// ribbon are drawn in CSS and SVG, a placeholder for the final asset. Opened once
// per account (`regalo_aperto_il`); afterwards the painting shows at once.
import { sessioneAccesso, utenteSalvato } from './account-client.mjs';
import { componi } from './account.mjs';
import { DURATA, mezzaCarta, regaloDelQuadro, strappo } from './regalo.mjs';

let quadri = null;
/** slug → its picture; a failed read is tried again next time. */
async function immagineQuadro(slug) {
  quadri ??= fetch('/regalo-quadri.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error('regalo'))));
  try {
    return (await quadri)[slug] ?? null;
  } catch {
    quadri = null;
    return null;
  }
}

/** The commission's preview: the page's policy lets no image load from another host, so it comes as data. */
async function immagineCommissione(id, chiama) {
  const { anteprima, tondo } = await chiama(`regalo?id=${encodeURIComponent(id)}`);
  const risposta = anteprima ? await fetch(anteprima) : null;
  return risposta?.ok ? { blob: await risposta.blob(), tondo } : null;
}

/**
 * Opens the parcel, or the painting when it was already unwrapped.
 * @param {{ tipo: 'acquisto' | 'commissione', id: string, offerta?: { id: string, quadro: string, titolo: string } | null, aperto?: boolean,
 *   chiama: (path: string, opzioni?: object) => Promise<any>, alAperto?: () => void, immagine?: { blob: Blob, tondo: boolean } | null }} regalo
 *   `immagine`: the preview, when this browser already has it
 */
export async function mostraRegalo({ tipo, id, offerta = null, aperto = false, chiama, alAperto = () => {}, immagine = null }) {
  const dialogo = document.querySelector('[data-regalo]');
  if (!dialogo || dialogo.open) return;
  const testi = JSON.parse(dialogo.dataset.regaloTesti);
  const tx = (chiave, valori) => componi(testi[`regalo.${chiave}`] ?? '', valori);
  const q = (nome) => dialogo.querySelector(`[data-regalo-${nome}]`);
  const [scena, img, pacco, titolo, testo, scarta] = ['scena', 'immagine', 'pacco', 'titolo', 'testo', 'scarta'].map(q);
  let url = null;
  let animazioni = [];
  let fine = false;

  const alt = () => (offerta ? null : tx('commissione.alt'));
  function racconta() {
    fine = true;
    titolo.textContent = tx(`${tipo}.titolo`, { titolo: offerta?.titolo });
    testo.textContent = img.hidden ? tx('senza_immagine') : tx(`${tipo}.testo`);
    scena.hidden = img.hidden;
    pacco.hidden = true;
    scarta.hidden = true;
  }

  // The picture is ready before the paper can be torn.
  titolo.textContent = tx(aperto ? `${tipo}.titolo` : 'titolo', { titolo: offerta?.titolo });
  testo.textContent = tx(aperto ? 'carico' : 'testo');
  scena.hidden = false;
  img.hidden = true;
  img.removeAttribute('src');
  pacco.hidden = aperto;
  scarta.hidden = aperto;
  scarta.disabled = true;
  scena.style.setProperty('--proporzione', '1');
  scena.classList.remove('regalo__scena--tondo');
  dialogo.showModal();
  titolo.focus();

  const chiuso = new Promise((resolve) => dialogo.addEventListener('close', resolve, { once: true }));
  chiuso.then(() => {
    animazioni.forEach((a) => a.cancel());
    scarta.onclick = null;
    pacco.onclick = null;
    if (url) URL.revokeObjectURL(url);
  });

  const trovata = immagine ?? (await (offerta ? immagineQuadro(offerta.quadro) : immagineCommissione(id, chiama)).catch(() => null));
  if (!dialogo.open) return;
  if (trovata) {
    if (trovata.blob) url = URL.createObjectURL(trovata.blob);
    img.alt = alt() ?? trovata.alt;
    img.src = url ?? trovata.src;
    try {
      await img.decode();
      if (!dialogo.open) return;
      scena.style.setProperty('--proporzione', String(img.naturalWidth / img.naturalHeight));
      scena.classList.toggle('regalo__scena--tondo', trovata.tondo);
      img.hidden = false;
    } catch {
      img.hidden = true;
    }
    if (!dialogo.open) return;
  }
  if (aperto) return racconta();

  // Until it is unwrapped the picture is told to nobody, a screen reader included.
  img.setAttribute('aria-hidden', 'true');
  scarta.disabled = false;
  if (document.activeElement === titolo) scarta.focus();

  async function apri() {
    if (scarta.disabled) return;
    scarta.disabled = true;
    pacco.onclick = null;
    // Stored in the background: if it fails, the parcel is simply still there next time.
    chiama('regalo', { method: 'POST', body: { tipo, id, ...(offerta ? { offerte: [offerta.id] } : {}) } }).then(alAperto, () => {});
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) await scartaPiano();
    if (!dialogo.open || fine) return;
    img.removeAttribute('aria-hidden');
    racconta();
    titolo.focus();
  }

  async function scartaPiano() {
    const muovi = (nodo, passi, duration, delay = 0, easing = 'ease-in') => {
      const a = nodo.animate(passi, { duration, delay, easing, fill: 'forwards' });
      animazioni.push(a);
      return a.finished.catch(() => {});
    };
    const { fiocco, nastri, carta } = DURATA;
    const parte = (nome) => pacco.querySelector(`[data-parte="${nome}"]`);
    await Promise.all([
      muovi(parte('cappio-sinistro'), [{ transform: 'none' }, { transform: 'rotate(-40deg) scale(0)' }], fiocco),
      muovi(parte('cappio-destro'), [{ transform: 'none' }, { transform: 'rotate(40deg) scale(0)' }], fiocco),
      muovi(parte('nodo'), [{ opacity: 1 }, { opacity: 0 }], fiocco / 2, fiocco / 2),
      muovi(parte('code'), [{ transform: 'none', opacity: 1 }, { transform: 'translateY(60%)', opacity: 0 }], fiocco, fiocco / 3),
    ]);
    await Promise.all([
      muovi(parte('nastro-verticale'), [{ transform: 'none', opacity: 1 }, { opacity: 1, offset: 0.6 }, { transform: 'translateY(130%) rotate(4deg)', opacity: 0 }], nastri),
      muovi(parte('nastro-orizzontale'), [{ transform: 'none', opacity: 1 }, { opacity: 1, offset: 0.6 }, { transform: 'translateX(130%) rotate(-3deg)', opacity: 0 }], nastri, nastri / 5),
    ]);
    const via = (verso) => [
      { transform: 'none', opacity: 1 },
      { transform: `translateX(${verso * 6}%) rotate(${verso * 2}deg)`, opacity: 1, offset: 0.3 },
      { transform: `translate(${verso * 75}%, 25%) rotate(${verso * 22}deg)`, opacity: 0 },
    ];
    await Promise.all([muovi(parte('carta-sinistra'), via(-1), carta), muovi(parte('carta-destra'), via(1), carta)]);
  }

  const bordo = strappo();
  for (const lato of ['sinistra', 'destra']) pacco.querySelector(`[data-parte="carta-${lato}"]`).style.clipPath = mezzaCarta(lato, bordo);
  scarta.onclick = apri;
  pacco.onclick = apri;
}

/** On a sent painting reopened in "Dimmi il tuo quadro": when it is paid, its parcel opens by itself, once (D168). */
export async function offriRegaloSalvato(record, ancoraQui) {
  const utente = utenteSalvato();
  if (!utente || !record?.richiesta) return;
  const chiama = async (path, { method = 'GET', body } = {}) => {
    const sessione = await sessioneAccesso();
    if (sessione?.user.id !== utente) throw new Error('accesso');
    const risposta = await fetch(`/api/account/${path}`, { method, headers: { Authorization: `Bearer ${sessione.access_token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body), cache: 'no-store' });
    if (!risposta.ok) throw new Error('regalo');
    return risposta.json();
  };
  const r = regaloDelQuadro(record, await chiama('richieste'), utente);
  // Not over something else the visitor has opened meanwhile.
  if (!r || !ancoraQui() || document.querySelector('dialog[open]')) return;
  await mostraRegalo({ tipo: 'commissione', id: r.id, chiama, immagine: { blob: record.immagine, tondo: record.forma === 'tondo' } });
}
