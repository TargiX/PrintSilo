'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { zipSync, strToU8, unzipSync, strFromU8 } = require('fflate');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readBedInfo, parsePolygon, parseIniConfig } = require('../printsilo-bed-main');

function write3mf(entries) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bed-')), 'model.3mf');
  const zip = {};
  Object.entries(entries).forEach(([name, text]) => { zip[name] = strToU8(text); });
  fs.writeFileSync(file, Buffer.from(zipSync(zip)));
  return file;
}

test('polygon and ini parsing', () => {
  assert.deepStrictEqual(parsePolygon(['0x0', '256x0', '256x256', '0x256']), [[0, 0], [256, 0], [256, 256], [0, 256]]);
  assert.deepStrictEqual(parsePolygon('0x0,250x0,250x210,0x210')[2], [250, 210]);
  assert.strictEqual(parsePolygon(['0x0']), null);
  assert.strictEqual(parseIniConfig('; bed_shape = 0x0,250x0\n; printer_model = MK4S').printer_model, 'MK4S');
});

test('Bambu project settings with plates and excluded area', () => {
  const file = write3mf({
    'Metadata/project_settings.config': JSON.stringify({
      printer_model: 'Bambu Lab P1S',
      printable_area: ['0x0', '256x0', '256x256', '0x256'],
      printable_height: '250',
      curr_bed_type: 'Textured PEI Plate',
      bed_exclude_area: ['0x0', '18x0', '18x28', '0x28']
    }),
    'Metadata/model_settings.config': '<config><plate></plate><plate></plate><plate></plate></config>'
  });
  const bed = readBedInfo(file, unzipSync, strFromU8);
  assert.strictEqual(bed.source, 'bambu');
  assert.strictEqual(bed.printerModel, 'Bambu Lab P1S');
  assert.deepStrictEqual([bed.width, bed.depth, bed.height], [256, 256, 250]);
  assert.strictEqual(bed.bedType, 'Textured PEI Plate');
  assert.strictEqual(bed.plates, 3);
  assert.ok(Array.isArray(bed.exclude));
});

test('PrusaSlicer config with offset origin', () => {
  const file = write3mf({
    'Metadata/Slic3r_PE.config': '; bed_shape = 5x0,215x0,215x220,5x220\n; max_print_height = 270\n; printer_model = ENDER3S1\n'
  });
  const bed = readBedInfo(file, unzipSync, strFromU8);
  assert.strictEqual(bed.source, 'prusa');
  assert.deepStrictEqual([bed.originX, bed.width, bed.depth, bed.height], [5, 210, 220, 270]);
});

test('no slicer settings, zip entries and other files give null', () => {
  assert.strictEqual(readBedInfo(write3mf({ '3D/3dmodel.model': '<model/>' }), unzipSync, strFromU8), null);
  assert.strictEqual(readBedInfo('/x/a.zip::b.3mf', unzipSync, strFromU8), null);
  assert.strictEqual(readBedInfo('/x/a.stl', unzipSync, strFromU8), null);
});

/** The renderer part on a page without a window: a model of 40 mm cubes at the given places. */
async function bedUnder(places, plates) {
  const THREE = require('../vendor/three.min.js');
  const context2d = new Proxy({}, { get: () => () => {}, set: () => true });
  const listeners = {};
  const model = new THREE.Group();
  places.forEach(([x, y]) => {
    const cube = new THREE.Mesh(new THREE.BoxGeometry(40, 40, 40));
    cube.position.set(x, y, 20);
    model.add(cube);
  });
  model.quaternion.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
  const scene = new THREE.Scene();
  scene.add(model);
  const window = {
    THREE,
    PreviewSceneApi: { model, scene, camera: new THREE.PerspectiveCamera(45, 2), studioObjects: [], filePath: '/x/a.3mf' },
    electron: { invoke: async () => ({ source: 'bambu', printerModel: 'P1S', originX: 0, originY: 0, width: 256, depth: 256, height: 250, plates }), getAllPrinters: async () => [] },
    localStorage: { getItem: () => null, setItem: () => {} },
    addEventListener: (name, run) => { listeners[name] = run; }
  };
  const caption = {};
  const document = {
    getElementById: (id) => (id === 'ps-bed-caption' ? caption : null),
    querySelector: () => null,
    createElement: () => ({ getContext: () => context2d })
  };
  const source = fs.readFileSync(path.join(__dirname, '../printsilo-bed.js'), 'utf8');
  new Function('window', 'document', 'THREE', source)(window, document, THREE);
  await window.PrintSiloPrintBed.refresh({ frame: true });
  const root = scene.children.find((child) => child.name === 'printsilo-print-bed-root');
  const camera = window.PreviewSceneApi.camera;
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  const inPicture = places.every(([x, y]) => {
    const p = model.localToWorld(new THREE.Vector3(x, y, 20)).project(camera);
    return Math.abs(p.x) < 1 && Math.abs(p.y) < 1;
  });
  return { plates: root.userData.bed.plates, mode: root.userData.mode, caption: caption.textContent, inPicture };
}

test('a part beside the plates does not take the plates away', async () => {
  const on = [[128, 128], [416, 91], [133, -220]]; // the plates stand 307.2 mm apart
  const all = await bedUnder(on, 3);
  assert.deepStrictEqual([all.mode, all.plates, all.inPicture], ['saved', 3, true]);
  assert.ok(!/beside|fit/.test(all.caption), all.caption);
  const stray = await bedUnder([...on, [630, 185]], 3);
  assert.deepStrictEqual([stray.mode, stray.plates, stray.inPicture], ['saved', 3, true]);
  assert.match(stray.caption, /3 plates · 1 part beside the plates$/);
  const edge = await bedUnder([[128, 128], [250, 128]], 1);
  assert.match(edge.caption, /does not fit on this bed$/);
  const nowhere = await bedUnder([[-900, -900]], 1);
  assert.strictEqual(nowhere.mode, 'centered');
});
