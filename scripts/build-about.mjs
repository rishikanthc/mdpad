// The welcome note is the single source for the public onboarding page.
import { readFile, writeFile } from 'node:fs/promises';
import { loadZmd, OPT_ALL } from '../web/lib/zmd.ts';
const parser = await loadZmd(await readFile(new URL('../zig-out/bin/zmd.wasm', import.meta.url)));
parser.init(OPT_ALL);
const markdown = await readFile(new URL('../web/welcome.md', import.meta.url), 'utf8');
const template = await readFile(new URL('./about.template.html', import.meta.url), 'utf8');
await writeFile(new URL('../public/about/index.html', import.meta.url), template.replace('<!-- WELCOME -->', () => parser.htmlOf(markdown)));
