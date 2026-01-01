// The picture a chat or a social network shows for a painting's link (0.9.5-T2,
// D497): 1200 × 630, the painting whole on the colour of the white wall. A crop
// would cut the tall ones to a strip.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import type { APIRoute, GetStaticPaths } from 'astro';
import { getCollection } from 'astro:content';
import sharp from 'sharp';
import { getSiteMode } from '../../../lib/site-mode';

const [LARGO, ALTO, MARGINE] = [1200, 630, 45];
const PARETE = '#f6f2ec'; // --muro in tokens.css

export const getStaticPaths = (async () => {
  if (getSiteMode() === 'coming-soon') return [];
  return (await getCollection('quadri'))
    .filter((q) => q.data.pubblicato)
    .map((q) => ({ params: { slug: q.data.slug }, props: { cartella: path.dirname(q.filePath ?? ''), tondo: q.data.forma === 'tondo' } }));
}) satisfies GetStaticPaths;

export const GET: APIRoute<{ cartella: string; tondo: boolean }> = async ({ props: { cartella, tondo } }) => {
  const originale = readdirSync(cartella).find((f) => f.startsWith('originale.'));
  if (!originale) throw new Error(`${cartella}: no originale.*`);
  const lato = ALTO - 2 * MARGINE;
  const foto = sharp(path.join(cartella, originale)).rotate();
  const { data: quadro, info } = await (tondo ? foto.resize(lato, lato, { fit: 'cover' }) : foto.resize(LARGO - 2 * MARGINE, lato, { fit: 'inside' })).png().toBuffer({ resolveWithObject: true });
  const [x, y] = [Math.round((LARGO - info.width) / 2), Math.round((ALTO - info.height) / 2)];
  const forma = (attributi: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${LARGO}" height="${ALTO}"><defs><filter id="o" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="12"/></filter></defs><rect x="${x}" y="${y}" width="${info.width}" height="${info.height}" rx="${tondo ? info.width / 2 : 0}" ${attributi}/></svg>`);
  const ritagliato = tondo
    ? await sharp({ create: { width: LARGO, height: ALTO, channels: 4, background: '#0000' } })
        .composite([{ input: quadro, left: x, top: y }, { input: forma('fill="#fff"'), blend: 'dest-in' }])
        .png()
        .toBuffer()
    : null;
  const immagine = await sharp({ create: { width: LARGO, height: ALTO, channels: 3, background: PARETE } })
    .composite([
      { input: forma('transform="translate(0 10)" fill="#28160a" fill-opacity="0.35" filter="url(#o)"') },
      ritagliato ? { input: ritagliato } : { input: quadro, left: x, top: y },
    ])
    .jpeg({ quality: 84, mozjpeg: true })
    .toBuffer();
  return new Response(new Uint8Array(immagine), { headers: { 'Content-Type': 'image/jpeg' } });
};
