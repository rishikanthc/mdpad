// Touch-generated mouse events must not leave the native caret hidden.
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, webkit } from 'playwright-core';
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const browser = process.argv[2] === 'webkit' ? await webkit.launch() : await chromium.launch({ executablePath: process.env.CHROME || undefined });
try {
  for (const width of [390, 820]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
    await page.waitForSelector('.scroll.ready');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.mode), 'sans', 'new visits start in Sans');
    await page.evaluate(() => { const ed = window.mdpad.ed; ed.apply(0, ed.value.length, '# A note\n\nTap here to write.\n\nAnother line.', [0, 0]); document.activeElement?.blur(); });
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
      for (let i = 0; i < 2; i++) {
        const line = page.locator('.ln').filter({ hasText: 'Tap here' }).first();
        await line.tap({ position: { x: 70 + i * 30, y: 12 } });
        await page.waitForTimeout(50);
        const state = await page.locator('.ed').evaluate(root => {
          const selection = document.getSelection();
          return { hidden: root.classList.contains('press'), color: getComputedStyle(root).caretColor, focused: document.activeElement === root, inside: root.contains(selection.focusNode), activeChunk: selection.focusNode?.parentElement?.closest('.chunk')?.classList.contains('on') };
        });
        assert.equal(state.hidden, false, 'tap must release caret suppression');
        assert.notEqual(state.color, 'rgba(0, 0, 0, 0)', 'caret has a visible color');
        assert(state.focused && state.inside && state.activeChunk, 'caret is in the focused, fully rendered editor');
        const before = await page.evaluate(() => ({ text: window.mdpad.ed.value, at: window.mdpad.ed.selection[1] }));
        await page.keyboard.insertText('!');
        assert.equal(await page.evaluate(() => window.mdpad.ed.value), before.text.slice(0, before.at) + '!' + before.text.slice(before.at));
      }
    }
    // Mouse dragging still suppresses layout changes only while held.
    const box = await page.locator('.ln').filter({ hasText: 'Another line.' }).boundingBox();
    await page.mouse.move(box.x + 10, box.y + 12); await page.mouse.down();
    assert(await page.locator('.ed').evaluate(el => el.classList.contains('press')));
    await page.mouse.move(box.x + 80, box.y + 12); await page.mouse.up();
    assert(!(await page.locator('.ed').evaluate(el => el.classList.contains('press'))));
    // Cancellation also restores the caret, without requiring another tap.
    await page.mouse.down();
    await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointercancel')));
    assert(!(await page.locator('.ed').evaluate(el => el.classList.contains('press'))));
    await page.mouse.up();
    await page.evaluate(() => localStorage.setItem('mdpad:settings3', JSON.stringify({mode:'serif'})));
    await page.reload(); await page.waitForSelector('.scroll.ready');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.mode), 'serif', 'saved Serif preference is retained');
    for (const selected of [false, true]) {
      await page.evaluate(selected => { const ed = window.mdpad.ed; ed.focus(); ed.select(0, selected ? ed.value.length : 0); }, selected);
      const before = await page.evaluate(() => window.mdpad.ed.value);
      await page.keyboard.press('Escape');
      const dismissed = await page.locator('.ed').evaluate(root => ({ focused: document.activeElement === root, ranges: document.getSelection().rangeCount, active: !!root.querySelector('.chunk.on') }));
      assert.deepEqual(dismissed, { focused: false, ranges: 0, active: false }, 'Escape clears caret, selection, and active markup');
      assert.equal(await page.evaluate(() => window.mdpad.ed.value), before, 'Escape preserves the note');
    }
    await page.locator('.ed .ln').first().tap();
    assert(await page.locator('.ed').evaluate(root => document.activeElement === root), 'tap resumes editing after Escape');
    await page.locator('.ed').dispatchEvent('keydown', { key: 'Escape', isComposing: true });
    assert(await page.locator('.ed').evaluate(root => document.activeElement === root), 'composition Escape does not blur the editor');
    await context.close();
    console.log(`PASS ${width}px: repeated taps, light/dark caret, insertion, mouse selection, cancellation`);
  }
} finally { await browser.close(); await new Promise(resolve => server.httpServer.close(resolve)); }
