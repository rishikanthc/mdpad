// Keep parsing and exports aligned when updating zmd's extension presets.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadZmd, OPT_ALL, OPT_GFM } from '../web/lib/zmd.ts';

const z = await loadZmd(readFileSync(new URL('../zig-out/bin/zmd.wasm', import.meta.url)));
z.init(OPT_ALL);
const source = '## Title {#custom}\n\n[[page]]\n\n~~strike~~\n\nTerm\n: Definition\n';
z.setText(source);

const all = z.html();
assert.match(all, /id="custom"/);
assert.match(all, /<del>strike<\/del>/);
assert.match(all, /<dl/);
assert(!all.includes('[[page]]'));
assert.equal(z.htmlOf(source), all);

z.setOptions(OPT_GFM);
const gfm = z.html();
assert(gfm.includes('{#custom}') && gfm.includes('[[page]]'));
assert.match(gfm, /<del>strike<\/del>/);
assert(!gfm.includes('<dl'));
assert.equal(z.htmlOf(source), gfm);

z.setOptions(0);
assert(z.html().includes('~~strike~~'));
assert.equal(z.htmlOf(source), z.html());
console.log('PASS: extension options stay consistent in document and fragment exports.');
