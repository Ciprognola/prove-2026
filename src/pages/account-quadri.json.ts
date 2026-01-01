// The ♡ list's titles and links for the profile popup (0.6-T6), as a static
// file: fetched only when the profile opens, never preloaded (precarica only
// follows /_astro/ and /img/ files). Empty in coming-soon builds, which have
// no account and show no paintings.
import { getCollection } from 'astro:content';
import { collegamentiQuadri } from '../lib/account-quadri.mjs';
import { getSiteMode } from '../lib/site-mode';

export async function GET() {
  const quadri = getSiteMode() === 'coming-soon' ? [] : (await getCollection('quadri')).map((q) => q.data);
  return new Response(JSON.stringify(collegamentiQuadri(quadri, new Date())), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}
