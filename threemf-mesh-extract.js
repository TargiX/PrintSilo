/**
 * Fast regex-based 3MF mesh extraction for large models (HueForge, etc.)
 * Avoids building a full DOM for millions of triangle elements.
 *
 * Important: each <mesh> has its own local vertex indices. Vertices and
 * triangles must be extracted per-mesh and indices rebased before merge.
 *
 * Oversized meshes are simplified with spatial vertex clustering (not
 * triangle stride), so previews stay solid instead of shredded.
 *
 * Works in Node (module.exports) and in the parse-worker (self.ThreeMFMeshExtract).
 */

(function (root, factory) {
  const fast = typeof module === 'object' && module.exports && typeof require === 'function'
    ? require('./threemf-fast.js') : root?.ThreeMFFast;
  const exported = factory(fast);
  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.ThreeMFMeshExtract = exported;
  }
})(typeof self !== 'undefined' ? self : this, function (fast) {

function readEnvInt(name, fallback) {
  try {
    if (typeof process !== 'undefined' && process.env && process.env[name] != null && process.env[name] !== '') {
      const n = Number.parseInt(process.env[name], 10);
      if (!Number.isNaN(n)) return n;
    }
  } catch (e) { /* worker / browser have no process */ }
  return fallback;
}

const PREVIEW_3MF_TARGET_TRIANGLES = Math.max(
  100000,
  readEnvInt('PRINTVENTORY_PREVIEW_3MF_TARGET_TRIANGLES', 1000000) || 1000000
);

const FAST_PATH_XML_BYTES = Math.max(
  512 * 1024,
  readEnvInt('PRINTVENTORY_PREVIEW_3MF_FAST_PATH_BYTES', 2 * 1024 * 1024) || 2 * 1024 * 1024
);

const MESH_BLOCK_RE = /<(?:\w+:)?mesh\b[^>]*>([\s\S]*?)<\/(?:\w+:)?mesh>/gi;
const VERTEX_TAG_RE = /<(?:\w+:)?vertex\s[^>]*\/?>/gi;
const TRIANGLE_TAG_RE = /<(?:\w+:)?triangle\s[^>]*\/?>/gi;

const ATTR_RE_CACHE = new Map();

function attrFromTag(tag, name) {
  // Fast path for the usual ` name="value"` (one per vertex and triangle, millions per
  // plate); anything else (tabs, newlines, other case) falls back to a cached regex.
  const key = ` ${name}="`;
  const at = tag.indexOf(key);
  if (at !== -1) {
    const start = at + key.length;
    const end = tag.indexOf('"', start);
    if (end !== -1) return tag.slice(start, end);
  }
  let re = ATTR_RE_CACHE.get(name);
  if (!re) {
    re = new RegExp(`\\b${name}="([^"]*)"`, 'i');
    ATTR_RE_CACHE.set(name, re);
  }
  const m = tag.match(re);
  return m ? m[1] : '0';
}

function countTrianglesInXml(xmlText) {
  if (!xmlText) return 0;
  TRIANGLE_TAG_RE.lastIndex = 0;
  let count = 0;
  while (TRIANGLE_TAG_RE.test(xmlText)) count++;
  return count;
}

function parseVerticesFast(xmlText) {
  let positions = new Float32Array(Math.max(1024, Math.floor(xmlText.length / 80)));
  let count = 0;
  let capacity = positions.length;

  const grow = () => {
    capacity *= 2;
    const next = new Float32Array(capacity);
    next.set(positions.subarray(0, count));
    positions = next;
  };

  let match;
  VERTEX_TAG_RE.lastIndex = 0;
  while ((match = VERTEX_TAG_RE.exec(xmlText)) !== null) {
    const tag = match[0];
    if (count + 3 > capacity) grow();
    positions[count++] = parseFloat(attrFromTag(tag, 'x'));
    positions[count++] = parseFloat(attrFromTag(tag, 'y'));
    positions[count++] = parseFloat(attrFromTag(tag, 'z'));
  }

  return positions.subarray(0, count);
}

// Allocate once for the whole plate, rebasing each mesh's local indices.
function mergeMeshBuffers(chunks) {
  if (chunks.length === 1) return chunks[0];
  const positions = new Float32Array(chunks.reduce((n, mesh) => n + mesh.positions.length, 0));
  const indices = new Uint32Array(chunks.reduce((n, mesh) => n + mesh.indices.length, 0));
  const paints = chunks.some(mesh => mesh.paints) ? new Uint8Array(indices.length / 3) : null;
  let p = 0;
  let t = 0;
  for (const mesh of chunks) {
    positions.set(mesh.positions, p);
    const offset = p / 3;
    if (mesh.paints) paints.set(mesh.paints, t / 3);
    for (let i = 0; i < mesh.indices.length; i++) indices[t++] = mesh.indices[i] + offset;
    p += mesh.positions.length;
  }
  return { positions, indices, paints };
}

const PAINT_ATTR_RE = /\b(?:paint_color|slic3rpe:mmu_segmentation)="([0-9A-Fa-f]*)"/;

/**
 * Bambu/Orca `paint_color` and PrusaSlicer `slic3rpe:mmu_segmentation` store a painted
 * triangle as a subdivision tree (TriangleSelector serialization): hex digits read from
 * the end, one nibble per node; low 2 bits = split sides (0 = leaf), a leaf's high 2 bits
 * are its state (0b11 = extended, next nibble + 3). Returns the state covering most of
 * the triangle: 0 = unpainted, n = extruder/filament n.
 */
const PAINT_WEIGHTS = new Float64Array(20);
const PAINT_STACK = [];

function decodePaintState(hex) {
  if (!hex) return 0;
  const weights = PAINT_WEIGHTS;
  weights.fill(0);
  let pos = hex.length - 1;
  const next = () => (pos >= 0 ? parseInt(hex[pos--], 16) || 0 : 0);
  const stack = PAINT_STACK;
  stack.length = 0;
  stack.push(1);
  while (stack.length && pos >= 0) {
    const weight = stack.pop();
    const code = next();
    const splits = code & 3;
    if (splits) {
      const children = splits + 1;
      for (let i = 0; i < children; i++) stack.push(weight / children);
    } else {
      const state = (code & 12) === 12 ? next() + 3 : code >> 2;
      if (state < weights.length) weights[state] += weight;
    }
  }
  let best = 0;
  for (let i = 1; i < weights.length; i++) if (weights[i] > weights[best]) best = i;
  return best;
}

// Read ordinary decimal indices in place. Keep the general XML path for
// unusual spacing, signed values and anything outside the Uint32 range.
function triangleIndex(tag, key, name) {
  const at = tag.indexOf(key);
  if (at !== -1) {
    const start = at + key.length;
    let n = 0;
    for (let i = start; i < tag.length; i++) {
      const code = tag.charCodeAt(i);
      if (code === 34 && i > start) return n;
      if (code < 48 || code > 57 || n > 0xffffffff) break;
      n = n * 10 + code - 48;
    }
  }
  return parseInt(attrFromTag(tag, name), 10);
}

function extractTrianglesFromMeshBody(meshBody) {
  let indices = new Uint32Array(Math.max(12, Math.floor(meshBody.length / 40)));
  let indexLen = 0;
  let sourceTriangles = 0;
  // Per-triangle paint state, allocated only when the mesh carries painting.
  let paints = null;
  const hasPaint = meshBody.indexOf('paint_color="') !== -1 || meshBody.indexOf('mmu_segmentation="') !== -1;
  if (hasPaint) paints = new Uint8Array(indices.length / 3 + 1);

  const growIndices = () => {
    const next = new Uint32Array(indices.length * 2);
    next.set(indices.subarray(0, indexLen));
    return next;
  };

  let match;
  TRIANGLE_TAG_RE.lastIndex = 0;
  while ((match = TRIANGLE_TAG_RE.exec(meshBody)) !== null) {
    const tag = match[0];
    if (indexLen + 3 > indices.length) {
      indices = growIndices();
    }
    indices[indexLen++] = triangleIndex(tag, ' v1="', 'v1');
    indices[indexLen++] = triangleIndex(tag, ' v2="', 'v2');
    indices[indexLen++] = triangleIndex(tag, ' v3="', 'v3');
    if (paints) {
      if (sourceTriangles >= paints.length) {
        const grown = new Uint8Array(paints.length * 2);
        grown.set(paints);
        paints = grown;
      }
      const paint = PAINT_ATTR_RE.exec(tag);
      if (paint) paints[sourceTriangles] = decodePaintState(paint[1]);
    }
    sourceTriangles++;
  }

  return {
    indices: indices.subarray(0, indexLen),
    paints: paints ? paints.subarray(0, sourceTriangles) : null,
    sourceTriangles,
    keptTriangles: sourceTriangles
  };
}

function listMeshBodies(xmlText) {
  const bodies = [];
  MESH_BLOCK_RE.lastIndex = 0;
  let match;
  while ((match = MESH_BLOCK_RE.exec(xmlText)) !== null) {
    bodies.push(match[1]);
  }
  if (bodies.length === 0 && countTrianglesInXml(xmlText) > 0) {
    bodies.push(xmlText);
  }
  return bodies;
}

/**
 * Extract full mesh geometry (no sampling). Processes each <mesh> separately.
 */
function readMeshBody(meshBody) {
  const quick = fast?.scanBody(meshBody);
  if (quick) return { ...quick, sourceTriangles: quick.indices.length / 3 };
  const positions = parseVerticesFast(meshBody);
  if (positions.length === 0) return null;
  const { indices, paints, sourceTriangles } = extractTrianglesFromMeshBody(meshBody);
  return { positions, indices, paints, sourceTriangles };
}

function extractMeshFromXml(xmlText) {
  const chunks = [];
  let sourceTriangles = 0;
  for (const meshBody of listMeshBodies(xmlText)) {
    const mesh = readMeshBody(meshBody);
    if (!mesh) continue;
    sourceTriangles += mesh.sourceTriangles;
    if (mesh.indices.length) chunks.push(mesh);
  }
  const merged = mergeMeshBuffers(chunks);
  return { ...merged, sourceTriangles, keptTriangles: merged.indices.length / 3 };
}

function computeBounds(positions) {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  return { minX, minY, minZ, maxX, maxY, maxZ };
}

/**
 * Spatial vertex clustering — collapses nearby vertices into cell averages,
 * then rebuilds triangles. Looks like a lower-res solid mesh instead of holes.
 */
function clusterMesh(positions, indices, cellSize, bounds) {
  const { minX, minY, minZ, maxX, maxY, maxZ } = bounds;
  const sx = Math.max(maxX - minX, 1e-6);
  const sy = Math.max(maxY - minY, 1e-6);
  const sz = Math.max(maxZ - minZ, 1e-6);

  // Keep grid axes balanced so thin build plates still cluster well on Z.
  const invXY = 1 / cellSize;
  const invZ = 1 / Math.max(cellSize * 0.35, Math.min(cellSize, sz / 64));
  const dimX = Math.max(1, Math.ceil(sx * invXY) + 1);
  const dimY = Math.max(1, Math.ceil(sy * invXY) + 1);
  const cellCount = dimX * dimY * (Math.ceil(sz * invZ) + 1);
  const vertCount = positions.length / 3;

  // Bound scratch space on very fine or sparse grids. Occupied cells store
  // one-based IDs. Float64 preserves the original accumulation and rounding.
  const dense = Number.isSafeInteger(cellCount) && cellCount > 0 &&
    cellCount <= Math.min(10000000, vertCount * 64) && vertCount <= 4000000;
  if (fast?.native && Number.isSafeInteger(cellCount) && cellCount > 0 && vertCount <= 4000000) {
    const grid = Float64Array.of(minX, minY, minZ, invXY, invZ, dimX, dimY);
    const clustered = fast.native.cluster(positions, indices, grid, cellCount, !dense);
    if (clustered) return clustered;
  }
  const cells = dense ? new Uint32Array(cellCount) : null;
  const sparse = new Map();
  const sums = dense ? new Float64Array(Math.min(cellCount + 1, vertCount) * 4) : [];
  const remap = new Uint32Array(vertCount);
  let count = 0;
  for (let i = 0; i < vertCount; i++) {
    const offset = i * 3;
    const x = positions[offset];
    const y = positions[offset + 1];
    const z = positions[offset + 2];
    const cx = Math.min(dimX - 1, Math.max(0, Math.floor((x - minX) * invXY)));
    const cy = Math.min(dimY - 1, Math.max(0, Math.floor((y - minY) * invXY)));
    const cz = Math.max(0, Math.floor((z - minZ) * invZ));
    const key = cx + cy * dimX + cz * dimX * dimY;
    const inGrid = cells && key >= 0 && key < cellCount;
    let id = inGrid ? cells[key] : sparse.get(key);
    if (!id) {
      id = ++count;
      if (inGrid) cells[key] = id;
      else sparse.set(key, id);
      const base = (id - 1) * 4;
      sums[base] = x;
      sums[base + 1] = y;
      sums[base + 2] = z;
      sums[base + 3] = 1;
    } else {
      const base = (id - 1) * 4;
      sums[base] += x;
      sums[base + 1] += y;
      sums[base + 2] += z;
      sums[base + 3]++;
    }
    remap[i] = id - 1;
  }

  const newPositions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const base = i * 4;
    const n = sums[base + 3];
    newPositions[3 * i] = sums[base] / n;
    newPositions[3 * i + 1] = sums[base + 1] / n;
    newPositions[3 * i + 2] = sums[base + 2] / n;
  }

  return { positions: newPositions, indices: remapTriangles(indices, remap) };
}

// Store offsets into the output instead of allocating a key for every face.
// Compare all three vertex IDs on collisions. The first winding always wins.
function remapTriangles(indices, remap) {
  const capacity = 2 ** Math.ceil(Math.log2(Math.max(2, indices.length / 3 * 1.75)));
  const slots = capacity <= 16777216 ? new Uint32Array(capacity) : null;
  const mask = capacity - 1;
  const seen = slots ? null : new Set();
  const out = new Uint32Array(indices.length);
  let len = 0;

  triangles: for (let i = 0; i < indices.length; i += 3) {
    const a = remap[indices[i]];
    const b = remap[indices[i + 1]];
    const c = remap[indices[i + 2]];
    if (a === b || b === c || a === c) continue;
    let i0 = a;
    let i1 = b;
    let i2 = c;
    if (i0 > i1) { const tmp = i0; i0 = i1; i1 = tmp; }
    if (i1 > i2) { const tmp = i1; i1 = i2; i2 = tmp; }
    if (i0 > i1) { const tmp = i0; i0 = i1; i1 = tmp; }

    if (slots) {
      let slot = (Math.imul(i0, 73856093) ^ Math.imul(i1, 19349663) ^ Math.imul(i2, 83492791)) & mask;
      while (slots[slot]) {
        const j = slots[slot] - 1;
        const x = out[j], y = out[j + 1], z = out[j + 2];
        if ((a === x || a === y || a === z) &&
            (b === x || b === y || b === z) &&
            (c === x || c === y || c === z)) continue triangles;
        slot = (slot + 1) & mask;
      }
      slots[slot] = len + 1;
    } else {
      const key = i0 + ',' + i1 + ',' + i2;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    out[len++] = a;
    out[len++] = b;
    out[len++] = c;
  }
  return out.subarray(0, len);
}

/**
 * Reduce mesh to roughly targetTriangles with solid surfaces.
 */
function simplifyForPreview(positions, indices, targetTriangles = PREVIEW_3MF_TARGET_TRIANGLES, shared = null) {
  const sourceTriangles = indices.length / 3;
  if (sourceTriangles <= targetTriangles || sourceTriangles === 0) {
    return {
      positions,
      indices,
      sourceTriangles,
      keptTriangles: sourceTriangles,
      simplified: false
    };
  }

  const bounds = shared ? (shared.bounds ||= computeBounds(positions)) : computeBounds(positions);
  const { minX, minY, minZ, maxX, maxY, maxZ } = bounds;
  const sx = Math.max(maxX - minX, 1e-6);
  const sy = Math.max(maxY - minY, 1e-6);
  const sz = Math.max(maxZ - minZ, 1e-6);
  const longest = Math.max(sx, sy, sz);

  // Aim a bit under target so one pass usually lands close
  const goal = Math.max(1000, Math.floor(targetTriangles * 0.92));
  let cellSize = longest / Math.cbrt(Math.max(goal * 0.55, 8));

  let best = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const clustered = clusterMesh(positions, indices, cellSize, bounds);
    const kept = clustered.indices.length / 3;
    best = clustered;

    if (kept <= targetTriangles && kept >= goal * 0.35) break;
    if (kept === 0) {
      cellSize *= 0.7;
      continue;
    }
    if (kept > targetTriangles) {
      cellSize *= Math.cbrt(kept / goal) * 1.05;
    } else {
      // Too aggressive — refine a bit
      cellSize *= Math.cbrt(kept / goal) * 0.92;
    }
  }

  if (!best || best.indices.length === 0) {
    return {
      positions,
      indices,
      sourceTriangles,
      keptTriangles: sourceTriangles,
      simplified: false
    };
  }

  return {
    positions: best.positions,
    indices: best.indices,
    sourceTriangles,
    keptTriangles: best.indices.length / 3,
    simplified: true
  };
}

/**
 * Extract all mesh geometry from 3MF model XML parts using the fast text path.
 */
function extractAllMeshesFast(modelXmlParts, targetTriangles = PREVIEW_3MF_TARGET_TRIANGLES) {
  const chunks = [];
  let totalSourceTriangles = 0;
  for (const xml of modelXmlParts) {
    const part = extractMeshFromXml(xml);
    totalSourceTriangles += part.sourceTriangles;
    if (part.keptTriangles > 0) chunks.push({ positions: part.positions, indices: part.indices });
  }
  const merged = mergeMeshBuffers(chunks);

  if (merged.indices.length === 0) {
    throw new Error('No geometry data found in 3MF model');
  }

  const simplified = simplifyForPreview(merged.positions, merged.indices, targetTriangles);

  return {
    positions: simplified.positions,
    indices: simplified.indices,
    sourceTriangles: totalSourceTriangles,
    keptTriangles: simplified.keptTriangles,
    simplified: simplified.simplified
  };
}

function extractAllMeshesAsParts(modelXmlParts, targetTriangles = PREVIEW_3MF_TARGET_TRIANGLES) {
  const parts = [];
  let totalSourceTriangles = 0;
  let anySimplified = false;
  let keptTriangles = 0;
  let index = 0;

  for (const xml of modelXmlParts) {
    for (const meshBody of listMeshBodies(xml)) {
      const mesh = readMeshBody(meshBody);
      if (!mesh?.indices.length) continue;
      totalSourceTriangles += mesh.sourceTriangles;
      const simplified = simplifyForPreview(mesh.positions, mesh.indices, targetTriangles);
      anySimplified = anySimplified || simplified.simplified;
      keptTriangles += simplified.keptTriangles;
      index += 1;
      parts.push({
        name: `Object ${index}`,
        positions: simplified.positions,
        indices: simplified.indices
      });
    }
  }

  if (!parts.length) {
    throw new Error('No geometry data found in 3MF model');
  }

  return {
    parts,
    sourceTriangles: totalSourceTriangles,
    keptTriangles,
    simplified: anySimplified
  };
}

function shouldUseFastPath(modelXmlParts) {
  let totalBytes = 0;
  for (const xml of modelXmlParts) {
    totalBytes += xml.length;
    if (totalBytes > FAST_PATH_XML_BYTES) return true;
  }
  let totalTriangles = 0;
  for (const xml of modelXmlParts) {
    totalTriangles += countTrianglesInXml(xml);
    if (totalTriangles > PREVIEW_3MF_TARGET_TRIANGLES) return true;
  }
  return false;
}

function countMeshesInXmlParts(modelXmlParts) {
  const meshRe = /<(?:\w+:)?mesh\b/gi;
  let count = 0;
  for (const xml of modelXmlParts) {
    if (!xml) continue;
    meshRe.lastIndex = 0;
    const matches = xml.match(meshRe);
    if (matches) count += matches.length;
  }
  return count;
}

function isIdentityTransformAttr(transform) {
  if (!transform || typeof transform !== 'string') return true;
  const t = transform.trim().split(/\s+/).map(Number);
  if (t.length < 12 || t.some((n) => Number.isNaN(n))) return false;
  const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  for (let i = 0; i < 12; i++) {
    if (Math.abs(t[i] - identity[i]) > 1e-6) return false;
  }
  return true;
}

/**
 * True when multiple meshes are placed with non-identity transforms.
 * A single mesh with a plate-centering item transform does not need the DOM
 * path — preview cameras center the model anyway (MeshyAI / Bambu 3MF).
 */
function modelHasPlacementTransforms(modelXmlParts, meshCount = countMeshesInXmlParts(modelXmlParts)) {
  if (meshCount <= 1) return false;

  const itemOrComponent = /<(?:\w+:)?(?:item|component)\b([^>]*)>/gi;
  const transformAttr = /\btransform\s*=\s*"([^"]*)"/i;
  for (const xml of modelXmlParts) {
    if (!xml) continue;
    itemOrComponent.lastIndex = 0;
    let match;
    while ((match = itemOrComponent.exec(xml)) !== null) {
      const tm = (match[1] || '').match(transformAttr);
      if (tm && !isIdentityTransformAttr(tm[1])) return true;
    }
  }
  return false;
}

function parseXmlAttrs(attrText) {
  const attrs = {};
  if (!attrText) return attrs;
  const re = /([\w:.-]+)\s*=\s*"([^"]*)"/g;
  let match;
  while ((match = re.exec(attrText)) !== null) {
    attrs[match[1].toLowerCase()] = match[2];
  }
  return attrs;
}

// Keep the object hierarchy and metadata as text. Only canonical mesh bodies
// go directly to the native scanner. A different dialect within the same part
// stays with the original parser, without scanning accepted meshes twice.
function splitRawPart(raw, single = false) {
  const meshes = [];
  const chunks = [];
  let from = 0;
  let accepted = 0;
  const token = '#ps-preview-mesh-';
  for (;;) {
    const at = raw.indexOf('<mesh>', from);
    if (at < 0) break;
    const end = raw.indexOf('</mesh>', at + 6);
    if (end < 0 || meshes.length >= 20000 || (single && meshes.length)) return null;
    const prefix = raw.toString('utf8', from, at);
    if (prefix.includes(token)) return null;
    const body = fast.scanBody(raw.subarray(at + 6, end));
    if (body) {
      chunks.push(prefix, '<mesh>' + token + meshes.length + '</mesh>');
      meshes.push({ ...body, keptTriangles: body.indices.length / 3 });
      accepted++;
    } else {
      if (single) return null;
      const original = raw.toString('utf8', at, end + 7);
      if (original.includes(token)) return null;
      chunks.push(prefix, original);
      meshes.push(null);
    }
    from = end + 7;
  }
  if (!accepted) return null;
  const tail = raw.toString('utf8', from);
  if (tail.includes(token)) return null;
  const outline = chunks.join('') + tail;
  if ((outline.match(/<(?:\w+:)?mesh\b/gi) || []).length !== meshes.length) return null;
  return { outline, meshes };
}

function singleRawMesh(raw) {
  return splitRawPart(raw, true)?.meshes[0] || null;
}

/**
 * Index objects and build items without a DOM. Large multi-part plates
 * (a swapper, a full bed of objects) blow the preview worker heap when
 * every triangle becomes an XML node.
 */
function indexModelXml(xml, modelPath) {
  const bytes = typeof xml === 'string' ? null : xml;
  const raw = bytes && bytes.length >= 8192 && fast?.native?.available() && splitRawPart(bytes);
  if (bytes) xml = raw ? raw.outline : new TextDecoder().decode(bytes);
  let matched = 0;
  const objects = [];
  const objectRe = /<(?:\w+:)?object\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?object>/gi;
  let match;
  while ((match = objectRe.exec(xml)) !== null) {
    const attrs = parseXmlAttrs(match[1]);
    const body = match[2];
    const id = attrs.id || '';
    if (!id) continue;
    const hasMesh = /<(?:\w+:)?mesh\b/i.test(body);
    let positions = null;
    let indices = null;
    const components = [];
    let paints = null;
    if (hasMesh) {
      let mesh;
      if (raw) {
        const marker = '<mesh>#ps-preview-mesh-' + matched + '</mesh>';
        const scanned = raw.meshes[matched++];
        if ((body.match(/<(?:\w+:)?mesh\b/gi) || []).length !== 1 ||
            (scanned ? !body.includes(marker) : body.includes('#ps-preview-mesh-'))) {
          return indexModelXml(new TextDecoder().decode(bytes), modelPath);
        }
        mesh = scanned || extractMeshFromXml(body);
      } else {
        mesh = extractMeshFromXml(body);
      }
      if (mesh.keptTriangles > 0) {
        positions = mesh.positions;
        indices = mesh.indices;
        paints = mesh.paints;
      }
    } else {
      const compRe = /<(?:\w+:)?component\b([^>]*)\/?>/gi;
      let comp;
      while ((comp = compRe.exec(body)) !== null) {
        const ca = parseXmlAttrs(comp[1]);
        components.push({
          objectId: ca.objectid || ca['p:objectid'] || ca.object || '',
          path: ca.path || ca['p:path'] || '',
          pid: ca.pid || ca['p:pid'] || ca.rid || ca['p:rid'] || '',
          transform: ca.transform || ''
        });
      }
    }
    objects.push({
      id,
      type: (attrs.type || 'model').toLowerCase(),
      name: attrs.name || attrs.partnumber || '',
      positions,
      indices,
      paints,
      components
    });
  }

  const items = [];
  const itemRe = /<(?:\w+:)?item\b([^>]*)\/?>/gi;
  let item;
  while ((item = itemRe.exec(xml)) !== null) {
    const ia = parseXmlAttrs(item[1]);
    items.push({
      objectId: ia.objectid || ia['p:objectid'] || ia.object || ia.pid || ia['p:pid'] || '',
      path: ia.path || ia['p:path'] || '',
      pid: ia.pid || ia['p:pid'] || '',
      transform: ia.transform || '',
      printable: ia.printable,
      name: ia.partnumber || ia.name || ''
    });
  }

  if (raw && matched !== raw.meshes.length) return indexModelXml(new TextDecoder().decode(bytes), modelPath);
  return { path: modelPath || '', objects, items };
}

/** Bambu / Orca / MeshyAI: mesh lives in 3D/Objects/*.model (Production Extension). */
function zipHasSplitModelParts(zipKeys) {
  if (!zipKeys || !zipKeys.length) return false;
  for (let i = 0; i < zipKeys.length; i++) {
    if (/3D\/Objects\/[^/]+\.model$/i.test(zipKeys[i])) return true;
  }
  return false;
}

return {
  PREVIEW_3MF_TARGET_TRIANGLES,
  FAST_PATH_XML_BYTES,
  countTrianglesInXml,
  extractMeshFromXml,
  extractAllMeshesFast,
  extractAllMeshesAsParts,
  countMeshesInXmlParts,
  simplifyForPreview,
  decodePaintState,
  shouldUseFastPath,
  modelHasPlacementTransforms,
  singleRawMesh,
  indexModelXml,
  zipHasSplitModelParts
};

});
