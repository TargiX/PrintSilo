/**
 * Writes the demo library used for the site's screenshots: painted Bambu-style 3MF files
 * and plain STL files made from shapes.js. Usage: node site-src/make-library.js <out dir> [thumb dir]
 * With a thumb dir (from make-thumbs.js) each 3MF carries its plate image, as slicers save it.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { zipSync, strToU8 } = require('fflate');
const { mesh } = require('./shapes.js');

const out = process.argv[2];
if (require.main === module && !out) throw new Error('usage: make-library.js <out dir> [thumb dir]');
const BED = 256;
const K = '#1B1B20', W = '#FFFFFF';
const cache = new Map();
const get = (n, r) => { const k = n + r; if (!cache.has(k)) cache.set(k, mesh(n, r)); return cache.get(k); };
// Painted triangle code for filament n (TriangleSelector leaf, hex read from the end).
const paint = (n) => (n <= 2 ? (n << 2).toString(16) : (n - 3).toString(16) + 'C').toUpperCase();

/** items: { shape, mm (height scale), x, y, plate, rot, colors: [hex per shape filament] } */
function write3mf(file, items, { plates = 1, res = 110, printer = 'Bambu Lab A1', thumb } = {}) {
  const colors = [];
  const slot = (hex) => { let i = colors.indexOf(hex); if (i < 0) i = colors.push(hex) - 1; return i + 1; };
  const cols = Math.ceil(Math.sqrt(plates));
  let objects = '', build = '', settings = '';
  items.forEach((it, n) => {
    const m = get(it.shape, it.res || res);
    const s = it.mm / (m.bounds[1][1] - m.bounds[0][1]);
    const id = n + 1;
    const map = it.colors.map(slot);
    const v = [], t = [];
    for (let i = 0; i < m.positions.length; i += 3) v.push(`<vertex x="${(m.positions[i] * s).toFixed(3)}" y="${(-m.positions[i + 2] * s).toFixed(3)}" z="${(m.positions[i + 1] * s).toFixed(3)}"/>`);
    for (let i = 0; i < m.indices.length; i += 3) t.push(`<triangle v1="${m.indices[i]}" v2="${m.indices[i + 1]}" v3="${m.indices[i + 2]}" paint_color="${paint(map[m.filaments[i / 3]] || map[0])}"/>`);
    objects += `<object id="${id}" type="model"><mesh><vertices>${v.join('')}</vertices><triangles>${t.join('')}</triangles></mesh></object>`;
    const p = (it.plate || 1) - 1, a = it.rot || 0, c = Math.cos(a).toFixed(5), q = Math.sin(a).toFixed(5);
    const x = it.x + (p % cols) * BED * 1.2, y = it.y - Math.floor(p / cols) * BED * 1.2;
    build += `<item objectid="${id}" transform="${c} ${q} 0 ${-q} ${c} 0 0 0 1 ${x} ${y} 0" printable="1"/>`;
    settings += `<object id="${id}"><metadata key="name" value="${it.name || it.shape}"/><metadata key="extruder" value="${map[0]}"/></object>`;
  });
  for (let p = 1; p <= plates; p++) settings += `<plate><metadata key="plater_id" value="${p}"/>${items.map((it, n) => ((it.plate || 1) === p ? `<model_instance><metadata key="object_id" value="${n + 1}"/><metadata key="instance_id" value="0"/></model_instance>` : '')).join('')}</plate>`;
  const xml = `<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>${objects}</resources><build>${build}</build></model>`;
  const zip = zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(xml),
    'Metadata/project_settings.config': strToU8(JSON.stringify({ filament_colour: colors, printable_area: ['0x0', `${BED}x0`, `${BED}x${BED}`, `0x${BED}`], printable_height: '256', printer_model: printer, curr_bed_type: 'Textured PEI Plate' })),
    'Metadata/model_settings.config': strToU8(`<?xml version="1.0" encoding="UTF-8"?><config>${settings}</config>`),
    ...(thumb ? { 'Metadata/plate_1.png': [new Uint8Array(fs.readFileSync(thumb)), { level: 0 }] } : {})
  }, { level: 6 });
  fs.mkdirSync(path.dirname(path.join(out, file)), { recursive: true });
  fs.writeFileSync(path.join(out, file), zip);
}

function writeStl(file, shape, mm, res = 110) {
  const m = get(shape, res), s = mm / (m.bounds[1][1] - m.bounds[0][1]), n = m.indices.length / 3;
  const buf = Buffer.alloc(84 + n * 50);
  buf.writeUInt32LE(n, 80);
  for (let t = 0; t < n; t++) {
    const P = [0, 1, 2].map((o) => { const i = m.indices[t * 3 + o] * 3; return [m.positions[i] * s, -m.positions[i + 2] * s, m.positions[i + 1] * s]; });
    const u = P[1].map((v, i) => v - P[0][i]), w = P[2].map((v, i) => v - P[0][i]);
    const N = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], L = Math.hypot(...N) || 1;
    [...N.map((v) => v / L), ...P.flat()].forEach((v, i) => buf.writeFloatLE(v, 84 + t * 50 + i * 4));
  }
  fs.mkdirSync(path.dirname(path.join(out, file)), { recursive: true });
  fs.writeFileSync(path.join(out, file), buf);
}

const G = '#23B08C', C = '#FFE8C2', O = '#FF6A3D', B = '#3E8BFF', P = '#FF8FB8', Y = '#FFC02E', R = '#E8483F', N = '#8C5BE0';
const dino = (mm, x, y, a, b, c, plate, rot) => ({ shape: 'dino', name: 'Dino', mm, x, y, colors: [a, b, c, K, W], plate, rot });
const LIBRARY = [];
const slug = (f) => path.basename(f).toLowerCase().replace(/[^a-z0-9]+/g, '-');
const color = (file, shape, mm, colors) => LIBRARY.push({ file, slug: slug(file), thumb: [{ shape, colors }], items: [{ shape, mm, colors, x: 128, y: 128, name: path.basename(file, '.3mf') }], opts: {} });
const stl = (file, shape, mm) => LIBRARY.push({ file, slug: slug(file), thumb: [{ shape, colors: ['#c9c8cf'] }], shape, mm });

color('Characters/Dino.3mf', 'dino', 135, [G, C, O, K, W]); LIBRARY[0].opts.res = 150;
LIBRARY.push({
  file: 'Projects/Dino party.3mf', slug: 'dino-party-3mf', opts: { plates: 4, res: 100 },
  thumb: [[B, C, Y], [P, W, R], [Y, C, G], [O, C, B]].map((c, i) => ({ shape: 'dino', colors: [...c, K, W], x: (i % 2) * 2.5, z: Math.floor(i / 2) * 2.5 })),
  items: [
    dino(135, 124, 130, G, C, O, 1),
    dino(68, 66, 186, B, C, Y, 2), dino(68, 186, 186, P, W, R, 2), dino(68, 66, 72, Y, C, G, 2), dino(68, 186, 72, O, C, B, 2),
    { shape: 'mushroom', mm: 80, x: 76, y: 160, colors: [R, C, R, K], plate: 3 }, { shape: 'cactus', mm: 105, x: 180, y: 150, colors: [G, O, P], plate: 3 }, { shape: 'mushroom', mm: 46, x: 128, y: 62, colors: [B, W, B, K], plate: 3 },
    { shape: 'rocket', mm: 120, x: 84, y: 160, colors: [B, W, O, K], plate: 4 }, { shape: 'ghost', mm: 62, x: 190, y: 180, colors: [W, W, P, K], plate: 4 }, { shape: 'duck', mm: 60, x: 180, y: 80, colors: [Y, Y, O, K], plate: 4 }
  ]
});
color('Home/Mushroom lamp.3mf', 'mushroom', 90, [R, C, R, K]);
color('Characters/Whale.3mf', 'whale', 80, [B, W, '#8FD0FF', K]);
color('Characters/Fox.3mf', 'fox', 100, [O, W, O, '#2A2226']);
color('Home/Spiral vase.3mf', 'vase', 160, [N]);
color('Characters/Rocket.3mf', 'rocket', 120, [B, W, R, K]);
color('Home/Cactus.3mf', 'cactus', 110, [G, '#C95F34', P]);
color('Characters/Little ghost.3mf', 'ghost', 80, [W, '#F4F2FF', P, K]);
color('Characters/Rubber duck.3mf', 'duck', 80, [Y, Y, O, K]);
color('Tabletop/Castle.3mf', 'castle', 90, ['#7A4A2A', '#C9C3B8', B]);
color('Characters/Snail.3mf', 'snail', 80, [O, C, Y, K]);
stl('Home/Phone stand.stl', 'stand', 100);
color('Characters/Cat.3mf', 'cat', 90, ['#F2A65A', W, '#C8622B', K]);
color('Home/Heart box.3mf', 'heartbox', 45, [P, P, R]);
color('Home/Fluted planter.3mf', 'planter', 90, ['#5FC9C0']);
color('Characters/Dino pink.3mf', 'dino', 90, [P, W, N, K, W]);
stl('Workshop/Desk organizer.stl', 'organizer', 40);
color('Tabletop/Big die.3mf', 'die', 40, [R, W]);
color('Workshop/Gear set.3mf', 'gears', 14, [Y, B, R]);
stl('Tabletop/Chess pawn.stl', 'pawn', 50);
color('Workshop/M12 bolt and nut.3mf', 'bolt', 60, [O, O, B]);
stl('Workshop/Wall hook.stl', 'hook', 50);
stl('Characters/Whale.stl', 'whale', 80);

module.exports = { LIBRARY, write3mf, writeStl };

if (require.main === module) {
  const thumbs = process.argv[3];
  // Newest first in the app: write in reverse so the list order above is the wall order.
  [...LIBRARY].reverse().forEach((m, i) => {
    if (m.items) write3mf(m.file, m.items, { ...m.opts, thumb: thumbs && path.join(thumbs, m.slug + '.png') });
    else writeStl(m.file, m.shape, m.mm);
    const t = new Date(Date.now() - (LIBRARY.length - i) * 3600e3); fs.utimesSync(path.join(out, m.file), t, t);
  });
}
