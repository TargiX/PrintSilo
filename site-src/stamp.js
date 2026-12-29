/**
 * Puts a content mark on every local file the site's pages load (site.css?v=1a2b3c4d), because
 * printsilo.app keeps them for four hours: without it a new page meets old styles.
 * Run last, right before every deploy. Usage: node site-src/stamp.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const site = path.join(__dirname, '../site');
for (const page of ['index.html', 'changelog.html']) {
  const file = path.join(site, page);
  let n = 0;
  const html = fs.readFileSync(file, 'utf8').replace(/\b(src|href|poster)="(\/?[\w./-]+\.(?:css|js|webp|png|mp4|ico|woff2))(?:\?v=\w+)?"/g, (all, attr, name) => {
    // A preloaded font must keep the exact address the stylesheet uses.
    if (name.endsWith('.woff2')) return `${attr}="${name}"`;
    const mark = crypto.createHash('sha256').update(fs.readFileSync(path.join(site, name))).digest('hex').slice(0, 8);
    n++;
    return `${attr}="${name}?v=${mark}"`;
  });
  fs.writeFileSync(file, html);
  console.log(`${page}: ${n} files marked`);
}
