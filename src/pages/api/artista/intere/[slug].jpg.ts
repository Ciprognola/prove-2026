// The whole photo of every painting, for the framing in the paintings editor
// (0.7-T11, D286): what surrounds a painting in her photo is not public. The
// file lies under /api/, where Cloudflare runs the Worker first and never hands
// out files, so only the artist area's route (`/api/artista/quadri/intera`,
// after the role check) can read it.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { APIRoute, GetStaticPaths } from 'astro';
import { getCollection } from 'astro:content';
import sharp from 'sharp';
import { getSiteMode } from '../../../../lib/site-mode';

const LATO = 1600;

export const getStaticPaths = (async () => {
  if (getSiteMode() === 'coming-soon') return [];
  return (await getCollection('quadri')).map((q) => ({ params: { slug: q.data.slug }, props: { dir: dirname(q.filePath ?? '') } }));
}) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) => {
  const intera = join(props.dir, 'intera.jpg');
  const file = existsSync(intera) ? intera : join(props.dir, 'originale.jpg');
  const jpeg = await sharp(file).resize({ width: LATO, height: LATO, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  return new Response(new Uint8Array(jpeg), { headers: { 'Content-Type': 'image/jpeg' } });
};
