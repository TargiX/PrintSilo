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
