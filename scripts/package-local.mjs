// Package the already-built app; end users need Node, not Zig or npm packages.
import { mkdtemp, mkdir, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const root = resolve(import.meta.dirname, '..');
if (process.argv.slice(2).some(arg => arg !== '--local')) throw new Error('Usage: node scripts/package-local.mjs [--local]');
const local = process.argv.includes('--local');
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) throw new Error('Invalid package version');
await readFile(join(root, 'dist/index.html')); // Fail before making an incomplete package.
await readFile(join(root, 'dist/sw.js'));
const output = join(root, 'release');
await mkdir(join(output, 'Formula'), { recursive: true });
const staging = await mkdtemp(join(tmpdir(), 'mdpad-package-'));
const name = `mdpad-${version}`;
const archive = join(output, `${name}.tar.gz`);
try {
  const folder = join(staging, name);
  await mkdir(folder);
  for (const file of ['dist', 'cli', 'package.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md']) await cp(join(root, file), join(folder, file), { recursive: true });
  // Include the corresponding source and dependency pins for redistribution.
  const source = join(folder, 'source'); await mkdir(source);
  for (const file of ['src', 'web', 'public', 'cli', 'scripts', 'packaging', 'docs', 'build.zig', 'build.zig.zon', 'package.json', 'package-lock.json', 'vite.config.ts', 'svelte.config.js', 'tsconfig.json', '.nvmrc', 'README.md']) await cp(join(root, file), join(source, file), { recursive: true, filter: path => !path.split(sep).includes('__pycache__') });
  execFileSync('tar', ['-czf', archive, '-C', staging, name], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
} finally { await rm(staging, { recursive: true, force: true }); }
const hash = createHash('sha256').update(await readFile(archive)).digest('hex');
const url = local ? pathToFileURL(archive).href : `https://github.com/rishikanthc/mdpad/releases/download/v${version}/${name}.tar.gz`;
const formula = (await readFile(join(root, 'packaging/mdpad.rb.in'), 'utf8')).replaceAll('@URL@', url).replaceAll('@VERSION@', version).replaceAll('@SHA256@', hash);
await writeFile(join(output, 'Formula/mdpad.rb'), formula);
await writeFile(join(output, `${name}.sha256`), `${hash}  ${name}.tar.gz\n`);
console.log(`Created ${archive}\nFormula: ${join(output, 'Formula/mdpad.rb')}\n${local ? 'Local file URL: for testing on this machine only.' : 'Upload the archive to its versioned GitHub release, then copy the formula into the Homebrew tap.'}`);
