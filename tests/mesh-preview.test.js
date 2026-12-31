'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { simplifyForPreview, extractMeshFromXml, extractAllMeshesFast } = require('../threemf-mesh-extract');

test('dense clusters preserve first winding, vertex order, and distinct colliding triangles', () => {
  const vertices = [];
  for (let i = 0; i < 512; i++) vertices.push(i % 8, (i >> 3) % 8, i >> 6);
  const faces = [], expected = [];
  for (let i = 1; i < 511; i++) {
    expected.push(i + 1, 0, i);
    faces.push(i + 1, 0, i, i, 0, i + 1, 0, i, i + 1, i, i, 0);
  }
  const positions = new Float32Array(vertices);
  const result = simplifyForPreview(positions, new Uint32Array(faces), 530);
  assert.equal(result.simplified, true);
  assert.deepEqual(result.positions, positions);
  assert.deepEqual(result.indices, new Uint32Array(expected));
});

test('sparse grids keep isolated vertices, average close ones, and drop collapsed faces', () => {
  const positions = new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10, 0.00002, 0, 0]);
  const faces = new Uint32Array([1, 2, 0, 4, 1, 2, 0, 4, 1, 0, 1, 3]);
  const result = simplifyForPreview(positions, faces, 2);
  assert.deepEqual(result.positions, new Float32Array([0.00001, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10]));
  assert.deepEqual(result.indices, new Uint32Array([1, 2, 0, 0, 1, 3]));
});

test('local vertex indices and paint stay aligned across meshes and XML parts', () => {
  const mesh = attrs => `<mesh><vertices>
    <vertex x="0" y="0" z="0"/><vertex x="1" y="2" z="0"/><vertex x="3" y="0" z="4"/>
    </vertices><triangles><triangle ${attrs}/></triangles></mesh>`;
  const first = mesh('v1="0" v2="2" v3="1"');
  const second = mesh('v2="001"\tv1="2" v3="+0" paint_color="8"');
  const last = mesh('v3="2" v1="0" v2="1"');
  const merged = extractMeshFromXml(first + second + last);
  assert.deepEqual(merged.indices, new Uint32Array([0, 2, 1, 5, 4, 3, 6, 7, 8]));
  assert.deepEqual(merged.paints, new Uint8Array([0, 2, 0]));
  const parts = extractAllMeshesFast([first + second, last]);
  assert.equal(parts.sourceTriangles, 3);
  assert.deepEqual(parts.positions, merged.positions);
  assert.deepEqual(parts.indices, merged.indices);
});
