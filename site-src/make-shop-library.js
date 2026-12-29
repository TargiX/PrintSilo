/**
 * The library behind the site's app screenshots: parts, fixtures and orders a small print
 * shop would keep, made from the same shapes as make-library.js.
 * Usage: node site-src/make-shop-library.js <out dir>
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { zipSync } = require('fflate');
const { write3mf, writeStl } = require('./make-library.js');

const out = process.argv[2];
const K = '#1B1B20', W = '#F4F4F2', S = '#8E9299', G = '#1F9E78', O = '#F26A2E', B = '#2F6FE0', R = '#D63C34', Y = '#F2B21C', T = '#2FA7A0', C = '#FFE8C2', V = '#7C55C9';
const one = (shape, mm, colors) => [{ shape, mm, colors, x: 128, y: 128 }];
/** cols x rows of the same part on one plate */
const grid = (shape, mm, cols, rows, colors, plate = 1) => Array.from({ length: cols * rows }, (_, i) => ({
  shape, mm, plate, colors: colors[i % colors.length], x: 128 + ((i % cols) - (cols - 1) / 2) * (210 / cols), y: 128 + (Math.floor(i / cols) - (rows - 1) / 2) * (210 / rows)
}));

// Newest first: this is the order on the wall.
const FILES = [
  ['Workshop/Gear set 14T 22T.3mf', one('gears', 14, [Y, B, R])],
  ['Orders/Cafe planters x4.3mf', grid('planter', 80, 2, 2, [[T], [W], [O], [T]])],
  ['Workshop/Desk organizer.stl', 'organizer', 40],
  ['Workshop/M12 bolt and nut.3mf', one('bolt', 60, [O, O, B])],
  ['Home/Phone stand.stl', 'stand', 100],
  ['Orders/Market stall.3mf', [...grid('gears', 14, 1, 1, [[Y, B, R]], 1), ...grid('hook', 60, 3, 2, [[K], [S]], 2), ...grid('pawn', 70, 4, 2, [[W], [B]], 3), ...grid('planter', 85, 2, 2, [[T], [O], [W], [V]], 4)], { plates: 4 }],
  ['Workshop/Wall hook.stl', 'hook', 50],
  ['Home/Spiral vase.3mf', one('vase', 160, [V])],
  ['Tabletop/Chess pawns x8.3mf', grid('pawn', 50, 4, 2, [[W], [K]])],
  ['Workshop/Gear set PETG.3mf', one('gears', 14, [K, S, O])],
  ['Home/Fluted planter.3mf', one('planter', 90, [T])],
  ['Workshop/Wall hooks x6.3mf', grid('hook', 50, 3, 2, [[K], [S]])],
  ['Tabletop/Castle.3mf', one('castle', 90, ['#7A4A2A', '#C9C3B8', B])],
  ['Home/Mushroom lamp.3mf', one('mushroom', 90, [R, C, R, K])],
  ['Workshop/M12 bolts x9.3mf', grid('bolt', 45, 3, 3, [[S, S, S], [K, K, K]])],
  ['Tabletop/Big die.3mf', one('die', 40, [R, W])],
  ['Characters/Dino.3mf', one('dino', 135, [G, C, O, K, W])],
  ['Home/Phone stands x4.3mf', grid('stand', 80, 2, 2, [[K], [B], [W], [G]])],
  ['Characters/Fox.3mf', one('fox', 100, [O, W, O, '#2A2226'])],
  ['Home/Heart box.3mf', one('heartbox', 45, ['#F08BB0', '#F08BB0', R])],
  ['Tabletop/Chess pawn.stl', 'pawn', 50],
  ['Characters/Rocket.3mf', one('rocket', 120, [B, W, R, K])],
  ['Home/Cactus.3mf', one('cactus', 110, [G, '#C95F34', '#F08BB0'])],
  ['Characters/Cat.3mf', one('cat', 90, ['#F2A65A', W, '#C8622B', K])],
  ['Workshop/Desk organizer blue.3mf', one('organizer', 40, [B])],
  ['Characters/Whale.3mf', one('whale', 80, [B, W, '#8FD0FF', K])],
  ['Downloads/Wall hook (1).stl', 'hook', 50],
  ['Downloads/organizer_final.stl', 'organizer', 40],
  ['Downloads/phone_stand_v2 (2).stl', 'stand', 100],
  ['Downloads/Dino.3mf', '=Characters/Dino.3mf']
];
const PACKS = { 'Downloads/hooks-and-stands.zip': ['Workshop/Wall hook.stl', 'Home/Phone stand.stl', 'Workshop/Wall hooks x6.3mf'] };

if (require.main === module) {
  [...FILES].reverse().forEach(([file, what, extra], i) => {
    const full = path.join(out, file);
    if (typeof what === 'string' && what[0] === '=') { fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, ''); }
    else if (typeof what === 'string') writeStl(file, what, extra);
    else write3mf(file, what, extra);
    const t = new Date(Date.now() - (FILES.length - i) * 7 * 3600e3); fs.utimesSync(full, t, t);
  });
  for (const [file, what] of FILES) if (what[0] === '=') { const full = path.join(out, file), { mtime } = fs.statSync(full); fs.copyFileSync(path.join(out, what.slice(1)), full); fs.utimesSync(full, mtime, mtime); }
  for (const [zip, files] of Object.entries(PACKS)) fs.writeFileSync(path.join(out, zip), zipSync(Object.fromEntries(files.map((f) => [path.basename(f), new Uint8Array(fs.readFileSync(path.join(out, f)))])), { level: 6 }));
}
