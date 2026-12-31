#!/usr/bin/env node
'use strict';

const assert = require('assert');
const { classifyStlBuffer, stlBufferIgnoringHeaderMismatch, normalsAreMissing, repairZeroFaceNormals, prepareStlPreviewGeometry } = require('./stl-sanity');

function test(name, fn) {
  try {
    fn();
    console.log(`ok ${name}`);
  } catch (err) {
    console.error(`FAIL ${name}:`, err.message);
    process.exitCode = 1;
  }
}

test('a PNG renamed to stl is rejected before a huge allocation', () => {
  const buf = Buffer.alloc(220);
  buf[0] = 0x89;
  buf[1] = 0x50;
  buf[2] = 0x4e;
  buf[3] = 0x47;
  buf.writeUInt32LE(909454897, 80);
  assert.throws(() => classifyStlBuffer(buf), /does not match the file size/);
});

test('force rewrite uses the bytes on disk instead of a lying triangle count', () => {
  const buf = Buffer.alloc(84 + 50);
  buf.writeUInt32LE(900000, 80);
  assert.throws(() => classifyStlBuffer(buf), /does not match the file size/);
  const fixed = Buffer.from(stlBufferIgnoringHeaderMismatch(buf));
  assert.strictEqual(fixed.readUInt32LE(80), 1);
  assert.strictEqual(classifyStlBuffer(fixed), 'binary');
});

test('a one-triangle binary stl is accepted', () => {
  const buf = Buffer.alloc(84 + 50);
  buf.writeUInt32LE(1, 80);
  assert.strictEqual(classifyStlBuffer(buf), 'binary');
});

test('ascii stl is accepted', () => {
  const text = 'solid test\nfacet normal 0 0 0\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid test\n';
  assert.strictEqual(classifyStlBuffer(Buffer.from(text)), 'ascii');
});

test('a buffer of only zero normals counts as missing', () => {
  assert.strictEqual(normalsAreMissing(new Float32Array(27)), true);
  const ok = new Float32Array(27);
  ok[0] = 1;
  assert.strictEqual(normalsAreMissing(ok), false);
});

test('zero face normals are rebuilt from vertex winding', () => {
  const positions = new Float32Array([
    0, 0, 0, 1, 0, 0, 0, 1, 0,
    0, 0, 0, 0, 1, 0, 0, 0, 1
  ]);
  const normals = new Float32Array(18);
  normals.set([0, 1, 0, 0, 1, 0, 0, 1, 0], 9);
  assert.strictEqual(repairZeroFaceNormals(positions, normals), 1);
  assert.ok(Math.abs(normals[0]) < 1e-6);
  assert.ok(Math.abs(normals[1]) < 1e-6);
  assert.ok(Math.abs(normals[2] - 1) < 1e-6);
  assert.ok(Math.abs(normals[8] - 1) < 1e-6);
  assert.strictEqual(normals[10], 1);
  assert.strictEqual(normals[11], 0);
});

test('preview normals and bounds match Three exactly, including degenerate faces and tiny coordinates', () => {
  const THREE = require('./vendor/three.min.js');
  const positions = [
    0, -0, 0, 1, 0, 0, 0, 1, 0,
    2, 3, 4, 2, 3, 4, 2, 3, 4,
    0, 0, 0, 1e-17, 1e-13, -1e-13, 0, 0, 1e-14
  ];
  for (let i = 0; i < 9 * 250; i++) positions.push(Math.sin(i * 2.1) * (i % 50));
  const stl = new THREE.BufferGeometry();
  stl.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  stl.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(positions.length).fill(7), 3));
  for (const indexed of [false, true]) {
    if (indexed) stl.setIndex([0, 1, 2, 1, 3, 4]);
    const expected = stl.clone();
    expected.computeVertexNormals();
    expected.computeBoundingBox();
    expected.computeBoundingSphere();
    prepareStlPreviewGeometry(stl, THREE);
    assert.deepStrictEqual(new Uint32Array(stl.attributes.normal.array.buffer),
      new Uint32Array(expected.attributes.normal.array.buffer));
    assert.deepStrictEqual(stl.boundingBox, expected.boundingBox);
    assert.deepStrictEqual(stl.boundingSphere, expected.boundingSphere);
    assert.deepStrictEqual(stl.attributes.position.array, expected.attributes.position.array);
  }
});
