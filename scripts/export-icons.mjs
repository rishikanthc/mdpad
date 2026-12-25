// Rebuild app icons from the two-path source. CHROME may point to another Chromium executable.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const source = await readFile(new URL('../public/fold.svg', import.meta.url), 'utf8');
const paper = '#fffcf0';
const ink = '#282726';
const tile = (dark, adaptive = false) => source
  .replace('fill="currentColor"', `fill="currentColor" style="color:${dark ? paper : ink}"`)
  .replace('<title>', `${adaptive ? `<style>@media(prefers-color-scheme:dark){svg{color:${paper}!important}.paper{fill:${ink}}}</style>` : ''}<rect class="paper" width="1024" height="1024" fill="${dark ? ink : paper}"/><title>`);
for (const [name, svg] of [['icon', tile(false, true)], ['icon-light', tile(false)], ['icon-dark', tile(true)]]) {
  await writeFile(new URL(`../public/${name}.svg`, import.meta.url), svg);
}
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const size of [180, 192, 512]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>html,body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${tile(false)}`);
    await page.screenshot({ path: new URL(`../public/icon-${size}.png`, import.meta.url).pathname });
  }
  const mark = source.replace('<title>mdpad Fold</title>', '');
  const row = [16, 24, 32, 48, 64].map(size => `<div>${mark.replace('<svg ', `<svg width="${size}" height="${size}" `)}<small>${size}</small></div>`).join('');
  const preview = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>mdpad · Fold</title><style>
  *{box-sizing:border-box}body{margin:0;background:#e6e4d9;color:${ink};font:15px system-ui}main{max-width:1000px;margin:auto;padding:40px 24px}h1{font-size:22px;font-weight:500;margin:0 0 8px}p{color:#6f6e69;margin:0 0 28px;line-height:1.5}.grid{display:grid;grid-template-columns:1fr 1fr;gap:20px}.card{background:${paper};color:${ink};border-radius:24px;padding:28px}.dark{background:${ink};color:${paper}}.hero{display:block;width:100%;height:auto;max-width:320px;margin:auto}.sizes{display:flex;align-items:end;justify-content:space-between;gap:12px;margin-top:24px}.sizes div{text-align:center}.sizes svg{display:block;margin:auto}small{display:block;font-size:11px;opacity:.5;margin-top:12px}h2{font-size:13px;font-weight:500;margin:0;opacity:.6}@media(max-width:600px){.grid{grid-template-columns:1fr}main{padding:24px 16px}}</style><main><h1>Fold</h1><p>Two paths. An open crease. Warm paper and charcoal.</p><div class="grid">${[false,true].map(dark => `<section class="card ${dark ? 'dark' : ''}"><h2>${dark ? 'Dark' : 'Light'}</h2>${mark.replace('<svg ', '<svg class="hero" ')}<div class="sizes">${row}</div></section>`).join('')}</div></main></html>`;
  await mkdir(new URL('../docs/branding/', import.meta.url), { recursive: true });
  await writeFile(new URL('../docs/branding/preview.html', import.meta.url), preview);
  await page.setViewportSize({ width: 1000, height: 660 });
  await page.setContent(preview);
  await page.screenshot({ path: new URL('../docs/branding/preview.png', import.meta.url).pathname, fullPage: true });
} finally { await browser.close(); }
