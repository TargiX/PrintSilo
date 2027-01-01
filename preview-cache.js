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

async function writePreview(file, json, maxBytes, reserve) {
  if (geometryBytes(json) > maxBytes) return false;
  const body = serialize(json);
  if (body.length + HEADER_BYTES > maxBytes) return false;
  if (!await reserve(body.length + HEADER_BYTES)) return false;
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

// One serialized budget across both formats, including legacy hash-named files.
// Reserve space before opening the temporary file, not after the rename.
function createPreviewCache(maxBytes, totalBytes = 1024 ** 3) {
  let active = null, pending = null, directory, total = 0, generation = 0;
  const files = new Map();
  let tail = Promise.resolve();
  function serial(fn) {
    const next = tail.then(fn);
    tail = next.catch(() => {});
    return next;
  }
  function touch(file, bytes = files.get(file)) {
    if (bytes === undefined) return;
    total += bytes - (files.get(file) || 0);
    files.delete(file);
    files.set(file, bytes);
  }
  async function index(dir) {
    if (directory === dir) return;
    const entries = [];
    async function scan(folder, legacy) {
      const list = await fs.readdir(folder, { withFileTypes: true }).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return [];
      });
      const stats = [];
      for (const entry of list) {
        if (legacy && entry.isDirectory() && /^v\d+$/.test(entry.name) && path.join(folder, entry.name) !== dir) {
          await scan(path.join(folder, entry.name), false);
        }
        if (!entry.isFile() || !/^[a-f0-9]{64}\.(?:json|(?:thumb|bin|grid)(?:\.[a-f0-9-]{36}\.tmp)?)$/.test(entry.name)) continue;
        const name = path.join(folder, entry.name);
        stats.push(name);
      }
      for (let i=0; i<stats.length; i+=24) {
        await Promise.all(stats.slice(i,i+24).map(async name => {
          const stat = await fs.stat(name);
          entries.push({ name, bytes: stat.size, time: name.endsWith('.tmp') ? 0 : stat.mtimeMs });
        }));
      }
    }
    await scan(dir, false);
    if (/^v\d+$/.test(path.basename(dir)) && path.basename(path.dirname(dir)) === '3mf-preview-cache')
      await scan(path.dirname(dir), true);
    files.clear();
    total = 0;
    for (const item of entries.sort((a,b) => a.time - b.time)) touch(item.name, item.bytes);
    directory = dir;
  }
  async function trim(limit) {
    for (const [name, bytes] of files) {
      if (total <= limit && !name.endsWith('.tmp') && limit !== 0) break;
      try { await fs.unlink(name); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      total -= bytes;
      files.delete(name);
    }
  }
  function configure(dir, bytes = totalBytes, clear = false) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('Invalid cache limit');
    if (clear || bytes !== totalBytes) generation++;
    totalBytes = bytes;
    return serial(async () => {
      await index(dir);
      await trim(clear ? 0 : bytes);
      return { used: total, limit: bytes, entries: files.size };
    });
  }

  async function read(file) {
    if (!totalBytes) return null;
    // Switching A → B → A can outrun an atomic rename on slow disks.
    if (pending?.file === file && pending.generation === generation) return pending.json;
    if (active?.file === file && active.generation === generation) return active.json;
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
      touch(file);
      const now = new Date();
      fs.utimes(file, now, now).catch(() => {});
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
      const bytes = await serial(async () => {
        if (active.generation !== generation || !totalBytes) return false;
        await index(path.dirname(file));
        const written = await writePreview(file, json, Math.min(maxBytes, totalBytes), async size => {
          await trim(totalBytes - size);
          return active.generation === generation;
        });
        if (written) touch(file, written);
        return written;
      });
      resolve(!!bytes);
    } catch (error) {
      console.warn('Error writing 3MF preview cache:', error.message);
      resolve(false);
    }
    active = null;
    if (pending) setImmediate(drain);
  }

  function schedule(file, json, epoch = generation) {
    if (!totalBytes || epoch !== generation) return Promise.resolve(false);
    return new Promise(resolve => {
      const idle = !pending && !active;
      pending?.resolve(false);
      pending = { file, json, resolve, generation };
      if (idle) setImmediate(drain);
    });
  }

  function hasFile(file) {
    if (!totalBytes || !files.has(file)) return false;
    touch(file);
    return true;
  }

  // Small disposable grid images share the same serialized quota and eviction
  // order as mesh previews. Never accept a file name from the renderer.
  async function card(name) {
    if (!directory) await tail;
    if (!hasFile(name)) return null;
    try {
      const data = await fs.readFile(name);
      if (data.length < 5 || data.length > (name.endsWith(".grid") ? 6144 : 256) * 1024 ||
          data.readUInt32LE(0) !== crc32(data.subarray(4))) return null;
      return data.subarray(4).toString('utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn('Card cache read:', err.message);
      return null;
    }
  }
  function storeCard(name, text, epoch = generation) {
    const size = typeof text === 'string' ? Buffer.byteLength(text) : 0;
    const limit = name.endsWith('.grid') ? 6144 : name.endsWith('.thumb') ? 256 : 0;
    if (!size || size + 4 > limit * 1024 || !totalBytes) return Promise.resolve(false);
    return serial(async () => {
      if (epoch !== generation || size + 4 > totalBytes) return false;
      await index(path.dirname(name));
      const bytes = Buffer.alloc(size + 4);
      bytes.write(text,4,'utf8');
      bytes.writeUInt32LE(crc32(bytes.subarray(4)),0);
      await trim(totalBytes - bytes.length);
      await fs.mkdir(path.dirname(name), {recursive:true});
      const tmp = name + '.' + randomUUID() + '.tmp';
      try {
        await fs.writeFile(tmp,bytes,{flag:'wx',mode:0o600});
        if (epoch !== generation) return false;
        await fs.rename(tmp,name);
        touch(name,bytes.length);
        return true;
      } finally { await fs.unlink(tmp).catch(() => {}); }
    });
  }
  return { read, schedule, configure, hasFile, card, storeCard, epoch: () => generation };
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
