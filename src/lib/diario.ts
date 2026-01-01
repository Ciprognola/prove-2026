// The diary's pages, ready to be shown (0.9, ADR-018): build time only.
import { getCollection, type CollectionEntry } from 'astro:content';

export type PaginaDiario = CollectionEntry<'diario'>;

/** The published pages, in reading order; the same as PAGINE_DIARIO in the Worker. */
export async function pagineDiario(): Promise<PaginaDiario[]> {
  const pagine = await getCollection('diario', ({ data }) => data.pubblicata);
  return pagine.sort((a, b) => a.data.ordine - b.data.ordine || a.id.localeCompare(b.id));
}

const suoniEVideo = import.meta.glob<string>('/content/diario/*/*.{mp3,mp4}', { eager: true, query: '?url', import: 'default' });

/** The address of a page's video or audio; a missing file fails the build. */
export function fileDiario(id: string, file: string): string {
  const url = suoniEVideo[`/content/diario/${id}/${file}`];
  if (!url) throw new Error(`content/diario/${id}: ${file} is missing`);
  return url;
}
