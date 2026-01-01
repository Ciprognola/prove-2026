// What Marina offers in "Dimmi il tuo quadro" now (0.7-T5, D270). A canvas, a
// technique or another method she no longer offers stays in its data file with
// `offerta: false`: the journey does not show it, while the requests already
// sent, the ones kept offline and the pages left open still find its name and
// its price. Pure: no DOM, no network.

/** Whether an entry of `tele`, `tecniche` or tecniche-altre.json is offered; a missing `offerta` means yes. */
export const èOfferta = (voce) => voce?.offerta !== false;

/** The shapes with at least one canvas on offer. */
export const formeOfferte = (config) => [...new Set(config.tele.filter(èOfferta).map((t) => t.forma))];

/**
 * The canvas for this shape and size, or the nearest one on offer: the same
 * shape first, its Media first. The easel shows it before the visitor chooses.
 */
export function telaOffertaVicina(config, forma, misura = 'media') {
  const offerte = config.tele.filter(èOfferta);
  const diForma = offerte.filter((t) => t.forma === forma);
  return diForma.find((t) => t.misura === misura) ?? diForma[0] ?? offerte.find((t) => t.misura === misura) ?? offerte[0] ?? config.tele[0];
}

/**
 * The answers of a saved draft that Marina no longer offers, emptied (D271).
 * A canvas keeps its shape when only the size is gone.
 * @param {{ forma: string | null, misura: string | null, tecnica: string | null, tecnicaAltra: string | null }} risposte changed in place
 * @param {{ config: object, tecnicheAltre: { id: string }[] }} dati
 * @returns {('tela' | 'tecnica')[]} the questions to ask again, in the journey's order
 */
export function togliNonOfferte(risposte, { config, tecnicheAltre }) {
  const daRifare = [];
  if (!config.tele.some((t) => èOfferta(t) && t.forma === risposte.forma && t.misura === risposte.misura)) {
    if (!formeOfferte(config).includes(risposte.forma)) risposte.forma = null;
    risposte.misura = null;
    daRifare.push('tela');
  }
  const scelta = risposte.tecnica === 'altra' ? tecnicheAltre.find((t) => t.id === risposte.tecnicaAltra) : config.tecniche.find((t) => t.id === risposte.tecnica);
  if (!scelta || !èOfferta(scelta)) {
    risposte.tecnica = null;
    risposte.tecnicaAltra = null;
    daRifare.push('tecnica');
  }
  return daRifare;
}

/** "tempera, gouache o bianco e nero": the first three methods on offer, for the search's help line. */
export function esempiTecniche(voci) {
  const nomi = voci.slice(0, 3).map((v) => v.nome.charAt(0).toLowerCase() + v.nome.slice(1));
  return nomi.length < 2 ? nomi.join('') : `${nomi.slice(0, -1).join(', ')} o ${nomi.at(-1)}`;
}
