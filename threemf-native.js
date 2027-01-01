'use strict';

const path = require('node:path');
const fs = require('node:fs');

const mode = process.env.PRINTVENTORY_3MF_ENGINE;
const packaged = path.basename(__dirname) === 'app.asar';
const file = packaged
  ? path.join(path.dirname(__dirname), 'printsilo_3mf.node')
  : path.join(__dirname, 'native', 'mesh3mf', 'dist', 'printsilo_3mf.node');
let binding;
const counts = { xml: 0, faces: 0, clusters: 0, normals: 0 };

function disable(error) {
  if (mode === 'rust') throw error;
  binding = null;
  console.warn('[3MF] Native module unavailable, using JavaScript:', error.message);
  return null;
}

// Resolve once per worker, on the first actual mesh. Windows, Linux and
// checkouts without a compiled module continue to use the JS implementation.
function load() {
  if (binding !== undefined) return binding;
  binding = null;
  if (mode === 'js') return null;
  if (mode !== 'rust' && (!packaged || process.platform !== 'darwin') && !fs.existsSync(file)) return null;
  try {
    const candidate = require(file);
    for (const name of ['xml', 'cluster', 'reduce', 'faces', 'normals', 'compact', 'sparse', 'groups']) {
      if (typeof candidate[name] !== 'function') throw new Error('Missing 3MF operation ' + name);
    }
    binding = candidate;
    return binding;
  } catch (err) {
    return disable(err);
  }
}

function valid(p, t) {
  return p instanceof Float32Array && t instanceof Uint32Array &&
    p.buffer instanceof ArrayBuffer && t.buffer instanceof ArrayBuffer &&
    p.length > 0 && t.length > 0 && p.length % 3 === 0 && t.length % 3 === 0 &&
    p.length <= 12000000 && t.length <= 30000000;
}

function xml(body, positions, indices, paints, sizes, powers) {
  const api = load();
  if (!api) return null;
  try {
    const code = api.xml(Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8'), positions, indices, paints, sizes, powers);
    if (code === 1) {
      counts.xml++;
      counts.faces += sizes[1] / 3;
    }
    return code;
  } catch (err) {
    // Scratch buffers may have been written. Restart with the original parser.
    disable(err);
    return -1;
  }
}

function cluster(p, t, grid, cells, sparse = false) {
  const api = load();
  if (!api || !valid(p, t)) return null;
  const cap = 2 ** Math.ceil(Math.log2(Math.max(2, t.length / 3 * 1.75)));
  if (cap > 16777216) return null;
  try {
    const n = p.length / 3;
    const sums = new Float64Array(Math.min(cells + 1, n) * 4);
    const remap = new Uint32Array(n);
    let count;
    if (sparse) {
      // At most one occupied cell per vertex, plus space for probing.
      const slots = 2 ** Math.ceil(Math.log2(n * 1.8 + 1));
      count = api.sparse(p, grid, new Uint32Array(3 * slots), sums, remap);
      if (count > 0) counts.sparse = (counts.sparse || 0) + 1;
    } else {
      count = api.cluster(p, grid, new Uint32Array(cells), sums, remap);
    }
    if (count <= 0 || count > n) return null;
    const positions = new Float32Array(count * 3);
    if (api.reduce(sums, positions) !== 1) return null;
    const indices = new Uint32Array(t.length);
    const size = api.faces(t, remap, new Uint32Array(cap), indices);
    if (size < 0 || size > t.length || size % 3) return null;
    counts.clusters++;
    return { positions, indices: indices.subarray(0, size) };
  } catch (err) {
    return disable(err);
  }
}

function normals(p, t) {
  const api = load();
  if (!api || !valid(p, t)) return null;
  try {
    const out = new Float32Array(p.length);
    if (api.normals(p, t, out) !== 1) return null;
    counts.normals++;
    return out;
  } catch (err) {
    return disable(err);
  }
}

function diagnostics() {
  return { engine: binding ? 'rust' : 'js', ...counts };
}

function compact(p, t, used, positions, indices) {
  const api = load();
  if (!api || !valid(p, t)) return null;
  try { return api.compact(p, t, used, positions, indices); }
  catch (error) { return disable(error); }
}

function groups(indices, filaments, counts, sorted) {
  const api = load();
  if (!api || !indices.length || !filaments.length) return null;
  try { return api.groups(indices, filaments, counts, sorted); }
  catch (error) { return disable(error); }
}

module.exports = { load, xml, cluster, normals, compact, groups, diagnostics, available: () => Boolean(load()) };
