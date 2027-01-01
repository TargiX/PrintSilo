/**
 * Simplified 3MF Loader bundled directly in app
 * Selective ZIP decompression and non-DOM paths for dense models.
 */

const { isAscii } = require('node:buffer');
const { read3mfParts } = require('./threemf-archive.js');
const native = require('./threemf-native.js');
const {
  PREVIEW_3MF_TARGET_TRIANGLES,
  FAST_PATH_XML_BYTES,
  extractAllMeshesFast,
  countMeshesInXmlParts,
  simplifyForPreview,
  shouldUseFastPath,
  modelHasPlacementTransforms,
  singleRawMesh,
  indexModelXml,
  decodePaintState
} = require('./threemf-mesh-extract.js');

const SKIP_PART_SUBTYPES = new Set([
  'negative_volume',
  'negativevolume',
  'negative_part',
  'negativepart',
  'negative',
  'modifier',
  'parameter_modifier',
  'support',
  'support_enforcer',
  'support_blocker',
  'fuzzy_skin_block'
]);

const SKIP_OBJECT_TYPES = new Set([
  'solidsupport',
  'support'
]);

function normalizeSubtype(value) {
  return String(value || '').toLowerCase().replace(/[\s_-]+/g, '');
}

function isSkippedSubtype(value) {
  const normalized = normalizeSubtype(value);
  return SKIP_PART_SUBTYPES.has(normalized) || SKIP_PART_SUBTYPES.has(String(value || '').toLowerCase());
}

function isNegativeObjectName(name) {
  return /negative(\s|_|-)*volume|negative(\s|_|-)*part|^negative$/i.test(String(name || ''));
}

function normalizeModelPath(value) {
  return String(value || '').replace(/\\/g, '/').replace(/^\//, '');
}

function collectSlicerSkipIds(unzipped) {
  const skip = new Set();
  if (!unzipped) return skip;
  const decoder = new TextDecoder();
  for (const key of Object.keys(unzipped)) {
    if (!/(model_settings|slice_info)\.config$/i.test(key)) continue;
    let xml = '';
    try {
      xml = decoder.decode(unzipped[key]);
    } catch (_) {
      continue;
    }
    const tagRe = /<(?:part|object|metadata)\b[^>]*>/gi;
    let match;
    while ((match = tagRe.exec(xml))) {
      const tag = match[0];
      const id = /\bid\s*=\s*"([^"]+)"/i.exec(tag);
      const subtype = /\bsubtype\s*=\s*"([^"]+)"/i.exec(tag);
      const volumeType = /\b(?:volume_type|volume-type)\s*=\s*"([^"]+)"/i.exec(tag)
        || /\bkey\s*=\s*"volume_type"[^>]*\bvalue\s*=\s*"([^"]+)"/i.exec(tag)
        || /\bvalue\s*=\s*"([^"]+)"[^>]*\bkey\s*=\s*"volume_type"/i.exec(tag);
      const name = /\b(?:name|key)\s*=\s*"name"[^>]*\bvalue\s*=\s*"([^"]+)"/i.exec(tag)
        || /\bname\s*=\s*"([^"]+)"/i.exec(tag);
      const shouldSkip = (subtype && isSkippedSubtype(subtype[1]))
        || (volumeType && isSkippedSubtype(volumeType[1]))
        || (name && isNegativeObjectName(name[1]));
      if (shouldSkip && id) skip.add(String(id[1]));
    }
  }
  return skip;
}

function objectTypeOf(node) {
  if (!node || !node.attributes) return 'model';
  for (let i = 0; i < node.attributes.length; i++) {
    const attr = node.attributes[i];
    if (attr.localName === 'type' || attr.name === 'type') {
      return String(attr.value || 'model').toLowerCase();
    }
  }
  return 'model';
}

/** Identity 4x4 matrix, column-major (THREE.Matrix4 layout). */
function mat4Identity() {
  return new Float32Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1
  ]);
}

/**
 * Parse 3MF transform="a b c d e f g h i tx ty tz" into a column-major 4x4
 * matching THREE.3MFLoader / the 3MF spec.
 */
function parseTransformAttr(transform) {
  if (!transform || typeof transform !== 'string') return null;
  const t = transform.trim().split(/\s+/).map(parseFloat);
  if (t.length < 12 || t.some(n => Number.isNaN(n))) return null;
  // THREE.Matrix4.set(n11,n12,n13,n14, n21,...) then .elements is column-major
  return new Float32Array([
    t[0], t[1], t[2], 0,
    t[3], t[4], t[5], 0,
    t[6], t[7], t[8], 0,
    t[9], t[10], t[11], 1
  ]);
}

function mat4Multiply(a, b) {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[0 * 4 + row] * b[col * 4 + 0] +
        a[1 * 4 + row] * b[col * 4 + 1] +
        a[2 * 4 + row] * b[col * 4 + 2] +
        a[3 * 4 + row] * b[col * 4 + 3];
    }
  }
  return out;
}

function transformPositions(positions, matrix) {
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const p = mat4ApplyPoint(matrix, positions[i], positions[i + 1], positions[i + 2]);
    out[i] = p.x;
    out[i + 1] = p.y;
    out[i + 2] = p.z;
  }
  return out;
}

function mat4ApplyPoint(m, x, y, z) {
  return {
    x: m[0] * x + m[4] * y + m[8] * z + m[12],
    y: m[1] * x + m[5] * y + m[9] * z + m[13],
    z: m[2] * x + m[6] * y + m[10] * z + m[14]
  };
}

function isIdentityMatrix(m) {
  if (!m) return true;
  const id = mat4Identity();
  for (let i = 0; i < 16; i++) {
    if (Math.abs(m[i] - id[i]) > 1e-8) return false;
  }
  return true;
}

/**
 * Filament colors and per-object / per-part filament from slicer project files, so the
 * preview shows the model in the colors it was set up to print in.
 * Bambu/Orca: Metadata/project_settings.config (JSON filament_colour) and
 * Metadata/model_settings.config (<object>/<part> metadata key="extruder").
 * PrusaSlicer: Metadata/Slic3r_PE.config (; extruder_colour / ; filament_colour) and
 * Metadata/Slic3r_PE_model.config (<object> and <volume firstid lastid> extruder).
 */
function parseHexColor(value) {
  const m = /#?([0-9a-f]{6})/i.exec(String(value || ''));
  return m ? parseInt(m[1], 16) : null;
}

function readColorContext(unzipped) {
  if (!unzipped) return null;
  const decoder = new TextDecoder();
  const read = (re) => {
    const key = Object.keys(unzipped).find((k) => re.test(k));
    if (!key) return '';
    try { return decoder.decode(unzipped[key]); } catch (_) { return ''; }
  };
  let colors = [];
  const project = read(/(^|\/)project_settings\.config$/i);
  if (project) {
    try {
      const json = JSON.parse(project);
      colors = (json.filament_colour || json.filament_color || []).map(parseHexColor);
    } catch (_) { /* not JSON */ }
  }
  const prusa = read(/(^|\/)Slic3r_PE\.config$/i);
  if (prusa && !colors.length) {
    const list = (key) => {
      const m = new RegExp(`^;\\s*${key}\\s*=\\s*(.*)$`, 'mi').exec(prusa);
      return m ? m[1].split(';').map((v) => parseHexColor(v.replace(/"/g, ''))) : [];
    };
    const extruder = list('extruder_colour');
    const filament = list('filament_colour');
    const count = Math.max(extruder.length, filament.length);
    for (let i = 0; i < count; i++) colors.push(extruder[i] != null ? extruder[i] : (filament[i] != null ? filament[i] : null));
  }

  const objectExtruder = new Map();
  const partExtruder = new Map();
  const volumeRanges = new Map(); // object id -> [{ first, last, extruder }]
  const settings = read(/(^|\/)model_settings\.config$/i) || read(/(^|\/)Slic3r_PE_model\.config$/i);
  if (settings) {
    const tagRe = /<(\/?)(object|part|volume|metadata)\b([^>]*)>/gi;
    let obj = null;
    let part = null;
    let volume = null;
    let m;
    while ((m = tagRe.exec(settings))) {
      const closing = m[1] === '/';
      const tag = m[2].toLowerCase();
      const attrs = m[3];
      const attr = (name) => {
        const a = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(attrs);
        return a ? a[1] : null;
      };
      if (tag === 'object') { obj = closing ? null : attr('id'); part = null; volume = null; continue; }
      if (tag === 'part') { part = closing ? null : attr('id'); continue; }
      if (tag === 'volume') {
        volume = closing ? null : { first: parseInt(attr('firstid'), 10), last: parseInt(attr('lastid'), 10), extruder: 0 };
        if (volume && obj != null) {
          if (!volumeRanges.has(obj)) volumeRanges.set(obj, []);
          volumeRanges.get(obj).push(volume);
        }
        continue;
      }
      if (tag !== 'metadata' || closing || attr('key') !== 'extruder') continue;
      const value = parseInt(attr('value'), 10);
      if (!(value > 0)) continue;
      if (volume) volume.extruder = value;
      else if (part != null) partExtruder.set(part, value);
      else if (obj != null) objectExtruder.set(obj, value);
    }
  }

  if (!colors.some((c) => c != null)) return null;
  return { colors, objectExtruder, partExtruder, volumeRanges };
}

/** Filament for each triangle of one mesh instance: paint wins, then volume, part, object. */
function triangleFilaments(ctx, triangleCount, paints, ids) {
  const out = new Uint8Array(triangleCount);
  const fallback = (ids.partId != null && ctx.partExtruder.get(String(ids.partId)))
    || (ids.topId != null && ctx.objectExtruder.get(String(ids.topId)))
    || (ids.partId != null && ctx.objectExtruder.get(String(ids.partId)))
    || 1;
  out.fill(fallback);
  const ranges = ctx.volumeRanges.get(String(ids.topId)) || ctx.volumeRanges.get(String(ids.partId));
  if (ranges) {
    for (const r of ranges) {
      if (!(r.extruder > 0)) continue;
      for (let t = Math.max(0, r.first); t <= Math.min(triangleCount - 1, r.last); t++) out[t] = r.extruder;
    }
  }
  if (paints) {
    for (let t = 0; t < triangleCount && t < paints.length; t++) if (paints[t]) out[t] = paints[t];
  }
  return out;
}

const FALLBACK_FILAMENT_COLORS = [0xd9d9d9, 0xe8553d, 0x3d7be8, 0x4caf50, 0xf2c230, 0x9c4dcc, 0x26a69a, 0xff8a65];

class GrowableUint8Array {
  constructor(initialCapacity = 4096) {
    this.capacity = initialCapacity;
    this.array = new Uint8Array(initialCapacity);
    this.length = 0;
  }

  pushArray(values) {
    if (this.length + values.length > this.capacity) {
      while (this.length + values.length > this.capacity) this.capacity *= 2;
      const next = new Uint8Array(this.capacity);
      next.set(this.array.subarray(0, this.length));
      this.array = next;
    }
    this.array.set(values, this.length);
    this.length += values.length;
  }

  toArray() {
    return this.array.subarray(0, this.length);
  }
}

class GrowableFloat32Array {
  constructor(initialCapacity = 4096) {
    this.capacity = initialCapacity;
    this.array = new Float32Array(initialCapacity);
    this.length = 0;
  }

  push3(x, y, z) {
    if (this.length + 3 > this.capacity) {
      while (this.length + 3 > this.capacity) this.capacity *= 2;
      const next = new Float32Array(this.capacity);
      next.set(this.array.subarray(0, this.length));
      this.array = next;
    }
    this.array[this.length++] = x;
    this.array[this.length++] = y;
    this.array[this.length++] = z;
  }

  toArray() {
    return this.array.subarray(0, this.length);
  }
}

class GrowableUint32Array {
  constructor(initialCapacity = 4096) {
    this.capacity = initialCapacity;
    this.array = new Uint32Array(initialCapacity);
    this.length = 0;
  }

  push3(a, b, c) {
    if (this.length + 3 > this.capacity) {
      while (this.length + 3 > this.capacity) this.capacity *= 2;
      const next = new Uint32Array(this.capacity);
      next.set(this.array.subarray(0, this.length));
      this.array = next;
    }
    this.array[this.length++] = a;
    this.array[this.length++] = b;
    this.array[this.length++] = c;
  }

  toArray() {
    return this.array.subarray(0, this.length);
  }
}

function previewNormals(positions, indices) {
  const accelerated = native.normals(positions, indices);
  if (accelerated) return accelerated;
  const vertexCount = positions.length / 3;
  const triangleCount = indices.length / 3;
  const normals = new Float32Array(vertexCount * 3);

  for (let i = 0; i < triangleCount; i++) {
    const base = i * 3;
    const i1 = indices[base];
    const i2 = indices[base + 1];
    const i3 = indices[base + 2];
    const p1 = i1 * 3;
    const p2 = i2 * 3;
    const p3 = i3 * 3;
    const e1x = positions[p2] - positions[p1];
    const e1y = positions[p2 + 1] - positions[p1 + 1];
    const e1z = positions[p2 + 2] - positions[p1 + 2];
    const e2x = positions[p3] - positions[p1];
    const e2y = positions[p3 + 1] - positions[p1 + 1];
    const e2z = positions[p3 + 2] - positions[p1 + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    normals[p1] += nx;
    normals[p1 + 1] += ny;
    normals[p1 + 2] += nz;
    normals[p2] += nx;
    normals[p2 + 1] += ny;
    normals[p2 + 2] += nz;
    normals[p3] += nx;
    normals[p3 + 1] += ny;
    normals[p3 + 2] += nz;
  }
  for (let i = 0; i < vertexCount; i++) {
    const idx = i * 3;
    const length = Math.sqrt(
      normals[idx] * normals[idx] +
      normals[idx + 1] * normals[idx + 1] +
      normals[idx + 2] * normals[idx + 2]
    );
    if (length > 0) {
      normals[idx] /= length;
      normals[idx + 1] /= length;
      normals[idx + 2] /= length;
    }
  }

  return normals;
}

// The route is decided by decoded UTF-16 length. UTF-8 uses at most three
// bytes per code unit plus a possible BOM. Near the cutoff, only count
// parts known to be ASCII. If unsure, use the original text-based decision.
function definitelyLarge(parts) {
  const bytes = parts.reduce((total, part) => total + part.length, 0);
  if (bytes <= FAST_PATH_XML_BYTES) return false;
  if (bytes > 3 * (FAST_PATH_XML_BYTES + parts.length)) return true;
  let ascii = 0;
  for (const part of parts) {
    if (isAscii(part)) ascii += part.length;
    if (ascii > FAST_PATH_XML_BYTES) return true;
  }
  return false;
}

class Simple3MFLoader {
  constructor(options = {}) {
    this.targetTriangles = options.targetTriangles || PREVIEW_3MF_TARGET_TRIANGLES;
    this.onStatus = typeof options.onStatus === 'function' ? options.onStatus : null;
  }

  postStatus(message) {
    if (this.onStatus) this.onStatus(message);
  }

  parse(data) {
    try {
      const uint8Array = new Uint8Array(data);
      // Leave embedded G-code, textures and thumbnails compressed.
      const unzipped = read3mfParts(uint8Array);
      const modelEntries = Object.keys(unzipped).filter(k => k.toLowerCase().endsWith('.model'));
      if (modelEntries.length === 0) {
        throw new Error('No .model parts found in 3MF file');
      }

      const textDecoder = new TextDecoder();
      const colorInfo = readColorContext(unzipped);
      const modelXmlParts = modelEntries.map(path => {
        const xml = unzipped[path];
        delete unzipped[path];
        return xml;
      });
      this.colorCtx = colorInfo;
      const keepBytes = (colorInfo || modelEntries.length === 1) &&
        definitelyLarge(modelXmlParts) && native.available();
      const single = keepBytes && !colorInfo && singleRawMesh(modelXmlParts[0]);
      if (!keepBytes || (!colorInfo && !single)) {
        for (let i = 0; i < modelXmlParts.length; i++) {
          modelXmlParts[i] = textDecoder.decode(modelXmlParts[i]);
        }
      }

      // Fast path skips build/item transforms and object types — only safe for a
      // single dense mesh (HueForge). Multi-part plates and negative volumes
      // must go through the DOM path so helpers are dropped and parts are placed.
      // A large multi-part plate still cannot use the DOM: one XML node per
      // triangle exhausts the preview worker (seen on multi-object 3MF plates).
      const largeModel = shouldUseFastPath(modelXmlParts);
      if (!largeModel) return this.parseWithDom(modelXmlParts, modelEntries, unzipped);
      // Projects with filament colors go through the placed path (also DOM-free), which
      // keeps per-triangle paint and per-part filaments.
      if (this.colorCtx) {
        this.postStatus('Multi-part model — placing parts for preview...');
        return this.parsePlacedWithoutDom(modelXmlParts, modelEntries, unzipped);
      }
      const meshCount = single ? 1 : countMeshesInXmlParts(modelXmlParts);
      if (meshCount <= 1) {
        this.postStatus('Large model detected — building simplified preview...');
        const fast = single
          ? simplifyForPreview(single.positions, single.indices, this.targetTriangles)
          : extractAllMeshesFast(modelXmlParts, this.targetTriangles);
        if (fast.simplified) {
          this.postStatus(
            `Simplified preview: ${fast.keptTriangles.toLocaleString('en-US')} of ` +
            `${fast.sourceTriangles.toLocaleString('en-US')} triangles`
          );
        }
        return this.buildThreeObject(fast.positions, fast.indices, {
          simplified: fast.simplified,
          sourceTriangles: fast.sourceTriangles,
          keptTriangles: fast.keptTriangles
        });
      }

      if (modelHasPlacementTransforms(modelXmlParts, meshCount)) {
        this.postStatus('Multi-part model — placing parts for preview...');
        return this.parsePlacedWithoutDom(modelXmlParts, modelEntries, unzipped);
      }

      return this.parseWithDom(modelXmlParts, modelEntries, unzipped);
    } catch (error) {
      if (error && error.message && (
        error.message.includes('No geometry') ||
        error.message.includes('No mesh') ||
        error.message.includes('No .model')
      )) {
        throw error;
      }
      throw new Error(`Failed to parse 3MF: ${error.message}`);
    }
  }

  parseRelsMap(unzipped) {
    const map = new Map();
    const rels = unzipped && unzipped['3D/_rels/3dmodel.model.rels'];
    if (!rels) return map;
    let xml = '';
    try {
      xml = new TextDecoder().decode(rels);
    } catch (_) {
      return map;
    }
    const re = /<(?:\w+:)?Relationship\b([^>]*)\/?>/gi;
    let match;
    while ((match = re.exec(xml)) !== null) {
      const attrs = {};
      const attrRe = /([\w:.-]+)\s*=\s*"([^"]*)"/g;
      let attr;
      while ((attr = attrRe.exec(match[1])) !== null) {
        attrs[attr[1].toLowerCase()] = attr[2];
      }
      if (attrs.id && attrs.target) {
        map.set(attrs.id, String(attrs.target).replace(/^\//, ''));
      }
    }
    return map;
  }

  resolvePlacedPath(rawPath, pid, fallbackPath, relsMap) {
    let target = rawPath ? normalizeModelPath(rawPath) : '';
    if (!target && pid && relsMap && relsMap.has(pid)) {
      target = normalizeModelPath(relsMap.get(pid));
    }
    return target || normalizeModelPath(fallbackPath);
  }

  /**
   * Place a large multi-part plate without building a DOM node per triangle.
   */
  parsePlacedWithoutDom(modelXmlParts, modelEntries, unzipped) {
    const relsMap = this.parseRelsMap(unzipped);
    const skipIds = collectSlicerSkipIds(unzipped);
    const objectMap = new Map();
    const buildItems = [];

    for (let i = 0; i < modelEntries.length; i++) {
      const modelPath = normalizeModelPath(modelEntries[i]);
      const indexed = indexModelXml(modelXmlParts[i], modelPath);
      modelXmlParts[i] = '';
      for (let o = 0; o < indexed.objects.length; o++) {
        const obj = indexed.objects[o];
        objectMap.set(`${modelPath}::${obj.id}`, { ...obj, path: modelPath });
      }
      for (let n = 0; n < indexed.items.length; n++) {
        buildItems.push({ ...indexed.items[n], modelPath });
      }
    }

    const resolveObject = (objId, modelPath) => {
      const wantedId = String(objId || '');
      if (!wantedId) return null;
      const exact = objectMap.get(`${normalizeModelPath(modelPath)}::${wantedId}`);
      if (exact) return exact;
      const wantedPath = normalizeModelPath(modelPath).toLowerCase();
      const wantedBase = wantedPath.split('/').pop();
      let idOnly = null;
      let idOnlyCount = 0;
      for (const [key, entry] of objectMap.entries()) {
        const sep = key.lastIndexOf('::');
        const entryPath = sep >= 0 ? key.slice(0, sep) : key;
        const id = sep >= 0 ? key.slice(sep + 2) : '';
        if (id !== wantedId) continue;
        const normalized = normalizeModelPath(entryPath).toLowerCase();
        if (normalized === wantedPath || normalized.endsWith(`/${wantedBase}`) || normalized === wantedBase) {
          return entry;
        }
        idOnly = entry;
        idOnlyCount += 1;
      }
      return idOnlyCount === 1 ? idOnly : null;
    };

    const shouldSkip = (objId, entry) => {
      if (skipIds.has(String(objId))) return true;
      if (SKIP_OBJECT_TYPES.has(String(entry.type || '').toLowerCase())) return true;
      return isNegativeObjectName(entry.name);
    };

    const instances = [];
    const collect = (objId, modelPath, parentMatrix, visited, partInfo) => {
      if (!objId || !modelPath) return;
      const entry = resolveObject(objId, modelPath);
      if (!entry) return;
      const key = `${entry.path}::${entry.id}`;
      if (visited.has(key)) return;
      visited.add(key);
      if (shouldSkip(entry.id, entry)) return;

      if (entry.positions && entry.indices && entry.indices.length >= 3) {
        instances.push({
          positions: entry.positions,
          indices: entry.indices,
          paints: entry.paints || null,
          leafId: entry.id,
          topId: partInfo && partInfo.topId,
          matrix: parentMatrix,
          partId: partInfo && partInfo.partId,
          name: (partInfo && partInfo.name) || entry.name || ''
        });
        return;
      }

      const components = entry.components || [];
      for (let c = 0; c < components.length; c++) {
        const comp = components[c];
        const targetPath = this.resolvePlacedPath(comp.path, comp.pid, entry.path, relsMap);
        const compTransform = parseTransformAttr(comp.transform);
        const childMatrix = compTransform ? mat4Multiply(parentMatrix, compTransform) : parentMatrix;
        if (comp.objectId) {
          collect(comp.objectId, targetPath, childMatrix, new Set(visited), partInfo);
        }
      }
    };

    for (let itemIndex = 0; itemIndex < buildItems.length; itemIndex++) {
      const item = buildItems[itemIndex];
      if (item.printable === '0') continue;
      const targetPath = this.resolvePlacedPath(item.path, item.pid, item.modelPath, relsMap);
      const itemMatrix = parseTransformAttr(item.transform) || mat4Identity();
      collect(item.objectId, targetPath, itemMatrix, new Set(), {
        partId: `item-${itemIndex}`,
        topId: item.objectId,
        name: item.name
      });
    }

    if (instances.length === 0 && objectMap.size > 0) {
      let objectIndex = 0;
      for (const entry of objectMap.values()) {
        if (!entry.positions) continue;
        collect(entry.id, entry.path, mat4Identity(), new Set(), {
          partId: `object-${objectIndex++}`,
          topId: entry.id,
          name: entry.name
        });
      }
    }

    if (instances.length === 0) {
      throw new Error('No mesh found in 3MF model');
    }

    const partBuffers = new Map();
    for (let m = 0; m < instances.length; m++) {
      const instance = instances[m];
      const positions = isIdentityMatrix(instance.matrix)
        ? instance.positions
        : transformPositions(instance.positions, instance.matrix);
      const partId = instance.partId || `mesh-${m}`;
      if (!partBuffers.has(partId)) {
        partBuffers.set(partId, {
          id: partId,
          name: instance.name || '',
          positions: new GrowableFloat32Array(),
          indices: new GrowableUint32Array(),
          vertices: 0
        });
      }
      const part = partBuffers.get(partId);
      if (!part.name && instance.name) part.name = instance.name;
      const offset = part.vertices;
      appendView(part.positions, positions);
      appendView(part.indices, instance.indices, offset);
      part.vertices += positions.length / 3;
      this.pushFilaments(part, instance.indices.length / 3, instance.paints, {
        topId: instance.topId,
        partId: instance.leafId
      });
    }

    const parts = this.finishParts(partBuffers);

    if (!parts.length) {
      throw new Error('No geometry data found in 3MF model');
    }

    const sourceTriangles = parts.reduce((sum, part) => sum + (part.sourceTriangles || 0), 0);
    const keptTriangles = parts.reduce((sum, part) => sum + (part.keptTriangles || 0), 0);
    const simplified = parts.some((part) => part.simplified);
    if (simplified) {
      this.postStatus(
        `Simplified preview: ${keptTriangles.toLocaleString('en-US')} of ` +
        `${sourceTriangles.toLocaleString('en-US')} triangles`
      );
    }

    return this.buildFromParts(parts, {
      simplified,
      sourceTriangles,
      keptTriangles
    });
  }

  parseWithDom(modelXmlParts, modelEntries, unzipped) {
    const parser = new (require('xmldom').DOMParser)();
    const textDecoder = new TextDecoder();
    const modelDocs = modelEntries.map((path, i) => {
      const xmlDoc = parser.parseFromString(modelXmlParts[i], 'text/xml');
      return { path, xmlDoc };
    });

    const skipIds = collectSlicerSkipIds(unzipped);

    const relsPath = '3D/_rels/3dmodel.model.rels';
    let relsMap = new Map();
    if (unzipped[relsPath]) {
      try {
        const relsDoc = parser.parseFromString(textDecoder.decode(unzipped[relsPath]), 'text/xml');
        const relNodes = relsDoc.getElementsByTagName('Relationship') || [];
        for (let i = 0; i < relNodes.length; i++) {
          const rel = relNodes[i];
          const id = rel.getAttribute('Id') || rel.getAttribute('id');
          const target = rel.getAttribute('Target') || rel.getAttribute('target');
          if (id && target) {
            relsMap.set(id, target.replace(/^\//, ''));
          }
        }
      } catch (e) {
        console.log('Failed to parse rels:', e.message);
      }
    }

    const findByLocalName = (root, localName) => {
      const results = [];
      const stack = [root];
      while (stack.length) {
        const node = stack.pop();
        if (node && node.nodeType === 1) {
          if (node.localName === localName) results.push(node);
          if (node.childNodes) {
            for (let i = 0; i < node.childNodes.length; i++) stack.push(node.childNodes[i]);
          }
        }
      }
      return results;
    };

    let meshInstances = [];
    const objectMap = new Map();
    const buildItemsAll = [];

    for (const { path, xmlDoc } of modelDocs) {
      let resourcesNode = xmlDoc.getElementsByTagName('resources')[0];
      if (!resourcesNode) resourcesNode = xmlDoc.getElementsByTagNameNS('*', 'resources')[0];
      if (!resourcesNode) {
        const resByLocalName = findByLocalName(xmlDoc.documentElement, 'resources');
        if (resByLocalName && resByLocalName.length > 0) resourcesNode = resByLocalName[0];
      }
      if (!resourcesNode) continue;

      let objectNodes = resourcesNode.getElementsByTagName('object');
      if (!objectNodes || objectNodes.length === 0) objectNodes = resourcesNode.getElementsByTagNameNS('*', 'object');
      if (!objectNodes || objectNodes.length === 0) objectNodes = findByLocalName(resourcesNode, 'object');
      if (objectNodes && objectNodes.length > 0) {
        for (let i = 0; i < objectNodes.length; i++) {
          const objNode = objectNodes[i];
          const objId = objNode.getAttribute('id');
          if (objId) {
            const normalizedPath = normalizeModelPath(path);
            objectMap.set(`${normalizedPath}::${objId}`, { node: objNode, path: normalizedPath });
          }
        }
      }
      const items = findByLocalName(xmlDoc.documentElement, 'item') || [];
      for (const item of items) buildItemsAll.push({ item, path });
    }

    const getAttr = (node, name) => {
      if (!node || !node.attributes) return null;
      for (let i = 0; i < node.attributes.length; i++) {
        const a = node.attributes[i];
        if (a.name === name || a.localName === name) return a.value;
      }
      return null;
    };

    const resolveObjectEntry = (objId, modelPath) => {
      const wantedId = String(objId);
      const exact = objectMap.get(`${normalizeModelPath(modelPath)}::${wantedId}`);
      if (exact) return exact;
      const wantedPath = normalizeModelPath(modelPath).toLowerCase();
      const wantedBase = wantedPath.split('/').pop();
      let idOnly = null;
      let idOnlyCount = 0;
      for (const [key, entry] of objectMap.entries()) {
        const sep = key.lastIndexOf('::');
        const path = sep >= 0 ? key.slice(0, sep) : key;
        const id = sep >= 0 ? key.slice(sep + 2) : '';
        if (id !== wantedId) continue;
        const normalized = normalizeModelPath(path).toLowerCase();
        if (normalized === wantedPath || normalized.endsWith(`/${wantedBase}`) || normalized === wantedBase) {
          return entry;
        }
        idOnly = entry;
        idOnlyCount += 1;
      }
      return idOnlyCount === 1 ? idOnly : null;
    };

    const shouldSkipObject = (objId, node) => {
      if (skipIds.has(String(objId))) return true;
      if (SKIP_OBJECT_TYPES.has(objectTypeOf(node))) return true;
      const name = getAttr(node, 'name') || getAttr(node, 'partnumber');
      return isNegativeObjectName(name);
    };

    const collectMeshesFromObject = (objId, modelPath, parentMatrix, visited = new Set(), partInfo = null) => {
      if (!objId || !modelPath) return;
      const entry = resolveObjectEntry(objId, modelPath);
      if (!entry) return;
      const key = `${entry.path}::${objId}`;
      if (visited.has(key)) return;
      visited.add(key);
      if (shouldSkipObject(objId, entry.node)) return;

      const meshesInObj = findByLocalName(entry.node, 'mesh');
      // Prefer leaf mesh objects; composites are usually component-only.
      if (meshesInObj && meshesInObj.length > 0) {
        const objectName = getAttr(entry.node, 'name') || getAttr(entry.node, 'partnumber');
        for (let i = 0; i < meshesInObj.length; i++) {
          meshInstances.push({
            meshNode: meshesInObj[i],
            matrix: parentMatrix,
            partId: partInfo && partInfo.partId,
            topId: partInfo && partInfo.topId,
            objectId: objId,
            name: (partInfo && partInfo.name) || objectName
          });
        }
        return;
      }

      const componentNodes = findByLocalName(entry.node, 'component');
      if (componentNodes && componentNodes.length > 0) {
        for (const comp of componentNodes) {
          let refId = getAttr(comp, 'objectid') || getAttr(comp, 'objectId') || getAttr(comp, 'object');
          if (!refId) refId = getAttr(comp, 'p:objectid') || getAttr(comp, 'p:objectId');
          let refPath = getAttr(comp, 'path') || getAttr(comp, 'p:path');
          const rid = getAttr(comp, 'p:pid') || getAttr(comp, 'pid') || getAttr(comp, 'p:rid') || getAttr(comp, 'rid');
          if (!refPath && rid && relsMap.has(rid)) refPath = relsMap.get(rid);
          const targetPath = refPath ? normalizeModelPath(refPath) : entry.path;
          const compTransform = parseTransformAttr(getAttr(comp, 'transform'));
          const childMatrix = compTransform ? mat4Multiply(parentMatrix, compTransform) : parentMatrix;
          if (refId) collectMeshesFromObject(refId, targetPath, childMatrix, new Set(visited), partInfo);
        }
      }
    };

    for (let itemIndex = 0; itemIndex < buildItemsAll.length; itemIndex++) {
      const { item, path } = buildItemsAll[itemIndex];
      if (getAttr(item, 'printable') === '0') continue;
      const targetId = getAttr(item, 'objectid') || getAttr(item, 'objectId') || getAttr(item, 'pid') || getAttr(item, 'object');
      let targetPath = getAttr(item, 'path') || getAttr(item, 'p:path');
      if (!targetPath) {
        const rid = getAttr(item, 'p:pid') || getAttr(item, 'pid');
        if (rid && relsMap.has(rid)) targetPath = relsMap.get(rid);
      }
      targetPath = targetPath ? normalizeModelPath(targetPath) : path;
      const itemTransform = parseTransformAttr(getAttr(item, 'transform'));
      const itemMatrix = itemTransform || mat4Identity();
      const itemName = getAttr(item, 'partnumber') || getAttr(item, 'name');
      collectMeshesFromObject(targetId, targetPath, itemMatrix, new Set(), {
        partId: `item-${itemIndex}`,
        topId: targetId,
        name: itemName
      });
    }

    if (meshInstances.length === 0 && objectMap.size > 0) {
      let objectIndex = 0;
      for (const key of objectMap.keys()) {
        const sep = key.lastIndexOf('::');
        const modelPath = sep >= 0 ? key.slice(0, sep) : key;
        const objId = sep >= 0 ? key.slice(sep + 2) : '';
        collectMeshesFromObject(objId, modelPath, mat4Identity(), new Set(), {
          partId: `object-${objectIndex++}`,
          topId: objId
        });
      }
    }

    if (!meshInstances || meshInstances.length === 0) {
      throw new Error('No mesh found in 3MF model');
    }

    let totalSourceTriangles = 0;
    for (let m = 0; m < meshInstances.length; m++) {
      const meshNode = meshInstances[m].meshNode;
      let trianglesNode = meshNode.getElementsByTagName('triangles')[0];
      if (!trianglesNode) trianglesNode = meshNode.getElementsByTagNameNS('*', 'triangles')[0];
      if (trianglesNode) {
        let triangleNodes = trianglesNode.getElementsByTagName('triangle');
        if (!triangleNodes || triangleNodes.length === 0) {
          triangleNodes = trianglesNode.getElementsByTagNameNS('*', 'triangle');
        }
        totalSourceTriangles += triangleNodes ? triangleNodes.length : 0;
      }
    }

    const needsSimplify = totalSourceTriangles > this.targetTriangles;
    if (needsSimplify) {
      this.postStatus(
        `Simplifying preview: ${totalSourceTriangles.toLocaleString('en-US')} triangles → solid LOD`
      );
    }

    const partBuffers = new Map();
    for (let m = 0; m < meshInstances.length; m++) {
      const extracted = this.extractTransformedMesh(meshInstances[m]);
      if (!extracted) continue;
      const partId = meshInstances[m].partId || `mesh-${m}`;
      const name = meshInstances[m].name || '';
      if (!partBuffers.has(partId)) {
        partBuffers.set(partId, {
          id: partId,
          name,
          positions: new GrowableFloat32Array(),
          indices: new GrowableUint32Array(),
          vertices: 0
        });
      }
      const part = partBuffers.get(partId);
      if (!part.name && name) part.name = name;
      const offset = part.vertices;
      for (let i = 0; i < extracted.positions.length; i += 3) {
        part.positions.push3(
          extracted.positions[i],
          extracted.positions[i + 1],
          extracted.positions[i + 2]
        );
      }
      for (let i = 0; i < extracted.indices.length; i += 3) {
        part.indices.push3(
          extracted.indices[i] + offset,
          extracted.indices[i + 1] + offset,
          extracted.indices[i + 2] + offset
        );
      }
      part.vertices += extracted.positions.length / 3;
      this.pushFilaments(part, extracted.indices.length / 3, extracted.paints, {
        topId: meshInstances[m].topId,
        partId: meshInstances[m].objectId
      });
    }

    const parts = this.finishParts(partBuffers);

    if (!parts.length) {
      throw new Error('No geometry data found in 3MF model');
    }

    const sourceTriangles = parts.reduce((sum, part) => sum + (part.sourceTriangles || 0), 0);
    const keptTriangles = parts.reduce((sum, part) => sum + (part.keptTriangles || 0), 0);
    const simplified = parts.some((part) => part.simplified);
    if (simplified) {
      this.postStatus(
        `Simplified preview: ${keptTriangles.toLocaleString('en-US')} of ` +
        `${sourceTriangles.toLocaleString('en-US')} triangles`
      );
    }

    return this.buildFromParts(parts, {
      simplified,
      sourceTriangles,
      keptTriangles
    });
  }

  pushFilaments(part, triangleCount, paints, ids) {
    if (!this.colorCtx || !triangleCount) return;
    if (!part.filaments) part.filaments = new GrowableUint8Array();
    part.filaments.pushArray(triangleFilaments(this.colorCtx, triangleCount, paints, ids));
  }

  /**
   * Simplify each part for preview. With filament data, triangles are grouped by
   * filament (one draw group each) and simplified per group so colors stay put.
   */
  finishParts(partBuffers) {
    const parts = [];
    const usedNames = new Map();
    let partIndex = 0;
    // The triangle budget is for the whole preview, not per part: a plate of 45 parts
    // under the budget each still added up to 15M triangles and took ages to show.
    let totalTriangles = 0;
    for (const part of partBuffers.values()) totalTriangles += part.indices.length / 3;
    const budgetFor = (triangles) => (totalTriangles <= this.targetTriangles
      ? this.targetTriangles
      : Math.max(2000, Math.round(this.targetTriangles * triangles / totalTriangles)));
    for (const part of partBuffers.values()) {
      if (part.positions.length === 0 || part.indices.length === 0) continue;
      partIndex += 1;
      let name = part.name || `Part ${partIndex}`;
      const seen = (usedNames.get(name) || 0) + 1;
      usedNames.set(name, seen);
      if (seen > 1) name = `${name} ${seen}`;
      const positions = part.positions.toArray();
      const indices = part.indices.toArray();
      const filaments = part.filaments ? part.filaments.toArray() : null;
      if (!filaments || filaments.length !== indices.length / 3) {
        const simplified = simplifyForPreview(positions, indices, budgetFor(indices.length / 3));
        parts.push({
          id: part.id,
          name,
          positions: simplified.positions,
          indices: simplified.indices,
          simplified: simplified.simplified,
          sourceTriangles: simplified.sourceTriangles,
          keptTriangles: simplified.keptTriangles
        });
        continue;
      }
      parts.push({ id: part.id, name, ...this.groupByFilament(positions, indices, filaments, budgetFor(indices.length / 3)) });
    }
    return parts;
  }

  groupByFilament(positions, indices, filaments, targetTriangles = this.targetTriangles) {
    const triangleCount = indices.length / 3;
    if (filaments.length !== triangleCount || !triangleCount) throw new Error('Invalid filament count');
    const colors = new Uint32Array(256);
    const sorted = new Uint32Array(indices.length);
    const n = groupColors(indices, filaments, colors, sorted);
    const target = n === 1 ? indices : sorted;
    const groups = [];
    const order = [];
    const subsets = new Map();
    let start = 0;
    for (let f = 0; f < 256; ++f) {
      if (!colors[f]) continue;
      if (triangleCount <= targetTriangles) {
        groups.push({ start, count: colors[f], filament: f });
      } else {
        order.push(f);
        subsets.set(f, { indices: target.subarray(start, start + colors[f]) });
      }
      start += colors[f];
    }
    if (triangleCount <= targetTriangles) {
      return { positions, indices: target, groups, simplified: false,
        sourceTriangles: triangleCount, keptTriangles: triangleCount };
    }

    const sharedForPart = {};
    const outPositions = new GrowableFloat32Array();
    const outIndices = new GrowableUint32Array();
    let vertexOffset = 0;
    for (const f of order) {
      const subset = subsets.get(f).indices;
      const share = Math.max(500, Math.round(targetTriangles * (subset.length / 3) / triangleCount));
      const simplified = simplifyForPreview(positions, subset, share, sharedForPart);
      // Unsimplified groups still index the full vertex array; keep only what they use.
      let pos = simplified.positions;
      let idx = simplified.indices;
      if (!simplified.simplified) {
        const remap = new Map();
        const compactPos = new GrowableFloat32Array();
        idx = new Uint32Array(subset.length);
        for (let i = 0; i < subset.length; i++) {
          let v = remap.get(subset[i]);
          if (v === undefined) {
            v = remap.size;
            remap.set(subset[i], v);
            const p = subset[i] * 3;
            compactPos.push3(positions[p], positions[p + 1], positions[p + 2]);
          }
          idx[i] = v;
        }
        pos = compactPos.toArray();
      }
      const start = outIndices.length;
      appendView(outPositions, pos);
      appendView(outIndices, idx, vertexOffset);
      vertexOffset += pos.length / 3;
      groups.push({ start, count: idx.length, filament: f });
    }
    const outIdx = outIndices.toArray();
    return {
      positions: outPositions.toArray(),
      indices: outIdx,
      groups,
      simplified: true,
      sourceTriangles: triangleCount,
      keptTriangles: outIdx.length / 3
    };
  }

  filamentColor(filament) {
    const colors = (this.colorCtx && this.colorCtx.colors) || [];
    const color = colors[filament - 1];
    if (color != null) return color;
    return FALLBACK_FILAMENT_COLORS[(Math.max(1, filament) - 1) % FALLBACK_FILAMENT_COLORS.length];
  }

  buildColoredParts(parts, previewMeta = {}) {
    const materialByFilament = new Map();
    const materials = [];
    const materialFor = (filament) => {
      if (!materialByFilament.has(filament)) {
        const uuid = this.generateUUID();
        materialByFilament.set(filament, uuid);
        materials.push({
          uuid,
          type: 'MeshStandardMaterial',
          name: `3mf-filament-${filament}`,
          color: this.filamentColor(filament),
          metalness: 0.05,
          roughness: 0.6,
          side: 2
        });
      }
      return materialByFilament.get(filament);
    };
    const geometries = [];
    const children = [];
    parts.forEach((part, index) => {
      const groups = part.groups && part.groups.length ? part.groups : [{ start: 0, count: part.indices.length, filament: 1 }];
      const built = this.makeGeometryJson(part.positions, part.indices);
      built.geometry.data.groups = groups.map((g, i) => ({ start: g.start, count: g.count, materialIndex: i }));
      geometries.push(built.geometry);
      children.push({
        uuid: this.generateUUID(),
        type: 'Mesh',
        name: part.name || `Part ${index + 1}`,
        geometry: built.geometry.uuid,
        material: groups.map((g) => materialFor(g.filament)),
        userData: {
          previewPart: true,
          previewPartId: String(part.id || index)
        }
      });
    });
    return {
      metadata: {
        version: 4.5,
        type: 'Object',
        generator: 'Simple3MFLoader',
        previewSimplified: Boolean(previewMeta.simplified),
        sourceTriangles: previewMeta.sourceTriangles || 0,
        keptTriangles: previewMeta.keptTriangles || 0,
        previewPartCount: parts.length,
        previewColored: true
      },
      geometries,
      materials,
      object: {
        uuid: this.generateUUID(),
        type: 'Group',
        name: '3MF',
        children
      }
    };
  }

  extractTransformedMesh(instance) {
    const { meshNode, matrix } = instance || {};
    if (!meshNode) return null;
    const applyTransform = !isIdentityMatrix(matrix);
    let verticesNode = meshNode.getElementsByTagName('vertices')[0];
    if (!verticesNode) verticesNode = meshNode.getElementsByTagNameNS('*', 'vertices')[0];
    if (!verticesNode) return null;
    let vertexNodes = verticesNode.getElementsByTagName('vertex');
    if (!vertexNodes || vertexNodes.length === 0) {
      vertexNodes = verticesNode.getElementsByTagNameNS('*', 'vertex');
    }
    if (!vertexNodes.length) return null;

    const positions = new Float32Array(vertexNodes.length * 3);
    for (let i = 0; i < vertexNodes.length; i++) {
      const v = vertexNodes[i];
      const x = parseFloat(v.getAttribute('x') || 0);
      const y = parseFloat(v.getAttribute('y') || 0);
      const z = parseFloat(v.getAttribute('z') || 0);
      if (applyTransform) {
        const p = mat4ApplyPoint(matrix, x, y, z);
        positions[i * 3] = p.x;
        positions[i * 3 + 1] = p.y;
        positions[i * 3 + 2] = p.z;
      } else {
        positions[i * 3] = x;
        positions[i * 3 + 1] = y;
        positions[i * 3 + 2] = z;
      }
    }

    let trianglesNode = meshNode.getElementsByTagName('triangles')[0];
    if (!trianglesNode) trianglesNode = meshNode.getElementsByTagNameNS('*', 'triangles')[0];
    if (!trianglesNode) return null;
    let triangleNodes = trianglesNode.getElementsByTagName('triangle');
    if (!triangleNodes || triangleNodes.length === 0) {
      triangleNodes = trianglesNode.getElementsByTagNameNS('*', 'triangle');
    }
    const indices = new Uint32Array(triangleNodes.length * 3);
    let paints = null;
    for (let i = 0; i < triangleNodes.length; i++) {
      const t = triangleNodes[i];
      indices[i * 3] = parseInt(t.getAttribute('v1') || 0, 10);
      indices[i * 3 + 1] = parseInt(t.getAttribute('v2') || 0, 10);
      indices[i * 3 + 2] = parseInt(t.getAttribute('v3') || 0, 10);
      if (this.colorCtx) {
        const paint = t.getAttribute('paint_color') || t.getAttribute('slic3rpe:mmu_segmentation');
        if (paint) {
          if (!paints) paints = new Uint8Array(triangleNodes.length);
          paints[i] = decodePaintState(paint);
        }
      }
    }
    return { positions, indices, paints };
  }

  makeGeometryJson(positions, indices) {
    const triangleCount = indices.length / 3;
    const originalCount = positions.length / 3;
    ({ positions, indices } = compactPreview(positions, indices));
    const normals = previewNormals(positions, indices);

    const uuid = this.generateUUID();
    return {
      triangleCount,
      geometry: {
        uuid,
        type: 'BufferGeometry',
        ...(originalCount > 80000 && positions.length / 3 <= 80000 ? { userData: { previewDenseSource: true } } : {}),
        data: {
          attributes: {
            position: { itemSize: 3, type: 'Float32Array', array: positions },
            normal: { itemSize: 3, type: 'Float32Array', array: normals }
          },
          index: { type: 'Uint32Array', array: indices }
        }
      }
    };
  }

  buildFromParts(parts, previewMeta = {}) {
    if (this.colorCtx && parts.some((part) => part.groups)) {
      return this.buildColoredParts(parts, previewMeta);
    }
    if (parts.length === 1) {
      return this.buildThreeObject(parts[0].positions, parts[0].indices, {
        ...previewMeta,
        sourceTriangles: parts[0].sourceTriangles,
        keptTriangles: parts[0].keptTriangles,
        simplified: parts[0].simplified
      });
    }

    const matUuid = this.generateUUID();
    const geometries = [];
    const children = [];
    parts.forEach((part, index) => {
      const built = this.makeGeometryJson(part.positions, part.indices);
      geometries.push(built.geometry);
      children.push({
        uuid: this.generateUUID(),
        type: 'Mesh',
        name: part.name || `Part ${index + 1}`,
        geometry: built.geometry.uuid,
        material: matUuid,
        userData: {
          previewPart: true,
          previewPartId: String(part.id || index)
        }
      });
    });

    return {
      metadata: {
        version: 4.5,
        type: 'Object',
        generator: 'Simple3MFLoader',
        previewSimplified: Boolean(previewMeta.simplified),
        sourceTriangles: previewMeta.sourceTriangles || 0,
        keptTriangles: previewMeta.keptTriangles || 0,
        previewPartCount: parts.length
      },
      geometries,
      materials: [{
        uuid: matUuid,
        type: 'MeshStandardMaterial',
        color: 0xcccccc,
        metalness: 0.2,
        roughness: 0.7,
        side: 2
      }],
      object: {
        uuid: this.generateUUID(),
        type: 'Group',
        name: '3MF',
        children
      }
    };
  }

  buildThreeObject(positions, indices, previewMeta = {}) {
    const triangleCount = indices.length / 3;
    const originalCount = positions.length / 3;
    ({ positions, indices } = compactPreview(positions, indices));
    const normals = previewNormals(positions, indices);

    const geomUuid = this.generateUUID();
    const matUuid = this.generateUUID();
    const objUuid = this.generateUUID();

    return {
      metadata: {
        version: 4.5,
        type: 'Object',
        generator: 'Simple3MFLoader',
        previewSimplified: Boolean(previewMeta.simplified),
        sourceTriangles: previewMeta.sourceTriangles || triangleCount,
        keptTriangles: previewMeta.keptTriangles || triangleCount
      },
      geometries: [{
        uuid: geomUuid,
        type: 'BufferGeometry',
        ...(originalCount > 80000 && positions.length / 3 <= 80000 ? { userData: { previewDenseSource: true } } : {}),
        data: {
          attributes: {
            position: { itemSize: 3, type: 'Float32Array', array: positions },
            normal: { itemSize: 3, type: 'Float32Array', array: normals }
          },
          index: { type: 'Uint32Array', array: indices }
        }
      }],
      materials: [{
        uuid: matUuid,
        type: 'MeshStandardMaterial',
        color: 0xcccccc,
        metalness: 0.2,
        roughness: 0.7,
        side: 2
      }],
      object: {
        uuid: objUuid,
        type: 'Mesh',
        geometry: geomUuid,
        material: matUuid
      }
    };
  }

  generateUUID() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
      const r = Math.random() * 16 | 0;
      const v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }
}

// Keep the same bounds as Three.js. The camera and floor use the axis extrema
// and the farthest point from their midpoint, even if no face references them.
function compactJS(p, t, used, positions, indices) {
  used.fill(0);
  if (!p.length || p.length !== used.length * 3 || t.length % 3 || indices.length !== t.length) return -1;
  for (const i of t) {
    if (i >= used.length) return -1;
    used[i] = 1;
  }
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  const extreme = new Uint32Array(6);
  for (let i = 0; i < used.length; i++) {
    for (let axis = 0; axis < 3; axis++) {
      const value = p[3 * i + axis];
      if (!Number.isFinite(value)) return -1;
      if (value < low[axis]) { low[axis] = value; extreme[axis] = i; }
      if (value > high[axis]) { high[axis] = value; extreme[axis + 3] = i; }
    }
  }
  for (const i of extreme) used[i] = 1;
  const [cx, cy, cz] = low.map((v, axis) => (v + high[axis]) * 0.5);
  let max = -1, far = 0;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i] - cx, y = p[i + 1] - cy, z = p[i + 2] - cz;
    const d = x * x + y * y + z * z;
    if (d > max) { max = d; far = i; }
  }
  used[far / 3] = 1;
  let n = 0;
  for (let i = 0; i < used.length; i++) {
    if (!used[i]) continue;
    if (n * 3 + 3 > positions.length) return -1;
    positions[n * 3] = p[i * 3];
    positions[n * 3 + 1] = p[i * 3 + 1];
    positions[n * 3 + 2] = p[i * 3 + 2];
    used[i] = n++;
  }
  for (let i = 0; i < t.length; ++i) indices[i] = used[t[i]];
  return n;
}

function compactPreview(p, t) {
  const exact = view => view.byteLength === view.buffer.byteLength ? view : view.slice();
  // A dense indexed mesh usually needs no remap. Trim any spare capacity
  // either way so Electron does not carry large unused backing buffers.
  if (p.length > 12288 && p.length > t.length * 0.8 && p.length <= 12000000 &&
      p.length % 3 === 0 && t.length > 0 && t.length <= 30000000) {
    const used = new Uint32Array(p.length / 3);
    const positions = new Float32Array(Math.min(p.length, (t.length + 7) * 3));
    const indices = new Uint32Array(t.length);
    const n = native.compact(p, t, used, positions, indices) ?? compactJS(p, t, used, positions, indices);
    if (n > 0 && n * 3 <= positions.length && n * 3 < p.length) {
      return { positions: exact(positions.subarray(0, n * 3)), indices };
    }
  }
  return { positions: exact(p), indices: exact(t) };
}

// Stable counting sort. Filament IDs are bytes and counts are in index units.
function groupColors(indices, filaments, counts, sorted) {
  const fast = native.groups(indices, filaments, counts, sorted);
  if (fast > 0) return fast;
  counts.fill(0);
  for (let t = 0; t < filaments.length; ++t) counts[filaments[t]] += 3;
  let n = 0, start = 0;
  const offsets = new Uint32Array(256);
  for (let f = 0; f < 256; ++f) {
    if (counts[f]) {
      ++n;
      offsets[f] = start;
      start += counts[f];
    }
  }
  if (n === 1) return n;
  for (let t = 0; t < filaments.length; ++t) {
    const f = filaments[t], at = offsets[f];
    sorted[at] = indices[3 * t];
    sorted[at + 1] = indices[3 * t + 1];
    sorted[at + 2] = indices[3 * t + 2];
    offsets[f] += 3;
  }
  return n;
}

function appendView(dst, src, offset = 0) {
  const size = dst.length + src.length;
  if (size > dst.capacity) {
    while (dst.capacity < size) dst.capacity *= 2;
    const copy = new dst.array.constructor(dst.capacity);
    copy.set(dst.array.subarray(0, dst.length));
    dst.array = copy;
  }
  if (offset === 0) dst.array.set(src, dst.length);
  else {
    const array = dst.array, at = dst.length;
    for (let i = 0; i < src.length; ++i) array[at + i] = src[i] + offset;
  }
  dst.length = size;
}

module.exports = { Simple3MFLoader, PREVIEW_3MF_TARGET_TRIANGLES, collectSlicerSkipIds };
