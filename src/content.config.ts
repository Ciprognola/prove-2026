import { defineCollection } from 'astro:content';
import { file, glob } from 'astro/loaders';
import { z } from 'astro/zod';

// Social links the artist can edit in the CMS from 0.7 (D5). Validated at
// build time: a missing or invalid field here fails `astro build`.
const social = defineCollection({
  loader: file('content/impostazioni/social.json'),
  schema: z.object({
    rete: z.enum(['facebook', 'instagram']),
    url: z.url(),
    etichetta: z.string().min(1),
    segnaposto: z.boolean(),
  }),
});

// Paintings (docs/content-model.md). Entries are created by the upload Action
// (scripts/process-uploads.mjs); `immagine` is resolved by Astro's image
// pipeline, which generates the web sizes at build time. An invalid entry
// fails `astro build`.
const quadri = defineCollection({
  loader: glob({ base: 'content/quadri', pattern: '*/index.md' }),
  schema: ({ image }) =>
    z.object({
      numero: z.number().int().positive(),
      titolo: z.string().min(1),
      slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
      anno: z.number().int().optional(),
      tecnica: z.string().optional(),
      dimensioni_cm: z
        .object({ larghezza: z.number().positive(), altezza: z.number().positive() })
        .optional(),
      // D175, D192: lowercase tags from the details file; not shown on the site yet.
      etichette: z.array(z.string().min(1).max(40)).max(20).default([]),
      // 0.8-T8 (D60, D69): on a stretched canvas; the wall shows its depth (cm; `tela.profonditaCm` of the scene config when left out).
      tela: z.boolean().default(false),
      profondita: z.number().positive().max(10).optional(),
      forma: z.enum(['rettangolare', 'tondo']).default('rettangolare'),
      // 0.7-T11: present when `immagine` is a part of the photo; the whole one is `intera.jpg`.
      inquadratura: z.object({ cx: z.number().min(0).max(1), cy: z.number().min(0).max(1), scala: z.number().min(1).max(4) }).optional(),
      immagine: image(),
      alt: z.string().min(1),
      foto_provvisoria: z.boolean().default(false),
      in_vendita: z.boolean().default(false),
      prezzo_eur: z.number().nonnegative().optional(),
      prezzo_visibile: z.boolean().default(true),
      stato: z.enum(['disponibile', 'riservato', 'venduto']).default('disponibile'),
      venduto_il: z.coerce.date().optional(),
      in_offerta: z.boolean().default(false),
      pubblicato_il: z.coerce.date(),
      pubblicato: z.boolean(),
    }),
});

// Marina's diary (0.9, ADR-018, docs/content-model.md): a folder per page, whose name
// is the page's id for good, because it is what a reader's account remembers.
// Each field stays on one line: the publishing scripts read them so too.
const diario = defineCollection({
  loader: glob({ base: 'content/diario', pattern: '*/index.md', generateId: ({ entry }) => entry.split('/')[0] }),
  schema: ({ image }) =>
    z.object({
      ordine: z.number().int().positive(),
      titolo: z.string().min(1).max(60),
      pubblicata: z.boolean(),
      foto: z.array(z.object({ file: image(), alt: z.string().min(1), didascalia: z.string().max(80).optional() })).max(3).default([]),
      // `file`: a file of the page's folder. The description and the words are for who cannot see or hear.
      video: z.object({ file: z.string().regex(/^[a-z0-9-]+\.mp4$/), copertina: image(), descrizione: z.string().min(1) }).optional(),
      audio: z.object({ file: z.string().regex(/^[a-z0-9-]+\.mp3$/), testo: z.string().min(1) }).optional(),
      // What we made up and Marina has to confirm or correct. Empty before 1.0.
      da_confermare: z.array(z.string().min(1)).default([]),
    }),
});

export const collections = { social, quadri, diario };
