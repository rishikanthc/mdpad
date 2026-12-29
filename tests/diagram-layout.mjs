import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, webkit } from 'playwright-core';

const fixtures = [
  `erDiagram
    USERS ||--o{ MEDIA : owns
    USERS ||--o{ TRANSCRIPTION_PROFILES : owns
    USERS ||--o| USER_PREFERENCES : configures
    MEDIA ||--o{ TRANSCRIPTION_RUNS : has
    TRANSCRIPTION_PROFILES |o--o{ TRANSCRIPTION_RUNS : sourced_from`,
  `stateDiagram-v2
    [*] --> pending
    pending --> running : Atomic worker claim
    pending --> failed : Policy or preparation admission failure
    pending --> cancelled : Cancel before claim
    running --> succeeded : Commit validated result
    running --> failed : Execution error or interrupted attempt
    running --> cancelling : Cancellation wins state transition
    cancelling --> cancelled : Local work stopped and slot safely released
    succeeded --> [*]
    failed --> [*]
    cancelled --> [*]`,
];
const server = await preview({preview:{host:'127.0.0.1',port:0}});
const browser = await (process.argv.includes('webkit') ? webkit : chromium).launch();
try {
  const page = await browser.newPage({viewport:{width:1280,height:900}});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
  await page.waitForSelector('.scroll.ready');
  for (const [index, source] of fixtures.entries()) {
    await page.evaluate(source => {
      const ed = window.mdpad.ed;
      ed.apply(0, ed.value.length, '# Diagram\n\n```mermaid\n' + source + '\n```\n\nAfter.', [0,0]);
      document.activeElement?.blur();
    }, source);
    await page.locator('.dgv svg').waitFor();
    for (const width of [1280,390]) {
      await page.setViewportSize({width,height:900});
      for (const enlarged of [false,true]) {
        await page.locator('.ed').evaluate((ed, enlarged) => {
          ed.style.fontSize = enlarged ? '28px' : '17px';
          ed.style.fontFamily = enlarged ? 'monospace' : 'serif';
          ed.style.fontWeight = enlarged ? '600' : '400';
          ed.style.letterSpacing = enlarged ? '1px' : 'normal';
        }, enlarged);
        const labels = await page.locator('.dgv svg').evaluate(svg =>
          [...svg.querySelectorAll('.node text, .edgeLabel text')].map(text => {
            const rect = text.parentElement.querySelector(':scope > rect');
            if (!rect) return null;
            const t=text.getBoundingClientRect(), r=rect.getBoundingClientRect();
            const fits=t.left>=r.left-1 && t.right<=r.right+1 && t.top>=r.top-1 && t.bottom<=r.bottom+1;
            return {text:text.textContent, fits, ...(!fits ? {textBounds:t.toJSON(),boxBounds:r.toJSON(),font:getComputedStyle(text).fontFamily,size:getComputedStyle(text).fontSize}: {})};
          }).filter(Boolean));
        assert(labels.length>=8, 'measure both node and edge labels');
        assert.deepEqual(labels.filter(l=>!l.fits),[],`diagram ${index}, width ${width}, enlarged ${enlarged}: labels fit their boxes`);
      }
    }
    await page.setViewportSize({width:1280,height:900});
    await page.screenshot({path:`/tmp/mdpad-diagram-${index}-${process.argv.includes('webkit')?'webkit':'chromium'}.png`});
  }
  console.log('PASS state/ER label bounds at desktop/mobile widths and different editor typography');
} finally { await browser.close(); await server.close(); }
