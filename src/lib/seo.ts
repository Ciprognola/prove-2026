// Addresses for search engines (0.9-T6).

export const DOMINIO = 'https://marinaesempio.com';

/** The pages worth finding. Not the sign-in page, nor the artist area. */
export const PAGINE_INDICE = ['home', 'ingresso', 'i-miei-quadri', 'in-vendita', 'dimmi-il-tuo-quadro', 'diario', 'contatti', 'newsletter', 'note-legali'];

/** `/diario/` → `diario`. */
export const idPagina = (pathname: string): string => pathname.replace(/^\/|(\/index)?(\.html)?\/?$/g, '');

/** The address a page is served at: Cloudflare adds the final slash (`html_handling` in wrangler.jsonc). */
export const indirizzoPagina = (pathname: string): string => `${DOMINIO}/${idPagina(pathname)}/`;
