import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { folderArchive, ghArchive, RELEASE_TAG, RETRIES } from './archivio-foto.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'archivio-test-'));

test('folder adapter: put, has, get and a missing slug', async () => {
  const dir = tmp();
  const archive = folderArchive(join(dir, 'archivio'));
  const src = join(dir, 'foto.JPG');
  writeFileSync(src, 'bytes-1');
  assert.equal(await archive.has('mare'), false);
  assert.equal(await archive.get('mare', join(dir, 'out')), null);
  await archive.put('mare', src);
  assert.equal(await archive.has('mare'), true);
  assert.deepEqual(await archive.names(), ['mare.jpg']);
  const got = await archive.get('mare', join(dir, 'out'));
  assert.equal(basename(got), 'mare.jpg');
  assert.equal(readFileSync(got, 'utf8'), 'bytes-1');
});

test('folder adapter: a slug is not a prefix match (mare vs mare-2)', async () => {
  const dir = tmp();
  const archive = folderArchive(join(dir, 'archivio'));
  const src = join(dir, 'foto.jpg');
  writeFileSync(src, 'x');
  await archive.put('mare-2', src);
  assert.equal(await archive.has('mare'), false);
  assert.equal(await archive.has('mare-2'), true);
});

test('folder adapter: a new photo with another extension leaves no old copy', async () => {
  const dir = tmp();
  const archive = folderArchive(join(dir, 'archivio'));
  writeFileSync(join(dir, 'a.jpg'), 'jpeg');
  writeFileSync(join(dir, 'b.png'), 'png');
  await archive.put('mare', join(dir, 'a.jpg'));
  await archive.put('mare', join(dir, 'b.png'));
  assert.deepEqual(await archive.names(), ['mare.png']);
  assert.equal(readFileSync(await archive.get('mare', join(dir, 'out')), 'utf8'), 'png');
});

/** A stubbed execFile that records every call and answers from a fake release. */
function fakeGh({ release = true, assets = [], fail = 0, failWith = 'boom' } = {}) {
  const calls = [];
  const state = { release, assets: [...assets], fail };
  const execFile = async (file, args) => {
    calls.push([file, ...args]);
    if (state.fail > 0 && args[0] === 'release' && args[1] !== 'view') {
      state.fail -= 1;
      throw Object.assign(new Error('Command failed'), { stderr: failWith });
    }
    const [, sub] = args;
    if (sub === 'view') {
      if (!state.release) throw Object.assign(new Error('Command failed'), { stderr: 'release not found' });
      return { stdout: JSON.stringify({ assets: state.assets.map((name) => ({ name })) }) };
    }
    if (sub === 'create') state.release = true;
    if (sub === 'delete-asset') state.assets = state.assets.filter((n) => n !== args[3]);
    if (sub === 'upload') state.assets.push(basename(args[3]));
    if (sub === 'download') {
      const dirAt = args.indexOf('--dir');
      writeFileSync(join(args[dirAt + 1], args[args.indexOf('--pattern') + 1]), 'downloaded');
    }
    return { stdout: '' };
  };
  return { calls, state, execFile };
}

const noSleep = async () => {};

test('gh adapter: first put creates a pre-release that is never latest, then uploads <slug>.<ext>', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'foto.PNG'), 'x');
  const gh = fakeGh({ release: false });
  const archive = ghArchive({ execFile: gh.execFile, sleep: noSleep, repo: 'o/r' });
  await archive.put('mare', join(dir, 'foto.PNG'));
  const create = gh.calls.find((c) => c[2] === 'create');
  assert.deepEqual(create, [
    'gh', 'release', 'create', RELEASE_TAG, '--target', 'dev', '--title', 'Archivio foto dei quadri',
    '--notes', create[9], '--prerelease', '--latest=false', '--repo', 'o/r',
  ]);
  assert.match(create[9], /non eliminare/i);
  const upload = gh.calls.find((c) => c[2] === 'upload');
  assert.equal(upload[1], 'release');
  assert.equal(upload[3], upload[4].replace(/\\/g, '/') === upload[4] ? upload[3] : upload[3]);
  assert.equal(basename(upload[4]), 'mare.png');
  assert.ok(upload.includes('--clobber'));
  assert.deepEqual(gh.state.assets, ['mare.png']);
  // The temporary copy used for the upload is gone.
  assert.ok(!existsSync(upload[4]));
});

test('gh adapter: put deletes every <slug>.* asset first and leaves other slugs alone', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'foto.png'), 'x');
  const gh = fakeGh({ assets: ['mare.jpg', 'mare.webp', 'mare-2.jpg', 'altro.jpg'] });
  const archive = ghArchive({ execFile: gh.execFile, sleep: noSleep });
  await archive.put('mare', join(dir, 'foto.png'));
  const deletes = gh.calls.filter((c) => c[2] === 'delete-asset').map((c) => c.slice(0, 6));
  assert.deepEqual(deletes, [
    ['gh', 'release', 'delete-asset', RELEASE_TAG, 'mare.jpg', '--yes'],
    ['gh', 'release', 'delete-asset', RELEASE_TAG, 'mare.webp', '--yes'],
  ]);
  assert.deepEqual(gh.state.assets.sort(), ['altro.jpg', 'mare-2.jpg', 'mare.png']);
  assert.ok(!gh.calls.some((c) => c[2] === 'create'), 'an existing release is not recreated');
});

test('gh adapter: has() and get() use view and download with argument arrays', async () => {
  const dir = tmp();
  const gh = fakeGh({ assets: ['mare.jpg'] });
  const archive = ghArchive({ execFile: gh.execFile, sleep: noSleep });
  assert.equal(await archive.has('mare'), true);
  assert.equal(await archive.has('cielo'), false);
  const got = await archive.get('mare', join(dir, 'out'));
  assert.equal(basename(got), 'mare.jpg');
  assert.equal(readFileSync(got, 'utf8'), 'downloaded');
  assert.deepEqual(gh.calls.at(-1), ['gh', 'release', 'download', RELEASE_TAG, '--pattern', 'mare.jpg', '--dir', join(dir, 'out'), '--clobber']);
  assert.equal(await archive.get('cielo', join(dir, 'out')), null);
  for (const call of gh.calls) assert.ok(Array.isArray(call), 'every call is an argument array');
});

test('gh adapter: with no release, has() is false and get() is null without error', async () => {
  const gh = fakeGh({ release: false });
  const archive = ghArchive({ execFile: gh.execFile, sleep: noSleep });
  assert.equal(await archive.has('mare'), false);
  assert.equal(await archive.get('mare', tmp()), null);
});

test('gh adapter: a failing call is retried, then succeeds', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'foto.jpg'), 'x');
  const gh = fakeGh({ fail: 2 });
  const archive = ghArchive({ execFile: gh.execFile, sleep: noSleep });
  await archive.put('mare', join(dir, 'foto.jpg'));
  assert.deepEqual(gh.state.assets, ['mare.jpg']);
});

test('gh adapter: after 3 failed attempts it throws with the slug in the message', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'foto.jpg'), 'x');
  const gh = fakeGh({ fail: 99, failWith: 'HTTP 502' });
  let sleeps = 0;
  const archive = ghArchive({ execFile: gh.execFile, sleep: async () => { sleeps += 1; } });
  await assert.rejects(archive.put('la-musa', join(dir, 'foto.jpg')), (err) => {
    assert.match(err.message, /«la-musa»/);
    assert.match(err.message, /HTTP 502/);
    return true;
  });
  assert.equal(RETRIES, 3);
  assert.equal(sleeps, 2);
  assert.equal(gh.calls.filter((c) => c[2] === 'upload').length, 3);
});
