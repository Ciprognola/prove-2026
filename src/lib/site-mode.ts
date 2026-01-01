export type SiteMode = 'preview' | 'coming-soon';

// Cloudflare Workers Builds injects WORKERS_CI_BRANCH with the branch being
// built; `main` is production ("Lavori in corso"), everything else (including
// local builds, where the variable is unset) is the preview site.
// SITE_MODE lets the PO force either mode locally regardless of branch.
export function getSiteMode(): SiteMode {
  const override = process.env.SITE_MODE;
  if (override === 'coming-soon' || override === 'preview') {
    return override;
  }
  return process.env.WORKERS_CI_BRANCH === 'main' ? 'coming-soon' : 'preview';
}

// Which Supabase project the build talks to (0.6-T5): `prod` only for `main`.
// Same rule as `computeWorkerEnv()` in scripts/generate-worker-env.mjs; keep
// the two in sync by hand.
export function getBuildTarget(): 'dev' | 'prod' {
  return process.env.WORKERS_CI_BRANCH === 'main' ? 'prod' : 'dev';
}
