#!/usr/bin/env node
// Builds the preview and coming-soon sites into their own output directories
// and runs Lighthouse CI against each (0.2-T9). Needs a local Chrome; set
// CHROME_PATH if it isn't auto-detected. Mirrors the CI job in
// .github/workflows/ci.yml.
import { execSync } from 'node:child_process';

function run(command, env = {}) {
  console.log(`$ ${command}`);
  execSync(command, { stdio: 'inherit', env: { ...process.env, ...env } });
}

function main() {
  run('npm run build -- --outDir dist-lighthouse-preview');
  run('npm run build -- --outDir dist-lighthouse-coming-soon', { SITE_MODE: 'coming-soon' });

  run('npx lhci autorun --config=lighthouserc.preview.json');
  run('node scripts/lighthouse-summary.mjs Preview .lighthouseci/preview/manifest.json');

  run('npx lhci autorun --config=lighthouserc.coming-soon.json');
  run('node "scripts/lighthouse-summary.mjs" "Lavori in corso" ".lighthouseci/coming-soon/manifest.json"');
}

main();
