import { defineConfig } from 'astro/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getBuildTarget, getSiteMode } from './src/lib/site-mode.ts';
import { SUPABASE_PUBBLICO } from './src/lib/supabase-pubblico.mjs';
import { fileIntestazioni } from './scripts/intestazioni.mjs';
import { ELENCO, SITI, elencoImmagini, prendiImmagini } from './scripts/immagini-pronte.mjs';
import { assertAstroUrls, pruneMasters } from './scripts/prune-masters.mjs';
import { buildOutputs, supabaseChunks, urlOfHtml, validatePrecarica } from './scripts/precarica-build.mjs';

// Writes dist/_headers, read by Cloudflare Workers static assets: the security
// headers on every build (0.6-T9, scripts/intestazioni.mjs), plus noindex on
// every branch but `main` and on local builds, which must not be indexed by
// search engines. The real site, built from `main` at the launch, must be (0.9-T6).
function intestazioni() {
  return {
    name: 'intestazioni',
    hooks: {
      'astro:build:done': ({ dir }) => {
        const root = fileURLToPath(dir);
        const pagine = fs
          .readdirSync(root, { recursive: true })
          .filter((f) => f.endsWith('.html'))
          .map((f) => fs.readFileSync(path.join(root, f), 'utf-8'));
        const comingSoon = getSiteMode() === 'coming-soon';
        const supabaseUrl = comingSoon ? null : SUPABASE_PUBBLICO[getBuildTarget()].url;
        fs.writeFileSync(path.join(root, '_headers'), fileIntestazioni({ pagine, supabaseUrl, noindex: !comingSoon && getBuildTarget() === 'dev' }));
      },
    },
  };
}

// 0.6-T4 (D153): drops the unreferenced originals of assets/approved/*.png
// that Astro emits into dist/_astro/, then checks that every /_astro/ URL in
// the built text files exists. Must run before precaricaBuild().
function pruneMastersBuild() {
  return {
    name: 'prune-masters',
    hooks: {
      'astro:build:done': ({ dir }) => {
        const distDir = fileURLToPath(dir);
        pruneMasters({ distDir, approvedDir: 'assets/approved' });
        assertAstroUrls(distDir);
      },
    },
  };
}

// 0.7-T11 (D288): the resized pictures of the published site are used again
// instead of being made at every build (scripts/immagini-pronte.mjs).
function immaginiPronte() {
  let cacheDir;
  const spento = () => getSiteMode() === 'coming-soon';
  return {
    name: 'immagini-pronte',
    hooks: {
      'astro:config:done': ({ config }) => {
        cacheDir = fileURLToPath(new URL('assets/', config.cacheDir));
      },
      'astro:build:start': async ({ logger }) => {
        if (!spento()) await prendiImmagini({ sito: SITI[getBuildTarget()], cacheDir, log: (riga) => logger.info(riga) });
      },
      'astro:build:done': ({ dir }) => {
        const distDir = fileURLToPath(dir);
        if (!spento()) fs.writeFileSync(path.join(distDir, ELENCO), JSON.stringify(elencoImmagini({ distDir, cacheDir })));
      },
    },
  };
}

// 0.5-T6 (D62, D152, ADR-011): writes dist/sw.js and dist/precarica.json from
// the built pages (scripts/precarica-build.mjs); `attivo: false` or a
// coming-soon build writes the worker that removes itself and its caches.
function precaricaBuild() {
  // 0.6-T5: the supabase-js chunk, read from the client bundle's module graph,
  // stays out of the preload (scripts/precarica-build.mjs, supabaseChunks()).
  const escludi = new Set();
  return {
    name: 'precarica-build',
    hooks: {
      'astro:config:setup': ({ updateConfig }) => {
        updateConfig({
          vite: {
            plugins: [
              {
                name: 'precarica-supabase-chunks',
                apply: 'build',
                generateBundle(_options, bundle) {
                  supabaseChunks(bundle).forEach((j) => escludi.add(j));
                },
              },
            ],
          },
        });
      },
      'astro:build:done': ({ dir }) => {
        const root = fileURLToPath(dir);
        const config = JSON.parse(fs.readFileSync('src/data/precarica.json', 'utf-8'));
        const errors = validatePrecarica(config);
        if (errors.length > 0) throw new Error(`precarica.json: ${errors.join('; ')}`);

        const pages = {};
        const textFiles = {};
        const walk = (folder) => {
          for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
            const full = path.join(folder, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.endsWith('.html')) {
              pages[urlOfHtml(path.relative(root, full))] = fs.readFileSync(full, 'utf-8');
            } else if (/\.(css|js)$/.test(entry.name)) {
              textFiles[`/${path.relative(root, full).split(path.sep).join('/')}`] = fs.readFileSync(full, 'utf-8');
            }
          }
        };
        walk(root);

        const { sw, manifest } = buildOutputs({
          attivo: config.attivo,
          comingSoon: getSiteMode() === 'coming-soon',
          template: fs.readFileSync('src/sw/sw.template.js', 'utf-8'),
          pages,
          textFiles,
          pagine: config.pagine,
          escludi: [...escludi],
        });
        fs.writeFileSync(path.join(root, 'sw.js'), sw);
        if (manifest) fs.writeFileSync(path.join(root, 'precarica.json'), JSON.stringify(manifest));
      },
    },
  };
}

export default defineConfig({
  output: 'static',
  trailingSlash: 'never',
  redirects: {
    '/': '/home',
  },
  integrations: [intestazioni(), pruneMastersBuild(), immaginiPronte(), precaricaBuild()],
});
