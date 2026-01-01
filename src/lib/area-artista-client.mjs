// The artist area in the browser (0.7-T1, D249, ADR-015). AreaArtistaLayout.astro
// starts it on every page of the area; the pages' own scripts import
// `areaAperta` and `apiArtista`.
//
// The page itself is a static file anyone can download: it holds no data. What
// protects the area is the Worker, which checks the role on every request; this
// module only shows the right view.
import { ricordaRuolo, sessioneSalvata, tokenAccesso, utenteSalvato } from './account-client.mjs';
import { componi } from './account.mjs';
import { vistaPerRisposta } from './area-artista.mjs';

/**
 * An answer that is not a success; `stato` 0 when the site was not reached,
 * `errore` the Worker's word, `quadro` the painting it names, `campi` its word
 * for each wrong field.
 */
export class ErroreArea extends Error {
  constructor(stato, errore, { quadro = null, campi = null } = {}) {
    super(errore ?? String(stato));
    this.stato = stato;
    this.errore = errore;
    this.quadro = quadro;
    this.campi = campi;
  }
}

let mostra = () => {};
let apri = () => {};

/** Resolves with { nome, ruolo } the first time the area opens on this page. */
export const areaAperta = new Promise((resolve) => {
  apri = resolve;
});

/**
 * A call to /api/artista/<path>; the parsed answer, or an ErroreArea. `body`: an
 * object is sent as JSON, a Blob as it is. When the session or the role is gone,
 * the page also changes to the view that says so. `file`: the answer is a file, returned as a Blob.
 * `keepalive`: the call goes on also when the page closes (at most 64 KB); then give the
 * `token` too, since a closing page has no time to look for it.
 */
export async function apiArtista(path, { method = 'GET', body, file = false, keepalive = false, token = null } = {}) {
  const mio = token ?? (await tokenAccesso());
  const headers = mio ? { Authorization: `Bearer ${mio}` } : {};
  const json = body !== undefined && !(body instanceof Blob);
  if (json) headers['Content-Type'] = 'application/json';
  let risposta;
  try {
    risposta = await fetch(`/api/artista/${path}`, { method, headers, body: json ? JSON.stringify(body) : body, cache: 'no-store', keepalive });
  } catch {
    throw new ErroreArea(0);
  }
  if (file && risposta.ok) return risposta.blob();
  const dati = await risposta.json().catch(() => null);
  if (risposta.ok) return dati;
  const vista = vistaPerRisposta({ stato: risposta.status, errore: dati?.errore });
  if (vista) mostra(vista);
  throw new ErroreArea(risposta.status, dati?.errore, { quadro: dati?.quadro, campi: dati?.campi });
}

export function initArea() {
  const root = document.querySelector('[data-area]');
  if (!root) return;
  const viste = [...root.querySelectorAll('[data-area-vista]')];
  mostra = (nome) => {
    for (const vista of viste) vista.hidden = vista.dataset.areaVista !== nome;
  };

  async function controlla() {
    if (!sessioneSalvata()) return mostra('fuori');
    try {
      const chi = await apiArtista('accesso');
      ricordaRuolo(utenteSalvato(), chi.ruolo);
      for (const el of root.querySelectorAll('[data-area-saluto]')) el.textContent = componi(el.dataset.areaSaluto, chi);
      for (const el of root.querySelectorAll('[data-area-ruoli]')) el.hidden = !el.dataset.areaRuoli.split(' ').includes(chi.ruolo);
      mostra('dentro');
      apri(chi);
    } catch (errore) {
      if (!(errore instanceof ErroreArea) || !vistaPerRisposta(errore)) mostra('errore');
    }
  }

  root.querySelector('[data-area-riprova]')?.addEventListener('click', () => {
    mostra('attesa');
    controlla();
  });
  // Signing in or out in the popup changes the page underneath.
  window.addEventListener('casa-di-marina:accesso', controlla);
  controlla();
}
