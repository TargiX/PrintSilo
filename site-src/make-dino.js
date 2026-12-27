/** Packs the hero dino for the browser: header, u16 positions, u16/u32 indices per filament, gzip. */
'use strict';
const fs = require('fs');
const { gzipSync } = require('zlib');
const { mesh } = require('./shapes.js');
const m = mesh('dino', 86);
const lo = [9, 9, 9], hi = [-9, -9, -9];
m.positions.forEach((v, i) => { lo[i % 3] = Math.min(lo[i % 3], v); hi[i % 3] = Math.max(hi[i % 3], v); });
const n = m.positions.length / 3;
if (n > 65535) throw new Error('too many vertices for u16: ' + n);
const groups = [0, 1, 2, 3, 4].map((f) => { const o = []; m.filaments.forEach((v, t) => { if (v === f) o.push(m.indices[t * 3], m.indices[t * 3 + 1], m.indices[t * 3 + 2]); }); return o; });
const head = new Float32Array([n, ...lo, ...hi, ...groups.map((g) => g.length)]);
const pos = Uint16Array.from(m.positions, (v, i) => Math.round(((v - lo[i % 3]) / (hi[i % 3] - lo[i % 3])) * 65535));
const idx = Uint16Array.from(groups.flat());
const raw = Buffer.concat([head, pos, idx].map((a) => Buffer.from(a.buffer)));
fs.writeFileSync(__dirname + '/../site/dino.bin.gz', gzipSync(raw, { level: 9 }));
console.log(n, 'verts', idx.length / 3, 'tris', raw.length, '->', fs.statSync(__dirname + '/../site/dino.bin.gz').size);
