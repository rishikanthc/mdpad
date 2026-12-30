// Random edits against a live document. After every edit:
//   - the incrementally patched segments equal a fresh full render;
//   - each segment's lines, read back as text, are exactly its source
//     (the editor's DOM↔offset mapping depends on it).
// node tests/fuzz.ts [iters] [seed]
import { readFileSync } from 'node:fs';
import { loadZmd, OPT_ALL, type Segment } from '../web/lib/zmd.ts';

const wasm = readFileSync(new URL('../zig-out/bin/zmd.wasm', import.meta.url));
const z = await loadZmd(wasm);
z.init(OPT_ALL);

const iters = +(process.argv[2] || 20000);
let seed = +(process.argv[3] || 1);
const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];

const docs = [readFileSync(new URL('../web/welcome.md', import.meta.url), 'utf8').replace(/\r\n?/g, '\n').slice(0, 6000)];
docs.push('# Title\n\n- [ ] a\n- [x] b\n\n> quote\n> more\n\n```js\nx\n```\n\npara *em* **st** `c` [l](u) $m$ [[w]] ~~d~~ ![i](p.png)\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n$$\nx^2\n$$\n\n[^1]: fn\n\n[r]: http://x\n');
docs.push('');
docs.push('```python\n# c\ndef f(x: int) -> str:\n    return "s" + 1\n```\n\n- item\n\n  ```ts\n  const a = /* c */ "x";\n  ```\n\n```mermaid\ngraph LR\n  A --> B\n```\n\n> ```sh\n> echo "hi" # c\n> ```\n');
const tokens = ['```py\n', '```mermaid\n', 'def ', '"s"', '/*', '*/', '#', '\n', '\n\n', '# ', '- ', '- [ ] ', '1. ', '> ', '```\n', '$$\n', '*', '**', '`', '[', '](x)', '![a](b)', '|', '---\n', ' ', 'word', 'é', '😀', '\t', '[^1]', ':::', '<div>', '[r]', '===\n', '&amp;', '<', '"'];

const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

/** A segment's text as the editor reads it: the lines, widgets skipped. */
function readBack(html: string): string[] {
  // Widgets never nest lines; drop them first (block widgets are whole divs
  // at the start, image widgets are spans with an <img>).
  let h = html.replace(/^<div class="w bw"[^>]*>[\s\S]*?<\/div>(?=<div class="ln|$)/, '');
  h = h.replace(/<span class="w iw"[^>]*><img[^>]*><\/span>/g, '');
  h = h.replace(/<span class="w (tp|mw)"[^>]*><\/span>/g, '');
  const lines: string[] = [];
  const re = /<div class="ln[^"]*" data-o="(\d+)"[^>]*>([\s\S]*?)<\/div>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(h))) lines.push(unesc(m[2].replace(/<br>$/, '').replace(/<[^>]+>/g, '')));
  return lines;
}

function checkSeg(seg: Segment, src: string, last: boolean, where: string) {
  const lines = readBack(seg.html);
  let want = src.split('\n');
  if (!last) {
    if (src === '') want = [];
    else want.pop(); // the text after the final newline belongs to the next segment
  }
  if (lines.length !== want.length || lines.some((l, i) => l !== want[i])) {
    console.error({ where, src, html: seg.html, lines, want });
    throw new Error(`${where}: segment does not read back as its source`);
  }
  if (seg.len !== src.length) throw new Error(`${where}: length ${seg.len} != ${src.length}`);
}

let text = '';
let segs: Segment[] = [];
const full = () => {
  const r = z.setText(text);
  segs = z.render(0, r.count);
};
const flat = (s: Segment[]) => s.map((x) => x.html + '\u0001' + x.len + (x.widget ? 'w' : '')).join('\u0002');

let incr = 0;
for (let i = 0; i < iters; i++) {
  if (i % 500 === 0) {
    text = pick(docs);
    full();
    continue;
  }
  const at = Math.floor(rnd() * (text.length + 1));
  const del = rnd() < 0.4 ? Math.floor(rnd() * Math.min(8, text.length - at)) : 0;
  let ins = rnd() < 0.7 ? pick(tokens) : '';
  if (rnd() < 0.1) ins += pick(tokens);
  const ok = (k: number) => k <= 0 || k >= text.length || !(text.charCodeAt(k - 1) >= 0xd800 && text.charCodeAt(k - 1) < 0xdc00);
  if (!ok(at) || !ok(at + del)) continue;
  const r = z.edit(at, del, ins);
  text = text.slice(0, at) + ins + text.slice(at + del);
  if (!r.full) incr++;
  const fresh = z.render(r.a, r.bNew);
  segs.splice(r.a, r.bOld - r.a, ...fresh);
  if (segs.length !== r.count) throw new Error(`iter ${i}: segment count ${segs.length} != ${r.count}`);
  if (z.text() !== text) throw new Error(`iter ${i}: text mismatch`);
  const expect = z.render(0, r.count);
  if (flat(expect) !== flat(segs)) {
    const k = expect.findIndex((e, j) => flat([e]) !== flat([segs[j] ?? ({} as Segment)]));
    console.error({ i, at, del, ins, r, k, expect: expect[k], got: segs[k] });
    throw new Error(`iter ${i}: incremental render differs at segment ${k}`);
  }
  let off = 0;
  segs.forEach((s, k) => {
    checkSeg(s, text.slice(off, off + s.len), k === segs.length - 1, `iter ${i} seg ${k}`);
    off += s.len;
  });
  if (off !== text.length) throw new Error(`iter ${i}: utf16 length ${off} != ${text.length}`);
}
console.log(`ok: ${iters} edits, ${incr} incremental`);
