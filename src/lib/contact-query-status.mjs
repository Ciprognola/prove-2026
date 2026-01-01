// Reads the Worker's no-JS redirect flag off the URL (`?inviato=1`,
// `?errore=1`, `?errore=limite`) so /contatti can show the right message
// after a full-page form POST (0.2-T17). Static output (astro.config.mjs:
// `output: 'static'`) means there's no server-side request to read this
// from — it only exists client-side, once the redirected page has loaded.
export function parseContactQueryStatus(search) {
  const params = new URLSearchParams(search);
  if (params.has('inviato')) return 'success';
  if (params.get('errore') === 'limite') return 'rate_limited';
  if (params.has('errore')) return 'error';
  return null;
}
