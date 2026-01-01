#!/usr/bin/env node
// The two emails Supabase sends by itself (0.9-T20, ADR-014, ADR-021), in the layout
// of all the others: writes supabase/templates/<project>/<email>.html from
// docs/copy-it.md. They are pasted by hand in Authentication → Emails of each
// project: see supabase/templates/README.md. Supabase fills in what is in {{ }}.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { componi } from '../src/lib/account.mjs';
import { parseCopy } from '../src/lib/copy-parse.mjs';
import { bottone, casa, paragrafo, parole, piedeDi, pulisci } from '../src/lib/veste-email.mjs';
import { sitoDi } from '../src/worker/disiscrizione.mjs';

const EMAIL = {
  conferma: { file: 'confirm-signup', tipo: 'email', righe: ['saluto', 'testo', 'invito', null, 'dopo'] },
  password: { file: 'reset-password', tipo: 'recovery', righe: ['saluto', 'testo', null, 'dopo'] },
};

/** @returns {{ file: string, oggetto: string, html: string }[]} the templates of one project, 'dev' or 'prod' */
export function modelli(testi, progetto) {
  const sito = sitoDi({ TARGET: progetto });
  const tx = parole(testi);
  return Object.entries(EMAIL).map(([nome, { file, tipo, righe }]) => {
    const t = (chiave) => {
      const testo = testi[chiave];
      if (testo === undefined) throw new Error(`Missing Italian copy in docs/copy-it.md for: ${chiave}`);
      return testo;
    };
    const riga = (chiave) => t(`email.accesso.${nome}.${chiave}`);
    // `null` is the place of the button. Supabase escapes the name itself.
    const corpo = righe.map((r) => (r === null ? `<div style="margin:0 0 18px">${bottone('LINK', riga('bottone'))}</div>` : paragrafo(componi(pulisci(riga(r)), { nome: '{{ .Data.nome }}' }))));
    corpo.push(paragrafo(pulisci(t('email.accesso.firma'))));
    // No signed link here: whoever has an account finds the same choices in the profile.
    const piede = piedeDi({ sito, ferma: `${sito}/accedi/` }, tx);
    const html = casa({ oggetto: riga('oggetto'), vista: riga('testo'), corpo: corpo.join('\n'), piede, tx });
    return { file, oggetto: riga('oggetto'), html: html.replace('href="LINK"', `href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=${tipo}"`) };
  });
}

function main() {
  const testi = parseCopy(readFileSync('docs/copy-it.md', 'utf8'));
  for (const progetto of ['dev', 'prod']) {
    mkdirSync(`supabase/templates/${progetto}`, { recursive: true });
    for (const { file, html } of modelli(testi, progetto)) writeFileSync(`supabase/templates/${progetto}/${file}.html`, html);
  }
  console.log('supabase/templates: 4 files');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
