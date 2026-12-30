'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fflate = require('fflate');
const { namesColors, besideAdded } = require('../printsilo-pictures-main');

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

test('a drawn picture takes the place of a drawn one and never of an added one', () => {
  const drawn = (tail) => {
    const head = Buffer.alloc(60);
    head.write('RIFF', 0, 'latin1'); head.write('WEBPVP8X', 8, 'latin1');
    head[20] = 16; head.writeUIntLE(499, 24, 3); head.writeUIntLE(499, 27, 3);
    return `data:image/webp;base64,${head.toString('base64')}${tail}`;
  };
  const [old, fresh, hand] = [drawn('AAAA'), drawn('BBBB'), 'data:image/jpeg;base64,/9j/hand'];
  assert.equal(besideAdded(old, fresh, 'a.stl'), fresh);
  assert.equal(besideAdded(null, fresh, 'a.stl'), fresh);
  assert.equal(besideAdded(`${hand}::${old}`, fresh, 'a.stl'), `${hand}::${fresh}`);
  assert.equal(besideAdded(`${old}::${hand}`, fresh, 'a.stl'), `${fresh}::${hand}`);
  assert.equal(besideAdded(hand, fresh, 'a.stl'), `${hand}::${fresh}`);
  assert.equal(besideAdded(hand, fresh, 'a.3mf'), `${fresh}::${hand}`);
  assert.equal(besideAdded(`${hand}::${old}`, '3d.png', 'a.stl'), `${hand}::${old}`, 'could not be drawn');
  assert.equal(besideAdded(old, `${hand}::${old}`, 'a.stl'), `${hand}::${old}`, 'a whole new set');
  assert.equal(besideAdded(old, hand, 'a.stl'), hand, 'chosen on purpose');
});
