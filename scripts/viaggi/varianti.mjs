// The site with other paintings, for the journeys the real ones do not show: sold, reserved, without a
// price, round, hidden, moved to the other room. A copy of the repository in /tmp, changed and built.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RADICE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const GIORNO = 24 * 60 * 60 * 1000;
const giorniFa = (n) => new Date(Date.now() - n * GIORNO).toISOString().slice(0, 10);

/** Which fields of which paintings change; null takes the field away. */
export const VARIANTI = {
  stati: {
    'lago-di-braies': { stato: 'venduto', venduto_il: giorniFa(5) },
    maiko: { stato: 'venduto', venduto_il: giorniFa(40) },
    'new-york': { stato: 'riservato' },
    parigi: { prezzo_eur: null },
    'neve-a-londra': { forma: 'tondo', tecnica: null },
    'passeggiata-in-centro': { tela: true, anno: 2024 },
    'tram-a-roma': { tecnica: '"Acquerello"' },
    hana: { pubblicato: false },
    // Moved from "I miei quadri" to the wall, and the other way round.
    everest: { in_vendita: true, prezzo_eur: 250 },
    'the-piccolo': { in_vendita: false, prezzo_eur: null },
  },
  vuota: Object.fromEntries(['i-facchini-di-santa-rosa', 'lago-di-braies', 'maiko', 'neve-a-londra', 'new-york', 'parigi', 'passeggiata-in-centro', 'strada-di-campagna', 'the-piccolo'].map((slug) => [slug, { in_vendita: false }])),
};

function cambia(file, campi) {
  let testo = readFileSync(file, 'utf8');
  for (const [campo, valore] of Object.entries(campi)) {
    testo = testo.replace(new RegExp(`^${campo}:.*\\n`, 'm'), '');
    if (valore !== null) testo = testo.replace(/^pubblicato_il:/m, `${campo}: ${valore}\n$&`);
  }
  writeFileSync(file, testo);
}

/** What the site is made of, to build a variant again only when it changed. */
function impronta(nome) {
  const h = createHash('sha256').update(JSON.stringify(VARIANTI[nome]));
  const guarda = (dove) => {
    for (const f of readdirSync(dove, { withFileTypes: true })) {
      const p = path.join(dove, f.name);
      if (f.isDirectory()) guarda(p);
      else h.update(`${p}${statSync(p).mtimeMs}`);
    }
  };
  for (const d of ['src', 'content', 'public']) guarda(path.join(RADICE, d));
  return h.digest('hex');
}

/** Builds the variant if needed and returns its folder. */
export function preparaVariante(nome) {
  const dove = path.join('/tmp/viaggi-siti', nome);
  const segno = path.join(dove, '.impronta');
  const ora = impronta(nome);
  if (existsSync(segno) && readFileSync(segno, 'utf8') === ora) return dove;
  console.log(`  building the site "${nome}"`);
  rmSync(dove, { recursive: true, force: true });
  execFileSync('mkdir', ['-p', dove]);
  execFileSync('sh', ['-c', 'tar -c --exclude=./node_modules --exclude=./dist --exclude=./.git --exclude=./.astro . | tar -x -C "$1"', 'sh', dove], { cwd: RADICE });
  symlinkSync(path.join(RADICE, 'node_modules'), path.join(dove, 'node_modules'));
  const quadri = path.join(dove, 'content/quadri');
  for (const cartella of readdirSync(quadri)) {
    const file = path.join(quadri, cartella, 'index.md');
    const slug = cartella.replace(/^\d+-/, '');
    if (VARIANTI[nome][slug]) cambia(file, VARIANTI[nome][slug]);
  }
  execFileSync('npm', ['run', 'build'], { cwd: dove, stdio: ['ignore', 'ignore', 'inherit'] });
  writeFileSync(segno, ora);
  return dove;
}
