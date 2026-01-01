// The picture of each published painting, for the gift-wrap (0.8-T3, D308): a static file, fetched
// only when a buyer opens one. All of them, because a sold painting may leave the ones for sale.
// Empty in coming-soon builds.
import { getCollection } from 'astro:content';
import { getImage } from 'astro:assets';
import { getSiteMode } from '../lib/site-mode';

const LARGHEZZA = 1200;

export async function GET() {
  const quadri = getSiteMode() === 'coming-soon' ? [] : (await getCollection('quadri')).filter((q) => q.data.pubblicato);
  const voci = await Promise.all(
    quadri.map(async ({ data: { slug, immagine, alt, forma } }) => {
      const { src } = await getImage({ src: immagine, width: Math.min(LARGHEZZA, immagine.width), format: 'webp' });
      return [slug, { src, alt, larghezza: immagine.width, altezza: immagine.height, tondo: forma === 'tondo' }];
    }),
  );
  return new Response(JSON.stringify(Object.fromEntries(voci)), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
