// Production regressions for the welcome diagram and short-note contents drawer.
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, webkit } from 'playwright-core';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const browser = process.argv[2] === 'webkit' ? await webkit.launch() : await chromium.launch({ executablePath: process.env.CHROME || undefined });
try {
  for (const width of [390, 820]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
    await page.waitForSelector('.scroll.ready');
    await page.waitForSelector('.dgv svg', { state: 'attached' });
    assert.equal(await page.locator('.bw.dg.err').count(), 0, 'welcome diagram renders');
    await page.getByRole('button', { name: 'Contents', exact: true }).click();
    await page.locator('.contents').getByRole('button', { name: 'Diagrams', exact: true }).click();
    await page.waitForSelector('.contents-scrim', { state: 'detached' });
    await page.waitForFunction(() => document.querySelector('.scroll').scrollTop > 0, null, { timeout: 1000 });

    for (const [text, labels] of [
      ['# Short note\n\n## One\n\nText.\n\n## Two\n\nText.', ['One', 'Two']],
      ['# A single heading\n\nText.', ['A single heading']],
      ['A note without headings.', []],
    ]) {
      await page.evaluate(text => { const ed = window.mdpad.ed; ed.apply(0, ed.value.length, text, [0, 0]); document.activeElement?.blur(); }, text);
      await page.getByRole('button', { name: 'Contents', exact: true }).click();
      const panel = page.locator('.contents.narrow');
      await panel.waitFor({ state: 'visible' });
      const bounds = await panel.boundingBox();
      assert(bounds.width > 0 && bounds.x >= 0 && bounds.x + bounds.width <= width, 'drawer fits screen');
      assert.deepEqual(await panel.locator('li button').allTextContents(), labels);
      if (labels.length) await panel.getByRole('button', { name: labels.at(-1), exact: true }).click();
      else {
        assert(await panel.getByText('Add headings to see them here.').isVisible());
        await page.getByRole('button', { name: 'Close contents', exact: true }).click({ position: { x: width - 4, y: 400 } });
      }
      await page.waitForSelector('.contents-scrim', { state: 'detached' });
    }
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`PASS: ${width}px welcome diagram, heading navigation, short notes, and empty contents.`);
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.httpServer.close(resolve));
}
