// Test the archive itself, not just the source checkout.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const root = resolve(import.meta.dirname, '..');
const {version} = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const name = `mdpad-${version}`;
const folder = await mkdtemp(join(tmpdir(), 'mdpad-package-test-'));
try {
  const archive = join(root, 'release', name + '.tar.gz');
  const hash = createHash('sha256').update(await readFile(archive)).digest('hex');
  assert.equal(await readFile(join(root, 'release', name + '.sha256'), 'utf8'), `${hash}  ${name}.tar.gz\n`);
  const formula = await readFile(join(root, 'release/Formula/mdpad.rb'), 'utf8');
  assert(formula.includes(`sha256 "${hash}"`)); assert(formula.includes(`version "${version}"`));
  execFileSync('tar', ['-xzf', archive, '-C', folder]);
  const packaged = join(folder, name);
  for (const path of ['dist/index.html', 'dist/sw.js', 'dist/licenses/README.md', 'source/package-lock.json', 'source/build.zig.zon', 'cli/mdpad.mjs']) assert((await stat(join(packaged, path))).isFile());
  for (const test of ['cli.mjs', 'local-server.mjs', ...(process.env.MDPAD_BROWSER_TEST === '1' ? ['local-browser.mjs'] : [])]) execFileSync(process.execPath, [join(root, 'tests', test)], {cwd:packaged, stdio:'inherit', timeout:30000});
  console.log('PASS: release checksum, formula, source/notices, and CLI/server tests from extracted archive');
} finally { await rm(folder, {recursive:true, force:true}); }
