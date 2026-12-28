/**
 * Captures the four pictures of the app's quick start guide from a dev app on
 * CDP 127.0.0.1:9334 with the demo library scanned. Usage: node site-src/capture-guide.js <out dir>
 */
'use strict';
const { chromium } = require('playwright');
(async () => {
  const out = process.argv[2];
  const b = await chromium.connectOverCDP('http://127.0.0.1:9334');
  const p = b.contexts()[0].pages().find((q) => q.url().startsWith('http://127.0.0.1'));
  p.setDefaultTimeout(8000);
  const shot = (name, x, y, width) => p.screenshot({ path: `${out}/${name}.png`, clip: { x, y, width, height: Math.round((width * 9) / 16) } });
  await p.evaluate(() => { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); [...document.querySelectorAll('.view-button')].find((x) => x.textContent.trim() === 'Preview').click(); });
  await p.mouse.move(1590, 960);
  await p.waitForTimeout(2500);
  const box = await p.locator('.file-item').first().boundingBox();
  await shot('ps-1-library', box.x - 14, box.y - 14, 1216);
  await p.fill('#search-filter-input', 'dino');
  await p.waitForTimeout(2200);
  await shot('ps-2-search', 0, 0, 1000);
  await p.fill('#search-filter-input', '');
  await p.waitForTimeout(1800);
  await p.locator('.file-item', { hasText: 'Dino party' }).first().hover();
  await p.locator('.file-item', { hasText: 'Dino party' }).first().locator('.preview-tile-open-btn').click();
  await p.waitForFunction(() => window.PreviewSceneApi && window.PreviewSceneApi.model && getComputedStyle(document.getElementById('preview-loading')).display === 'none');
  await p.waitForTimeout(1500);
  await p.evaluate(() => { const a = window.PreviewSceneApi, t = a.controls.target; a.camera.position.sub(t).multiplyScalar(1.22).add(t); a.controls.update(); });
  await p.waitForTimeout(600);
  const c = await p.locator('#preview-dialog canvas').first().boundingBox();
  const floor = (await p.locator('#preview-send-to-slicer').boundingBox()).y - 20;
  const w = Math.min(c.width, ((floor - c.y) * 16) / 9);
  await shot('ps-3-bed', c.x + (c.width - w) / 2, c.y, Math.floor(w));
  await p.click('#close-preview');
  await p.waitForTimeout(500);
  await p.locator('.file-item', { hasText: 'Rocket.3mf' }).first().click({ position: { x: 60, y: 60 } });
  await p.waitForTimeout(1500);
  await shot('ps-4-details', 0, 72, 1000);
  await b.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
