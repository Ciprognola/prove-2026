// The paintings editor in the browser (0.7-T4, D246, ADR-013): the list, the
// form in a dialog, one photo or several in a row, and the state of what was
// saved. The rules are in editor-quadri.mjs, shared with the Worker, which
// checks everything again. The page is src/pages/area-artista/quadri.astro.
import { componi } from './account.mjs';
import { ErroreArea, apiArtista, areaAperta } from './area-artista-client.mjs';
import { FORMATI_FOTO, MAX_BYTE_FOTO, QUADRO_NUOVO, latoMinimo, leggiNumero, scriviNumero, soloCambiati, titoloDaFile, validaCampi } from './editor-quadri.mjs';
import { BYTE_INTESTAZIONE, riconosci } from './foto-formati.mjs';
import { arrotonda, posizioneDaScala, scalaDaPosizione } from './inquadratura.mjs';
import { creaInquadratore, disegnaInquadratura } from './inquadratura-client.mjs';
import { inMovimento } from './pubblicazione.mjs';
import { checkProporzioni, formatPrezzo, metadataLine } from './quadro-dettagli.mjs';
import { aspettoQuadro, inquadraturaQuadro, ritaglio } from './ritaglio.mjs';

const RIGUARDA_MS = 20000;
/** A page left open does not ask for ever. */
const RIGUARDA_MAX = 180;
const LATO_ANTEPRIMA = 1600;

export function initEditorQuadri() {
  const root = document.querySelector('[data-editor-quadri]');
  if (!root) return;
  const $ = (nome) => root.querySelector(`[data-${nome}]`);
  const testi = JSON.parse(root.dataset.testi);
  const miniature = JSON.parse(root.dataset.miniature);
  const t = (chiave, valori) => componi(testi[`area.quadri.${chiave}`], valori);
  const dialogo = $('dialogo');
  const form = $('form');
  const campi = form.elements;

  let quadri = [];
  let modifiche = [];
  let modificheVive = false;
  /** What the open form is about: { quadro, foto, percorso, inizio, sorgente, inquadratura }; `sorgente` is the whole photo, drawn for the preview. */
  let aperto = null;
  let coda = []; // the photos still to become paintings
  let totale = 0;
  let occupato = false;
  let giri = 0;
  let timer = 0;

  // ---- The list ----

  const el = (tag, props = {}, ...figli) => {
    const nodo = Object.assign(document.createElement(tag), props);
    nodo.append(...figli);
    return nodo;
  };
  const etichetta = (testo, mostra) => {
    const nodo = el('span', { className: 'eq__etichetta', textContent: testo });
    if (mostra) nodo.dataset.mostra = mostra;
    return nodo;
  };

  function disegnaLista() {
    const cerca = $('cerca').value.trim().toLocaleLowerCase('it');
    const stanza = root.querySelector('[name="eq-filtro"]:checked').value;
    const visti = quadri.filter((q) => q.titolo.toLocaleLowerCase('it').includes(cerca) && (stanza === 'tutti' || (stanza === 'vendita') === q.in_vendita));
    $('nessuno').hidden = visti.length > 0;
    $('lista').replaceChildren(
      ...visti.map((q) => {
        const src = miniature[q.slug];
        const info = el('span', {}, el('strong', { textContent: q.titolo }), el('small', { textContent: [t(q.in_vendita ? 'stanza.vendita' : 'stanza.quadri'), q.in_vendita && q.prezzo_eur ? formatPrezzo(q.prezzo_eur) : null].filter(Boolean).join(' · ') }));
        if (q.in_vendita && q.stato && q.stato !== 'disponibile') info.append(etichetta(t(`form.stato.${q.stato}`)));
        if (q.pubblicato === false) info.append(etichetta(t('nascosto')));
        if (q.in_arrivo) info.append(etichetta(t('in_arrivo')));
        const pulsante = el('button', { type: 'button', className: 'eq__quadro' }, src ? el('img', { src, alt: '', loading: 'lazy', width: 400, height: 400 }) : el('span'), info);
        pulsante.dataset.slug = q.slug;
        pulsante.setAttribute('aria-label', [t('modifica', { titolo: q.titolo }), ...[...info.children].slice(1).map((x) => x.textContent)].join(', '));
        pulsante.addEventListener('click', () => apri({ quadro: q }));
        return el('li', {}, pulsante);
      }),
    );
  }

  function disegnaModifiche() {
    $('modifiche').hidden = modifiche.length === 0;
    // Closed once everything is on the site; what is refused or on its way shows by itself.
    const vive = modifiche.some((m) => m.mostra !== 'online');
    if (vive !== modificheVive) $('modifiche').open = vive;
    modificheVive = vive;
    $('modifiche-lista').replaceChildren(
      ...modifiche.map((m) => {
        const riga = el('li', {}, el('strong', { textContent: m.nuovo ? t('modifiche.nuovo', { titolo: m.titolo }) : m.titolo }), etichetta(testi[`area.pubblica.stato.${m.mostra}`], m.mostra));
        if (m.esito) riga.append(el('p', { textContent: m.esito }));
        const quadro = quadri.find((q) => q.slug === m.chiave);
        if (m.mostra === 'rifiutata' && (m.nuovo || quadro)) {
          const correggi = el('button', { type: 'button', className: 'eq__secondario', textContent: t('modifiche.correggi') });
          correggi.setAttribute('aria-label', `${t('modifiche.correggi')}: ${m.titolo}`);
          correggi.addEventListener('click', () => apri({ quadro: m.nuovo ? null : quadro, dati: m.dati, percorso: m.percorso }));
          riga.append(correggi);
        }
        return riga;
      }),
    );
  }

  async function aggiorna() {
    ({ quadri, modifiche } = await apiArtista('quadri'));
    const fuoco = document.activeElement?.dataset?.slug;
    disegnaLista();
    disegnaModifiche();
    $('tecniche').replaceChildren(...[...new Set(quadri.map((q) => q.tecnica).filter(Boolean))].sort().map((value) => el('option', { value })));
    if (fuoco) root.querySelector(`[data-slug="${CSS.escape(fuoco)}"]`)?.focus();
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

  // ---- The form ----

  const scelto = (nome) => form.querySelector(`[name="${nome}"]:checked`)?.value;
  const scegli = (nome, valore) => {
    for (const r of form.querySelectorAll(`[name="${nome}"]`)) r.checked = r.value === valore;
  };

  function riempi(q) {
    campi.titolo.value = q.titolo ?? '';
    campi.anno.value = q.anno ?? '';
    campi.tecnica.value = q.tecnica ?? '';
    scegli('forma', q.forma ?? 'rettangolare');
    campi.larghezza.value = scriviNumero(q.dimensioni_cm?.larghezza);
    campi.altezza.value = scriviNumero(q.dimensioni_cm?.altezza);
    campi.tela.checked = q.tela === true;
    campi.profondita.value = scriviNumero(q.profondita);
    scegli('stanza', q.in_vendita ? 'vendita' : 'quadri');
    campi.prezzo_eur.value = scriviNumero(q.prezzo_eur);
    campi.prezzo_visibile.checked = q.prezzo_visibile !== false;
    scegli('stato', q.stato ?? 'disponibile');
    campi.storia.value = q.storia ?? '';
    campi.etichette.value = (q.etichette ?? []).join(', ');
    campi.alt.value = q.alt ?? '';
    campi.pubblicato.checked = q.pubblicato !== false;
    campi.foto_piccola.checked = false;
    $('altro').open = false;
  }

  /** The form as the fields of a painting; an empty box is null. */
  function leggi() {
    const testo = (nome) => campi[nome].value.trim() || null;
    const tondo = scelto('forma') === 'tondo';
    const larghezza = leggiNumero(campi.larghezza.value);
    const altezza = tondo ? larghezza : leggiNumero(campi.altezza.value);
    return {
      // An empty title is an error; the others are optional.
      titolo: campi.titolo.value,
      anno: leggiNumero(campi.anno.value),
      tecnica: testo('tecnica'),
      forma: scelto('forma'),
      dimensioni_cm: larghezza === null && altezza === null ? null : { larghezza, altezza },
      inquadratura: aperto.inquadratura,
      tela: campi.tela.checked,
      profondita: campi.tela.checked ? leggiNumero(campi.profondita.value) : null,
      in_vendita: scelto('stanza') === 'vendita',
      prezzo_eur: leggiNumero(campi.prezzo_eur.value),
      prezzo_visibile: campi.prezzo_visibile.checked,
      stato: scelto('stato'),
      storia: testo('storia'),
      etichette: campi.etichette.value.split(','),
      alt: testo('alt'),
      pubblicato: campi.pubblicato.checked,
    };
  }

  /** What would be saved: only the changed fields, or for a new painting those she filled in. */
  function daSalvare() {
    const { alt, ...altri } = leggi();
    // Without her description the default one stays (or comes back).
    const { valori, errori } = validaCampi(alt === null ? altri : { ...altri, alt });
    const cambiati = soloCambiati(aperto.quadro ?? QUADRO_NUOVO, valori);
    return { dati: cambiati, errori };
  }

  const impronta = () => JSON.stringify([leggi(), aperto?.foto?.nome ?? null]);
  const cambiato = () => aperto && impronta() !== aperto.inizio;

  function mostraErrori(errori) {
    let primo = null;
    for (const nodo of form.querySelectorAll('[data-errore]')) {
      const nome = nodo.dataset.errore;
      const codice = Object.hasOwn(errori, nome) ? errori[nome] : null;
      nodo.textContent = codice ? (testi[`area.quadri.errore.${codice}`] ?? testi['area.quadri.errore.valore']) : '';
      const nodi = nome === 'foto' ? [$('cambia-foto')] : nome === 'dimensioni_cm' ? [campi.larghezza, campi.altezza] : [campi[nome]];
      for (const x of nodi) if (x.type !== 'button') x.setAttribute('aria-invalid', String(Boolean(codice)));
      if (codice) primo ??= nodi[0];
      if (codice && nodo.closest('details')) nodo.closest('details').open = true;
    }
    primo?.focus();
    return primo !== null;
  }

  function adatta() {
    const tondo = scelto('forma') === 'tondo';
    $('altezza').hidden = tondo;
    $('profondita').hidden = !campi.tela.checked;
    $('larghezza-nome').textContent = t(tondo ? 'form.diametro' : 'form.larghezza');
    const vendita = scelto('stanza') === 'vendita';
    $('vendita').hidden = !vendita;

    const foto = aperto?.foto;
    const sorgente = aperto?.sorgente;
    const quadro = leggi();
    const { width, height } = sorgente ?? {};
    const invertite = Boolean(sorgente) && checkProporzioni(quadro.dimensioni_cm ?? undefined, width, height, 0.03, quadro.forma).kind === 'invertite';
    const adattata = Boolean(sorgente) && !quadro.inquadratura && ritaglio(quadro, width, height) !== null;
    const aiuto = invertite ? t('form.misure_invertite') : adattata ? t('form.misure_adattate') : '';
    $('scambia').hidden = !invertite;
    disegnaScena(quadro);
    // Written only when it changes, or a screen reader would say it at every key.
    if ($('misure-aiuto').textContent !== aiuto) $('misure-aiuto').textContent = aiuto;

    const lato = foto?.larghezza ? Math.max(foto.larghezza, foto.altezza) : null;
    const piccola = lato !== null && lato < latoMinimo(vendita);
    $('foto-piccola').hidden = !piccola;
    if (piccola) $('foto-piccola-testo').textContent = t('form.foto_piccola', { lato, minimo: latoMinimo(vendita) });
    return { piccola };
  }

  // ---- The preview and the framing (0.7-T11, D286) ----

  const tela = $('inquadra');
  /** The painting as the form describes it; what is not a number yet counts as missing. */
  const conMisure = (quadro) => ({ ...quadro, dimensioni_cm: quadro.dimensioni_cm?.larghezza > 0 && quadro.dimensioni_cm?.altezza > 0 ? quadro.dimensioni_cm : undefined });
  const host = {
    contesto() {
      const { sorgente } = aperto;
      return { sorgente, fotoW: sorgente.width, fotoH: sorgente.height, aspect: aspettoQuadro(leggi(), sorgente.width, sorgente.height), tondo: false };
    },
    leggi: () => inquadraturaQuadro(leggi(), aperto.sorgente.width, aperto.sorgente.height),
    scrivi(inquadratura) {
      const { width, height } = aperto.sorgente;
      aperto.inquadratura = arrotonda(inquadraturaQuadro({ ...leggi(), inquadratura }, width, height));
      adatta();
    },
  };
  const inquadratore = creaInquadratore(tela, host);
  let disegno = 0;
  const ridisegna = () => {
    disegno ||= requestAnimationFrame(() => {
      disegno = 0;
      if (aperto?.sorgente) disegnaInquadratura(tela, host);
    });
  };
  new ResizeObserver(ridisegna).observe(tela);

  function disegnaScena(quadro) {
    const scena = $('scena');
    const sorgente = aperto?.sorgente;
    scena.hidden = !sorgente;
    $('inquadra-apri').hidden = !sorgente || 'attiva' in scena.dataset;
    if (!sorgente) return;
    $('foto').hidden = true;
    scena.dataset.stanza = quadro.in_vendita ? 'vendita' : 'quadri';
    scena.dataset.forma = quadro.forma;
    $('tela').style.setProperty('--aspetto', String(aspettoQuadro(quadro, sorgente.width, sorgente.height)));
    $('scena-titolo').textContent = quadro.titolo.trim();
    const prezzo = quadro.in_vendita && quadro.prezzo_visibile && quadro.prezzo_eur > 0 ? formatPrezzo(quadro.prezzo_eur) : '';
    $('scena-meta').textContent = [metadataLine(conMisure(quadro), { dimensioni: testi['quadro.dimensioni'], diametro: testi['quadro.diametro'] }), prezzo].filter(Boolean).join(' · ');
    $('zoom').value = String(posizioneDaScala(host.leggi().scala, 1));
    ridisegna();
  }

  /** The framing tools open only when she asks: a finger that scrolls the form must not move the photo. */
  function inquadra(si) {
    const scena = $('scena');
    if (si === 'attiva' in scena.dataset) return;
    if (si) scena.dataset.attiva = '';
    else delete scena.dataset.attiva;
    $('strumenti').hidden = !si;
    tela.tabIndex = si ? 0 : -1;
    tela.setAttribute('role', si ? 'group' : 'img');
    tela.setAttribute('aria-label', si ? tela.dataset.nomeAttivo : tela.dataset.nomeFermo);
    if (si) inquadratore.attiva();
    else inquadratore.disattiva();
    $('inquadra-apri').hidden = si || !aperto?.sorgente;
  }

  /** The photo as a canvas of at most LATO_ANTEPRIMA, with its own size. Throws when the browser cannot open it. */
  async function apriImmagine(blob, formato) {
    // Safari opens HEIC by itself; the other browsers need the decoder.
    const bitmap = await createImageBitmap(blob).catch(async (errore) => {
      if (formato !== 'heic') throw errore;
      return (await import('./foto-heic-client.mjs')).decodificaHeic(blob);
    });
    const { width: larghezza, height: altezza } = bitmap;
    const scala = Math.min(1, LATO_ANTEPRIMA / Math.max(larghezza, altezza));
    const sorgente = el('canvas', { width: Math.max(1, Math.round(larghezza * scala)), height: Math.max(1, Math.round(altezza * scala)) });
    sorgente.getContext('2d').drawImage(bitmap, 0, 0, sorgente.width, sorgente.height);
    bitmap.close();
    return { sorgente, larghezza, altezza };
  }

  /** The whole photo of a painting she already has; without it the small picture stays and the framing is not offered. */
  async function caricaIntera(questo) {
    const ancoraQui = () => aperto === questo && !questo.foto;
    $('foto-stato').textContent = t('form.foto_leggo');
    try {
      const blob = await apiArtista(`quadri/intera?slug=${encodeURIComponent(questo.quadro.slug)}`, { file: true });
      const { sorgente } = await apriImmagine(blob, blob.type.replace('image/', ''));
      if (!ancoraQui()) return;
      questo.sorgente = sorgente;
      adatta();
    } catch {
      // Everything else in the form still works.
    }
    if (ancoraQui()) $('foto-stato').textContent = '';
  }

  function mostraFoto(src) {
    $('foto').hidden = !src;
    if (src) $('foto').src = src;
    else $('foto').removeAttribute('src');
  }

  /** @param {{ quadro?: object | null, dati?: object, percorso?: string | null, file?: File }} cosa `quadro` null: a new painting */
  function apri({ quadro = null, dati = {}, percorso = null, file = null }) {
    inquadra(false);
    const valori = { ...(quadro ?? QUADRO_NUOVO), ...dati };
    aperto = { quadro, foto: null, percorso, inizio: '', sorgente: null, inquadratura: valori.inquadratura ?? null };
    riempi({ ...valori, ...(file ? { titolo: titoloDaFile(file.name) } : {}) });
    mostraErrori({});
    $('esito').textContent = '';
    $('foto-stato').textContent = percorso ? t('form.foto_senza_anteprima', { nome: percorso.split('.').at(-1).toUpperCase() }) : '';
    mostraFoto(quadro ? miniature[quadro.slug] : null);
    mostraEsci(false);
    const n = totale - coda.length;
    $('dialogo-titolo').textContent = quadro ? t('form.titolo_modifica') : totale > 1 ? t('form.titolo_nuovi', { n, totale }) : t('form.titolo_nuovo');
    $('salva').textContent = t(coda.length > 0 ? 'form.salva_prossimo' : 'form.salva');
    $('annulla').textContent = t(coda.length > 0 ? 'form.salta' : 'form.annulla');
    adatta();
    // A new painting and a corrected one are work in progress from the start.
    aperto.inizio = quadro && Object.keys(dati).length === 0 && !percorso ? impronta() : '';
    if (!dialogo.open) dialogo.showModal();
    form.querySelector('.eq__campi').scrollTop = 0;
    $('dialogo-titolo').focus();
    if (file) scegliFoto(file);
    else if (quadro && !percorso) caricaIntera(aperto);
  }

  function chiudi() {
    inquadra(false);
    aperto = null;
    coda = [];
    totale = 0;
    dialogo.close();
  }

  /** The next photo of the ones she picked, or the end. */
  function prossima() {
    const file = coda.shift();
    if (file) apri({ file });
    else chiudi();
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

  // ---- The photo ----

  async function scegliFoto(file) {
    const questo = aperto;
    const foto = { file, nome: file.name, larghezza: 0, altezza: 0 };
    // Another photo: the framing of the old one says nothing about it.
    const { sorgente: sorgentePrima, inquadratura: inquadraturaPrima } = questo;
    inquadra(false);
    Object.assign(questo, { foto, percorso: null, sorgente: null, inquadratura: null });
    campi.foto_piccola.checked = false;
    mostraErrori({});
    mostraFoto(null);
    $('foto-stato').textContent = t('form.foto_leggo');
    adatta();
    const rifiuta = (codice) => {
      Object.assign(questo, { foto: null, sorgente: sorgentePrima, inquadratura: inquadraturaPrima });
      $('foto-stato').textContent = '';
      if (questo.quadro) mostraFoto(miniature[questo.quadro.slug]);
      adatta();
      mostraErrori({ foto: codice });
    };
    const ancoraQui = () => aperto === questo && questo.foto === foto;

    if (file.size > MAX_BYTE_FOTO) return rifiuta('foto_grande');
    let formato;
    try {
      formato = riconosci(new Uint8Array(await file.slice(0, BYTE_INTESTAZIONE).arrayBuffer()));
    } catch {
      formato = null;
    }
    if (!ancoraQui()) return undefined;
    if (!Object.hasOwn(FORMATI_FOTO, formato ?? '')) return rifiuta('foto_formato');
    try {
      const { sorgente, larghezza, altezza } = await apriImmagine(file, formato);
      if (!ancoraQui()) return undefined;
      Object.assign(foto, { larghezza, altezza });
      questo.sorgente = sorgente;
      $('foto-stato').textContent = '';
    } catch {
      if (!ancoraQui()) return undefined;
      // The Action may still open it; it says so if it cannot.
      $('foto-stato').textContent = t('form.foto_senza_anteprima', { nome: file.name });
    }
    adatta();
    return undefined;
  }

  // ---- Saving ----

  function occupa(si, testo = '') {
    occupato = si;
    for (const b of form.querySelectorAll('button')) b.disabled = si;
    $('esito').textContent = testo;
  }

  async function salva() {
    if (occupato) return;
    const { quadro, foto } = aperto;
    const { dati, errori } = daSalvare();
    if (!quadro && !foto && !aperto.percorso) errori.foto = 'foto_mancante';
    if (adatta().piccola && !campi.foto_piccola.checked) errori.foto = 'foto_piccola';
    if (mostraErrori(errori)) {
      $('esito').textContent = t('form.controlla');
      return;
    }
    if (quadro && Object.keys(dati).length === 0 && !foto && !aperto.percorso) {
      $('esito').textContent = t('form.niente');
      return;
    }
    try {
      if (foto && !aperto.percorso) {
        occupa(true, t('form.carico_foto'));
        aperto.percorso = (await apiArtista('quadri/foto', { method: 'POST', body: foto.file })).percorso;
      }
      occupa(true, t('form.salvo'));
      const conFoto = aperto.percorso ? { ...dati, foto: aperto.percorso, foto_piccola: campi.foto_piccola.checked } : dati;
      const { avviata } = quadro
        ? await apiArtista('quadri/modifica', { method: 'POST', body: { chiave: quadro.slug, dati: conFoto } })
        : await apiArtista('quadri/nuovo', { method: 'POST', body: { dati: conFoto } });
      occupa(false);
      $('avviso').textContent = testi[avviata ? 'area.pubblica.salvata' : 'area.pubblica.salvata_stanotte'];
      giri = 0;
      prossima();
      await aggiorna().catch(() => {});
      // To the line that says it is saved, or on a phone it stays out of sight.
      if (!dialogo.open) $('avviso').focus();
    } catch (errore) {
      occupa(false, t('form.non_salvato'));
      if (!(errore instanceof ErroreArea)) throw errore;
      // Signed out or without the role: the page underneath says so.
      if (errore.stato === 401 || errore.stato === 403) dialogo.close();
      else if (errore.errore === 'foto_formato' || errore.errore === 'troppo') mostraErrori({ foto: errore.errore === 'troppo' ? 'foto_grande' : 'foto_formato' });
      else if (errore.campi) {
        // The photo was deleted meanwhile: send it again at the next try.
        if (errore.campi.foto) aperto.percorso = null;
        $('esito').textContent = t('form.controlla');
        mostraErrori(errore.campi);
      }
    }
  }

  // ---- Events ----

  $('riprova').addEventListener('click', carica);
  $('cerca').addEventListener('input', disegnaLista);
  for (const radio of root.querySelectorAll('[name="eq-filtro"]')) radio.addEventListener('change', disegnaLista);
  $('aggiungi').addEventListener('click', () => $('aggiungi-file').click());
  $('aggiungi-file').addEventListener('change', (e) => {
    coda = [...e.target.files];
    e.target.value = ''; // the same photo can be picked again
    totale = coda.length;
    if (totale > 0) prossima();
  });
  $('cambia-foto').addEventListener('click', () => $('foto-file').click());
  $('foto-file').addEventListener('change', (e) => {
    const [file] = e.target.files;
    e.target.value = '';
    if (file) scegliFoto(file);
  });
  form.addEventListener('input', adatta);
  $('inquadra-apri').addEventListener('click', () => {
    inquadra(true);
    $('scena').scrollIntoView({ block: 'nearest' });
    tela.focus({ preventScroll: true });
  });
  $('inquadra-ok').addEventListener('click', () => {
    inquadra(false);
    $('inquadra-apri').focus();
  });
  $('inquadra-centra').addEventListener('click', () => {
    aperto.inquadratura = null;
    adatta();
  });
  $('zoom').addEventListener('input', (e) => host.scrivi({ ...host.leggi(), scala: scalaDaPosizione(Number(e.target.value), 1) }));
  $('scambia').addEventListener('click', () => {
    [campi.larghezza.value, campi.altezza.value] = [campi.altezza.value, campi.larghezza.value];
    adatta();
    campi.larghezza.focus();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    salva();
  });
  $('annulla').addEventListener('click', () => (coda.length > 0 ? prossima() : chiediChiusura()));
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
    if (dialogo.open && (occupato || cambiato())) e.preventDefault();
  });

  areaAperta.then(() => {
    // From the home's "Aggiungi un quadro".
    if (location.hash === '#aggiungi') root.querySelector('[data-aggiungi]').focus();
    return carica();
  });
}
