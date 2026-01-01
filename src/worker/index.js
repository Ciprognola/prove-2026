// Worker entry for /api/* (0.2-T17, ADR-001, ADR-009). `wrangler.jsonc`
// scopes `run_worker_first` to `/api/*`; every other path is still served
// as a static asset (custom 404, noindex header on previews — unchanged).
// Kept to plain wiring: `contact-handler.mjs`, `richiesta-handler.mjs` and
// `consegna-handler.mjs` hold the testable logic; the build-time catalogue
// (0.4-T4), the committed CAP dataset (0.5-T3b) and the hand-delivery boundary
// (0.5-T3d), the Worker strings (0.5-T7), every published painting for the
// account lists (0.6-T6), the diary's published pages (0.9) and all of them for its editor (0.9-T12), all the paintings for the editor (0.7-T4) and `ctx.waitUntil` for the request emails
// are passed in.
import { BUILD_DATA, BUILD_SHA, BUILD_TARGET, IS_COMING_SOON, PRINCIPALE } from './env-target.generated.mjs';
import { handleApiRequest } from './contact-handler.mjs';
import { CATALOGO, DIARIO, EDITOR, PAGINE_DIARIO, QUADRI } from './catalogo.generated.mjs';
import { togliFotoScadute } from './foto-scadute.mjs';
import { mandaTutto } from './novita.mjs';
import { TESTI } from './testi.generated.mjs';
import capIt from '../data/cap-it.json';
import confine from '../data/consegna-confine.json';

export default {
  fetch(request, rawEnv, ctx) {
    const env = { ...rawEnv, TARGET: BUILD_TARGET, IS_COMING_SOON, PRINCIPALE, BUILD_SHA, BUILD_DATA };
    return handleApiRequest(request, env, {
      catalogo: CATALOGO,
      quadri: QUADRI,
      pagine: PAGINE_DIARIO,
      editor: EDITOR,
      diario: DIARIO,
      capData: capIt.cap,
      confine: confine.parti,
      testi: TESTI,
      manda: mandaTutto,
      togliFoto: togliFotoScadute,
      waitUntil: (promise) => ctx.waitUntil(promise),
    });
  },
};
