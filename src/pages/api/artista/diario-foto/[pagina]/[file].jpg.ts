// The photos of every page of the diary, hidden ones too, for the diary editor
// (0.9-T12). As the paintings' whole photos (../../intere/): under /api/ only the
// Worker can read them, and it hands them out (`/api/artista/diario/foto`) after
// the role check.
import { basename, dirname, join } from 'node:path';
import type { APIRoute, GetStaticPaths } from 'astro';
import { getCollection } from 'astro:content';
import sharp from 'sharp';
import { readFileSync } from 'node:fs';
import { parseIndexMd } from '../../../../../../scripts/process-uploads.mjs';
import { getSiteMode } from '../../../../../lib/site-mode';

const LATO = 900;

export const getStaticPaths = (async () => {
  if (getSiteMode() === 'coming-soon') return [];
  return (await getCollection('diario')).flatMap((p) => {
    const dir = dirname(p.filePath ?? '');
    // The names as the file has them: the collection holds the built pictures.
    const foto = (parseIndexMd(readFileSync(p.filePath ?? '', 'utf8')).data as { foto?: { file: string }[] }).foto ?? [];
    return foto.map(({ file }) => ({ params: { pagina: p.id, file: basename(file) }, props: { percorso: join(dir, file) } }));
  });
}) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) => {
  const jpeg = await sharp(props.percorso).resize({ width: LATO, height: LATO, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
  return new Response(new Uint8Array(jpeg), { headers: { 'Content-Type': 'image/jpeg' } });
};
