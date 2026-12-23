// Typing latency: keydown → next frame, on growing documents, in the middle
// of the text. Needs a server (see e2e.mjs). node tests/latency.mjs
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';

// Chromium: $CHROME if set, else the one Playwright installed (npx playwright install chromium).
const exe = process.env.CHROME || undefined;
const browser = await chromium.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
await page.goto(process.env.URL || 'http://localhost:4173/');
await page.waitForSelector('.ed .ln');
await page.mouse.move(5, 895);
const full = readFileSync(new URL('../web/welcome.md', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
await page.evaluate(() => {
  window.__t = [];
  document.querySelector('.ed').addEventListener('keydown', () => {
    const t0 = performance.now();
    requestAnimationFrame(() => setTimeout(() => __t.push(performance.now() - t0), 0));
  });
});
for (const kb of [10, 50, 200, 750]) {
  let doc = full;
  while (doc.length < kb * 1024) doc += '\n\n' + full;
  doc = doc.slice(0, kb * 1024);
  const t0 = Date.now();
  await page.evaluate((s) => { const e = window.mdpad.ed; e.load(s); e.focus(); const p = s.indexOf('\n\n', s.length >> 1) + 2; e.select(p); }, doc);
  const loadMs = Date.now() - t0;
  await page.waitForTimeout(500);
  await page.evaluate(() => (__t = []));
  for (let i = 0; i < 31; i++) { await page.keyboard.press('KeyA'); await page.waitForTimeout(30); }
  const t = await page.evaluate(() => __t.sort((a, b) => a - b));
  const segs = await page.evaluate(() => document.querySelectorAll('.ed .seg').length);
  console.log(`${String(kb).padStart(4)} KB (${segs} blocks, load ${loadMs} ms): keydown→frame median ${t[15].toFixed(1)} ms, p90 ${t[27].toFixed(1)} ms`);
}
await browser.close();
