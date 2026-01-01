// The small pictures of the published paintings in the artist area (build time).
import { getImage } from 'astro:assets';
import type { CollectionEntry } from 'astro:content';

/** slug → address of its small picture, `lato` pixels wide. */
export const miniatureQuadri = async (quadri: CollectionEntry<'quadri'>[], lato = 160): Promise<Record<string, string>> =>
  Object.fromEntries(await Promise.all(quadri.map(async (q) => [q.data.slug, (await getImage({ src: q.data.immagine, width: lato, format: 'webp' })).src])));
