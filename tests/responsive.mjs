// Run against `npm run preview`. CHROME and URL work as in e2e.mjs.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, webkit } from 'playwright-core';

const engine = process.argv[2] || 'chromium';
const browser = engine === 'webkit' ? await webkit.launch() : await chromium.launch({ executablePath: process.env.CHROME || undefined });
const errors = [];
const output = `test-results/responsive/${engine}`;
await mkdir(output, { recursive: true });
try {
  for (const [width, height] of [[320, 568], [390, 844], [600, 800], [768, 1024], [820, 1180], [1024, 768], [1440, 900], [1920, 1080], [844, 390], [390, 320]]) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: width <= 1024, isMobile: width <= 1024 });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(process.env.URL || 'http://localhost:4173/');
    await page.waitForSelector('.scroll.ready .ln');
    const inside = async (selector) => {
      const box = await page.locator(selector).boundingBox();
      assert(box && box.x >= -1 && box.y >= -1 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1, `${width}×${height}: ${selector} outside viewport: ${JSON.stringify(box)}`);
    };
    await inside('.tools');
    await inside('.tabs');
    const tabs = await page.locator('.tabs').boundingBox();
    const tools = await page.locator('.tools').boundingBox();
    assert(tabs.x + tabs.width <= tools.x, `${width}: tabs overlap tools`);
    if (width <= 1024) {
      const targets = await page.locator('.tools > button:visible, .anchor > button:visible, .tabs button:visible').evaluateAll(els => els.map(el => ({ width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height })));
      assert(targets.every(b => b.width >= 44 && b.height >= 44), `${width}: small touch target`);
    }
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await inside('.pop');
    await page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click();
    await inside('dialog');
    await page.locator('dialog').getByRole('button', { name: 'Close', exact: true }).click();
    if (width <= 640) {
      await page.getByRole('button', { name: 'More', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Insert image', exact: true }).click();
    } else await page.getByRole('button', { name: 'Insert image', exact: true }).click();
    await inside('.pop.image');
    assert.equal(await page.getByRole('textbox', { name: 'Image address' }).evaluate(e => getComputedStyle(e).fontSize), '16px');
    await page.getByRole('button', { name: 'Close', exact: true }).click({ position: { x: width - 1, y: height - 1 }, force: true });
    // Ten tabs must scroll inside their strip without covering the writing tools.
    for (let n = 1; n < 10; n++) {
      await page.getByRole('button', { name: 'More', exact: true }).click();
      await page.getByRole('menuitem', { name: 'New tab', exact: false }).click();
      await page.waitForFunction(n => document.querySelector('.tabs [aria-current]')?.getAttribute('aria-label')?.startsWith(`Tab ${n}:`), n + 1);
    }
    await inside('.tabs [aria-current="page"]');
    await page.evaluate(() => {
      const text = '# Responsive note\n\n## First section\n\n' + 'longword'.repeat(100) + '\n\n## Second section\n\n| Heading | Another heading |\n|---|---|\n| ' + 'cell'.repeat(100) + ' | text |\n\n## Third section\n\n```js\n' + 'const x = 123; '.repeat(70) + '\n```\n\nEnd.\n';
      window.mdpad.ed.load(text);
      window.mdpad.ed.select(text.length);
    });
    assert(await page.locator('.scroll').evaluate(e => e.scrollWidth <= e.clientWidth + 1), `${width}: editor overflows horizontally`);
    if (width < 1024) {
      await page.getByRole('button', { name: 'Contents', exact: true }).click();
      await inside('.contents.narrow');
      await page.getByRole('button', { name: 'Close contents' }).click({ position: { x: width - 4, y: height / 2 } });
      await page.waitForFunction(() => !document.querySelector('.contents.narrow'));
    }
    await page.evaluate(() => {
      window.mdpad.ed.apply(0, window.mdpad.ed.value.length, '# A little room to write\n\nA note can start with a thought, a few lines, or a list of things to come back to.\n\n## Today\n\n- Take a walk\n- Read a chapter\n- Make something small\n\nThere is no need to finish it all at once.\n', [0, 0]);
      window.mdpad.ed.select(window.mdpad.ed.value.length);
      document.activeElement?.blur();
      document.querySelector('.scroll').scrollTop = 0;
    });
    await page.waitForTimeout(150);
    await page.locator('.scroll').evaluate(e => e.scrollTop = 0);
    await page.screenshot({ animations: 'disabled', path: `${output}/${width}x${height}.png` });
    if (width === 390 && height === 844) {
      await page.setViewportSize({ width: 844, height: 390 });
      await page.setViewportSize({ width: 390, height: 320 });
      await page.waitForTimeout(100);
      const visible = await page.locator('.tabs [aria-current]').boundingBox();
      const strip = await page.locator('.tabs').boundingBox();
      assert(visible.x >= strip.x - 1 && visible.x + visible.width <= strip.x + strip.width + 1, `active tab stays visible after rotation: ${JSON.stringify({visible, strip, state: await page.locator('.tabs').evaluate(e => ({scroll: e.scrollLeft, width: e.clientWidth, offset: e.querySelector('[aria-current]').offsetLeft}))})}`);
      assert(await page.locator('.workspace').evaluate(e => e.clientHeight <= 320), 'workspace follows reduced viewport');
      await page.getByRole('button', { name: 'More', exact: true }).click();
      const menu = await page.locator('.pop').boundingBox();
      assert(menu.y + menu.height <= 320, 'menu fits with keyboard-sized viewport');
      await page.getByRole('button', { name: 'Close', exact: true }).click({ position: { x: 1, y: 310 }, force: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole('button', { name: 'More', exact: true }).click();
      await page.getByRole('radio', { name: 'Aa Sans' }).click();
      await page.waitForFunction(() => document.documentElement.dataset.mode === 'sans');
      await page.getByRole('menuitem', { name: /Toggle theme/ }).click();
      await page.screenshot({ animations: 'disabled', path: `${output}/phone-dark-sans.png` });
    }
    await context.close();
    console.log(`ok: ${width}×${height}`);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
