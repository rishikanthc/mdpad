// End-to-end checks in a real browser. Needs `npm run build` and a server:
//   npx vite preview --port 4173 &  node tests/e2e.mjs [chromium|webkit]
import { chromium, webkit } from 'playwright-core';

const which = process.argv[2] || 'chromium';
const URL = process.env.URL || 'http://localhost:4173/';
// Chromium: $CHROME if set, else the one Playwright installed (npx playwright install chromium).
const exe = process.env.CHROME || undefined;
const browser = which === 'webkit' ? await webkit.launch() : await chromium.launch({ executablePath: exe });
const ctx = await browser.newContext({ viewport: { width: 1300, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' && m.text() !== 'Viewport argument key \"interactive-widget\" not recognized and ignored.') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
await page.goto(URL);
await page.waitForSelector('.ed .ln.h1');
const mod = which === 'webkit' || process.platform === 'darwin' ? 'Meta' : 'Control';

let failures = 0;
const ok = (cond, what, extra) => {
  if (cond) console.log('  ok  ' + what);
  else { failures++; console.log('  FAIL ' + what, extra ?? ''); }
};

/** The DOM read back as text (lines joined), the editor's text and zmd's. */
const state = () => page.evaluate(() => {
  const ed = window.mdpad.ed;
  const lines = [...document.querySelectorAll('.ed .ln')].map((l) => {
    let s = '';
    const w = document.createTreeWalker(l, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) if (!t.parentElement.closest('.w')) s += t.data;
    return s;
  });
  return { dom: lines.join('\n'), value: ed.value, z: window.mdpad.z.text(), sel: ed.selection };
});
const consistent = async (what) => {
  const s = await state();
  ok(s.dom === s.value && s.z === s.value, 'consistent: ' + what, s.dom === s.value ? 'zmd differs' : { dom: s.dom.slice(0, 300), value: s.value.slice(0, 300) });
  return s;
};
const setText = (t, at = 0) => page.evaluate(([t, at]) => { window.mdpad.ed.load(t); window.mdpad.ed.focus(); window.mdpad.ed.select(at); }, [t, at]);
const value = () => page.evaluate(() => window.mdpad.ed.value);

console.log(which);
await consistent('welcome');

// Typing.
await setText('hello world', 5);
await page.keyboard.type(', there');
ok((await value()) === 'hello, there world', 'typing', await value());
await page.keyboard.press('Backspace');
await page.keyboard.press('Backspace');
ok((await value()) === 'hello, the world', 'backspace');
await page.keyboard.press('Delete');
ok((await value()) === 'hello, theworld', 'delete forward');
await consistent('after typing');

// Undo groups typing.
await page.keyboard.press(mod + '+z');
await page.keyboard.press(mod + '+z');
const u = await value();
ok(u === 'hello,  world', 'undo (word groups)', JSON.stringify(u));
await page.keyboard.press(mod + '+Shift+z');
await consistent('undo/redo');

// Enter continues lists; Enter on an empty item ends the list.
await setText('- one', 5);
await page.keyboard.press('Enter');
await page.keyboard.type('two');
ok((await value()) === '- one\n- two', 'list continues', await value());
await page.keyboard.press('Enter');
await page.keyboard.press('Enter');
ok((await value()) === '- one\n- two\n', 'empty item ends list', JSON.stringify(await value()));
await page.keyboard.type('para');
await consistent('lists');

// Backspace after a bullet removes the marker.
await setText('- item', 2);
await page.keyboard.press('Backspace');
ok((await value()) === 'item', 'backspace removes bullet', await value());

// Backspace joins lines across blocks.
await setText('# Title\n\nbody', 9);
await page.keyboard.press('Backspace');
await page.keyboard.press('Backspace');
ok((await value()) === '# Titlebody', 'join lines', await value());
await consistent('joined');

// Formatting shortcut.
await setText('make bold', 5);
await page.keyboard.down('Shift');
for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
await page.keyboard.up('Shift');
await page.keyboard.press(mod + '+b');
ok((await value()) === 'make **bold**', 'Cmd-B', await value());
await consistent('bold');

// Markup hidden away from the caret, shown on it.
await setText('a **bold** word\n\nnext', 0);
await page.evaluate(() => window.mdpad.ed.select(5));
await page.waitForTimeout(50);
let on = await page.evaluate(() => [...document.querySelectorAll('.el.on')].map((e) => e.className));
ok(on.some((c) => c.includes('strong')), 'caret in bold reveals it', on);
const mkShown = await page.evaluate(() => getComputedStyle(document.querySelector('.el.strong .mk')).display);
ok(mkShown === 'inline', 'markup visible on caret', mkShown);
await page.evaluate(() => window.mdpad.ed.select(17));
await page.waitForTimeout(50);
const mkHidden = await page.evaluate(() => getComputedStyle(document.querySelector('.el.strong .mk')).display);
ok(mkHidden === 'none', 'markup hidden away from caret', mkHidden);

// No caret, no revealed markup.
await setText('# Heading\n\ntext', 3);
await page.evaluate(() => document.querySelector('.ed').blur());
await page.waitForTimeout(50);
ok((await page.evaluate(() => document.querySelectorAll('.ed .on').length)) === 0, 'nothing revealed without focus');
await page.evaluate(() => window.mdpad.ed.focus());
await page.waitForTimeout(50);
ok((await page.evaluate(() => getComputedStyle(document.querySelector('.ln.h1 .lm')).display)) === 'inline', 'heading marker shows with focus');

// Table source lines up.
await setText('x\n\n| a | bbbbbb |\n|---|---|\n| cccc | d |\n', 0);
await page.click('.bw table');
await page.waitForTimeout(50);
const pipes = await page.evaluate(() => [...document.querySelectorAll('.ln.tb')].map((l) => {
  const xs = [];
  const w = document.createTreeWalker(l, NodeFilter.SHOW_TEXT);
  for (let t = w.nextNode(); t; t = w.nextNode()) for (let i = 0; i < t.data.length; i++) if (t.data[i] === '|') {
    const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1); xs.push(Math.round(r.getBoundingClientRect().left));
  }
  return xs.join(',');
}));
ok(pipes.length === 3 && pipes.every(row => row.split(',').every((x, i) => Math.abs(Number(x) - Number(pipes[0].split(',')[i])) <= 1)), 'table pipes aligned within pixel rounding', pipes);

// Math typesets (KaTeX, loaded on first use): inline, in tables, display.
await setText('Euler $e^{i\\pi}$ ok\n\n| m |\n|---|\n| $x^2$ |\n\n$$\n\\frac12\n$$\n\nend', 0);
await page.evaluate(() => window.mdpad.ed.select(window.mdpad.ed.value.length));
await page.waitForFunction(() => document.querySelectorAll('.ed .katex').length >= 3, null, { timeout: 5000 }).catch(() => {});
const kx = await page.evaluate(() => ({ n: document.querySelectorAll('.ed .katex').length, srcHidden: getComputedStyle(document.querySelector('.el.math')).display === 'none' }));
ok(kx.n >= 3 && kx.srcHidden, 'math typeset', kx);
await consistent('math');

// Select all covers leading hidden markup.
await setText('**Q1** bold start\n\nend', 8);
await page.keyboard.press(mod + '+a');
const all = await page.evaluate(() => [window.mdpad.ed.selection, getSelection().toString().startsWith('**')]);
ok(all[0][0] === 0 && all[0][1] === 22 && all[1], 'select all includes hidden markup', all);
await page.keyboard.press('Backspace');
ok((await value()) === '', 'select all + delete empties the note', JSON.stringify(await value()));

// Clicking a task box toggles it.
await setText('- [ ] task\n\nx', 12);
await page.click('.tk');
ok((await value()) === '- [x] task\n\nx', 'task click', await value());
await consistent('task');

// Clicking the rendered table puts the caret in its source.
await setText('para\n\n| a | b |\n|---|---|\n| 1 | 2 |\n', 0);
ok(await page.isVisible('.bw table'), 'table renders away from caret');
await page.click('.bw table');
await page.waitForTimeout(50);
ok(!(await page.isVisible('.bw table')) && (await page.isVisible('.ln.tb')), 'table source on click');
await page.keyboard.type('X');
ok((await value()).includes('X| a | b |'), 'typing in table source', await value());
await consistent('table');

// Leaving the table for the blank line after it renders it again.
await setText('para\n\n| a | b |\n|---|---|\n| 1 | 2 |\n', 0);
await page.click('.bw table');
await page.waitForTimeout(50);
await page.keyboard.press('ArrowDown');
await page.keyboard.press('ArrowDown');
await page.keyboard.press('ArrowDown');
await page.waitForTimeout(100);
ok(await page.isVisible('.bw table'), 'table renders again once the caret leaves it', await page.evaluate(() => window.mdpad.ed.selection));

// Arrow keys step into a rendered table's source, from above and below.
await setText('above\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nbelow', 3);
await page.keyboard.press('ArrowDown');
await page.keyboard.press('ArrowDown');
await page.waitForTimeout(80);
let st = await page.evaluate(() => ({ sel: window.mdpad.ed.selection[0], src: !!document.querySelector('.sw.on') }));
ok(st.src && st.sel === 7, 'arrow down into a table', st);
await page.evaluate(() => window.mdpad.ed.select(window.mdpad.ed.value.length - 2));
await page.keyboard.press('ArrowUp');
await page.keyboard.press('ArrowUp');
await page.waitForTimeout(80);
st = await page.evaluate(() => ({ sel: window.mdpad.ed.selection[0], line: window.mdpad.ed.value.lastIndexOf('| 1'), src: !!document.querySelector('.sw.on') }));
ok(st.src && st.sel >= st.line && st.sel <= st.line + 9, 'arrow up into a table', st);

// Mouse click places the caret at the right offset.
await setText('first line\nsecond line', 0);
const box = await page.locator('.ln').nth(1).boundingBox();
await page.mouse.click(box.x + 2, box.y + box.height / 2);
await page.keyboard.type('>');
ok((await value()) === 'first line\n>second line', 'click then type', await value());

// Paste.
await setText('ab', 1);
await page.evaluate(() => {
  const dt = new DataTransfer();
  dt.setData('text/plain', 'X\r\nY');
  document.querySelector('.ed').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
});
ok((await value()) === 'aX\nYb', 'paste normalizes newlines', JSON.stringify(await value()));

// Smart paste.
const pasteData = (data) => page.evaluate((data) => {
  const dt = new DataTransfer();
  for (const [k, v] of Object.entries(data)) dt.setData(k, v);
  document.querySelector('.ed').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
}, data);
await setText('see the docs here', 0);
await page.evaluate(() => window.mdpad.ed.select(8, 12));
await pasteData({ 'text/plain': 'https://example.com/docs' });
ok((await value()) === 'see the [docs](https://example.com/docs) here', 'paste URL over selection links it', await value());

await setText('', 0);
await pasteData({ 'text/plain': 'x', 'text/html': '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><h2 dir="ltr"><span>Plan</span></h2><p dir="ltr"><span style="font-weight:700;">Bold</span><span> and </span><span style="font-style:italic;">italic</span><span> with a </span><a href="https://x.org"><span>link</span></a></p><ul><li dir="ltr"><p><span>one</span></p></li><li dir="ltr"><p><span>two</span></p><ul><li><p><span>nested</span></p></li></ul></li></ul></b>' });
const gd = await value();
ok(gd === '## Plan\n\n**Bold** and *italic* with a [link](https://x.org)\n\n- one\n- two\n\n  - nested\n', 'paste Google Docs rich text', JSON.stringify(gd));

await setText('', 0);
await pasteData({ 'text/plain': 'a\tb\n1\t2', 'text/html': '<google-sheets-html-origin><table><tbody><tr><td>Name</td><td>Qty</td></tr><tr><td>Apple</td><td>3</td></tr></tbody></table></google-sheets-html-origin>' });
ok((await value()) === '| Name | Qty |\n| --- | --- |\n| Apple | 3 |\n', 'paste spreadsheet (HTML table)', JSON.stringify(await value()));

await setText('', 0);
await pasteData({ 'text/plain': 'Name\tQty\nPear\t5\n' });
ok((await value()) === '| Name | Qty |\n| --- | --- |\n| Pear | 5 |', 'paste spreadsheet (TSV)', JSON.stringify(await value()));

await setText('', 0);
await pasteData({ 'text/plain': 'x', 'text/html': '<h3>Install</h3><p>Run <code>npm i</code> then:</p><pre><code class="language-sh">npm run build\n</code></pre><blockquote><p>Note this.</p></blockquote><ol><li>first</li><li><input type="checkbox" checked> done</li></ol>' });
ok((await value()) === '### Install\n\nRun `npm i` then:\n\n```sh\nnpm run build\n```\n\n> Note this.\n\n1. first\n2. [x] done\n', 'paste web page HTML', JSON.stringify(await value()));

await setText('', 0);
await pasteData({ 'text/plain': 'const a = 1;\n  return a;', 'text/html': '<div style="color:#ccc;font-family:Menlo;"><div><span style="color:#569cd6;">const</span> a = 1;</div><div>  return a;</div></div>' });
ok((await value()) === '```javascript\nconst a = 1;\n  return a;\n```\n', 'paste from a code editor: fenced', JSON.stringify(await value()));

const zig = 'pub fn build(b: *std.Build) void {\n    const target = b.standardTargetOptions(.{});\n    const optimize = b.standardOptimizeOption(.{});\n\n    // ---- the library ----\n    const zmd_mod = b.addModule("zmd", .{ .root_source_file = b.path("src/root.zig") });\n}';
await setText('', 0);
await pasteData({ 'text/plain': zig });
ok((await value()) === '```zig\n' + zig + '\n```\n', 'paste plain code: fenced, language guessed', JSON.stringify((await value()).slice(0, 40)));

await setText('', 0);
await pasteData({ 'text/plain': 'This is a normal paragraph of prose that someone copied.\nIt has two lines and ends with full stops, like writing does.' });
ok(!(await value()).includes('```'), 'prose is not mistaken for code');

await setText('```\nx\n```\n', 4);
await pasteData({ 'text/plain': 'a = 1;\nb = 2;' });
ok((await value()) === '```\na = 1;\nb = 2;x\n```\n', 'paste inside a code block stays plain', JSON.stringify(await value()));

await setText('', 0);
await page.keyboard.down(mod); await page.keyboard.down('Shift');
await page.evaluate(() => document.querySelector('.ed').dispatchEvent(new KeyboardEvent('keydown', { key: 'v', metaKey: true, ctrlKey: true, shiftKey: true, bubbles: true })));
await page.keyboard.up('Shift'); await page.keyboard.up(mod);
await pasteData({ 'text/plain': 'x = 1;\ny = 2;', 'text/html': '<b>x</b>' });
ok((await value()) === 'x = 1;\ny = 2;', 'shift-paste is raw', JSON.stringify(await value()));
await consistent('smart paste');


// Focus mode dims other blocks; typewriter keeps the caret line at 40%.
await page.evaluate(() => { const ed = document.querySelector('.ed'); ed.classList.add('focus'); });
await setText('one\n\ntwo\n\nthree', 6);
await page.waitForTimeout(400);
const ops = await page.evaluate(() => [...document.querySelectorAll('.ed .seg')].filter((s) => s.textContent).map((s) => getComputedStyle(s).opacity));
ok(ops.length === 3 && ops[1] === '1' && ops[0] !== '1' && ops[2] !== '1', 'focus mode dims other blocks', ops);
await page.evaluate(() => document.querySelector('.ed').classList.remove('focus'));
await setText('# Title\n\n' + 'Paragraph.\n\n'.repeat(80), 0);
const titleOffset = () => page.evaluate(() => {
  const title = document.querySelector('.ed .h1');
  return title.getBoundingClientRect().top - document.querySelector('.ed').getBoundingClientRect().top;
});
const normalTop = await titleOffset();
await page.evaluate(() => { window.mdpad.ed.typewriter = true; document.querySelector('.ed').classList.add('tw'); });
ok(await titleOffset() === normalTop, 'typewriter preserves the opening title margin');
await setText(Array.from({ length: 80 }, (_, i) => 'line ' + i).join('\n'), 0);
await page.evaluate(() => window.mdpad.ed.select(window.mdpad.ed.value.indexOf('line 40')));
await page.keyboard.type('x');
await page.waitForTimeout(400);
const tw = await page.evaluate(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); const sc = document.querySelector('.scroll').getBoundingClientRect(); return ((r.top + r.bottom) / 2 - sc.top) / sc.height; });
ok(Math.abs(tw - 0.4) < 0.03, 'typewriter keeps the caret line at 40%', tw.toFixed(3));
await page.evaluate(() => { window.mdpad.ed.typewriter = false; document.querySelector('.ed').classList.remove('tw'); });

// Select across blocks and type over it.
await setText('# one\n\ntwo\n\nthree', 2);
await page.evaluate(() => window.mdpad.ed.select(2, 10));
await page.keyboard.type('Z');
ok((await value()) === '# Z\n\nthree', 'replace selection across blocks', JSON.stringify(await value()));
await consistent('replace across');

// Emoji: one backspace removes the whole grapheme.
await setText('a👍🏽b', 5);
await page.keyboard.press('Backspace');
ok((await value()) === 'ab', 'grapheme backspace', JSON.stringify(await value()));

// IME composition (Chromium: CDP).
if (which === 'chromium') {
  await setText('x  y', 2);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.imeSetComposition', { text: 'にほ', selectionStart: 2, selectionEnd: 2 });
  await cdp.send('Input.insertText', { text: '日本' });
  await page.waitForTimeout(50);
  ok((await value()) === 'x 日本 y', 'IME composition', JSON.stringify(await value()));
  const s = await consistent('IME');
  ok(s.sel[0] === 4, 'caret after composition', s.sel);
  await page.keyboard.type('!');
  ok((await value()) === 'x 日本! y', 'typing after IME', JSON.stringify(await value()));
}

// Foreign DOM edits are read back (the safety net).
await setText('alpha\n\nbeta', 0);
await page.evaluate(() => { const t = document.querySelectorAll('.ln')[2].firstChild; t.data = 'BETA'; });
await page.waitForTimeout(50);
ok((await value()) === 'alpha\n\nBETA', 'foreign edit reconciled', await value());
await consistent('reconciled');

// Copy as Markdown / plain text.
await setText('# Head\n\nSome **bold** and [a link](http://x).\n\n- one\n- two\n', 0);
const copies = await page.evaluate(() => [window.mdpad.ed.copyText(false), window.mdpad.ed.copyText(true)]);
ok(copies[0].startsWith('# Head'), 'copy as Markdown', copies[0]);
ok(copies[1] === 'Head\n\nSome bold and a link.\n\none\ntwo\n', 'copy as plain text', JSON.stringify(copies[1]));

// The note survives a reload; clearing is undoable.
await setText('', 0);
await page.keyboard.type('keep me');
await page.waitForTimeout(1200);
await page.reload();
await page.waitForSelector('.ed .ln');
await page.waitForTimeout(200);
ok((await value()) === 'keep me', 'note persists across reload', await value());
await page.click('button[aria-label="Clear note"]');
ok((await value()) === '', 'clear note');
await page.keyboard.press(mod + '+z');
ok((await value()) === 'keep me', 'undo clear', await value());

// Random typing session stays consistent.
await setText('# Doc\n\nSome *text* here.\n\n- a\n- b\n', 8);
const keys = ['a', 'b', ' ', '*', '`', '#', 'Enter', 'Backspace', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '[', ']', '(', ')', '-', '>', 'Delete'];
let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
for (let i = 0; i < 300; i++) await page.keyboard.press(keys[Math.floor(rnd() * keys.length)]);
await consistent('random typing');

ok(errors.length === 0, 'no console errors', errors);
await browser.close();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
