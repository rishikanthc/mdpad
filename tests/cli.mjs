import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
const folder = await mkdtemp(join(tmpdir(), 'mdpad-cli-'));
const log = join(folder, 'opened');
// Fake only the OS browser launcher, so tests never open personal browser tabs.
for (const name of ['open', 'xdg-open']) await writeFile(join(folder, name), '#!/bin/sh\nprintf "%s\\n" "$1" >> "$MDPAD_TEST_OPEN_LOG"\nexit "${MDPAD_TEST_OPEN_EXIT:-0}"\n', {mode: 0o755});
const env = { ...process.env, PATH: `${folder}:${process.env.PATH}`, MDPAD_TEST_OPEN_LOG: log };
const children = new Set();
function start(args, overrides = {}) {
  const child = spawn(process.execPath, ['cli/mdpad.mjs', ...args], {env: {...env, ...overrides}});
  children.add(child);
  const result = { child, output: '', done: undefined };
  child.stdout.on('data', data => result.output += data);
  child.stderr.on('data', data => result.output += data);
  result.done = once(child, 'exit').then(([code]) => { children.delete(child); return code; });
  return result;
}
async function until(check, message) {
  for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 30)); }
  throw new Error(message);
}
const probe = createServer((_, res) => res.end('not mdpad'));
try {
  for (const args of [['--port'], ['--port', '0'], ['--port', '65536'], ['--port', 'oops'], ['unknown']]) {
    const result = spawnSync(process.execPath, ['cli/mdpad.mjs', ...args], {env, encoding:'utf8'});
    assert.equal(result.status, 1, args.join(' ')); assert.match(result.stderr, /mdpad:/);
  }
  assert.match(spawnSync(process.execPath, ['cli/mdpad.mjs', '--help'], {encoding:'utf8'}).stdout, /mdpad \[open\]/);
  assert.match(spawnSync(process.execPath, ['cli/mdpad.mjs', '--version'], {encoding:'utf8'}).stdout, /^\d+\.\d+\.\d+/);
  probe.listen(0, '127.0.0.1'); await once(probe, 'listening'); const port = probe.address().port;
  const foreign = start(['open', '--port', String(port)]);
  assert.equal(await foreign.done, 1); assert.match(foreign.output, /already in use/);
  assert.equal(await readFile(log, 'utf8').catch(() => ''), '');
  await new Promise(resolve => probe.close(resolve));
  const app = start(['open', '--port', String(port)]);
  await until(() => app.output.includes('mdpad is running'), app.output);
  await until(async () => (await readFile(log, 'utf8').catch(() => '')).includes(`http://127.0.0.1:${port}`), 'open must launch browser');
  assert.equal((await (await fetch(`http://127.0.0.1:${port}/__mdpad__/health`)).json()).app, 'mdpad');
  const again = start(['open', '--port', String(port)]);
  assert.equal(await again.done, 0); assert.match(again.output, /Opening mdpad/);
  assert.equal((await readFile(log, 'utf8')).trim().split('\n').length, 2);
  const busy = start(['--port', String(port)]); assert.equal(await busy.done, 1);
  const failedLauncher = start(['open', '--port', String(port)], { MDPAD_TEST_OPEN_EXIT: '1' });
  await failedLauncher.done; assert.match(failedLauncher.output, /manually/);
  app.child.kill('SIGTERM'); assert.equal(await app.done, 0);
  // Legacy alias remains accepted; plain mdpad does not open the browser.
  const before = await readFile(log, 'utf8');
  const plain = start(['--port', String(port)]);
  await until(() => plain.output.includes('mdpad is running'), plain.output);
  assert.equal(await readFile(log, 'utf8'), before);
  plain.child.kill('SIGINT'); assert.equal(await plain.done, 0);
  const alias = start(['--open', '--port', String(port)]);
  await until(async () => (await readFile(log, 'utf8')).length > before.length, 'legacy alias launches browser');
  alias.child.kill('SIGTERM'); await alias.done;
  console.log('PASS: CLI arguments, open, existing server, occupied port, browser failure, legacy alias, and shutdown');
} finally {
  probe.close();
  for (const child of children) child.kill('SIGTERM');
  await rm(folder, {recursive:true, force:true});
}
