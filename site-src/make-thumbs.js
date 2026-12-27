/** Renders plate images for the demo library plus the web tiles. Usage: node site-src/make-thumbs.js <thumb dir> */
'use strict';
const fs = require('fs'); const path = require('path'); const { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const { LIBRARY } = require('./make-library.js');
const dir = process.argv[2]; const root = path.join(__dirname, '..');
(async () => {
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(path.join(root, 'site/tiles'), { recursive: true });
  const js = path.join(dir, 'thumbs.bundle.js');
  execFileSync('npx', ['-y', 'esbuild@0.28.2', path.join(__dirname, 'thumbs.js'), '--bundle', '--format=iife', `--outfile=${js}`]);
  const b = await chromium.launch({ channel: 'chrome', headless: true });
  const work = [...LIBRARY];
  const save = (file, url) => fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
  const worker = async () => {
    const p = await b.newPage(); await p.setContent('<body></body>'); await p.addScriptTag({ path: js });
    for (let m = work.shift(); m; m = work.shift()) {
      const png = path.join(dir, m.slug + '.png');
      save(png, await p.evaluate(([i, o]) => window.renderThumb(i, o), [m.thumb, m.view || {}]));
      execFileSync('cwebp', ['-quiet', '-q', '82', '-resize', '360', '0', png, '-o', path.join(root, 'site/tiles', m.slug + '.webp')]);
    }
    await p.close();
  };
  await Promise.all([worker(), worker(), worker()]);
  const p = await b.newPage(); await p.setContent('<body></body>'); await p.addScriptTag({ path: js });
  const K = '#17171b', W = '#ffffff';
  const row = [['#1FA98A', '#FFE8C2', '#FF5A36'], ['#FF6FA0', '#FFF1F4', '#5B3FD6'], ['#FF7A2F', '#FFF0D2', '#1B66E0'], ['#2F6BFF', '#E6F1FF', '#FFC400']];
  save(path.join(dir, 'row.png'), await p.evaluate(([i, o]) => window.renderThumb(i, o), [row.map((c, i) => ({ shape: 'dino', colors: [...c, K, W], x: -3.2 + i * 2.1, z: i % 2 ? 0.25 : 0, rot: -0.35 + i * 0.12, scale: i % 2 ? 0.86 : 1 })), { width: 2000, height: 760, yaw: 0.05, pitch: 0.1, margin: 1.0, fov: 14 }]));
  execFileSync('cwebp', ['-quiet', '-q', '84', path.join(dir, 'row.png'), '-o', path.join(root, 'site/dinos.webp')]);
  await b.close();
})();
