// The Supabase projects the browser signs in with (0.6-T5, ADR-014): URL and
// publishable key, public by design. `BaseLayout.astro` writes the build
// target's pair into the page (`getBuildTarget()`), never both.
export const SUPABASE_PUBBLICO = {
  dev: { url: 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co', chiave: 'sb_publishable_chiave_inventata_0000000000' },
  prod: { url: 'https://bbbbbbbbbbbbbbbbbbbb.supabase.co', chiave: 'sb_publishable_chiave_inventata_0000000000' },
};
