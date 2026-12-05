import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { createApplication } from '../app/server.mjs';

const exec = promisify(execFile);
const repo = path.resolve(import.meta.dirname, '..');
const challenge = 'sample/piece_of_pie';
const publicFile = 'public/piece_of_pie';
const accessToken = 'test-author-token-0123456789';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ctf-author-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const file of [
    'config',
    'check-challenge',
    'pack-public',
    'pack-private',
    'lib',
    'util',
    'sample',
  ]) {
    await fs.cp(path.join(repo, file), path.join(root, file), { recursive: true });
  }
  return root;
}

function packageRequest(...files) {
  return { selections: [{ id: challenge, public: files, private: [] }] };
}

test('the CLI and the web preview detect the same public leaks without printing flags', async (t) => {
  const root = await fixture(t);
  const directory = path.join(root, challenge);
  const flag = await fs.readFile(path.join(directory, 'flag'), 'utf8');
  await fs.mkdir(path.join(directory, 'private'));
  await fs.writeFile(path.join(directory, 'private/notes.txt'), 'private example');
  await fs.copyFile(
    path.join(directory, 'private/notes.txt'),
    path.join(directory, 'public/copy.txt'),
  );
  await fs.writeFile(path.join(directory, 'public/value.txt'), flag);
  await fs.mkdir(path.join(directory, 'public/sol'));
  await fs.writeFile(path.join(directory, 'public/sol/notes.txt'), 'answer notes');

  await assert.rejects(
    exec('bash', [path.join(root, 'check-challenge'), 'sample'], { cwd: os.tmpdir() }),
    (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stdout, /project flag/);
      assert.match(error.stdout, /Private content/);
      assert.match(error.stdout, /Sensitive file/);
      assert.ok(!error.stdout.includes(flag.trim()));
      return true;
    },
  );

  const { workspace } = await createApplication({ root, token: accessToken });
  const preview = await workspace.preview(
    packageRequest('public/value.txt', 'public/copy.txt', 'public/sol/notes.txt'),
  );
  assert.equal(preview.blocked, true);
  assert.deepEqual(
    new Set(preview.issues.map((issue) => issue.code)),
    new Set(['flag-leak', 'private-leak', 'sensitive-path']),
  );
  assert.ok(!JSON.stringify(preview).includes(flag.trim()));
});

test('the author API serves and verifies the same archive the CLI creates', async (t) => {
  const root = await fixture(t);
  const output = path.join(root, 'cli-output');
  await fs.mkdir(output);
  const cli = await exec('bash', [path.join(root, 'pack-public'), challenge], {
    cwd: output,
  });
  const cliFile = cli.stdout.trim().split('\n').at(-1);

  const { server } = await createApplication({ root, token: accessToken });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  for (const asset of [
    '',
    'app.js',
    'ui.js',
    'archives.js',
    'challenges.js',
    'import-dialog.js',
    'style.css',
  ]) {
    const response = await fetch(`${base}/${asset}`);
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  }
  assert.equal((await fetch(base + '/api/challenges')).status, 401);

  const headers = { 'Content-Type': 'application/json', 'X-CTF-Request': '1' };
  const post = (route, body, extraHeaders) =>
    fetch(base + '/api/' + route, {
      method: 'POST',
      headers: { ...headers, ...extraHeaders },
      body: JSON.stringify(body),
    });
  assert.equal(
    (await post('login', { token: accessToken }, { Origin: 'https://example.test' }))
      .status,
    403,
  );
  const login = await post('login', { token: accessToken });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  headers.Cookie = cookie.split(';')[0];

  const preview = await (await post('preview', packageRequest(publicFile))).json();
  assert.equal(preview.blocked, false);
  const packed = await post('pack', { token: preview.token });
  assert.equal(packed.status, 201);
  const manifest = await packed.json();
  assert.equal(manifest.timezone, 'UTC');
  assert.equal(manifest.archives.length, 1);
  assert.equal(path.basename(manifest.archives[0].path), path.basename(cliFile));

  const relative = encodeURIComponent(`${manifest.folder}/${manifest.archives[0].path}`);
  const downloaded = await fetch(base + '/api/download?path=' + relative, { headers });
  assert.equal(downloaded.status, 200);
  assert.deepEqual(
    Buffer.from(await downloaded.arrayBuffer()),
    await fs.readFile(cliFile),
  );
  const checked = await (await post('check', { folder: manifest.folder })).json();
  assert.equal(checked.ok, true);
});
