import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHIAVE_DA_SALVARE, annota, scrivi } from './account-dispositivo.mjs';
import { CHIAVE_CUORI, DURATA_MS, EVENTO_CUORI, creaCuori, cuoriNelConto } from './cuori.mjs';
import { createPreferenze } from './quadri-preferenze.mjs';

/** A browser, and a site that counts like the database: guests' rows plus one account's list. */
function scena(sito = {}) {
  const data = {};
  const storage = {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => void (data[k] = String(v)),
    removeItem: (k) => void delete data[k],
  };
  delete globalThis.window;
  const prefs = createPreferenze(storage);
  const s = { ora: 1_000_000, dentro: false, rete: true, rifiuta: false, ospiti: new Map(), conto: [], richieste: [] };
  const conta = () => {
    const n = { ...sito };
    for (const slug of [...s.conto, ...[...s.ospiti.values()].flatMap((r) => [...r])]) n[slug] = (n[slug] ?? 0) + 1;
    return n;
  };
  const fetchImpl = async (_url, { method = 'GET', body } = {}) => {
    s.richieste.push(method);
    if (!s.rete) throw new TypeError('offline');
    if (method === 'GET') return Response.json({ cuori: conta() });
    const { browser, quadro, piace } = JSON.parse(body);
    if (method === 'DELETE') s.ospiti.delete(browser);
    else {
      if (s.rifiuta) return Response.json({ errore: 'troppi' }, { status: 429 });
      const righe = s.ospiti.get(browser) ?? new Set();
      if (piace) righe.add(quadro);
      else righe.delete(quadro);
      s.ospiti.set(browser, righe);
    }
    return Response.json({ ok: true });
  };
  let id = 0;
  const pagina = () => creaCuori({ storage, dentro: () => s.dentro, fetchImpl, ora: () => s.ora, nuovoId: () => `id-${(id += 1)}` });
  const premi = (cuori, slug) => {
    const acceso = prefs.togglePiace(slug);
    if (!s.dentro) annota(storage, null);
    return cuori.premuto(slug, acceso);
  };
  return { s, data, storage, prefs, pagina, premi, fetchImpl, conta };
}

test('the number is read once and moves at once with the visitor’s ♡', async () => {
  const { s, pagina, premi, conta } = scena({ everest: 2 });
  const cuori = pagina();
  assert.equal(cuori.numero('everest'), null);
  await Promise.all([cuori.carica(), cuori.carica()]);
  assert.equal(cuori.numero('everest'), 2);
  assert.equal(cuori.numero('maiko'), 0);
  const fatto = premi(cuori, 'everest');
  assert.equal(cuori.numero('everest'), 3, 'before the site answers');
  await fatto;
  assert.deepEqual(s.richieste, ['GET', 'POST']);
  assert.equal(conta().everest, 3);

  const dopo = pagina();
  await dopo.carica();
  assert.equal(dopo.numero('everest'), 3, 'not counted twice on the next page');
  await premi(dopo, 'everest');
  assert.equal(dopo.numero('everest'), 2);
  assert.equal(conta().everest, 2);
});

test('a ♡ pressed while the numbers are on their way counts once', async () => {
  const { pagina, premi } = scena({ everest: 2 });
  const cuori = pagina();
  cuori.carica();
  await premi(cuori, 'everest');
  assert.equal(cuori.numero('everest'), 3);
});

test('after 24 hours the ♡ stays pressed and no longer counts', async () => {
  const { s, prefs, pagina, premi } = scena({ everest: 2 });
  const prima = pagina();
  await prima.carica();
  await premi(prima, 'everest');
  s.ora += DURATA_MS;
  s.ospiti.clear();
  const cuori = pagina();
  await cuori.carica();
  assert.equal(prefs.piace('everest'), true);
  assert.equal(cuori.numero('everest'), 2);
  await premi(cuori, 'everest');
  assert.equal(cuori.numero('everest'), 2, 'it was not in the count');
  await premi(cuori, 'everest');
  assert.equal(cuori.numero('everest'), 3);
});

test('refused or unreadable: the ♡ works, no number is invented', async () => {
  const { s, data, prefs, pagina, premi } = scena({ everest: 5 });
  s.rifiuta = true;
  const prima = pagina();
  await prima.carica();
  await premi(prima, 'everest');
  assert.equal(prefs.piace('everest'), true);
  assert.equal(data[CHIAVE_CUORI], undefined);
  const dopo = pagina();
  await dopo.carica();
  assert.equal(dopo.numero('everest'), 5);

  s.rete = false;
  const senza = pagina();
  await senza.carica();
  await premi(senza, 'maiko');
  assert.equal(prefs.piace('maiko'), true);
  assert.equal(senza.numero('maiko'), null);
  s.rete = true;
  await senza.carica();
  assert.equal(senza.numero('everest'), 5, 'the next painting opened asks again');
});

test('signed in, a ♡ is never sent here; at sign-in the signed-out ones stop counting', async () => {
  const { s, storage, data, prefs, pagina, premi, fetchImpl, conta } = scena({ everest: 1 });
  const cuori = pagina();
  await cuori.carica();
  await premi(cuori, 'everest');
  assert.equal(conta().everest, 2);

  // The sign-in: the lists are in the account, not saved yet, then saved.
  s.dentro = true;
  s.conto = ['everest', 'maiko'];
  prefs.sostituisci({ piace: s.conto }, 'account');
  annota(storage, 'anna');
  const finestra = new EventTarget();
  let detto = 0;
  finestra.addEventListener(EVENTO_CUORI, () => (detto += 1));
  scrivi(storage, CHIAVE_DA_SALVARE, '1');
  await cuoriNelConto({ storage, fetchImpl, finestra });
  assert.equal(s.ospiti.size, 1, 'nothing is taken away before the account has it');
  scrivi(storage, CHIAVE_DA_SALVARE, null);
  await cuoriNelConto({ storage, fetchImpl, finestra });
  assert.equal(detto, 1);
  assert.equal(data[CHIAVE_CUORI], undefined);
  assert.equal(conta().everest, 2);

  await cuori.nelConto();
  assert.equal(cuori.numero('everest'), 2);
  assert.equal(cuori.numero('maiko'), 1);
  s.richieste.length = 0;
  await cuori.nelConto();
  await premi(cuori, 'maiko');
  assert.equal(cuori.numero('maiko'), 0);
  assert.deepEqual(s.richieste, [], 'nothing changed: not read again, and nothing sent');
});

test('signed out, the last account’s ♡ still count from there and are not sent again', async () => {
  const { s, storage, prefs, pagina, premi } = scena();
  s.conto = ['everest'];
  prefs.sostituisci({ piace: ['everest'] }, 'account');
  annota(storage, 'anna');
  const cuori = pagina();
  await cuori.carica();
  assert.equal(cuori.numero('everest'), 1);
  await premi(cuori, 'everest');
  assert.equal(cuori.numero('everest'), 0);
  await premi(cuori, 'everest');
  assert.equal(cuori.numero('everest'), 1);
  assert.deepEqual(s.richieste, ['GET']);
});
