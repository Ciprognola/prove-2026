// The gift box in the browser (0.8-T3, 0.9.2-T7, D147, D168, D308, D460), loaded only when
// there is one. RegaloDialog.astro has the dialog and the drawing. The lid flies off and the
// painting jumps out. Opened once per account (`regalo_aperto_il`); afterwards the painting
// shows at once, with a button to see the opening again.
import { sessioneAccesso, utenteSalvato } from './account-client.mjs';
import { componi } from './account.mjs';
import { TEMPI, coriandoli, regaloDelQuadro, salto } from './regalo.mjs';

/** The rim of the box in its drawing (RegaloDialog.astro): 102 of 240. */
const ORLO = 102 / 240;
const COLORI = ['accent', 'glow', 'leaf', 'terracotta', 'sky'];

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
 * Opens the box, or the painting when it was already opened.
 * @param {{ tipo: 'acquisto' | 'commissione', id: string, offerta?: { id: string, quadro: string, titolo: string } | null, stato?: 'viaggio' | 'chiuso' | 'aperto',
 *   chiama: (path: string, opzioni?: object) => Promise<any>, alAperto?: () => void, immagine?: { blob: Blob, tondo: boolean } | null }} regalo
 *   `stato`: from regalo.mjs; opening one still on its way (`viaggio`) says that it arrived (D461). `alAperto`: once it is
 *   stored and the dialog is closed. `immagine`: the preview, when this browser already has it
 */
export async function mostraRegalo({ tipo, id, offerta = null, stato = 'chiuso', chiama, alAperto = () => {}, immagine = null }) {
  const dialogo = document.querySelector('[data-regalo]');
  if (!dialogo || dialogo.open) return;
  const testi = JSON.parse(dialogo.dataset.regaloTesti);
  const tx = (chiave, valori) => componi(testi[`regalo.${chiave}`] ?? '', valori);
  const q = (nome) => dialogo.querySelector(`[data-regalo-${nome}]`);
  const [scena, img, pacco, titolo, testo, scarta, ancora, pezzi] = ['scena', 'immagine', 'pacco', 'titolo', 'testo', 'scarta', 'ancora', 'coriandoli'].map(q);
  const fermo = matchMedia('(prefers-reduced-motion: reduce)');
  const aperto = stato === 'aperto';
  const via = stato === 'viaggio' ? 'viaggio.' : '';
  let url = null;
  let animazioni = [];

  /** `chiusa`: the box waits; `apre`: it is opening; neither: the painting. */
  const vesti = (come) => {
    for (const c of ['chiusa', 'apre']) scena.classList.toggle(`regalo__scena--${c}`, c === come);
    dialogo.classList.toggle('regalo--apre', come === 'apre');
    pacco.hidden = come === null;
  };
  const pulisci = () => {
    animazioni.forEach((a) => a.cancel());
    animazioni = [];
    pezzi.replaceChildren();
  };

  function racconta() {
    vesti(null);
    titolo.textContent = tx(`${tipo}.titolo`, { titolo: offerta?.titolo });
    testo.textContent = img.hidden ? tx('senza_immagine') : tx(`${tipo}.testo`);
    scena.hidden = img.hidden;
    scarta.hidden = true;
    ancora.hidden = img.hidden || fermo.matches;
  }

  // The picture is ready before the box can be opened.
  titolo.textContent = aperto ? tx(`${tipo}.titolo`, { titolo: offerta?.titolo }) : tx(`${via}titolo`);
  testo.textContent = tx(aperto ? 'carico' : `${via}testo`);
  scarta.textContent = tx(`${via}scarta`);
  scena.hidden = false;
  img.hidden = true;
  img.removeAttribute('src');
  img.removeAttribute('aria-hidden');
  vesti(aperto ? null : 'chiusa');
  scarta.hidden = aperto;
  scarta.disabled = true;
  ancora.hidden = true;
  scena.style.setProperty('--proporzione', '1');
  scena.classList.remove('regalo__scena--tondo');
  scena.classList.toggle('regalo__scena--sola', aperto);
  dialogo.showModal();
  titolo.focus();

  let salvato = Promise.resolve(false);
  dialogo.addEventListener(
    'close',
    () => {
      pulisci();
      dialogo.classList.remove('regalo--apre');
      scarta.onclick = pacco.onclick = ancora.onclick = null;
      if (url) URL.revokeObjectURL(url);
      salvato.then((si) => si && alAperto());
    },
    { once: true },
  );

  const trovata = immagine ?? (await (offerta ? immagineQuadro(offerta.quadro) : immagineCommissione(id, chiama)).catch(() => null));
  if (!dialogo.open) return;
  if (trovata) {
    if (trovata.blob) url = URL.createObjectURL(trovata.blob);
    img.alt = offerta ? trovata.alt : tx('commissione.alt');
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
  ancora.onclick = async () => {
    ancora.hidden = true;
    scena.classList.remove('regalo__scena--sola');
    titolo.focus();
    await salta();
    if (dialogo.open) racconta();
  };
  if (aperto) return racconta();

  // Until it is opened the picture is told to nobody, a screen reader included.
  img.setAttribute('aria-hidden', 'true');
  scarta.disabled = false;
  if (document.activeElement === titolo) scarta.focus();

  async function apri() {
    if (scarta.disabled) return;
    scarta.disabled = true;
    pacco.onclick = null;
    // Stored in the background: if it fails, the box is simply still there next time.
    salvato = chiama('regalo', { method: 'POST', body: { tipo, id, ...(offerta ? { offerte: [offerta.id] } : {}) } }).then(() => true, () => false);
    if (!fermo.matches) await salta();
    if (!dialogo.open) return;
    img.removeAttribute('aria-hidden');
    racconta();
    titolo.focus();
  }

  /** The opening, on one clock (TEMPI). Without a picture the box opens on the light alone. */
  async function salta() {
    pulisci();
    vesti('apre');
    const parte = (nome) => scena.querySelector(`[data-parte="${nome}"]`);
    const muovi = (nodo, passi, { dura, dopo = 0, easing = 'linear' }) => animazioni.push(nodo.animate(passi, { duration: dura, delay: dopo, easing, fill: 'both' }));
    const { scossa, coperchio, salto: su, posa } = TEMPI;

    // It shakes harder and harder, then crouches.
    const trema = [0, -2, 2, -3, 3, -4, 4].map((g, i) => ({ transform: `rotate(${g}deg)`, offset: i * 0.11 }));
    const molla = [...trema, { transform: 'scale(1.07, 0.88)', offset: 0.88, easing: 'ease-in' }, { transform: 'none' }];
    muovi(parte('scatola'), molla, { dura: scossa });
    // The lid shakes with the box, then flies.
    muovi(
      parte('coperchio'),
      [
        ...molla.slice(0, -1).map((p) => ({ ...p, offset: (p.offset * scossa) / (scossa + coperchio), transform: p.transform.startsWith('scale') ? 'translateY(26%) scale(1.07, 0.9)' : p.transform })),
        { transform: 'none', opacity: 1, offset: scossa / (scossa + coperchio), easing: 'cubic-bezier(0.15, 0.7, 0.4, 1)' },
        { transform: 'translate(52%, -185%) rotate(48deg)', opacity: 1, offset: 0.74, easing: 'ease-in' },
        { transform: 'translate(84%, -130%) rotate(95deg)', opacity: 0 },
      ],
      { dura: scossa + coperchio },
    );
    muovi(parte('luce'), [{ opacity: 0, transform: 'scale(0.3)' }, { opacity: 1, transform: 'scale(1)', offset: 0.35 }, { opacity: 0, transform: 'scale(1.1)' }], { dura: su + posa, dopo: scossa });

    // The painting: up from behind the front of the box, a moment in the air, then to its place.
    const [s, b, d] = [scena, parte('davanti'), parte('quadro')].map((n) => n.getBoundingClientRect());
    const { dentro, fuori } = salto({ quadro: { l: d.width, a: d.height, y: d.top - s.top }, scatola: { l: b.width, a: b.height, y: b.top - s.top } }, ORLO);
    const a = ({ y, scala }, gira = 0, dy = 0) => `translateY(${y + dy}px) rotate(${gira}deg) scale(${scala})`;
    const t = su + posa;
    muovi(
      parte('quadro'),
      [
        { transform: a(dentro), opacity: 0, offset: 0 },
        { transform: a(dentro), opacity: 1, offset: 0.001, easing: 'cubic-bezier(0.2, 0.8, 0.35, 1)' },
        { transform: a(fuori, -7, -14), offset: (su * 0.68) / t, easing: 'ease-in-out' },
        { transform: a(fuori, 4), offset: su / t, easing: 'cubic-bezier(0.3, 0, 0.3, 1)' },
        { transform: 'translateY(0) rotate(-1.5deg) scale(1.04)', offset: (su + posa * 0.66) / t, easing: 'ease-in-out' },
        { transform: 'translateY(0) rotate(0deg) scale(1)', opacity: 1 },
      ],
      { dura: t, dopo: scossa },
    );
    // The box kicks back when the painting leaves, then goes down out of the way.
    const lascia = [
      { transform: 'none', opacity: 1, offset: 0 },
      { transform: 'scale(0.96, 1.05)', offset: 0.1 },
      { transform: 'scale(1.03, 0.96)', offset: 0.24 },
      { transform: 'none', opacity: 1, offset: su / t, easing: 'ease-in' },
      { transform: 'translateY(45%) scale(0.92)', opacity: 0, offset: (su + posa * 0.55) / t },
      { transform: 'translateY(45%) scale(0.92)', opacity: 0 },
    ];
    for (const nome of ['davanti', 'dietro']) {
      parte(nome).style.transformOrigin = '50% 92%';
      muovi(parte(nome), lascia, { dura: t, dopo: scossa });
    }

    const orlo = b.top - s.top + b.height * ORLO;
    for (const c of coriandoli()) {
      const pezzo = document.createElement('span');
      pezzo.style.top = `${orlo}px`;
      pezzo.style.setProperty('--colore', `var(--color-${COLORI[c.colore]})`);
      pezzi.append(pezzo);
      const [x, y] = [c.x * b.width * 0.75, c.su * b.height];
      muovi(
        pezzo,
        [
          { transform: 'none', opacity: 1, easing: 'cubic-bezier(0.1, 0.7, 0.4, 1)' },
          { transform: `translate(${x * 0.8}px, ${-y}px) rotate(${c.gira * 0.5}deg)`, opacity: 1, offset: 0.4, easing: 'cubic-bezier(0.5, 0, 0.8, 0.6)' },
          { transform: `translate(${x}px, ${c.giu * b.height}px) rotate(${c.gira}deg)`, opacity: 0 },
        ],
        { dura: TEMPI.coriandoli, dopo: scossa + c.attesa },
      );
    }
    await Promise.all(animazioni.map((x) => x.finished.catch(() => {})));
    pulisci();
  }

  scarta.onclick = apri;
  pacco.onclick = apri;
}

/** On a sent painting reopened in "Dimmi il tuo quadro": when it has arrived, its gift box shows by itself, once (D168, D460). */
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
