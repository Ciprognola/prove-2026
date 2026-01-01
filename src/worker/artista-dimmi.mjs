// The "Dimmi il tuo quadro" settings (0.7-T5, D270-D272): /api/artista/dimmi.
// GET gives the settings as they are after the last save, published or not; PUT
// checks the new ones, writes the whole new data files and hands them to the
// publishing lane (ADR-013).
//
// The Worker's own copy of the two files is the one it was built with, so the
// newest stored change that was not refused counts when its `versione` is higher.
import configuratoreCfg from '../data/dimmi-configuratore.json' with { type: 'json' };
import tecnicheCfg from '../data/tecniche-altre.json' with { type: 'json' };
import { componiConfiguratore, componiTecnicheAltre, erroriConfiguratore, erroriTecnicheAltre, parteConfiguratore, parteTecnicheAltre, uguali, versioneDi } from '../lib/editor-dimmi.mjs';
import { risposta } from './artista-handler.mjs';
import { leggiModifiche, pubblica } from './pubblica.mjs';

const TIPO = 'impostazioni-dimmi';
/** How many changes the page lists. */
export const ULTIME = 5;

/** The two files as the next save must start from. */
async function attuali({ rest, leggi, json, deps }) {
  const file = { configuratore: deps.configuratore ?? configuratoreCfg, 'tecniche-altre': deps.tecnicheAltre ?? tecnicheCfg };
  // The newest row that was not refused: a refused one changed nothing.
  const leggiUltima = async (chiave) => {
    const righe = await json(`${rest}/modifiche_contenuti?select=dati&tipo=eq.${TIPO}&chiave=eq.${chiave}&stato=neq.rifiutata&order=creato_il.desc&limit=1`, { headers: leggi });
    const dati = righe?.[0]?.dati;
    if (dati && versioneDi(dati) > versioneDi(file[chiave])) file[chiave] = dati;
  };
  await Promise.all(Object.keys(file).map(leggiUltima));
  return file;
}

function stato(file, modifiche) {
  return {
    versioni: { configuratore: versioneDi(file.configuratore), tecnicheAltre: versioneDi(file['tecniche-altre']) },
    configuratore: parteConfiguratore(file.configuratore),
    tecnicheAltre: parteTecnicheAltre(file['tecniche-altre']),
    // Never the values or the author: the page needs only what happened.
    modifiche: modifiche.map(({ id, chiave, creato_il, mostra, esito }) => ({ id, chiave, creato_il, mostra, esito: mostra === 'rifiutata' ? (esito ?? null) : null })),
  };
}

async function leggiImpostazioni(ctx) {
  const [file, modifiche] = await Promise.all([attuali(ctx), leggiModifiche(ctx, { tipi: [TIPO], limite: ULTIME })]);
  return risposta(200, stato(file, modifiche));
}

async function salvaImpostazioni(ctx) {
  const { body } = ctx;
  const file = await attuali(ctx);
  // Marina and the gestore can both have the page open: the second save must not undo the first unseen.
  if (body.versioni?.configuratore !== versioneDi(file.configuratore) || body.versioni?.tecnicheAltre !== versioneDi(file['tecniche-altre'])) {
    return risposta(409, { errore: 'cambiate' });
  }
  const errori = [...erroriConfiguratore(body.configuratore, { massimo: file.configuratore.massimo ?? null }), ...erroriTecnicheAltre(body.tecnicheAltre)];
  if (errori.length > 0) return risposta(400, { errore: 'valori', errori });

  const modifiche = [];
  if (!uguali(body.configuratore, parteConfiguratore(file.configuratore))) {
    modifiche.push({ tipo: TIPO, chiave: 'configuratore', dati: componiConfiguratore(file.configuratore, body.configuratore) });
  }
  if (!uguali(body.tecnicheAltre, parteTecnicheAltre(file['tecniche-altre']))) {
    const dati = componiTecnicheAltre(file['tecniche-altre'], body.tecnicheAltre);
    if (!dati) return risposta(400, { errore: 'valori', errori: [{ campo: '', errore: 'dati' }] });
    modifiche.push({ tipo: TIPO, chiave: 'tecniche-altre', dati });
  }
  if (modifiche.length === 0) return risposta(200, { ...stato(file, []), salvate: 0 });
  const esito = await pubblica(ctx, modifiche);
  for (const { chiave, dati } of modifiche) file[chiave] = dati;
  return risposta(200, { ...stato(file, esito.modifiche), salvate: modifiche.length, avviata: esito.avviata });
}

export const ROTTE_DIMMI = [
  { metodo: 'GET', percorso: '/api/artista/dimmi', gestisci: leggiImpostazioni },
  { metodo: 'PUT', percorso: '/api/artista/dimmi', gestisci: salvaImpostazioni },
];
