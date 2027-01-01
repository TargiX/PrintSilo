'use strict';

// Read only the XML parts of an in-memory, single-volume 3MF package.
// Use the central directory for sizes: slicers often put a data descriptor
// after the compressed bytes and leave the local sizes empty. No disk writes.
const { inflateRawSync, crc32 } = require('node:zlib');
const { constants } = require('node:buffer');

const MAX_XML_BYTES = 1024 * 1024 * 1024;
const MAX_PART_BYTES = Math.min(constants.MAX_STRING_LENGTH, 512 * 1024 * 1024);
const MAX_ENTRIES = 100000;
const U32_MAX = 0xffffffff;

function check(ok, detail) {
  if (!ok) throw new Error('Invalid 3MF archive: ' + detail);
}

function u64(bytes, offset) {
  const n = Number(bytes.readBigUInt64LE(offset));
  check(Number.isSafeInteger(n), 'ZIP64 value outside supported range');
  return n;
}

function directory(bytes) {
  const last = bytes.length - 22;
  let end = last;
  for (; end >= Math.max(0, last - 65535); end--) {
    if (bytes.readUInt32LE(end) === 0x06054b50 && bytes.readUInt16LE(end + 20) === last - end) break;
  }
  check(end >= 0 && last - end <= 65535, 'missing end of central directory');
  const zip64 = end >= 20 && bytes.readUInt32LE(end - 20) === 0x07064b50;
  // A ZIP64 writer can replace either 16-bit disk field with its sentinel.
  // Only accept those placeholders if the real records describe one disk.
  for (const at of [end + 4, end + 6]) {
    const disk = bytes.readUInt16LE(at);
    check(disk === 0 || (zip64 && disk === 0xffff), 'multi-volume ZIP');
  }
  let count = bytes.readUInt16LE(end + 10);
  let size = bytes.readUInt32LE(end + 12);
  let start = bytes.readUInt32LE(end + 16);
  if (zip64) {
    check(bytes.readUInt32LE(end - 16) === 0 && bytes.readUInt32LE(end - 4) === 1, 'multi-volume ZIP64');
    const offset = u64(bytes, end - 12);
    check(offset <= end - 76 && bytes.readUInt32LE(offset) === 0x06064b50, 'bad ZIP64 directory');
    check(bytes.readUInt32LE(offset + 16) === 0 && bytes.readUInt32LE(offset + 20) === 0, 'multi-volume ZIP64');
    count = u64(bytes, offset + 32);
    check(u64(bytes, offset + 24) === count, 'multi-volume ZIP64');
    size = u64(bytes, offset + 40);
    start = u64(bytes, offset + 48);
    end = offset;
  }
  check(start <= end && size <= end - start && count <= MAX_ENTRIES && count * 46 <= size,
    'directory exceeds 3MF limits');
  return { count, start, limit: start + size };
}

// ZIP64 fields occur in this order, only for values with a sentinel in
// the central header. A ZIP64 local header can have ordinary central sizes.
function entrySizes(bytes, at, extra, end) {
  let compressed = bytes.readUInt32LE(at + 20);
  let size = bytes.readUInt32LE(at + 24);
  let offset = bytes.readUInt32LE(at + 42);
  if (size === U32_MAX || compressed === U32_MAX || offset === U32_MAX) {
    while (extra + 4 <= end) {
      const id = bytes.readUInt16LE(extra);
      const next = extra + 4 + bytes.readUInt16LE(extra + 2);
      check(next <= end, 'truncated ZIP extra field');
      if (id === 1) {
        let cursor = extra + 4;
        const read = () => {
          check(cursor + 8 <= next, 'short ZIP64 entry');
          const value = u64(bytes, cursor);
          cursor += 8;
          return value;
        };
        if (size === U32_MAX) size = read();
        if (compressed === U32_MAX) compressed = read();
        if (offset === U32_MAX) offset = read();
        break;
      }
      extra = next;
    }
  }
  return { compressed, size, offset };
}

function read3mfParts(input, modelsOnly = false) {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const { count, start, limit } = directory(bytes);
  const files = Object.create(null);
  const wanted = modelsOnly ? /\.model$/i : /\.(model|config|rels)$/i;
  let total = 0;
  let at = start;
  for (let i = 0; i < count; i++) {
    check(at + 46 <= limit && bytes.readUInt32LE(at) === 0x02014b50, 'bad central entry');
    const nameEnd = at + 46 + bytes.readUInt16LE(at + 28);
    const extraEnd = nameEnd + bytes.readUInt16LE(at + 30);
    const next = extraEnd + bytes.readUInt16LE(at + 32);
    check(next <= limit, 'truncated central entry');
    const name = bytes.toString('utf8', at + 46, nameEnd);
    if (wanted.test(name)) {
      const { size, compressed, offset } = entrySizes(bytes, at, nameEnd, extraEnd);
      total += size;
      check(size <= MAX_PART_BYTES && total <= MAX_XML_BYTES, 'expanded XML exceeds the preview budget');
      check(offset + 30 <= start && bytes.readUInt32LE(offset) === 0x04034b50, 'bad local header');
      const method = bytes.readUInt16LE(at + 10);
      check(((bytes.readUInt16LE(at + 8) | bytes.readUInt16LE(offset + 6)) & 1) === 0, 'encrypted XML');
      check(bytes.readUInt16LE(offset + 8) === method && (method === 0 || method === 8), 'unsupported compression');
      const data = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28);
      check(data <= start && compressed <= start - data, 'truncated XML data');
      const encoded = bytes.subarray(data, data + compressed);
      const part = method === 0 ? encoded : inflateRawSync(encoded, {
        maxOutputLength: Math.max(1, size),
        chunkSize: Math.max(1024, Math.min(1024 * 1024, size + 1))
      });
      check(part.length === size, 'incorrect XML length');
      check(crc32(part) === bytes.readUInt32LE(at + 16), 'XML checksum mismatch');
      files[name] = part;
    }
    at = next;
  }
  return files;
}

module.exports = { read3mfParts };
