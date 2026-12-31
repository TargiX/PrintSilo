'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { serialize, deserialize } = require('node:v8');
const { crc32 } = require('node:zlib');

// Local, disposable cache only. A change to the codec or header must change the magic.
const MAGIC = 'P3M1';
const HEADER_BYTES = 8;

function geometryBytes(json) {
  let size = 0;
  for (const { data } of json.geometries) {
    for (const field of Object.values(data.attributes)) size += field.array.byteLength;
    size += data.index?.array.byteLength || 0;
  }
  return size;
}

async function writePreview(file, json, maxBytes) {
  if (geometryBytes(json) > maxBytes) return false;
  const body = serialize(json);
  if (body.length + HEADER_BYTES > maxBytes) return false;
  const header = Buffer.alloc(HEADER_BYTES);
  header.write(MAGIC);
  header.writeUInt32LE(crc32(body), 4);

  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = file + '.' + randomUUID() + '.tmp';
  const handle = await fs.open(tmp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(header);
      await handle.writeFile(body);
    } finally {
      await handle.close();
    }
    await fs.rename(tmp, file);
    return HEADER_BYTES + body.length;
  } catch (error) {
    await fs.unlink(tmp).catch(() => {});
    throw error;
  }
}

// Only manage hash-named binary previews in our own versioned directory.
// Index once on the first successful write. Cache hits update recency in RAM.
function diskBudget(limit) {
  const files = new Map();
  let total = 0;
  let directory = null;
  const isEntry = name => /^[0-9a-f]{64}\.bin$/.test(name);

  function touch(file, size = files.get(file)) {
    if (size == null) return;
    total += size - (files.get(file) || 0);
    files.delete(file);
    files.set(file, size);
  }

  async function record(file, size) {
    if (!isEntry(path.basename(file))) return;
    const dir = path.dirname(file);
    if (dir !== directory) {
      const entries = (await fs.readdir(dir, { withFileTypes: true }))
        .filter(entry => entry.isFile() && isEntry(entry.name));
      const existing = [];
      for (let i = 0; i < entries.length; i += 16) {
        await Promise.all(entries.slice(i, i + 16).map(async entry => {
          const name = path.join(dir, entry.name);
          const stat = await fs.stat(name).catch(() => null);
          if (stat) existing.push({ name, bytes: stat.size, time: stat.mtimeMs });
        }));
      }
      files.clear();
      total = 0;
      for (const item of existing.sort((a, b) => a.time - b.time)) touch(item.name, item.bytes);
      directory = dir;
    }
    touch(file, size);
    for (const [name, bytes] of files) {
      if (total <= limit && files.size <= 512) break;
      if (name === file) break;
      try {
        await fs.unlink(name);
      } catch (error) {
        if (error.code !== 'ENOENT') continue;
      }
      total -= bytes;
      files.delete(name);
    }
  }
  return { touch, record };
}

function createPreviewCache(maxBytes, totalBytes = Math.max(maxBytes, 1024 ** 3)) {
  let active = null;
  let pending = null;
  const budget = diskBudget(totalBytes);

  async function read(file) {
    // Switching A → B → A can outrun an atomic rename on slow disks.
    if (pending?.file === file) return pending.json;
    if (active?.file === file) return active.json;
    try {
      const handle = await fs.open(file, 'r');
      let bytes;
      try {
        const { size } = await handle.stat();
        if (size <= HEADER_BYTES || size > maxBytes) return null;
        bytes = await handle.readFile();
      } finally {
        await handle.close();
      }
      if (bytes.toString('latin1', 0, 4) !== MAGIC) return null;
      const body = bytes.subarray(HEADER_BYTES);
      if (crc32(body) !== bytes.readUInt32LE(4)) return null;
      const json = deserialize(body);
      if (!json?.object || !json.geometries?.length || !Number.isFinite(geometryBytes(json))) return null;
      // V8 can return aligned views into the entire cache file. The Electron
      // bridge may copy that file for each view in a multi-part model.
      for (const { data } of json.geometries) {
        for (const field of [...Object.values(data.attributes), data.index]) {
          const array = field?.array;
          if (array && array.byteLength !== array.buffer.byteLength) field.array = array.slice();
        }
      }
      budget.touch(file);
      return json;
    } catch {
      // Missing, corrupt or incompatible with this V8. Rebuild from the original.
      return null;
    }
  }

  // Yield to IPC first and retain at most one waiting model while the disk is busy.
  async function drain() {
    active = pending;
    pending = null;
    const { file, json, resolve } = active;
    try {
      const bytes = await writePreview(file, json, maxBytes);
      if (bytes) await budget.record(file, bytes);
      resolve(!!bytes);
    } catch (error) {
      console.warn('Error writing 3MF preview cache:', error.message);
      resolve(false);
    }
    active = null;
    if (pending) setImmediate(drain);
  }

  function schedule(file, json) {
    return new Promise(resolve => {
      const idle = !pending && !active;
      pending?.resolve(false);
      pending = { file, json, resolve };
      if (idle) setImmediate(drain);
    });
  }

  return { read, schedule };
}

// Desktop IPC carries typed arrays. Only the WebSocket transport needs plain
// arrays. Copy the changed branches so the deferred cache writer retains the views.
function forTransport(json, server) {
  if (!server || !Array.isArray(json?.geometries)) return json;
  function plain(field) {
    if (!field?.array || Array.isArray(field.array)) return field;
    const array = ArrayBuffer.isView(field.array) ? Array.from(field.array) : Object.values(field.array);
    return { ...field, array };
  }
  const geometries = json.geometries.map(geometry => {
    if (!geometry.data) return geometry;
    const data = { ...geometry.data };
    if (data.attributes) {
      data.attributes = { ...data.attributes };
      for (const name of Object.keys(data.attributes)) data.attributes[name] = plain(data.attributes[name]);
    }
    if (data.index) data.index = plain(data.index);
    return { ...geometry, data };
  });
  return { ...json, geometries };
}

module.exports = { createPreviewCache, forTransport };
