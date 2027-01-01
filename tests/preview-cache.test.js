'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { test } = require('node:test');
const { createPreviewCache, forTransport } = require('../preview-cache');

function model() {
  return {
    object: { type: 'Mesh', geometry: 'g1' },
    geometries: [{
      uuid: 'g1',
      data: {
        attributes: {
          position: { type: 'Float32Array', array: new Float32Array([1 / 3, 0, 1, 2, 3, 4, 5, 6, 7]) },
          normal: { type: 'Float32Array', array: new Float32Array(9) }
        },
        index: { type: 'Uint32Array', array: new Uint32Array([2, 0, 1, 42]).subarray(0, 3) }
      }
    }]
  };
}

async function target(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'preview-cache-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return path.join(root, 'cache', 'model.bin');
}

test('disk cache stores exact typed views, independent of server conversion', async t => {
  const file = await target(t);
  const cache = createPreviewCache(4096);
  const json = model();
  assert.equal(await cache.read(file), null);
  const saved = cache.schedule(file, json);
  assert.equal(await cache.read(file), json, 'read while queued');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await cache.read(file), json, 'read while writing');
  assert.equal(forTransport(json, false), json);
  const server = forTransport(json, true);
  assert.deepEqual(server.geometries[0].data.index.array, [2, 0, 1]);
  assert.ok(Array.isArray(server.geometries[0].data.attributes.normal.array));
  assert.deepEqual(json, model());
  assert.equal(await saved, true);
  assert.deepEqual(await cache.read(file), model());
  assert.deepEqual(await fs.readdir(path.dirname(file)), ['model.bin']);
});

test('IPC receives only the bytes of each array when reopening a multi-part preview from disk', async t => {
  const file = await target(t);
  const cache = createPreviewCache(128 * 1024);
  const json = model();
  json.geometries = Array.from({ length: 45 }, (_, i) => ({ ...model().geometries[0], uuid: 'part-' + i }));
  assert.equal(await cache.schedule(file, json), true);
  const restored = await cache.read(file);
  assert.deepEqual(restored, json);
  for (const { data } of restored.geometries) {
    for (const { array } of [...Object.values(data.attributes), data.index]) {
      assert.equal(array.buffer.byteLength, array.byteLength);
      assert.equal(array.byteOffset, 0);
    }
  }
});

test('cache misses for oversized, truncated, corrupt, and obsolete entries and can rebuild', async t => {
  const file = await target(t);
  const cache = createPreviewCache(4096);
  const small = createPreviewCache(32);
  assert.equal(await cache.schedule(file, model()), true);
  assert.equal(await small.read(file), null);
  assert.equal(await small.schedule(file, model()), false);
  const valid = await fs.readFile(file);
  const corrupt = Buffer.from(valid);
  corrupt[corrupt.length - 1] ^= 1;
  for (const bad of [valid.subarray(0, 4), valid.subarray(0, 50), corrupt, '{"type":"old-json"}']) {
    await fs.writeFile(file, bad);
    assert.equal(await cache.read(file), null);
  }
  assert.equal(await cache.schedule(file, model()), true);
  assert.deepEqual(await cache.read(file), model());
});

test('writes coalesce to the latest pending preview without partial output', async t => {
  const file = await target(t);
  const cache = createPreviewCache(4096);
  const jobs = Array.from({ length: 10 }, (_, i) => cache.schedule(file, { ...model(), revision: i }));
  const saved = await Promise.all(jobs);
  assert.equal(saved.filter(Boolean).length, 1);
  assert.equal((await cache.read(file)).revision, 9);
  assert.deepEqual(await fs.readdir(path.dirname(file)), ['model.bin']);
});

test('disk budget includes earlier sessions, prefers recently used parts and leaves other files alone', async t => {
  const dir = path.dirname(await target(t));
  const file = i => path.join(dir, String(i).padStart(64, '0') + '.bin');
  const first = createPreviewCache(4096);
  assert(await first.schedule(file(1), model()));
  const bytes = (await fs.stat(file(1))).size;
  await fs.writeFile(path.join(dir, 'notes.bin'), 'keep');
  await fs.writeFile(path.join(dir, 'old.json'), '{}');
  const next = createPreviewCache(4096, 2 * bytes);
  assert(await next.schedule(file(2), model()));
  assert.deepEqual(await next.read(file(1)), model());
  assert(await next.schedule(file(3), model()));
  assert.deepEqual(await next.read(file(1)), model());
  assert.equal(await next.read(file(2)), null);
  assert.deepEqual(await next.read(file(3)), model());
  assert.equal(await fs.readFile(path.join(dir, 'notes.bin'), 'utf8'), 'keep');
  assert.equal(await fs.readFile(path.join(dir, 'old.json'), 'utf8'), '{}');
});

test('disable, eviction, clear during a pending write and legacy disk usage', async t => {
  const dir = path.join(path.dirname(await target(t)), '3mf-preview-cache');
  await fs.mkdir(dir, { recursive: true });
  const legacy = path.join(dir, 'a'.repeat(64) + '.json');
  await fs.writeFile(legacy, 'test');
  const version = path.join(dir, 'v11');
  const file = path.join(version, 'b'.repeat(64) + '.bin');
  const cache = createPreviewCache(4096, 8192);
  assert.equal((await cache.configure(version)).used, 4);
  const epoch = cache.epoch();
  const write = cache.schedule(file, model());
  await cache.configure(version, 8192, true);
  assert.equal(await write, false);
  assert.equal(await cache.schedule(file, model(), epoch), false);
  assert.equal(await cache.schedule(file, model()), true);
  const { used } = await cache.configure(version);
  assert(used > 4);
  assert.equal((await cache.configure(version, used - 1)).used, 0);
  await cache.configure(version, 0);
  assert.equal(await cache.schedule(file, model()), false);
  assert.equal(await cache.read(file), null);
  await assert.rejects(fs.stat(legacy), { code: 'ENOENT' });
});

test('grid covers share the disk budget, survive restart and reject corrupt data', async t => {
  const dir = path.dirname(await target(t));
  const a = path.join(dir,'a'.repeat(64)+'.thumb');
  const b = path.join(dir,'b'.repeat(64)+'.thumb');
  const cache = createPreviewCache(1000, 100);
  assert(await cache.storeCard(a,'a'.repeat(60)));
  assert(await cache.storeCard(b,'b'.repeat(60)));
  assert.equal(await cache.card(a), null);
  const next = createPreviewCache(1000,100);
  assert.equal((await next.configure(dir)).used,64);
  assert.equal(await next.card(b),'b'.repeat(60));
  await fs.writeFile(b,'corrupted');
  assert.equal(await next.card(b),null);
  const epoch = next.epoch();
  await next.configure(dir,100,true);
  assert.equal(await next.storeCard(b,'late',epoch),false);
  await next.configure(dir,0);
  assert.equal(await next.storeCard(a,'disabled'),false);
  assert.deepEqual(await fs.readdir(dir),[]);
});
