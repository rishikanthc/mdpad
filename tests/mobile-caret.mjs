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
    // A keyboard can shrink only the visual viewport (iOS/Android), leaving
    // the caret below the new visible area until we explicitly recheck it.
    await page.evaluate(() => {
      const ed = window.mdpad.ed;
      ed.load(Array.from({ length: 60 }, (_, i) => `Line ${i}`).join('\n'));
      ed.focus(); ed.select(ed.value.length);
      ed.root.blur();
    });
    await page.waitForTimeout(50);
    assert(await page.locator('.tools').isVisible(), 'navigation returns when editing ends');
    // Tap a visible bottom line before the keyboard opens, as on a phone.
    await page.locator('.ed .ln').last().tap();
    await page.waitForTimeout(50);
    assert(!(await page.locator('.tools').isVisible()), 'navigation hides while editing on touch devices: ' + JSON.stringify(await page.evaluate(() => ({touch: navigator.maxTouchPoints, focused: document.activeElement?.className, workspace: document.querySelector('.workspace').className, coarse: matchMedia('(pointer: coarse)').matches}))));
    assert(!(await page.locator('.tabs').isVisible()), 'tab strip hides while editing');
    for (const height of [430, 360]) {
      await page.evaluate(height => {
        Object.defineProperty(visualViewport, 'height', { configurable: true, value: height });
        visualViewport.dispatchEvent(new Event('resize'));
      }, height);
      await page.waitForTimeout(50);
      const clearance = await page.evaluate(() => {
        const sel = getSelection(); const range = document.createRange();
        range.setStart(sel.focusNode, sel.focusOffset); range.collapse(true);
        const caret = range.getBoundingClientRect();
        const box = document.querySelector('.scroll').getBoundingClientRect();
        return { top: caret.top, bottom: caret.bottom, viewportTop: box.top, viewportBottom: box.bottom, workspaceBottom: document.querySelector('.workspace').getBoundingClientRect().bottom };
      });
      assert.equal(clearance.viewportBottom, clearance.workspaceBottom, 'no navigation or safe-area gap above keyboard');
      assert(clearance.top >= clearance.viewportTop && clearance.bottom <= clearance.viewportBottom - 10, JSON.stringify(clearance));
      const insertion = await page.evaluate(() => ({ text: window.mdpad.ed.value, at: window.mdpad.ed.selection[1] }));
      await page.keyboard.insertText('!');
      assert.equal(await page.evaluate(() => window.mdpad.ed.value), insertion.text.slice(0, insertion.at) + '!' + insertion.text.slice(insertion.at));
    }
    await page.waitForTimeout(100); // Let the final typing scroll finish before manually browsing.
    const panned = await page.evaluate(async () => {
      const scroller = document.querySelector('.scroll');
      scroller.scrollTop = 0;
      visualViewport.dispatchEvent(new Event('scroll'));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return scroller.scrollTop;
    });
    assert.equal(panned, 0, 'viewport panning must not snap manual scrolling back to the caret');
    await context.close();
    console.log(`PASS ${width}px: repeated taps, light/dark caret, insertion, mouse selection, cancellation`);
  }
} finally { await browser.close(); await new Promise(resolve => server.httpServer.close(resolve)); }
