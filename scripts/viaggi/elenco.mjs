// The journeys of docs/journeys.md as data, for the PO's review page (0.9.6-T1).
//   node scripts/viaggi/elenco.mjs <out.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const pulito = (t) => t.replaceAll('**', '').trim();

/** @returns {{ nome: string, titolo: string, gruppi: { id: string, titolo: string, testo: string, voci: { id: string, cosa: string, atteso: string }[], altro: string[][] }[] }[]} */
export function leggiViaggi(md) {
  const rilasci = [];
  let rilascio = null;
  let gruppo = null;
  const nuovoGruppo = (id, titolo) => {
    gruppo = { id, titolo, testo: '', voci: [], altro: [] };
    rilascio.gruppi.push(gruppo);
  };
  for (const riga of md.split('\n')) {
    let m;
    if ((m = /^# (0\.9\.\d) · (.+)$/.exec(riga))) {
      rilascio = { nome: m[1], titolo: m[2], gruppi: [] };
      rilasci.push(rilascio);
      gruppo = null;
    } else if (riga.startsWith('## Expected behaviour to confirm')) {
      rilascio = { nome: 'confirm', titolo: 'Your answers, worked in', gruppi: [] };
      rilasci.push(rilascio);
      nuovoGruppo('confirm', 'What was decided');
    } else if (rilascio && (m = /^## (?:([A-Z])\. )?(.+)$/.exec(riga))) {
      nuovoGruppo(m[1] ?? `g${rilascio.gruppi.length + 1}`, m[2]);
    } else if (gruppo && (m = /^(\d)\. \*\*(.+?)\.?\*\* (.+)$/.exec(riga))) {
      gruppo.voci.push({ id: `OK${m[1]}`, cosa: m[2], atteso: pulito(m[3]) });
    } else if (gruppo && riga.startsWith('| ') && !/^\| (---|ID |Choice )/.test(riga)) {
      const celle = riga.slice(1, -1).split(' | ').map(pulito);
      if (/^([A-Z]|GO)\d+$/.test(celle[0]) && celle.length === 3) gruppo.voci.push({ id: celle[0], cosa: celle[1], atteso: celle[2] });
      else gruppo.altro.push(celle);
    } else if (gruppo && riga.trim() && !riga.startsWith('|')) gruppo.testo += `${gruppo.testo ? ' ' : ''}${pulito(riga)}`;
  }
  return rilasci;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rilasci = leggiViaggi(readFileSync(new URL('../../docs/journeys.md', import.meta.url), 'utf8'));
  writeFileSync(process.argv[2], JSON.stringify(rilasci, null, 1));
  console.log(rilasci.map((r) => `${r.nome}: ${r.gruppi.reduce((n, g) => n + g.voci.length, 0)}`).join(', '));
}
