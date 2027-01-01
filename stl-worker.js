'use strict';

const { parentPort } = require('node:worker_threads');
const fs = require('node:fs/promises');

function unpack(bytes) {
  const api = require('./threemf-native').load();
  if (!api?.stl || bytes.length < 84 || bytes.subarray(0, 80).includes('COLOR=')) return null;
  const count = bytes.readUInt32LE(80);
  if (!count || count > 10000000 || 84 + 50 * count !== bytes.length) return null;
  const position = new Float32Array(count * 9);
  const normal = new Float32Array(count * 9);
  const bounds = new Float64Array(10);
  if (api.stl(bytes, position, normal, bounds) !== 0) return null;
  const field = array => ({ array, itemSize: 3, normalized: false });
  return {
    attributes: { position: field(position), normal: field(normal) }, groups: [],
    min: Array.from(bounds.subarray(0, 3)), max: Array.from(bounds.subarray(3, 6)),
    center: Array.from(bounds.subarray(6, 9)), radius: bounds[9]
  };
}
if (parentPort) parentPort.on('message', async file => {
  try {
    const data = unpack(await fs.readFile(file));
    parentPort.postMessage({ data }, data ? Object.values(data.attributes).map(a => a.array.buffer) : []);
  } catch (error) {
    parentPort.postMessage({ error: error.message });
  }
});
module.exports = { unpack };
