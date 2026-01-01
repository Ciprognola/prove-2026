// 0.7-T11 (D288): resizing the site's pictures is nearly all of a build, and
// between two builds almost none of them change. Every build therefore publishes
// the list of its resized pictures, `immagini-pronte.json`, and the next one
// takes from the published site those it does not have yet, into Astro's own
// image cache. A picture's name carries the hash of the photo and of its size,
// so a changed photo is never found and is made as before; anything that goes
// wrong here only costs the time to make the pictures again.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const ELENCO = 'immagini-pronte.json';

/** The site each build target publishes to. */
export const SITI = {
  dev: 'https://dev-sito-prova.esempio.workers.dev',
  prod: 'https://marinaesempio.com',
};

// A file name only, never a path.
const NOME = /^[A-Za-z0-9_-][A-Za-z0-9._~@+-]*\.(avif|webp|jpe?g|png)$/;
const INSIEME = 12;
const ATTESA_MS = 20_000;

const impronta = (dati) => createHash('sha256').update(dati).digest('hex');

/** Name → SHA-256 of the resized pictures of a finished build: those that Astro also keeps in its cache. */
export function elencoImmagini({ distDir, cacheDir }) {
  const pubblicate = path.join(distDir, '_astro');
  if (!fs.existsSync(pubblicate) || !fs.existsSync(cacheDir)) return {};
  const elenco = {};
  for (const nome of fs.readdirSync(pubblicate).sort()) {
    if (NOME.test(nome) && fs.existsSync(path.join(cacheDir, nome))) {
      elenco[nome] = impronta(fs.readFileSync(path.join(pubblicate, nome)));
    }
  }
  return elenco;
}

/** Fills Astro's image cache from the published site. Never throws: returns how many pictures it took. */
export async function prendiImmagini({ sito, cacheDir, fetchImpl = fetch, log = console.log }) {
  let elenco;
  try {
    const risposta = await fetchImpl(`${sito}/${ELENCO}`, { signal: AbortSignal.timeout(ATTESA_MS) });
    if (!risposta.ok) throw new Error(`status ${risposta.status}`);
    elenco = await risposta.json();
    if (!elenco || typeof elenco !== 'object' || Array.isArray(elenco)) throw new Error('not a list');
  } catch (errore) {
    log(`No ready pictures from ${sito} (${errore.message}): making them all.`);
    return 0;
  }

  fs.mkdirSync(cacheDir, { recursive: true });
  const mancanti = Object.entries(elenco).filter(
    ([nome, sha]) => NOME.test(nome) && typeof sha === 'string' && !fs.existsSync(path.join(cacheDir, nome)),
  );
  let prese = 0;
  const coda = [...mancanti];
  const prendi = async () => {
    for (let voce = coda.pop(); voce; voce = coda.pop()) {
      const [nome, sha] = voce;
      try {
        const risposta = await fetchImpl(`${sito}/_astro/${nome}`, { signal: AbortSignal.timeout(ATTESA_MS) });
        if (!risposta.ok) continue;
        const dati = Buffer.from(await risposta.arrayBuffer());
        if (impronta(dati) !== sha) continue;
        fs.writeFileSync(path.join(cacheDir, nome), dati);
        prese += 1;
      } catch {
        // This one is made again.
      }
    }
  };
  await Promise.all(Array.from({ length: INSIEME }, prendi));
  log(`Ready pictures from ${sito}: ${prese} of ${mancanti.length} missing here.`);
  return prese;
}
