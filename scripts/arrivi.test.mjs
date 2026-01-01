import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { carryLeftovers, chooseLeftovers, inboxFiles, parseMarker, renderMarker } from './arrivi.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'arrivi-'));

test('the marker round-trips file names with spaces, accents and quotes', () => {
  const files = ['Foglio quadri.xlsx', 'IMG_1234.heic', "L'età dell'oro.jpg", 'a"b.png'];
  assert.deepEqual(parseMarker(`Testo della PR\n\n${renderMarker(files)}\n`), files);
  assert.deepEqual(parseMarker(renderMarker([])), []);
});

test('the marker is a one-line HTML comment that a file name cannot close', () => {
  const marker = renderMarker(['--> <script>.jpg']);
  assert.ok(marker.startsWith('<!--') && marker.endsWith('-->'));
  assert.equal(marker.includes('\n'), false);
  assert.equal(marker.indexOf('-->'), marker.length - 3);
  assert.deepEqual(parseMarker(marker), ['--> <script>.jpg']);
});

test('parseMarker: no marker, broken JSON or a non-list gives null', () => {
  assert.equal(parseMarker('Solo testo'), null);
  assert.equal(parseMarker(undefined), null);
  assert.equal(parseMarker('<!-- upload-quadri:rimasti [1, 2] -->'), null);
  assert.equal(parseMarker('<!-- upload-quadri:rimasti ["a" -->'), null);
});

test('chooseLeftovers keeps marked files still in the old inbox, once, and never a path', () => {
  const marked = ['a.jpg', 'a.jpg', 'gone.jpg', '../evil.txt', 'sub/x.jpg', '..', 'b.xlsx'];
  assert.deepEqual(chooseLeftovers(marked, ['a.jpg', 'b.xlsx', 'processed.jpg', '../evil.txt', 'sub/x.jpg']), ['a.jpg', 'b.xlsx']);
  assert.deepEqual(chooseLeftovers([], ['a.jpg']), []);
});

test('carryLeftovers copies only the marked files, not the processed ones nor .gitkeep', () => {
  const root = tmp();
  const from = join(root, 'old');
  const to = join(root, 'new', 'uploads', 'inbox');
  mkdirSync(from);
  for (const name of ['.gitkeep', 'done.jpg', 'left.jpg', 'Foglio.xlsx']) writeFileSync(join(from, name), name);
  const body = `Corpo\n\n${renderMarker(['Foglio.xlsx', 'left.jpg', 'missing.jpg'])}`;
  assert.deepEqual(carryLeftovers({ body, fromDir: from, toDir: to }), ['Foglio.xlsx', 'left.jpg']);
  assert.deepEqual(readdirSync(to).sort(), ['Foglio.xlsx', 'left.jpg']);
  assert.equal(readFileSync(join(to, 'left.jpg'), 'utf8'), 'left.jpg');
});

test('carryLeftovers: an empty marker carries nothing and creates nothing; no marker likewise', () => {
  const root = tmp();
  const from = join(root, 'old');
  const to = join(root, 'new');
  mkdirSync(from);
  writeFileSync(join(from, 'a.jpg'), 'x');
  assert.deepEqual(carryLeftovers({ body: renderMarker([]), fromDir: from, toDir: to }), []);
  assert.deepEqual(carryLeftovers({ body: 'niente', fromDir: from, toDir: to }), []);
  assert.equal(existsSync(to), false);
});

test('inboxFiles ignores .gitkeep and folders, and a missing folder is empty', () => {
  const dir = tmp();
  writeFileSync(join(dir, '.gitkeep'), '');
  mkdirSync(join(dir, 'cartella'));
  assert.deepEqual(inboxFiles(dir), []);
  assert.deepEqual(inboxFiles(join(dir, 'nessuna')), []);
  writeFileSync(join(dir, 'a.jpg'), 'x');
  assert.deepEqual(inboxFiles(dir), ['a.jpg']);
});

test('the command line, as the workflow calls it', () => {
  const root = tmp();
  const from = join(root, 'old');
  const to = join(root, 'new');
  mkdirSync(from);
  writeFileSync(join(from, 'left.jpg'), 'x');
  writeFileSync(join(root, 'body.md'), `Corpo\n${renderMarker(['left.jpg'])}\n`);
  const script = fileURLToPath(new URL('./arrivi.mjs', import.meta.url));
  const out = execFileSync(process.execPath, [script, 'carry', '--body-file', join(root, 'body.md'), '--from', from, '--to', to], { encoding: 'utf8' });
  assert.match(out, /Carried 1 file/);
  assert.deepEqual(readdirSync(to), ['left.jpg']);
  const has = (cmd, ...args) => spawnSync(process.execPath, [script, cmd, ...args]).status;
  assert.equal(has('has-files', '--dir', from), 0);
  assert.equal(has('has-files', '--dir', join(root, 'vuota')), 1);
  assert.equal(has('has-marker', '--body-file', join(root, 'body.md')), 0);
  writeFileSync(join(root, 'plain.md'), 'Senza marcatore');
  assert.equal(has('has-marker', '--body-file', join(root, 'plain.md')), 1);
  assert.equal(has('boh'), 2);
});
