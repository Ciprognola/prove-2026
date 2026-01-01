// The list of pages for search engines (0.9-T6). While the domain shows "Lavori
// in corso" there is only the first one.
import { PAGINE_INDICE, indirizzoPagina } from '../lib/seo';
import { getSiteMode } from '../lib/site-mode';

export function GET() {
  const pagine = getSiteMode() === 'coming-soon' ? ['home'] : PAGINE_INDICE;
  const voci = pagine.map((p) => `  <url><loc>${indirizzoPagina(p)}</loc></url>`).join('\n');
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${voci}\n</urlset>\n`);
}
