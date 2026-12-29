'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fflate = require('fflate');
const { namesColors } = require('../printsilo-pictures-main');

const pack = (files) => fflate.zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, fflate.strToU8(text)])));

test('a 3MF is drawn in color only when the slicer saved filament colors in it', () => {
  const bambu = (settings) => pack({ '3D/3dmodel.model': '<model/>', 'Metadata/project_settings.config': JSON.stringify(settings) });
  assert.equal(namesColors(bambu({ filament_colour: ['#FF6A3D', '#FFFFFF'] }), fflate), true);
  assert.equal(namesColors(bambu({ filament_colour: [] }), fflate), false);
  assert.equal(namesColors(bambu({ filament_colour: [''] }), fflate), false);
  assert.equal(namesColors(pack({ 'Metadata/Slic3r_PE.config': '; extruder_colour = #FF8000;#DB5182\n' }), fflate), true);
  assert.equal(namesColors(pack({ 'Metadata/Slic3r_PE.config': '; filament_colour = \n; layer_height = 0.2\n' }), fflate), false);
  assert.equal(namesColors(pack({ '3D/3dmodel.model': '<model/>' }), fflate), false);
  assert.equal(namesColors(pack({ 'Metadata/project_settings.config': 'not json' }), fflate), false);
});
