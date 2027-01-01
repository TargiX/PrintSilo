'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Worker } = require('node:worker_threads');
const { zipSync, strToU8 } = require('fflate');
const { read3mfParts } = require('../threemf-archive');
const { scanBody, native } = require('../threemf-fast');
const { extractMeshFromXml, simplifyForPreview } = require('../threemf-mesh-extract');

const enc = strToU8;
const xml = '<vertices>\n<vertex x="-0" y="1e-8" z="1.123e-30"/>\n' +
  '<vertex x="1" y="0" z="0" />\n<vertex x="0" y="1" z="0"/></vertices>' +
  '<triangles><triangle v1="0" v2="1" v3="2" paint_color="8"/></triangles>';
function archive(level = 6) {
  return Buffer.from(zipSync({
    '3D/part.model': enc(xml),
    '_rels/.rels': enc('relationships'),
    'Metadata/foo.CONFIG': enc('colors'),
    'Metadata/preview.png': enc('ignored'),
    '3D/large.gcode': enc('ignored'.repeat(4096))
  }, { level }));
}

function offsets(b) {
  const end = b.length - 22;
  return { end, central: b.readUInt32LE(end + 16) };
}

test('reads compressed and stored 3MF parts with a view offset, skipping unrelated payloads', () => {
  for (const level of [0, 1, 6, 9]) {
    const b = archive(level);
    const view = Buffer.concat([Buffer.alloc(29), b]).subarray(29);
    const parts = read3mfParts(view);
    assert.deepEqual(Object.keys(parts), ['3D/part.model', '_rels/.rels', 'Metadata/foo.CONFIG']);
    assert.equal(parts['3D/part.model'].toString(), xml);
    assert.deepEqual(Object.keys(read3mfParts(view, true)), ['3D/part.model']);
  }
});

test('uses central sizes for data descriptors, supports ZIP comments', () => {
  const b = Buffer.from(zipSync({ '3D/part.model': enc(xml) }));
  const { end, central } = offsets(b);
  const desc = Buffer.alloc(16);
  desc.writeUInt32LE(0x08074b50);
  b.copy(desc, 4, 14, 26);
  b.fill(0, 14, 26);
  b[6] |= 8;
  b[central + 8] |= 8;
  b.writeUInt32LE(central + 16, end + 16);
  b.writeUInt16LE(4, end + 20);
  const bytes = Buffer.concat([b.subarray(0, central), desc, b.subarray(central), Buffer.from('test')]);
  assert.equal(read3mfParts(bytes)['3D/part.model'].toString(), xml);
});

test('handles ZIP64 size/offset fields and end records', () => {
  const b = Buffer.from(zipSync({ '3D/a.model': enc(xml) }));
  const { central, end } = offsets(b);
  const extra = Buffer.alloc(28);
  extra.writeUInt16LE(1, 0);
  extra.writeUInt16LE(24, 2);
  for (const [i, field] of [24, 20, 42].entries()) {
    extra.writeBigUInt64LE(BigInt(b.readUInt32LE(central + field)), 4 + i * 8);
    b.writeUInt32LE(0xffffffff, central + field);
  }
  b.writeUInt16LE(extra.length, central + 30);
  const z64 = Buffer.alloc(76);
  z64.writeUInt32LE(0x06064b50);
  z64.writeBigUInt64LE(44n, 4);
  z64.writeBigUInt64LE(1n, 24);
  z64.writeBigUInt64LE(1n, 32);
  z64.writeBigUInt64LE(BigInt(end + extra.length - central), 40);
  z64.writeBigUInt64LE(BigInt(central), 48);
  z64.writeUInt32LE(0x07064b50, 56);
  z64.writeBigUInt64LE(BigInt(end + extra.length), 64);
  z64.writeUInt32LE(1, 72);
  b.fill(255, end + 8, end + 20);
  const bytes = Buffer.concat([b.subarray(0, end), extra, z64, b.subarray(end)]);
  assert.equal(read3mfParts(bytes)['3D/a.model'].toString(), xml);

  // Some exporters fill both legacy disk numbers with ZIP64 sentinels too.
  const footer = bytes.length - 22;
  bytes.fill(255, footer + 4, footer + 8);
  assert.equal(read3mfParts(bytes)['3D/a.model'].toString(), xml);
  const record = footer - z64.length;
  for (const [at, value] of [[footer + 4, 1], [footer - 16, 1], [footer - 4, 2],
    [record + 16, 1], [record + 20, 1], [record + 24, 0]]) {
    const split = Buffer.from(bytes);
    split.writeUInt32LE(value, at);
    assert.throws(() => read3mfParts(split), /multi-volume/);
  }
  const legacy = archive();
  legacy.writeUInt32LE(0xffffffff, offsets(legacy).end + 4);
  assert.throws(() => read3mfParts(legacy), /multi-volume/);
});

test('rejects bad CRCs, oversized entries, invalid compression, corrupt headers and truncated inputs', () => {
  const b = archive();
  const { central } = offsets(b);
  for (const [offset, value] of [[0,0], [central,0], [central + 16,0], [central + 20,0xfffffffe],
    [central + 24,0x60000000], [central + 24,0], [central + 42,0x7fffffff]]) {
    const bad = Buffer.from(b);
    bad.writeUInt32LE(value, offset);
    assert.throws(() => read3mfParts(bad));
  }
  for (const offset of [6, 8, central + 8, central + 10]) {
    const bad = Buffer.from(b);
    bad.writeUInt16LE(1, offset);
    assert.throws(() => read3mfParts(bad));
  }
  for (const size of [0, 3, 21, 50, b.length - 1]) assert.throws(() => read3mfParts(b.subarray(0, size)));
});

function mesh(body) {
  return extractMeshFromXml('<mesh>' + body + '</mesh>');
}

// A comment intentionally selects the general JS path with identical mesh data.
function reference(body) { return mesh('<!-- use general parser -->' + body); }

test('ordered mesh fast path preserves signed zero, exponents, paint and views', () => {
  const fast = scanBody(xml);
  assert.ok(fast);
  assert.ok(Object.is(fast.positions[0], -0));
  assert.equal(fast.paints[0], 2);
  assert.deepEqual(mesh(xml), reference(xml));
  const both = extractMeshFromXml('<mesh>' + xml + '</mesh><mesh>' + xml + '</mesh>');
  assert.deepEqual(both.indices, Uint32Array.of(0, 1, 2, 3, 4, 5));
  assert.deepEqual(both.paints, Uint8Array.of(2, 2));
  for (const value of ['.4', '6.', '1.2E-12', '1.23E+23', '-0.123456789012345', '0.000000000001']) {
    const body = xml.replace('-0"', value + '"');
    assert.ok(scanBody(body));
    assert.deepEqual(mesh(body), reference(body));
  }
});

test('nonstandard spacing, namespaces, outlying numbers and invalid indices use general XML handling', () => {
  for (const body of [
    xml.replace(' y=', '  y='), xml.replaceAll('vertex ', 'm:vertex '),
    xml.replace('-0"', '9007199254740993"'), xml.replace('v2="1"', 'v2="3"'),
    xml.replace('v2="1" v3="2"', 'v3="2" v2="1"'), xml.replace('paint_color', 'custom_seam'),
    xml.replace('paint_color="8"', 'paint_color="' + '3'.repeat(500) + '"')
  ]) {
    assert.equal(scanBody(body), null);
    assert.deepEqual(mesh(body), reference(body));
  }
});

test('both paint dialects preserve nested regions and first-state tie breaks', () => {
  let seed = 35;
  const random = n => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) % n;
  for (const attr of ['paint_color', 'slic3rpe:mmu_segmentation']) {
    const faces = Array.from({ length: 512 }, () => {
      const state = Array.from({ length: random(50) }, () => '0123456789abcdef'[random(16)]).join('');
      return '<triangle v1="0" v2="1" v3="2" ' + attr + '="' + state + '"/>';
    });
    const body = xml.replace(/<triangle [^>]*>/, faces.join('\n'));
    assert.ok(scanBody(body));
    assert.deepEqual(mesh(body), reference(body));
  }
});

test('classic web worker uses the same scanner and requires no Node globals', () => {
  const self = {};
  const ctx = vm.createContext({ self, Float32Array, Uint32Array, Float64Array, Uint8Array });
  for (const name of ['threemf-fast.js', 'threemf-mesh-extract.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', name), 'utf8'), ctx);
  }
  assert.equal(self.ThreeMFFast.native, null);
  const result = self.ThreeMFMeshExtract.extractMeshFromXml('<mesh>' + xml + '</mesh>');
  assert.deepEqual({ ...result }, reference(xml));
});

test('a missing packaged module is reported once and auto mode keeps rendering in JS', () => {
  const filename = path.join(__dirname, '..', 'threemf-native.js');
  const code = fs.readFileSync(filename, 'utf8');
  const warnings = [];
  let attempts = 0;
  function withMode(mode) {
    const ctx = {
      __dirname: path.resolve('Resources', 'app.asar'),
      process: { platform: 'darwin', env: { PRINTVENTORY_3MF_ENGINE: mode } },
      module: { exports: {} },
      require(name) {
        if (name === 'node:path' || name === 'node:fs') return require(name);
        assert.equal(name, path.resolve('Resources', 'printsilo_3mf.node'));
        attempts++;
        throw new Error('Test module unavailable');
      },
      console: { warn: (...args) => warnings.push(args) }
    };
    vm.runInNewContext(code, ctx, { filename });
    const loader = ctx.module.exports;
    const scanner = { module: { exports: {} }, require: () => loader, Buffer };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'threemf-fast.js'), 'utf8'), scanner);
    return scanner.module.exports;
  }
  const auto = withMode(undefined);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(Array.from(auto.scanBody(xml).indices), [0, 1, 2]);
    assert.equal(auto.native.diagnostics().engine, 'js');
  }
  assert.equal(attempts, 1);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].join(' '), /using JavaScript.*Test module unavailable/);
  assert.throws(() => withMode('rust').scanBody(xml), /Test module unavailable/);
  assert.equal(attempts, 2);
});

test('decimal conversion matches the general parser across the fast exponent range', () => {
  const values = ['0', '-0.1', '9007199254740991', '123.456', '-832437.9876'];
  for (const value of values) {
    for (let exponent = -24; exponent <= 24; exponent++) {
      const body = xml.replace('-0"', value + 'e' + exponent + '"');
      const fast = scanBody(body);
      assert.ok(fast);
      assert.deepEqual(fast.positions, reference(body).positions);
    }
  }
});

test('invalid geometry indices cannot cross the FFI bounds', () => {
  assert.equal(native.normals(Float32Array.of(0, 0, 0), Uint32Array.of(0, 0, 0xffffffff)), null);
  const faces = Uint32Array.of(0, 1, 2, 1, 0, 2, 2, 2, 0);
  const positions = Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0);
  const out = simplifyForPreview(positions, faces, 2);
  assert.deepEqual(out.indices, Uint32Array.of(0, 1, 2));
  if (process.env.PRINTVENTORY_3MF_ENGINE === 'rust') {
    assert.equal(native.diagnostics().engine, 'rust');
    assert.ok(native.diagnostics().xml > 0);
    const binding = require('../native/mesh3mf/dist/printsilo_3mf.node');
    assert.throws(() => binding.normals(positions, faces, positions), /Overlapping/);
    assert.throws(() => binding.normals(positions, new Int32Array(faces), positions.slice()), /typed array/);
    assert.throws(() => binding.normals(new Float32Array(new SharedArrayBuffer(36)), faces, positions), /unshared/);
  }
});

test('preview worker accepts transferred archives, sends geometry and can be restarted', async () => {
  const model = '<model><resources><object id="1" type="model"><mesh>' + xml +
    '</mesh></object></resources><build><item objectid="1"/></build></model>';
  for (let i = 0; i < 3; i++) {
    const worker = new Worker(path.join(__dirname, '..', 'preview-3mf-worker-node.js'));
    try {
      const data = zipSync({ '3D/part.model': enc(model) });
      const json = await new Promise((resolve, reject) => {
        worker.on('message', msg => {
          if (!msg.ok) reject(Error(msg.error));
          if (msg.json) resolve(msg.json);
        });
        worker.once('error', reject);
        worker.once('exit', () => reject(Error('worker exited before returning geometry')));
        worker.postMessage({ buffer: data.buffer }, [data.buffer]);
      });
      assert.equal(data.byteLength, 0);
      const geom = json.geometries[0].data;
      assert.deepEqual(geom.index.array, Uint32Array.of(0, 1, 2));
      assert.ok(geom.attributes.normal.array instanceof Float32Array);
      assert.equal(geom.attributes.normal.array.length, 9);
    } finally {
      await worker.terminate();
    }
  }
});

const { Simple3MFLoader } = require('../threemf-loader-simple');
const { indexModelXml } = require('../threemf-mesh-extract');

test('known slicer face hints do not change paint or trigger full XML parsing in Rust', () => {
  for (const hint of ['face_property="3"', 'paint_seam="0A213"', 'face_property="3" paint_seam="0A213"']) {
    for (const paint of ['paint_color="8" ', '']) {
      const body = xml.replace('paint_color="8"', paint + hint);
      const quick = scanBody(Buffer.from(body));
      if (process.env.PRINTVENTORY_3MF_ENGINE === 'rust') {
        assert.ok(quick, 'Unexpected fallback for ' + hint);
        assert.deepEqual(quick.paints, reference(body).paints);
      }
      assert.deepEqual(mesh(body), reference(body));
    }
  }
  for (const attr of ['paint_seam="Z"', 'face_property=""', 'unknown="3"', 'paint_seam="A" paint_seam="5"']) {
    const body = xml.replace('paint_color="8"', attr);
    assert.equal(scanBody(Buffer.from(body)), null);
    assert.deepEqual(mesh(body), reference(body));
  }
});

test('byte input preserves object placement, Unicode, rare exponents and mixed mesh syntax', () => {
  const model = (a, b) => '<model><resources>' + ' '.repeat(8500) +
    '<object id="1" name="Деталь ①"><mesh>' + a + '</mesh></object>' +
    '<object id="2"><mesh>' + b + '</mesh></object></resources>' +
    '<build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 1 2 3"/></build></model>';
  const samples = [
    model(xml, xml), model(xml, xml.replace(' y=', '   y=')),
    model(xml, xml).replace('Деталь', '#ps-preview-mesh-0'),
    model(xml, xml).replace('<mesh>', '<mesh extra="1">'),
    model(xml, xml).replace('</mesh>', '</mesh><mesh>' + xml + '</mesh>')
  ];
  for (const source of samples) {
    const input = Buffer.concat([Buffer.alloc(9), Buffer.from(source)]).subarray(9);
    assert.deepEqual(indexModelXml(input, 'part.model'), indexModelXml(source, 'part.model'));
  }
});

test('large unpainted models pass a single canonical mesh to Rust without decoding the full XML', () => {
  const padding = ' '.repeat(2 * 1024 * 1024);
  const model = '<model><resources>' + padding + '<object id="1" type="model"><mesh>' + xml +
    '</mesh></object></resources><build><item objectid="1"/></build></model>';
  const archive = zipSync({ '3D/3dmodel.model': enc(model) });
  const wasRaw = [];
  const original = native.xml;
  native.xml = (input, ...args) => {
    wasRaw.push(Buffer.isBuffer(input));
    return original(input, ...args);
  };
  try {
    const result = new Simple3MFLoader().parse(archive);
    assert.equal(result.metadata.sourceTriangles, 1);
    assert.deepEqual(result.geometries[0].data.attributes.position.array, mesh(xml).positions);
    if (process.env.PRINTVENTORY_3MF_ENGINE === 'rust') assert.equal(wasRaw[0], true);
  } finally {
    native.xml = original;
  }
});

test('compaction retains extreme points, normals, remapped triangles and the original edge policy', () => {
  const positions = new Float32Array(80001 * 3);
  positions.set([-1, 0, 0, 0, -2, 0, 0, 0, -3, 1, 0, 0, 0, 2, 0, 0, 0, 3, 1, 2, 3]);
  positions.set([0, 0, 0, 1, 0, 0, 0, 1, 0], 79998 * 3);
  const faces = Uint32Array.of(79998, 79999, 80000);
  const { geometry } = new Simple3MFLoader().makeGeometryJson(positions, faces);
  assert.equal(geometry.userData.previewDenseSource, true);
  const { attributes, index } = geometry.data;
  assert.equal(attributes.position.array.buffer.byteLength, 10 * 12);
  assert.deepEqual(attributes.position.array.subarray(0, 21), positions.subarray(0, 21));
  assert.deepEqual(index.array, Uint32Array.of(7, 8, 9));
  assert.deepEqual(attributes.normal.array.slice(-9), Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1));
  assert.deepEqual(faces, Uint32Array.of(79998, 79999, 80000));
});

test('filament scatter is stable and handles both ends of the byte range', () => {
  const loader = new Simple3MFLoader();
  const positions = new Float32Array(12);
  const faces = Uint32Array.of(0, 1, 2, 0, 1, 3, 3, 1, 0);
  const grouped = loader.groupByFilament(positions, faces, Uint8Array.of(255, 0, 255));
  assert.deepEqual(grouped.indices, Uint32Array.of(0, 1, 3, 0, 1, 2, 3, 1, 0));
  assert.deepEqual(grouped.groups, [
    { start: 0, count: 3, filament: 0 }, { start: 3, count: 6, filament: 255 }
  ]);
  const single = loader.groupByFilament(positions, faces, Uint8Array.of(0, 0, 0));
  assert.deepEqual(single.indices, faces);
});

test('sparse clustering matches dense cells on a small grid with duplicates', () => {
  const positions = Float32Array.of(0, 0, 0, 0.5, 0, 0, 1, 0, 0, 0, 1, 0);
  const indices = Uint32Array.of(0, 2, 3, 1, 2, 3, 0, 1, 3);
  const grid = Float64Array.of(0, 0, 0, 1, 1, 3, 3);
  const result = native.cluster(positions, indices, grid, 27, true);
  if (process.env.PRINTVENTORY_3MF_ENGINE === 'rust') assert.ok(result);
  assert.deepEqual(result, native.cluster(positions, indices, grid, 27, false));
  if (result) {
    assert.deepEqual(result.positions, Float32Array.of(0.25, 0, 0, 1, 0, 0, 0, 1, 0));
    assert.deepEqual(result.indices, Uint32Array.of(0, 1, 2));
  }
});
