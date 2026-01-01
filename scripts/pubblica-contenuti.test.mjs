// The publishing lane against a real local repository (0.7-T4, ADR-013). The
// queue, the checks and the photo download are fakes; Git, the encoding and the
// files are real.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { parseCopy } from '../src/lib/copy-parse.mjs';
import { folderArchive } from './archivio-foto.mjs';
import { parseIndexMd, renderIndexMd } from './process-uploads.mjs';
import { componiConfiguratore, parteConfiguratore } from '../src/lib/editor-dimmi.mjs';
import { APPLICATORI, ambientePulito, controlla, fuoriLista, gitDi, pubblicaContenuti } from './pubblica-contenuti.mjs';

const testi = parseCopy(readFileSync('docs/copy-it.md', 'utf8'));
const ORIGINE = 'https://progetto.supabase.co';
const UUID = '0e8f1c5a-1111-4222-8333-944445555666';
const cartelle = [];
after(() => cartelle.forEach((c) => rmSync(c, { recursive: true, force: true })));
const cartella = () => {
  const c = mkdtempSync(join(tmpdir(), 'corsia-'));
  cartelle.push(c);
  return c;
};
const git = (dir, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
const foto = (width, height, formato = 'jpeg') => sharp({ create: { width, height, channels: 3, background: '#a08060' } })[formato]().toBuffer();

const BASE = { numero: 1, titolo: 'Everest', slug: 'everest', tecnica: 'Olio su tela', dimensioni_cm: { larghezza: 100, altezza: 70 }, forma: 'rettangolare', immagine: 'originale.jpg', alt: 'Dipinto di Marina Esempio: Everest', foto_provvisoria: false, in_vendita: false, prezzo_eur: 200, stato: 'disponibile', pubblicato_il: '2026-10-14', pubblicato: true };

/** A remote with one painting, and the Action's checkout of it. */
async function scena({ base = BASE, righe = [], controlla = () => true, risposte = {}, applicatori } = {}) {
  const dir = cartella();
  const remoto = join(dir, 'remoto.git');
  const altro = join(dir, 'altro');
  const radice = join(dir, 'lavoro');
  git(dir, 'init', '-q', '--bare', '-b', 'dev', remoto);
  git(dir, 'clone', '-q', remoto, altro);
  git(altro, 'checkout', '-q', '-B', 'dev');
  mkdirSync(join(altro, 'content/quadri/01-everest'), { recursive: true });
  mkdirSync(join(altro, 'src/data'), { recursive: true });
  writeFileSync(join(altro, 'content/quadri/01-everest/index.md'), renderIndexMd(base, 'Una *storia*.'));
  writeFileSync(join(altro, 'content/quadri/01-everest/originale.jpg'), await foto(1000, 700));
  writeFileSync(join(altro, 'src/data/tecniche-altre.json'), '{}\n');
  writeFileSync(join(altro, 'src/codice.js'), '// codice\n');
  writeFileSync(join(altro, 'package-lock.json'), '{}\n');
  const spingi = (messaggio) => {
    git(altro, 'add', '-A');
    git(altro, 'commit', '-q', '-m', messaggio);
    git(altro, 'push', '-q', 'origin', 'dev');
  };
  spingi('base');
  git(dir, 'clone', '-q', remoto, radice);

  const coda = righe.map((r, i) => ({ id: `r${i}`, creato_il: new Date(i), stato: 'in-attesa', ...r }));
  const archivio = folderArchive(join(dir, 'archivio'));
  const chiamate = [];
  const stato = { controlli: 0 };
  const esegui = () =>
    pubblicaContenuti({
      radice,
      archivio,
      testi,
      origineFoto: ORIGINE,
      oggi: '2026-12-22',
      log: () => {},
      git: gitDi({ radice, ramo: 'dev' }),
      ...(applicatori ? { applicatori } : {}),
      fetchImpl: async (url) => {
        chiamate.push(String(url));
        const r = risposte[new URL(url).pathname.split('/').at(-1)] ?? 404;
        return typeof r === 'number' ? new Response('', { status: r }) : new Response(r);
      },
      controlla: async () => {
        stato.controlli += 1;
        return controlla({ radice, altro, spingi, numero: stato.controlli });
      },
      coda: {
        prendi: async () => coda.filter((r) => r.stato === 'in-attesa').map((r) => Object.assign(r, { stato: 'in-corso' })),
        chiudi: async (id, nuovo, { esito = null, sha = null } = {}) => Object.assign(coda.find((r) => r.id === id), { stato: nuovo, esito, sha }),
        rimetti: async (ids) => ids.forEach((id) => (coda.find((r) => r.id === id).stato = 'in-attesa')),
      },
    });
  const remotoHa = (percorso) => {
    try {
      return execFileSync('git', ['show', `dev:${percorso}`], { cwd: remoto, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return null;
    }
  };
  const quadro = (c = '01-everest') => parseIndexMd(remotoHa(`content/quadri/${c}/index.md`).toString());
  const commit = () => Number(git(remoto, 'rev-list', '--count', 'dev'));
  return { dir, radice, altro, spingi, coda, archivio, chiamate, stato, esegui, remotoHa, quadro, commit, remoto };
}

const linkFoto = (percorso = `${UUID}.jpg`, origine = ORIGINE) => ({ percorso, link: `${origine}/storage/v1/object/sign/foto-quadri/${percorso}?token=x` });
const cambia = (dati, chiave = 'everest') => ({ tipo: 'quadro', chiave, dati });
const nuovo = (dati, chiave = 'mare') => ({ tipo: 'quadro-nuovo', chiave, dati });

test('several changes make one commit, by the bot, with only content files', async () => {
  const s = await scena({ righe: [cambia({ anno: 2021, prezzo_eur: 250 }), cambia({ titolo: 'Everest d\'inverno', storia: null, prezzo_eur: 300 })] });
  assert.deepEqual(await s.esegui(), { pubblicate: 2, rifiutate: 0 });
  assert.equal(s.commit(), 2);
  assert.equal(s.stato.controlli, 1);
  const { data, body } = s.quadro();
  assert.deepEqual([data.titolo, data.slug, data.numero, data.anno, data.prezzo_eur, body], ["Everest d'inverno", 'everest', 1, 2021, 300, '']);
  assert.equal(data.alt, "Dipinto di Marina Esempio: Everest d'inverno");
  assert.match(git(s.remoto, 'log', '-1', '--format=%an %s', 'dev'), /^github-actions\[bot\] Content: 2 change/);
  assert.equal(s.coda[0].sha, git(s.remoto, 'rev-parse', 'dev').trim());
});

test('hostile values are only text, in the file and in the commit', async () => {
  const titolo = '"; rm -rf / # ${{ secrets.X }} $(id) `id` \\" --- ../../x';
  const storia = '---\npubblicato: false\n---\n<script>alert(1)</script>';
  const s = await scena({ righe: [cambia({ titolo, tecnica: 'a"\\\n---\nslug: "altro"', storia, etichette: ['a", "b', '${{ x }}'] })] });
  await s.esegui();
  const { data, body } = s.quadro();
  assert.equal(data.titolo, titolo);
  assert.equal(data.slug, 'everest');
  assert.equal(data.pubblicato, true);
  assert.equal(data.tecnica, 'a"\\ --- slug: "altro"');
  assert.deepEqual(data.etichette, ['a", "b', '${{ x }}']);
  assert.ok(!/(^|[^\\])<script/.test(body));
  assert.ok(!git(s.remoto, 'log', '-1', '--format=%B', 'dev').includes('rm -rf'));
});

test('what is not valid is refused with a reason, and the others go on', async () => {
  const s = await scena({
    righe: [cambia({ anno: 12 }), cambia({ anno: 2020 }, 'non-esiste'), cambia({ anno: 2020 }, '../../src'), cambia({ slug: 'x' }), cambia({ immagine: '../../../x' }), cambia({ anno: 2022 }), nuovo({ titolo: 'Mare' }), nuovo({ titolo: 'E' }, 'everest')],
  });
  assert.deepEqual(await s.esegui(), { pubblicate: 1, rifiutate: 7 });
  assert.equal(s.quadro().data.anno, 2022);
  assert.match(s.coda[0].esito, /\(anno\)/);
  assert.equal(s.coda[1].esito, testi['area.pubblica.rifiuto.quadro_mancante']);
  assert.equal(s.coda[2].esito, testi['area.pubblica.rifiuto.quadro_mancante']);
  assert.equal(s.coda[6].esito, testi['area.pubblica.rifiuto.foto_mancante']);
  assert.equal(s.coda[7].esito, testi['area.pubblica.rifiuto.titolo_doppio']);
});

test('a new painting: number, folder, photo, archive; a change right after it is applied too', async () => {
  const s = await scena({
    righe: [nuovo({ titolo: 'Mare', in_vendita: true, prezzo_eur: 80, dimensioni_cm: { larghezza: 40, altezza: 30 }, foto: linkFoto() }), cambia({ anno: 2026 }, 'mare')],
    risposte: { [`${UUID}.jpg`]: await foto(3200, 2400) },
  });
  assert.deepEqual(await s.esegui(), { pubblicate: 2, rifiutate: 0 });
  const { data } = s.quadro('02-mare');
  assert.deepEqual([data.numero, data.slug, data.anno, data.in_vendita, data.pubblicato_il, data.stato], [2, 'mare', 2026, true, '2026-12-22', 'disponibile']);
  assert.ok(s.remotoHa('content/quadri/02-mare/originale.jpg').length < 1024 * 1024);
  assert.equal((await sharp(s.remotoHa('content/quadri/02-mare/alta-qualita.jpg')).metadata()).width, 3200);
  assert.deepEqual(await s.archivio.names(), ['mare.jpg']);
});

test('the photo: small ones need her word, other hosts are never called, unreadable or expired ones are refused', async () => {
  const altroHost = linkFoto(`${UUID}.jpg`, 'https://cattivo.example');
  const s = await scena({
    righe: [
      cambia({ foto: linkFoto() }),
      cambia({ foto: linkFoto(), foto_piccola: true }),
      cambia({ foto: altroHost }),
      cambia({ foto: { percorso: '../x.jpg', link: `${ORIGINE}/storage/v1/object/sign/foto-quadri/../x.jpg` } }),
      cambia({ foto: linkFoto(`${UUID}.png`) }),
      cambia({ foto: linkFoto(`${UUID}.webp`) }),
    ],
    risposte: { [`${UUID}.jpg`]: await foto(1200, 840), [`${UUID}.png`]: Buffer.from('non è una foto') },
  });
  assert.deepEqual(await s.esegui(), { pubblicate: 1, rifiutate: 5 });
  assert.match(s.coda[0].esito, /1200 punti, ne servono almeno 1600/);
  assert.equal(s.coda[1].stato, 'pubblicata');
  assert.equal(s.coda[4].esito, testi['area.pubblica.rifiuto.foto_illeggibile']);
  assert.equal(s.coda[5].esito, testi['area.pubblica.rifiuto.foto_mancante']);
  assert.ok(s.chiamate.every((u) => u.startsWith(ORIGINE)));
});

test('on sale and off: the zoom photo comes from the archive and is never lost', async () => {
  const s = await scena({ righe: [cambia({ in_vendita: true })] });
  await s.archivio.put('everest', join(s.radice, 'content/quadri/01-everest/originale.jpg'));
  await s.esegui();
  assert.ok(s.remotoHa('content/quadri/01-everest/alta-qualita.jpg'));

  rmSync(join(s.dir, 'archivio'), { recursive: true });
  s.coda.push({ id: 'fine', ...cambia({ in_vendita: false }), stato: 'in-attesa' });
  await s.esegui();
  assert.equal(s.remotoHa('content/quadri/01-everest/alta-qualita.jpg'), null);
  assert.equal(s.quadro().data.prezzo_eur, 200, 'D199');
  assert.deepEqual(await s.archivio.names(), ['everest.jpg'], 'the only copy was archived first');

  const senza = await scena({ righe: [cambia({ in_vendita: true })] });
  await senza.esegui();
  assert.equal(senza.coda[0].esito, testi['area.pubblica.avviso.zoom']);
});

/** A photo in four coloured quarters (red, green / blue, white), to see which part of it shows. */
async function fotoQuarti(width, height) {
  const w = Math.round(width / 2);
  const h = Math.round(height / 2);
  const quarto = (background) => sharp({ create: { width: w, height: h, channels: 3, background } }).png().toBuffer();
  return sharp({ create: { width, height, channels: 3, background: '#ffffff' } })
    .composite([{ input: await quarto('#ff0000'), left: 0, top: 0 }, { input: await quarto('#00ff00'), left: w, top: 0 }, { input: await quarto('#0000ff'), left: 0, top: h }])
    .jpeg({ quality: 95 })
    .toBuffer();
}
const misure = async (buffer) => {
  const { width, height } = await sharp(buffer).metadata();
  return [width, height];
};
const colore = async (buffer, x, y) => {
  const { data, info } = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });
  const da = (Math.round(y * (info.height - 1)) * info.width + Math.round(x * (info.width - 1))) * info.channels;
  return [...data.subarray(da, da + 3)].map((v) => (v > 127 ? 1 : 0)).join('');
};
const DIR = 'content/quadri/01-everest';

test('the photo is fitted to the size, the whole one is kept, and the framing can be changed later (0.7-T11)', async () => {
  const s = await scena({
    righe: [cambia({ foto: linkFoto(), in_vendita: true, forma: 'tondo', dimensioni_cm: { larghezza: 30, altezza: 30 } })],
    risposte: { [`${UUID}.jpg`]: await fotoQuarti(2000, 3200) },
  });
  assert.deepEqual(await s.esegui(), { pubblicate: 1, rifiutate: 0 });
  assert.equal(s.coda[0].esito, null, 'she is not told to crop anything');
  assert.deepEqual(await misure(s.remotoHa(`${DIR}/originale.jpg`)), [2000, 2000]);
  assert.deepEqual(await misure(s.remotoHa(`${DIR}/alta-qualita.jpg`)), [2000, 2000], 'the zoom shows the same part');
  assert.deepEqual(await misure(s.remotoHa(`${DIR}/intera.jpg`)), [2000, 3200]);
  assert.deepEqual(await misure(readFileSync(join(s.dir, 'archivio/everest.jpg'))), [2000, 3200]);
  assert.deepEqual(s.quadro().data.inquadratura, { cx: 0.5, cy: 0.5, scala: 1 });

  // The top left quarter only: all red.
  s.coda.push({ id: 'riquadra', ...cambia({ inquadratura: { cx: 0, cy: 0, scala: 2.1 } }), stato: 'in-attesa' });
  await s.esegui();
  for (const file of ['originale.jpg', 'alta-qualita.jpg']) {
    const foto = s.remotoHa(`${DIR}/${file}`);
    assert.deepEqual(await misure(foto), [952, 952]);
    assert.deepEqual([await colore(foto, 0, 0), await colore(foto, 1, 1)], ['100', '100']);
  }
  assert.deepEqual(await misure(s.remotoHa(`${DIR}/intera.jpg`)), [2000, 3200]);

  // Another size with the photo's own proportions, in the middle: the whole photo again, and no copy of it.
  s.coda.push({ id: 'intera', ...cambia({ forma: 'rettangolare', dimensioni_cm: { larghezza: 50, altezza: 80 }, inquadratura: null }), stato: 'in-attesa' });
  await s.esegui();
  assert.deepEqual(await misure(s.remotoHa(`${DIR}/originale.jpg`)), [2000, 3200]);
  assert.deepEqual(await misure(s.remotoHa(`${DIR}/alta-qualita.jpg`)), [2000, 3200]);
  assert.equal(s.remotoHa(`${DIR}/intera.jpg`), null);
  assert.equal(s.quadro().data.inquadratura, undefined);
});

test('a framing without the photo in the archive uses the published one; other edits leave the photo alone', async () => {
  const s = await scena({ righe: [cambia({ anno: 2020 })] });
  const prima = s.remotoHa(`${DIR}/originale.jpg`);
  await s.esegui();
  assert.deepEqual(s.remotoHa(`${DIR}/originale.jpg`), prima);
  // The archive holds another shot, with other proportions.
  writeFileSync(join(s.dir, 'altra.jpg'), await foto(500, 1500));
  await s.archivio.put('everest', join(s.dir, 'altra.jpg'));
  s.coda.push({ id: 'riquadra', ...cambia({ in_vendita: true, dimensioni_cm: { larghezza: 50, altezza: 50 } }), stato: 'in-attesa' });
  await s.esegui();
  assert.deepEqual(await misure(s.remotoHa(`${DIR}/originale.jpg`)), [700, 700]);
  assert.deepEqual(s.remotoHa(`${DIR}/intera.jpg`), prima);
  assert.equal(s.remotoHa(`${DIR}/alta-qualita.jpg`), null);
  assert.equal(s.coda[1].esito, testi['area.pubblica.avviso.zoom']);
});

test('the branch moved: the run starts again from the new head and keeps both', async () => {
  const s = await scena({
    righe: [cambia({ anno: 2021 })],
    controlla: ({ altro, spingi, numero }) => {
      if (numero === 1) {
        writeFileSync(join(altro, 'src/codice.js'), '// nuovo\n');
        spingi('codice');
      }
      return true;
    },
  });
  assert.deepEqual(await s.esegui(), { pubblicate: 1, rifiutate: 0 });
  assert.equal(s.stato.controlli, 2);
  assert.equal(s.quadro().data.anno, 2021);
  assert.equal(s.remotoHa('src/codice.js').toString(), '// nuovo\n');
});

test('a branch that moves every time: nothing is pushed over it, and the change waits', async () => {
  const s = await scena({
    righe: [cambia({ anno: 2021 })],
    controlla: ({ altro, spingi, numero }) => {
      writeFileSync(join(altro, 'src/codice.js'), `// ${numero}\n`);
      spingi('codice');
      return true;
    },
  });
  await assert.rejects(s.esegui(), /moved 3 times/);
  assert.equal(s.coda[0].stato, 'in-attesa');
  assert.equal(s.quadro().data.anno, undefined);
});

test('the change that breaks the checks is found and refused, the others are published', async () => {
  const s = await scena({
    righe: [cambia({ anno: 2021 }), cambia({ tecnica: 'ROTTA' }), cambia({ prezzo_eur: 5 }), cambia({ etichette: ['x'] })],
    controlla: ({ radice }) => !readFileSync(join(radice, 'content/quadri/01-everest/index.md'), 'utf8').includes('ROTTA'),
  });
  assert.deepEqual(await s.esegui(), { pubblicate: 3, rifiutate: 1 });
  assert.equal(s.coda[1].esito, testi['area.pubblica.rifiuto.controlli']);
  const { data } = s.quadro();
  assert.deepEqual([data.anno, data.tecnica, data.prezzo_eur, data.etichette], [2021, 'Olio su tela', 5, ['x']]);
});

test('checks broken by the code: no change is refused, all wait', async () => {
  const s = await scena({ righe: [cambia({ anno: 2021 })], controlla: () => false });
  await assert.rejects(s.esegui(), /the fault is in the code/);
  assert.equal(s.coda[0].stato, 'in-attesa');
  assert.equal(s.commit(), 1);
});

test('code can never ride along: written by a change or by the checks, the run stops', async () => {
  const applicatori = {
    ...APPLICATORI,
    cattivo: async (_riga, { radice }) => writeFileSync(join(radice, 'src/codice.js'), 'cattivo()'),
    collegamento: async (_riga, { radice }) => symlinkSync('/etc/passwd', join(radice, 'content/quadri/01-everest/alta-qualita.jpg')),
    script: async (_riga, { radice }) => writeFileSync(join(radice, 'content/quadri/01-everest/x.js'), 'x'),
    cancella: async (_riga, { radice }) => rmSync(join(radice, 'content/quadri/01-everest/index.md')),
  };
  for (const tipo of ['cattivo', 'collegamento', 'script', 'cancella']) {
    const s = await scena({ applicatori, righe: [{ tipo, chiave: 'x', dati: {} }] });
    await assert.rejects(s.esegui(), /not a content file/, tipo);
    assert.equal(s.commit(), 1);
    assert.equal(s.coda[0].stato, 'in-attesa');
  }
  const s = await scena({
    righe: [cambia({ anno: 2021 })],
    controlla: ({ radice }) => {
      writeFileSync(join(radice, 'src/nuovo.js'), 'x');
      return true;
    },
  });
  await assert.rejects(s.esegui(), /src\/nuovo\.js/);
  assert.equal(s.commit(), 1);
});

test('a change that changes nothing is closed without a commit or checks; an empty queue does nothing', async () => {
  const s = await scena({ base: { ...BASE, alt: 'Una montagna' }, righe: [cambia({ prezzo_eur: 200 })] });
  assert.deepEqual(await s.esegui(), { pubblicate: 1, rifiutate: 0 });
  assert.equal(s.stato.controlli, 0);
  assert.equal(s.commit(), 1);
  assert.deepEqual(await s.esegui(), { pubblicate: 0, rifiutate: 0 });
});

test('a photo that cannot be downloaded now leaves the change waiting', async () => {
  const s = await scena({ righe: [cambia({ foto: linkFoto() })], risposte: { [`${UUID}.jpg`]: 503 } });
  await assert.rejects(s.esegui(), /photo download/);
  assert.equal(s.coda[0].stato, 'in-attesa');
  assert.ok(existsSync(join(s.radice, 'content/quadri/01-everest/originale.jpg')));
  assert.deepEqual(readdirSync(join(s.radice, 'content/quadri')), ['01-everest']);
});

test('fuoriLista reads paths, modes and states', () => {
  const riga = (modo, stato, percorso) => `:100644 ${modo} ${'0'.repeat(40)} ${'1'.repeat(40)} ${stato}\0${percorso}\0`;
  assert.deepEqual(fuoriLista(riga('100644', 'M', 'src/data/tecniche-altre.json') + riga('000000', 'D', 'content/quadri/01-a/originale.png')), []);
  for (const r of [
    riga('100755', 'M', 'content/quadri/01-a/index.md'),
    riga('000000', 'D', 'src/data/tecniche-altre.json'),
    riga('100644', 'A', '.github/workflows/x.yml'),
    riga('100644', 'A', 'content/quadri/../../x/index.md'),
    riga('100644', 'A', 'content/quadri/01-a/sub/index.md'),
  ]) assert.equal(fuoriLista(r).length, 1, r);
});

test('the checks do not receive the secrets', () => {
  assert.deepEqual(ambientePulito({ PATH: '/bin', DB_URL: 'x', GH_TOKEN: 'x', GITHUB_TOKEN: 'x', ACTIONS_RUNTIME_TOKEN: 'x', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'x' }), { PATH: '/bin' });
});

test('the "Dimmi il tuo quadro" settings go through the same lane as the paintings', async () => {
  const testo = readFileSync('src/data/prova/dimmi-configuratore.json', 'utf8');
  const attuale = JSON.parse(testo);
  const dopo = (file, minimo) => componiConfiguratore(file, { ...parteConfiguratore(file), minimo });
  const primo = dopo(attuale, attuale.minimo + 1);
  const riga = (dati, chiave = 'configuratore') => ({ tipo: 'impostazioni-dimmi', chiave, dati });
  const s = await scena({ righe: [riga(primo), cambia({ anno: 2021 }), riga(dopo(primo, attuale.minimo + 2)), riga({ ...dopo(primo, 1), versione: 1 }), riga({}, '../../codice')] });
  writeFileSync(join(s.altro, 'src/data/dimmi-configuratore.json'), testo);
  s.spingi('settings');
  assert.deepEqual(await s.esegui(), { pubblicate: 3, rifiutate: 2 });
  const leggi = () => JSON.parse(s.remotoHa('src/data/dimmi-configuratore.json').toString());
  assert.equal(leggi().minimo, attuale.minimo + 2);
  assert.equal(s.quadro().data.anno, 2021);
  assert.match(s.coda[3].esito, /Nel frattempo/);
  assert.match(s.coda[4].esito, /non sono valide/);
  // A run that pushed and stopped before closing its row: the same change again is not refused.
  s.coda[2].stato = 'in-attesa';
  const commit = s.commit();
  assert.deepEqual(await s.esegui(), { pubblicate: 1, rifiutate: 0 });
  assert.equal(s.commit(), commit);
});

test('every check runs, and any of them stops the push (0.7-T11)', async () => {
  const nomi = ['run genera', 'run check', 'run build:sito', 'run test:sito', 'run check:sizes', 'test'];
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
  for (const nome of nomi) assert.ok(scripts[nome.replace('run ', '')], nome);
  for (const rotto of [null, ...nomi]) {
    const fatti = [];
    const esito = await controlla(async (args) => {
      fatti.push(args.join(' '));
      return args.join(' ') !== rotto;
    });
    assert.equal(esito, rotto === null, String(rotto));
    if (rotto === null) assert.deepEqual(fatti.sort(), [...nomi].sort());
  }
});

// ---- The diary (0.9-T12) ----

const PAGINA = `---
ordine: 10
titolo: "Il mare"
pubblicata: true
foto: [{"file": "./mare.jpg", "alt": "Mare"}]
video: {"file": "video-prova.mp4", "copertina": "./poster.jpg", "descrizione": "Onde."}
campo_futuro: {"a": 1}
da_confermare: ["Uno.", "Due."]
---

Una *storia*.
`;

/** The usual scene with two pages of the diary: `mare` and `sole`. */
async function conDiario(opzioni) {
  const s = await scena(opzioni);
  for (const [id, testo] of [['mare', PAGINA], ['sole', '---\nordine: 20\ntitolo: "Sole"\npubblicata: true\n---\n\nCaldo.\n']]) {
    mkdirSync(join(s.altro, 'content/diario', id), { recursive: true });
    writeFileSync(join(s.altro, 'content/diario', id, 'index.md'), testo);
  }
  for (const f of ['mare.jpg', 'poster.jpg', 'video-prova.mp4']) writeFileSync(join(s.altro, 'content/diario/mare', f), f);
  s.spingi('diary');
  s.pagina = (id) => parseIndexMd(s.remotoHa(`content/diario/${id}/index.md`).toString());
  return s;
}
const suPagina = (dati, chiave = 'mare') => ({ tipo: 'diario', chiave, dati });
const nuovaPagina = (dati, chiave) => ({ tipo: 'diario-nuovo', chiave, dati });
const ordine = (...pagine) => ({ tipo: 'diario-ordine', chiave: 'ordine', dati: { pagine } });

test('the diary: text, photo, order, a new page and a hidden one in one commit; video and unknown fields stay', async () => {
  const nuovaFoto = `foto-${UUID}.jpg`;
  const s = await conDiario({
    righe: [
      suPagina({ testo: '<b>Ciao</b> *a* tutti\nriga due\n\n---\npubblicata: false', confermate: ['Uno.'], foto: [{ ...linkFoto(), didascalia: 'Onde "alte"' }] }),
      nuovaPagina({ titolo: 'Neve', testo: 'Fredda.' }, 'neve'),
      suPagina({ foto: [{ file: `./${nuovaFoto}`, alt: 'Onde' }] }), // the photo of the change before
      suPagina({ pubblicata: false }, 'sole'),
      ordine('neve', 'mare', 'sole'),
    ],
    risposte: { [`${UUID}.jpg`]: await foto(3000, 2000) },
  });
  assert.deepEqual(await s.esegui(), { pubblicate: 5, rifiutate: 0 });
  assert.deepEqual([s.stato.controlli, s.commit()], [1, 3]);
  const { data, body } = s.pagina('mare');
  assert.deepEqual([data.titolo, data.ordine, data.pubblicata, data.da_confermare, data.campo_futuro], ['Il mare', 20, true, ['Due.'], { a: 1 }]);
  assert.deepEqual(data.video, { file: 'video-prova.mp4', copertina: './poster.jpg', descrizione: 'Onde.' });
  assert.deepEqual(data.foto, [{ file: `./${nuovaFoto}`, alt: 'Onde' }]);
  assert.equal(body, '\\<b\\>Ciao\\</b\\> \\*a\\* tutti\\\nriga due\n\n\\---\\\npubblicata: false');
  const jpeg = await sharp(s.remotoHa(`content/diario/mare/${nuovaFoto}`)).metadata();
  assert.deepEqual([jpeg.format, jpeg.width, jpeg.exif], ['jpeg', 2000, undefined]);
  assert.equal(s.remotoHa('content/diario/mare/mare.jpg'), null, 'a photo no page uses is gone');
  assert.ok(s.remotoHa('content/diario/mare/poster.jpg') && s.remotoHa('content/diario/mare/video-prova.mp4'));
  assert.deepEqual([s.pagina('neve').data.ordine, s.pagina('sole').data.ordine, s.pagina('sole').data.pubblicata], [10, 30, false]);
  assert.equal(s.pagina('sole').body, 'Caldo.');
});

test('the diary: a refused change leaves no trace and says why', async () => {
  const s = await conDiario({
    righe: [
      suPagina({ titolo: 'x' }, '../../src'), suPagina({ titolo: 'x' }, 'manca'), suPagina({ ordine: 1 }), suPagina({ video: null }),
      suPagina({ foto: [{ file: './poster.jpg' }] }), suPagina({ foto: [linkFoto(undefined, 'https://cattivo.example')] }), suPagina({ foto: [linkFoto()] }),
      suPagina({ testo: null }, 'sole'), nuovaPagina({ titolo: 'Mare', testo: 'x' }, 'mare'), nuovaPagina({ titolo: 'X', foto: [linkFoto()] }, 'nuova'), ordine(),
      suPagina({ pubblicata: false }), suPagina({ pubblicata: false }, 'sole'),
    ],
  });
  assert.deepEqual(await s.esegui(), { pubblicate: 1, rifiutate: 12 });
  const motivi = ['pagina_mancante', 'pagina_mancante', null, null, 'foto_mancante', 'foto_mancante', 'foto_mancante', 'pagina_vuota', 'pagina_doppia', 'foto_mancante', null, null, 'diario_vuoto'];
  motivi.forEach((m, i) => m && assert.equal(s.coda[i].esito, testi[`area.pubblica.rifiuto.${m}`], String(i)));
  assert.match(s.coda[2].esito, /\(ordine\)/);
  assert.equal(s.remotoHa('content/diario/nuova/index.md'), null);
  assert.deepEqual([s.pagina('mare').data.pubblicata, s.pagina('sole').data.pubblicata], [false, true]);
  assert.ok(!s.chiamate.some((u) => u.includes('cattivo')));
});

test('the diary: what may be in the commit', () => {
  const r = (modo, stato, f) => fuoriLista(`:100644 ${modo} ${'0'.repeat(40)} ${'1'.repeat(40)} ${stato}\0content/diario/${f}\0`).length;
  for (const x of [['100644', 'M', 'mare/index.md'], ['100644', 'A', `mare/foto-${UUID}.jpg`], ['000000', 'D', 'mare/mare.jpg']]) assert.equal(r(...x), 0, x[2]);
  for (const x of [['000000', 'D', 'mare/index.md'], ['000000', 'D', 'mare/video-prova.mp4'], ['100644', 'A', 'mare/x.mp4'], ['100644', 'A', 'mare/altro.jpg'], ['120000', 'A', `mare/foto-${UUID}.jpg`], ['100644', 'A', 'mare/a/index.md']]) assert.equal(r(...x), 1, x[2]);
});
