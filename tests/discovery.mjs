import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { preview } from 'vite';
import { loadZmd, OPT_ALL } from '../web/lib/zmd.ts';
import { chromium } from 'playwright-core';
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const root = `http://127.0.0.1:${server.httpServer.address().port}/`;
try {
  const guide = await readFile('dist/about/index.html', 'utf8');
  const parser = await loadZmd(await readFile('zig-out/bin/zmd.wasm'));
  parser.init(OPT_ALL);
  assert(guide.includes(parser.htmlOf(await readFile('web/welcome.md', 'utf8'))), 'About contains the complete welcome note from the shared source');
  const schema = JSON.parse(guide.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]);
  assert.equal(schema['@type'], 'WebApplication');
  assert.equal(schema.url, 'https://mdpad.ink/');
  assert.equal(schema.isAccessibleForFree, true);
  assert((await readFile('dist/sitemap.xml', 'utf8')).includes('https://mdpad.ink/about/'));
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto(root);
  assert.match(await page.locator('h1').innerText(), /Offline Markdown editor/);
  await page.getByRole('link', { name: /About mdpad/ }).click();
  assert.match(await page.locator('h1').innerText(), /Welcome to mdpad/);
  assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), 'https://mdpad.ink/about/');
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: '/tmp/mdpad-guide-mobile.png', fullPage: true });
  await context.close();
  const online = await browser.newContext();
  const app = await online.newPage();
  await app.goto(root); await app.waitForSelector('.scroll.ready');
  assert.equal(await app.locator('#app > main').count(), 0, 'initial description is replaced by the editor');
  await app.evaluate(async () => { await navigator.serviceWorker.ready; });
  await app.reload(); await app.waitForSelector('.scroll.ready');
  await app.getByRole('button', { name: 'More', exact: true }).click();
  assert.equal(await app.getByRole('menuitem', { name: /About mdpad/ }).getAttribute('href'), './about/');
  await online.setOffline(true);
  await app.goto(root + 'about/');
  assert.match(await app.locator('h1').innerText(), /Welcome to mdpad/);
  await app.locator('.rendered-diagram svg').waitFor();
  assert(await app.locator('.katex').count() >= 2, 'About math renders offline');
  for (const colorScheme of ['light', 'dark']) {
    await app.emulateMedia({colorScheme});
    const colors=await app.locator('pre code').first().evaluate(el=>({
      base:getComputedStyle(el).color,
      keyword:getComputedStyle(el.querySelector('.hl-k')).color,
      string:getComputedStyle(el.querySelector('.hl-s')).color,
    }));
    assert.notEqual(colors.keyword,colors.base,'keywords are highlighted');
    assert.notEqual(colors.string,colors.base,'strings are highlighted');
    assert.notEqual(colors.keyword,colors.string,'token types have distinct colors');
  }
  await app.setViewportSize({width:390,height:844});
  await app.locator('.rendered-diagram').scrollIntoViewIfNeeded();
  assert(await app.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'rendered About fits mobile');
  await app.screenshot({path:'/tmp/mdpad-about-rendered.png'});
  await app.getByRole('link', { name: 'Open editor →' }).click();
  await app.waitForSelector('.scroll.ready');
  await online.close();
  console.log('PASS: crawlable content without JS, metadata, structured data, mobile layout, and offline guide/editor navigation.');
} finally { await browser.close(); await new Promise(resolve => server.httpServer.close(resolve)); }
