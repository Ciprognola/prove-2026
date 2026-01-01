#!/usr/bin/env node
// Private photo archive (ADR-012, D176, D191): the photo of every painting as
// received (rotated, no metadata, long side at most 6000 px) lives as one asset
// `<slug>.<ext>` of the GitHub Release `archivio-foto`, outside Git history.
//
// One interface, two adapters:
//   has(slug)              → Promise<boolean>
//   put(slug, filePath)    → Promise<void>, replaces every earlier `<slug>.*`
//   get(slug, destDir)     → Promise<string | null>, the downloaded path
// `ghArchive` talks to the release with the `gh` CLI; `folderArchive` keeps the
// files in a local directory (tests, local runs).
//
// `node scripts/archivio-foto.mjs --prova` is a live smoke test against a
// temporary release; see runProva().
import { execFile as nodeExecFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

export const RELEASE_TAG = 'archivio-foto';
export const RELEASE_TITLE = 'Archivio foto dei quadri';
export const RELEASE_NOTES =
  "Le foto originali dei quadri (una per quadro, `<slug>.<estensione>`), scritte dall'Action `upload-quadri`. " +
  'Non eliminare questa release: eliminarla cancella gli originali (ADR-012).';
export const RETRIES = 3;

const defaultExecFile = promisify(nodeExecFile);

/** Asset names are `<slug>.<ext>`; true when `name` is any photo of `slug`. */
function isPhotoOf(slug, name) {
  const ext = extname(name);
  return ext !== '' && name.slice(0, -ext.length) === slug;
}

/** Local directory adapter, for tests and local runs. */
export function folderArchive(dir) {
  const files = (slug) => (existsSync(dir) ? readdirSync(dir).filter((n) => isPhotoOf(slug, n)) : []);
  return {
    async has(slug) {
      return files(slug).length > 0;
    },
    async put(slug, filePath) {
      mkdirSync(dir, { recursive: true });
      for (const old of files(slug)) rmSync(join(dir, old));
      copyFileSync(filePath, join(dir, `${slug}${extname(filePath).toLowerCase()}`));
    },
    async get(slug, destDir) {
      const [name] = files(slug);
      if (!name) return null;
      mkdirSync(destDir, { recursive: true });
      copyFileSync(join(dir, name), join(destDir, name));
      return join(destDir, name);
    },
    /** Asset names, for tests. */
    async names() {
      return existsSync(dir) ? readdirSync(dir).sort() : [];
    },
  };
}

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * `gh` release adapter. Every call goes through `execFile` with an argument
 * array, never a shell string, and is retried up to RETRIES times; the last
 * failure is thrown with the slug in the message.
 *
 * Options: `tag` (default `archivio-foto`), `repo` (`owner/name`; default: the
 * repository `gh` finds), `target` (branch the first release's tag is made
 * on, default `dev`), `execFile` and `sleep` (tests).
 */
export function ghArchive({ tag = RELEASE_TAG, repo, target = 'dev', execFile = defaultExecFile, sleep = sleepMs } = {}) {
  const repoArgs = repo ? ['--repo', repo] : [];
  const run = (args) => execFile('gh', [...args, ...repoArgs], { maxBuffer: 64 * 1024 * 1024 });

  async function retry(slug, what, fn) {
    let last;
    for (let attempt = 1; attempt <= RETRIES; attempt += 1) {
      try {
        return await fn();
      } catch (err) {
        last = err;
        if (attempt < RETRIES) await sleep(1000 * attempt);
      }
    }
    const detail = (last?.stderr || last?.message || String(last)).toString().trim().split('\n')[0];
    throw new Error(`archivio foto «${slug}»: ${what} non riuscito dopo ${RETRIES} tentativi (${detail})`);
  }

  /** Asset names of the release, or null when the release does not exist. */
  async function listAssets() {
    try {
      const { stdout } = await run(['release', 'view', tag, '--json', 'assets']);
      return JSON.parse(stdout).assets.map((a) => a.name);
    } catch (err) {
      if (/release not found/i.test(`${err.stderr ?? ''}${err.message ?? ''}`)) return null;
      throw err;
    }
  }

  async function ensureRelease() {
    if ((await listAssets()) !== null) return;
    await run(['release', 'create', tag, '--target', target, '--title', RELEASE_TITLE, '--notes', RELEASE_NOTES, '--prerelease', '--latest=false']);
  }

  return {
    async has(slug) {
      return retry(slug, 'controllo', async () => (await listAssets())?.some((n) => isPhotoOf(slug, n)) ?? false);
    },
    async put(slug, filePath) {
      return retry(slug, 'salvataggio', async () => {
        await ensureRelease();
        for (const name of (await listAssets()) ?? []) {
          if (isPhotoOf(slug, name)) await run(['release', 'delete-asset', tag, name, '--yes']);
        }
        // The asset takes the file's own name, so upload a copy named `<slug>.<ext>`.
        const tmp = mkdtempSync(join(tmpdir(), 'archivio-'));
        try {
          const named = join(tmp, `${slug}${extname(filePath).toLowerCase()}`);
          copyFileSync(filePath, named);
          await run(['release', 'upload', tag, named, '--clobber']);
        } finally {
          rmSync(tmp, { recursive: true, force: true });
        }
      });
    },
    async get(slug, destDir) {
      return retry(slug, 'download', async () => {
        const name = ((await listAssets()) ?? []).find((n) => isPhotoOf(slug, n));
        if (!name) return null;
        mkdirSync(destDir, { recursive: true });
        await run(['release', 'download', tag, '--pattern', name, '--dir', destDir, '--clobber']);
        return join(destDir, name);
      });
    },
    /** Asset names (null: no release), for the smoke test. */
    listAssets,
    /** Deletes the release and its tag; used only by the smoke test. */
    async deleteRelease() {
      await run(['release', 'delete', tag, '--yes', '--cleanup-tag']);
    },
  };
}

/**
 * Live smoke test (`--prova`): works against the temporary release
 * `archivio-foto-prova`, never the real one. Creates it, puts a JPEG, puts a
 * PNG for the same slug, checks that only the PNG remains, gets it back,
 * compares the bytes, and deletes the release and its tag.
 */
export async function runProva({ log = console.log } = {}) {
  const { default: sharp } = await import('sharp');
  const tag = `${RELEASE_TAG}-prova`;
  const archive = ghArchive({ tag, repo: process.env.GITHUB_REPOSITORY });
  const work = mkdtempSync(join(tmpdir(), 'archivio-prova-'));
  const slug = 'quadro-di-prova';
  const check = (ok, what) => {
    if (!ok) throw new Error(`prova fallita: ${what}`);
    log(`ok: ${what}`);
  };
  try {
    const base = sharp({ create: { width: 64, height: 48, channels: 3, background: '#a08060' } });
    const jpg = join(work, 'in.jpg');
    const png = join(work, 'in.png');
    await base.clone().jpeg().toFile(jpg);
    await base.clone().png().toFile(png);

    check((await archive.listAssets()) === null, `la release ${tag} non esiste ancora`);
    await archive.put(slug, jpg);
    check((await archive.listAssets()).join() === `${slug}.jpg`, 'dopo il JPEG c’è solo quadro-di-prova.jpg');
    await archive.put(slug, png);
    check((await archive.listAssets()).join() === `${slug}.png`, 'dopo il PNG resta solo quadro-di-prova.png');
    check(await archive.has(slug), 'has() vede la foto');
    const got = await archive.get(slug, join(work, 'out'));
    check(basename(got) === `${slug}.png`, 'get() scarica quadro-di-prova.png');
    check(readFileSync(got).equals(readFileSync(png)), 'i byte scaricati sono identici');
    check((await archive.get('altro-quadro', join(work, 'out'))) === null, 'get() di un quadro assente dà null');
  } finally {
    rmSync(work, { recursive: true, force: true });
    try {
      await archive.deleteRelease();
      log(`release ${tag} e il suo tag eliminati`);
    } catch (err) {
      log(`attenzione: release ${tag} non eliminata (${err.stderr || err.message})`);
    }
  }
  log('Prova superata.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--prova')) {
    runProva().catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
  } else {
    console.error('Uso: node scripts/archivio-foto.mjs --prova');
    process.exit(2);
  }
}
