// 0.9-T6. The previews are kept out by the X-Robots-Tag header, not from here:
// a search engine must be able to read a page to find that it says noindex.
import { DOMINIO } from '../lib/seo';

export function GET() {
  return new Response(`User-agent: *\nDisallow: /api/\n\nSitemap: ${DOMINIO}/sitemap.xml\n`);
}
