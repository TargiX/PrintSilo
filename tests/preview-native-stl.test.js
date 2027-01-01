'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { unpack } = require('../stl-worker');
const native = require('../threemf-native').load();
const { prepareStlPreviewGeometry } = require('../stl-sanity');

test('Rust STL matches Three positions, recomputed normals and bounds, including degenerate faces',
  { skip: !native?.stl }, () => {
  global.THREE = require('../vendor/three.min.js');
  require('../vendor/STLLoader');
  const input = Buffer.alloc(84 + 50 * 33);
  input.writeUInt32LE(33,80);
  for (let i=0; i<32; i++) {
    for (let k=0; k<9; k++) input.writeFloatLE(52 * Math.sin(i*9+k), 96+50*i+4*k);
  }
  const geometry = new THREE.STLLoader().parse(input.buffer);
  prepareStlPreviewGeometry(geometry, THREE);
  const data = unpack(input);
  for (const key of ['position', 'normal'])
    assert.deepEqual(data.attributes[key].array, geometry.attributes[key].array);
  assert.deepEqual(data.min, geometry.boundingBox.min.toArray());
  assert.deepEqual(data.max, geometry.boundingBox.max.toArray());
  assert.deepEqual(data.center, geometry.boundingSphere.center.toArray());
  assert.equal(data.radius, geometry.boundingSphere.radius);
  assert.equal(unpack(input.subarray(0,-1)), null);
  input.write('COLOR=');
  assert.equal(unpack(input), null);
  assert.equal(native.stl(input,new Float32Array(1),new Float32Array(1),new Float64Array(10)), -1);
});
