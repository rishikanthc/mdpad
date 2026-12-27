// Native edits that cannot be cancelled must be applied once, by the browser.
// Simulates WebKit/mobile keyboard DOM updates without needing an iOS keyboard.
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, webkit } from 'playwright-core';
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const engine = process.argv[2] || 'chromium';
const browser = engine === 'webkit' ? await webkit.launch() : await chromium.launch({ executablePath: process.env.CHROME || undefined });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
  await page.waitForSelector('.scroll.ready');
  const value = () => page.evaluate(() => window.mdpad.ed.value);
  const initial = '\n\nA note with intentional leading blank lines.\n\nAnother paragraph.';
  await page.evaluate(text => { const ed = window.mdpad.ed; ed.load(text); ed.focus(); ed.select(0); }, initial);
  // A non-cancellable paragraph event followed by the browser's DOM edit.
  // Applying it eagerly moves the selection and makes the native newline a
  // second edit, which can accumulate leading empty lines in saved notes.
  const beforeNative = await page.evaluate(() => {
    const ed = window.mdpad.ed;
    ed.root.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: false, inputType: 'insertParagraph' }));
    return ed.value;
  });
  assert.equal(beforeNative, initial, 'Non-cancellable beforeinput must not edit or move the caret');
  await page.evaluate(() => {
    const line = document.createElement('div'); line.className = 'ln'; line.append(document.createElement('br'));
    document.querySelector('.ed .seg').prepend(line);
    const selection = document.getSelection(); selection.setPosition(line.nextSibling, 0);
    window.mdpad.ed.root.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertParagraph' }));
  });
  await page.waitForFunction(text => window.mdpad.ed.value === '\n' + text, initial);
  await page.evaluate(() => window.mdpad.ed.undo());
  assert.equal(await value(), initial, 'One undo removes the native newline and preserves intentional whitespace');
  // Native replacement/autocorrection must retain the original DOM target
  // until the browser makes its change; it must not insert at stale offset 0.
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => { window.mdpad.ed.focus(); window.mdpad.ed.select(0); });
    const unchanged = await value();
    const result = await page.evaluate(i => {
      const root = window.mdpad.ed.root;
      const line = [...root.querySelectorAll('.ln')].find(l => l.textContent.includes('Another'));
      const text = line.firstChild;
      root.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: i % 2 === 0, inputType: 'insertReplacementText', data: `Another paragraph ${i}.` }));
      const untouched = window.mdpad.ed.value;
      text.textContent = `Another paragraph ${i}.`;
      document.getSelection().setPosition(text, text.length);
      root.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText' }));
      return untouched;
    }, i);
    assert.equal(result, unchanged, 'Native replacement does not insert at a stale caret');
    await page.waitForFunction(i => window.mdpad.ed.value.endsWith(`Another paragraph ${i}.`), i);
    assert.equal(await value(), initial.replace('Another paragraph.', `Another paragraph ${i}.`));
  }
  // With an explicit target, a cancellable correction is still handled by
  // the editor, even when the visible caret is elsewhere.
  const cancelled = await page.evaluate(() => {
    const ed = window.mdpad.ed; ed.select(0);
    const line = [...ed.root.querySelectorAll('.ln')].find(l => l.textContent.includes('Another'));
    const text = line.firstChild;
    const event = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertReplacementText', data: 'Corrected paragraph.' });
    Object.defineProperty(event, 'getTargetRanges', { value: () => [new StaticRange({ startContainer: text, startOffset: 0, endContainer: text, endOffset: text.length })] });
    ed.root.dispatchEvent(event);
    return event.defaultPrevented;
  });
  assert(cancelled, 'A correction with a known target is handled once by the editor');
  assert.equal(await value(), initial.replace('Another paragraph.', 'Corrected paragraph.'));
  const expected = await value();
  let saved;
  for (let attempt = 0; attempt < 100; attempt++) {
    saved = await page.evaluate(() => new Promise(resolve => {
      const request = indexedDB.open('mdpad');
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('kv');
        const read = tx.objectStore('kv').get('note');
        tx.oncomplete = () => { db.close(); resolve(read.result?.text); };
        tx.onabort = () => { db.close(); resolve(null); };
      };
      request.onerror = () => resolve(null);
    }));
    if (saved === expected) break;
    await page.waitForTimeout(50);
  }
  assert.equal(saved, expected, 'Wait for the autosave transaction before reopening');
  await page.reload(); await page.waitForSelector('.scroll.ready');
  assert.equal(await value(), expected, 'Saved/reopened note has no phantom leading lines');
  // Normal cancellable typing still goes through the editor and its history.
  await page.evaluate(() => { window.mdpad.ed.focus(); window.mdpad.ed.select(2); });
  await page.keyboard.insertText('Typed ');
  assert.equal(await value(), expected.slice(0, 2) + 'Typed ' + expected.slice(2));
  console.log(`PASS ${engine}: native paragraphs, autocorrection, intentional whitespace, undo, persistence, normal typing`);
} finally { await browser.close(); await new Promise(resolve => server.httpServer.close(resolve)); }
