// The diary editor in the browser (0.9-T12, D363, ADR-013): the pages in order,
// the form of one page in a dialog, moving the pages, and the state of what was
// saved. The rules are in editor-diario.mjs, shared with the Worker, which checks
// everything again. The page is src/pages/area-artista/diario.astro.
import { componi } from './account.mjs';
import { ErroreArea, apiArtista, areaAperta } from './area-artista-client.mjs';
import { LIMITI_DIARIO, PAGINA_NUOVA, paginaCambiata, paginaVuota, applicaPagina, validaPagina } from './editor-diario.mjs';
import { FORMATI_FOTO, MAX_BYTE_FOTO, paragrafi } from './editor-quadri.mjs';
import { BYTE_INTESTAZIONE, riconosci } from './foto-formati.mjs';
import { inMovimento } from './pubblicazione.mjs';

const RIGUARDA_MS = 20000;
/** A page left open does not ask for ever. */
const RIGUARDA_MAX = 180;
const LATO_ANTEPRIMA = 900;
const SU = 'M12 19V5M6 11l6-6 6 6';
const GIU = 'M12 5v14M6 13l6 6 6-6';
const APRI = 'M9 5l7 7-7 7';
const PENNA = 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3';

export function initEditorDiario() {
  const root = document.querySelector('[data-editor-diario]');
  if (!root) return;
  const $ = (nome) => root.querySelector(`[data-${nome}]`);
  const testi = JSON.parse(root.dataset.testi);
  const t = (chiave, valori) => componi(testi[`area.diario.${chiave}`], valori);
  const dialogo = $('dialogo');
  const form = $('form');
  const campi = form.elements;

  let pagine = [];
  let modifiche = [];
  let modificheVive = false;
  /** The ids as she is moving them, or null when she is not. */
  let ordine = null;
  /** What the open form is about: { pagina, foto, inizio }; `pagina` null: a new one. A photo: { file | percorso, invia, url, didascalia, alt }. */
  let aperto = null;
  let occupato = false;
  let giri = 0;
  let timer = 0;

  const el = (tag, props = {}, ...figli) => {
    const nodo = Object.assign(document.createElement(tag), props);
    nodo.append(...figli);
    return nodo;
  };
  const icona = (d) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: 22, height: 22, 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(k, v);
    svg.append(document.createElementNS('http://www.w3.org/2000/svg', 'path'));
    svg.firstChild.setAttribute('d', d);
    return svg;
  };
  const etichetta = (testo, mostra) => {
    const nodo = el('span', { className: 'eq__etichetta', textContent: testo });
    if (mostra) nodo.dataset.mostra = mostra;
    return nodo;
  };

  // ---- The photos ----

  const indirizzi = new Map();

  /** The address of a picture the browser can show, small. Throws when it cannot open it. */
  async function anteprima(blob, formato) {
    // Safari opens HEIC by itself; the other browsers need the decoder.
    const bitmap = await createImageBitmap(blob).catch(async (errore) => {
      if (formato !== 'heic') throw errore;
      return (await import('./foto-heic-client.mjs')).decodificaHeic(blob);
    });
    const scala = Math.min(1, LATO_ANTEPRIMA / Math.max(bitmap.width, bitmap.height));
    const tela = el('canvas', { width: Math.max(1, Math.round(bitmap.width * scala)), height: Math.max(1, Math.round(bitmap.height * scala)) });
    tela.getContext('2d').drawImage(bitmap, 0, 0, tela.width, tela.height);
    bitmap.close?.();
    const piccola = await new Promise((resolve) => tela.toBlob(resolve, 'image/jpeg', 0.85));
    if (!piccola) throw new Error('no preview');
    return URL.createObjectURL(piccola);
  }

  /** A photo already on a page; asked once. */
  function fotoDi(id, file) {
    const chiave = `${id}/${file}`;
    if (!indirizzi.has(chiave)) {
      const richiesta = apiArtista(`diario/foto?pagina=${encodeURIComponent(id)}&file=${encodeURIComponent(file.slice(2))}`, { file: true }).then((blob) => anteprima(blob, blob.type.replace('image/', '')));
      richiesta.catch(() => indirizzi.delete(chiave));
      indirizzi.set(chiave, richiesta);
    }
    return indirizzi.get(chiave);
  }

  // ---- The list ----

  const perId = (id) => pagine.find((p) => p.id === id);

  function riga(p, n, tot) {
    const miniatura = el('span', { className: 'ed__miniatura' }, icona(PENNA));
    if (p.foto[0]) {
      fotoDi(p.id, p.foto[0].file).then((src) => miniatura.replaceChildren(el('img', { src, alt: '' })), () => {});
    }
    const info = el('span', { className: 'ed__info' }, el('strong', { textContent: p.titolo }), el('small', { textContent: p.testo.replace(/\s+/g, ' ') }));
    if (!p.pubblicata) info.append(etichetta(t('nascosta')));
    if (!ordine && p.da_confermare.length > 0) info.append(etichetta(t('da_controllare')));
    if (!ordine && p.in_arrivo) info.append(etichetta(t('in_arrivo')));
    const numero = el('span', { className: 'ed__numero', textContent: n });

    if (!ordine) {
      const pulsante = el('button', { type: 'button', className: 'ed__pagina' }, numero, miniatura, info, icona(APRI));
      pulsante.dataset.id = p.id;
      pulsante.setAttribute('aria-label', [t('modifica', { n, titolo: p.titolo }), ...[...info.querySelectorAll('.eq__etichetta')].map((x) => x.textContent)].join(', '));
      pulsante.addEventListener('click', () => apri({ pagina: p }));
      return el('li', {}, pulsante);
    }
    const sposta = (passo, d, nome) => {
      const b = el('button', { type: 'button' }, icona(d));
      b.setAttribute('aria-label', t(nome, { titolo: p.titolo }));
      b.dataset.sposta = `${p.id}${passo}`;
      // Not `disabled`: the button would lose the focus when the page reaches the end.
      if (n + passo < 1 || n + passo > tot) b.setAttribute('aria-disabled', 'true');
      else b.addEventListener('click', () => muovi(p, n - 1, passo));
      return b;
    };
    return el('li', {}, el('div', { className: 'ed__pagina' }, numero, miniatura, info, el('span', { className: 'ed__sposta' }, sposta(-1, SU, 'ordine.su'), sposta(1, GIU, 'ordine.giu'))));
  }

  function disegnaLista() {
    const visti = ordine ? ordine.map(perId).filter(Boolean) : pagine;
    $('lista').replaceChildren(...visti.map((p, i) => riga(p, i + 1, visti.length)));
    $('testa').hidden = ordine !== null;
    $('riordina').hidden = pagine.length < 2;
    $('ordine-spiega').hidden = $('ordine-barra').hidden = ordine === null;
  }

  function disegnaModifiche() {
    $('modifiche').hidden = modifiche.length === 0;
    // Closed once everything is on the site; what is refused or on its way shows by itself.
    const vive = modifiche.some((m) => m.mostra !== 'online');
    if (vive !== modificheVive) $('modifiche').open = vive;
    modificheVive = vive;
    $('modifiche-lista').replaceChildren(
      ...modifiche.map((m) => {
        const nuova = m.tipo === 'diario-nuovo';
        const titolo = m.tipo === 'diario-ordine' ? t('modifiche.ordine') : m.titolo;
        const li = el('li', {}, el('strong', { textContent: nuova ? t('modifiche.nuova', { titolo }) : titolo }), etichetta(testi[`area.pubblica.stato.${m.mostra}`], m.mostra));
        if (m.esito) li.append(el('p', { textContent: m.esito }));
        const pagina = perId(m.chiave);
        if (m.mostra === 'rifiutata' && m.tipo !== 'diario-ordine' && (nuova || pagina)) {
          const correggi = el('button', { type: 'button', className: 'eq__secondario', textContent: t('modifiche.correggi') });
          correggi.setAttribute('aria-label', `${t('modifiche.correggi')}: ${titolo}`);
          correggi.addEventListener('click', () => apri({ pagina: nuova ? null : pagina, dati: m.dati }));
          li.append(correggi);
        }
        return li;
      }),
    );
  }

  async function aggiorna() {
    ({ pagine, modifiche } = await apiArtista('diario'));
    // While she moves the pages the list stays as she has it.
    if (!ordine) {
      const fuoco = document.activeElement?.dataset?.id;
      disegnaLista();
      if (fuoco) root.querySelector(`[data-id="${CSS.escape(fuoco)}"]`)?.focus();
    }
    disegnaModifiche();
    clearTimeout(timer);
    if (modifiche.some((m) => inMovimento(m.mostra)) && giri < RIGUARDA_MAX) timer = setTimeout(riguarda, RIGUARDA_MS);
  }

  /** Looks again while something is on its way to the site. */
  async function riguarda() {
    if (document.hidden) {
      timer = setTimeout(riguarda, RIGUARDA_MS);
      return;
    }
    giri += 1;
    try {
      await aggiorna();
    } catch {
      if (giri < RIGUARDA_MAX) timer = setTimeout(riguarda, RIGUARDA_MS * 3);
    }
  }

  async function carica() {
    $('carico').hidden = false;
    $('errore-lista').hidden = true;
    try {
      await aggiorna();
      $('elenco').hidden = false;
    } catch {
      $('errore-lista').hidden = false;
    }
    $('carico').hidden = true;
  }

  async function salvata(avviata) {
    $('avviso').textContent = testi[avviata ? 'area.pubblica.salvata' : 'area.pubblica.salvata_stanotte'];
    giri = 0;
    await aggiorna().catch(() => {});
    // To the line that says it is saved, or on a phone it stays out of sight.
    if (!dialogo.open) $('avviso').focus();
  }

  // ---- The order ----

  function riordina(si) {
    ordine = si ? pagine.map((p) => p.id) : null;
    $('ordine-esito').textContent = '';
    $('annuncio').textContent = '';
    disegnaLista();
    if (si) $('ordine-spiega').focus();
    else $('riordina').focus();
  }

  function muovi(p, da, passo) {
    if (occupato) return;
    ordine.splice(da, 1);
    ordine.splice(da + passo, 0, p.id);
    disegnaLista();
    root.querySelector(`[data-sposta="${CSS.escape(`${p.id}${passo}`)}"]`)?.focus();
    $('annuncio').textContent = t('ordine.spostata', { titolo: p.titolo, n: da + passo + 1 });
  }

  const ordineCambiato = () => ordine !== null && ordine.some((id, i) => id !== pagine[i]?.id);

  async function salvaOrdine() {
    if (occupato) return;
    if (!ordineCambiato()) {
      riordina(false);
      return;
    }
    occupato = true;
    $('ordine-esito').textContent = t('form.salvo');
    try {
      const { avviata } = await apiArtista('diario/ordine', { method: 'POST', body: { pagine: ordine } });
      ordine = null;
      await salvata(avviata);
      // Without an answer the list would keep its arrows.
      disegnaLista();
    } catch (errore) {
      if (!(errore instanceof ErroreArea)) throw errore;
      if (errore.errore === 'niente') {
        riordina(false);
        await aggiorna().catch(() => {});
      } else $('ordine-esito').textContent = t('ordine.non_salvato');
    } finally {
      occupato = false;
    }
  }

  // ---- The form ----

  /** The form as the fields of a page. */
  function leggi() {
    return {
      titolo: campi.titolo.value,
      testo: campi.testo.value.trim() || null,
      pubblicata: campi.pubblicata.checked,
      foto: aperto.foto.map(({ file, percorso, didascalia, alt }) => ({ ...(percorso ? { percorso } : { file }), didascalia, alt })),
      confermate: [...form.querySelectorAll('[name="confermate"]:checked')].map((x) => x.value),
    };
  }
  const impronta = () => JSON.stringify(leggi());
  const cambiato = () => aperto && impronta() !== aperto.inizio;

  function mostraErrori(errori) {
    let primo = null;
    const nodi = { foto: $('aggiungi-foto'), titolo: campi.titolo, testo: campi.testo, pubblicata: campi.pubblicata };
    for (const nodo of form.querySelectorAll('[data-errore]')) {
      const nome = nodo.dataset.errore;
      const codice = Object.hasOwn(errori, nome) ? errori[nome] : null;
      nodo.textContent = codice ? (testi[`area.diario.errore.${codice}`] ?? testi['area.diario.errore.valore']) : '';
      if (nome !== 'foto') nodi[nome].setAttribute('aria-invalid', String(Boolean(codice)));
      if (codice) primo ??= nodi[nome];
    }
    primo?.focus();
    return primo !== null;
  }

  function conta() {
    const restano = LIMITI_DIARIO.testo - paragrafi(campi.testo.value).length;
    $('conta').textContent = restano < 0 ? t('form.troppo', { n: -restano }) : t('form.restano', { n: restano });
    $('conta').toggleAttribute('data-troppo', restano < 0);
  }

  function disegnaFoto() {
    $('foto-lista').replaceChildren(
      ...aperto.foto.map((f, i) => {
        const figura = el('figure', {}, el('span', { textContent: f.url ? '' : t(f.senza ? 'form.foto_senza_anteprima' : 'form.foto_leggo') }));
        if (f.url) figura.replaceChildren(el('img', { src: f.url, alt: f.alt || f.didascalia || t('form.foto_numero', { n: i + 1 }) }));
        const casella = (nome, max, aiuto) => {
          const id = `ed-foto-${i}-${nome}`;
          const input = el('input', { type: 'text', id, value: f[nome], maxLength: max, autocomplete: 'off' });
          input.addEventListener('input', () => {
            f[nome] = input.value;
          });
          const blocco = el('div', { className: 'eq__campo' }, el('label', { htmlFor: id, textContent: t(`form.${nome}`) }), input);
          if (aiuto) {
            blocco.append(el('span', { className: 'eq__aiuto', id: `${id}-aiuto`, textContent: aiuto }));
            input.setAttribute('aria-describedby', `${id}-aiuto`);
          }
          return blocco;
        };
        const togli = el('button', { type: 'button', className: 'eq__secondario', textContent: t('form.togli_foto') });
        togli.setAttribute('aria-label', `${t('form.togli_foto')}: ${f.didascalia || t('form.foto_numero', { n: i + 1 })}`);
        togli.addEventListener('click', () => {
          aperto.foto = aperto.foto.filter((x) => x !== f);
          mostraErrori({});
          disegnaFoto();
          $('aggiungi-foto').focus();
        });
        return el('li', {}, figura, el('div', { className: 'ed__foto-campi eq__campo' }, casella('didascalia', LIMITI_DIARIO.didascalia), casella('alt', LIMITI_DIARIO.alt, t('form.alt_aiuto')), el('div', {}, togli)));
      }),
    );
    $('aggiungi-foto').hidden = aperto.foto.length >= LIMITI_DIARIO.foto;
  }

  /** Shows a photo when it is ready, if the form is still about this page and has it. The boxes she is writing in stay. */
  function mostraQuando(f, promessa) {
    const questo = aperto;
    const metti = () => {
      const i = questo === aperto ? aperto.foto.indexOf(f) : -1;
      const figura = i >= 0 ? $('foto-lista').children[i]?.querySelector('figure') : null;
      if (!figura) return;
      if (f.url) figura.replaceChildren(el('img', { src: f.url, alt: f.alt || f.didascalia || t('form.foto_numero', { n: i + 1 }) }));
      else figura.textContent = t('form.foto_senza_anteprima');
    };
    promessa.then(
      (url) => {
        f.url = url;
        metti();
      },
      () => {
        f.senza = true;
        metti();
      },
    );
  }

  /** The photos she picked; those that cannot be used say why. */
  async function aggiungiFoto(files) {
    const questo = aperto;
    mostraErrori({});
    $('esito').textContent = '';
    let errore = null;
    for (const file of files) {
      if (questo.foto.length >= LIMITI_DIARIO.foto) {
        errore = 'foto_troppe';
        break;
      }
      const formato = await file
        .slice(0, BYTE_INTESTAZIONE)
        .arrayBuffer()
        .then((b) => riconosci(new Uint8Array(b)), () => null);
      if (aperto !== questo) return;
      if (file.size > MAX_BYTE_FOTO) errore = 'foto_grande';
      else if (!Object.hasOwn(FORMATI_FOTO, formato ?? '')) errore = 'foto_formato';
      else {
        // A name of its own until the site gives it the real one.
        const f = { percorso: `${crypto.randomUUID()}.${FORMATI_FOTO[formato].ext}`, invia: file, url: null, didascalia: '', alt: '' };
        questo.foto.push(f);
        disegnaFoto();
        mostraQuando(f, anteprima(file, formato));
      }
    }
    if (errore) mostraErrori({ foto: errore });
  }

  /** @param {{ pagina?: object | null, dati?: object }} cosa `dati`: a refused change, to be corrected */
  function apri({ pagina = null, dati = {} }) {
    const p = { ...(pagina ?? PAGINA_NUOVA), ...dati };
    aperto = {
      pagina,
      inizio: '',
      // A description nobody wrote (the caption, the title) is not shown as hers.
      foto: p.foto.map((f) => ({ ...(f.percorso ? { percorso: f.percorso } : { file: f.file }), invia: null, url: null, didascalia: f.didascalia ?? '', alt: f.alt && f.alt !== f.didascalia && f.alt !== pagina?.titolo ? f.alt : '' })),
    };
    campi.titolo.value = p.titolo;
    campi.testo.value = p.testo ?? '';
    campi.pubblicata.checked = p.pubblicata;
    const note = pagina?.da_confermare ?? [];
    $('controlla').hidden = note.length === 0;
    $('controlla-lista').replaceChildren(
      ...note.map((nota) => el('label', { className: 'eq__scelta' }, el('input', { type: 'checkbox', name: 'confermate', value: nota, checked: (dati.confermate ?? []).includes(nota) }), el('span', { textContent: nota }))),
    );
    $('media').textContent = [pagina?.video && t('form.video'), pagina?.audio && t('form.audio')].filter(Boolean).join(' ');
    $('dialogo-titolo').textContent = t(pagina ? 'form.modifica' : 'form.nuova');
    $('esito').textContent = '';
    mostraErrori({});
    mostraEsci(false);
    conta();
    disegnaFoto();
    for (const f of aperto.foto) {
      if (f.file) mostraQuando(f, fotoDi(pagina.id, f.file));
      else mostraQuando(f, Promise.reject(new Error('only in the bucket')));
    }
    // A corrected change is work in progress from the start; an empty new page is not.
    aperto.inizio = Object.keys(dati).length === 0 ? impronta() : '';
    if (!dialogo.open) dialogo.showModal();
    form.querySelector('.eq__campi').scrollTop = 0;
    $('dialogo-titolo').focus();
  }

  function chiudi() {
    aperto = null;
    dialogo.close();
  }

  function mostraEsci(si) {
    $('esci').hidden = !si;
    $('azioni').hidden = si;
    if (si) $('esci-resta').focus();
  }
  function chiediChiusura() {
    if (occupato) return;
    if (cambiato()) mostraEsci(true);
    else chiudi();
  }

  // ---- Saving ----

  function occupa(si, testo = '') {
    occupato = si;
    for (const x of form.querySelectorAll('button, input, textarea')) x.disabled = si;
    $('esito').textContent = testo;
  }

  async function salva() {
    if (occupato) return;
    const { pagina } = aperto;
    const attuale = pagina ?? PAGINA_NUOVA;
    const controlla = () => {
      const { valori, errori } = validaPagina(leggi());
      if (Object.keys(errori).length === 0) {
        const dopo = applicaPagina(attuale, valori);
        if (paginaVuota(dopo)) errori.testo = 'pagina_vuota';
        if (!dopo.pubblicata && !pagine.some((p) => p.pubblicata && p.id !== pagina?.id)) errori.pubblicata = 'ultima';
      }
      return { valori, errori };
    };
    const { valori, errori } = controlla();
    if (mostraErrori(errori)) {
      $('esito').textContent = t('form.controlla');
      return;
    }
    if (pagina && Object.keys(paginaCambiata(attuale, valori)).length === 0) {
      $('esito').textContent = t('form.niente');
      return;
    }
    try {
      for (const f of aperto.foto) {
        if (!f.invia) continue;
        occupa(true, t('form.carico_foto'));
        f.percorso = (await apiArtista('quadri/foto', { method: 'POST', body: f.invia })).percorso;
        f.invia = null; // sent: not again if the next step fails
      }
      occupa(true, t('form.salvo'));
      const finali = controlla().valori;
      const { avviata } = pagina
        ? await apiArtista('diario/modifica', { method: 'POST', body: { chiave: pagina.id, dati: paginaCambiata(attuale, finali) } })
        : await apiArtista('diario/nuova', { method: 'POST', body: { dati: { ...finali, confermate: [] } } });
      occupa(false);
      chiudi();
      await salvata(avviata);
    } catch (errore) {
      occupa(false, t('form.non_salvato'));
      if (!(errore instanceof ErroreArea)) throw errore;
      // Signed out or without the role: the page underneath says so.
      if (errore.stato === 401 || errore.stato === 403) dialogo.close();
      else if (errore.errore === 'foto_formato' || errore.errore === 'troppo') mostraErrori({ foto: errore.errore === 'troppo' ? 'foto_grande' : 'foto_formato' });
      else if (errore.campi) {
        $('esito').textContent = t('form.controlla');
        mostraErrori(errore.campi);
      }
    }
  }

  // ---- Events ----

  $('riprova').addEventListener('click', carica);
  $('nuova').addEventListener('click', () => apri({}));
  $('riordina').addEventListener('click', () => riordina(true));
  $('ordine-annulla').addEventListener('click', () => {
    if (!occupato) riordina(false);
  });
  $('ordine-salva').addEventListener('click', salvaOrdine);
  $('aggiungi-foto').addEventListener('click', () => $('foto-file').click());
  $('foto-file').addEventListener('change', (e) => {
    const files = [...e.target.files];
    e.target.value = ''; // the same photo can be picked again
    aggiungiFoto(files);
  });
  campi.testo.addEventListener('input', conta);
  // What was wrong is being put right.
  form.addEventListener('input', () => {
    $('esito').textContent = '';
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    salva();
  });
  $('annulla').addEventListener('click', chiediChiusura);
  $('chiudi').addEventListener('click', chiediChiusura);
  $('esci-chiudi').addEventListener('click', chiudi);
  $('esci-resta').addEventListener('click', () => {
    mostraEsci(false);
    $('salva').focus();
  });
  dialogo.addEventListener('cancel', (e) => {
    e.preventDefault();
    chiediChiusura();
  });
  window.addEventListener('beforeunload', (e) => {
    if ((dialogo.open && (occupato || cambiato())) || ordineCambiato()) e.preventDefault();
  });

  areaAperta.then(carica);
}
