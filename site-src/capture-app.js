/**
 * Captures the real app for the site: the Dino preview window, the wall, and frames of the
 * four-plate project turning. Needs a dev app on CDP 127.0.0.1:9334 with the demo library
 * scanned. Usage: node site-src/capture-app.js <library dir> <out dir>
 */
'use strict';
const { chromium } = require('playwright');
const FRAMES = 144;
(async () => {
  const [lib, out] = process.argv.slice(2);
  const b = await chromium.connectOverCDP('http://127.0.0.1:9334');
  const p = b.contexts()[0].pages().find((q) => q.url().startsWith('http://127.0.0.1'));
  const open = async (file, zoom) => {
    await p.evaluate((f) => {
      const d = document.getElementById('preview-dialog'); if (d.open) document.getElementById('close-preview').click();
      window.PreviewSceneApi.model && 0; window.openPreview(f);
    }, `${lib}/${file}`);
    await p.waitForFunction((f) => { const a = window.PreviewSceneApi, l = document.getElementById('preview-loading'); return a.filePath && a.filePath.endsWith(f) && a.model && getComputedStyle(l).display === 'none'; }, file, { timeout: 30000 });
    await p.waitForTimeout(1500);
    await p.evaluate((z) => {
      const a = window.PreviewSceneApi, t = a.controls.target;
      a.camera.position.sub(t).multiplyScalar(z).add(t); a.controls.update();
      document.activeElement && document.activeElement.blur();
    }, zoom);
    await p.waitForTimeout(700);
  };
  const box = p.locator('#preview-dialog .preview-container');
  await open('Characters/Dino.3mf', 1.16);
  await box.screenshot({ path: `${out}/app-dino.png` });
  await open('Projects/Dino party.3mf', 1.12);
  const cdpClip = await box.boundingBox();
  for (let i = 0; i < FRAMES; i++) {
    await p.evaluate((a) => new Promise((ok) => {
      window.PreviewSceneApi.turntable.rotation.y = a;
      window.PreviewSceneApi.requestRender?.();
      requestAnimationFrame(() => requestAnimationFrame(ok));
    }), Math.sin((i / FRAMES) * Math.PI * 2) * 0.62);
    await p.screenshot({ path: `${out}/fr/${String(i).padStart(3, '0')}.jpg`, type: 'jpeg', quality: 95, clip: cdpClip });
  }
  await b.close();
})();
