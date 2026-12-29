'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { databaseDir, seedFromPrintventory } = require('../printsilo-paths');
const { releaseVersion } = require('../brand');
const scheduledBackup = require('../scheduled-backup');

function machine(platform) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'printsilo-paths-'));
  const appData = path.join(root, 'Roaming');
  return { root, platform, appData, userData: path.join(appData, 'PrintSilo'), localAppData: platform === 'win32' ? path.join(root, 'Local') : undefined };
}
function put(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
const read = (file) => fs.readFileSync(file, 'utf8');

test('Windows: own database folder, Printventory library copied and left as it was', () => {
  const m = machine('win32');
  const legacyDb = path.join(m.localAppData, 'Printventory', 'data', 'printventory.db');
  put(legacyDb, 'library');
  put(path.join(m.localAppData, 'Printventory', 'data', 'backup', 'printventory.db'), 'old');
  put(path.join(m.appData, 'printventory', 'Local Storage', 'x'), 'state');
  put(path.join(m.appData, 'printventory', 'GPUCache', 'x'), 'cache');

  const dir = databaseDir(m);
  assert.strictEqual(dir, path.join(m.localAppData, 'PrintSilo', 'data'));
  assert.strictEqual(seedFromPrintventory(m), path.dirname(legacyDb));
  assert.strictEqual(read(path.join(dir, 'printventory.db')), 'library');
  assert.strictEqual(read(path.join(m.userData, 'Local Storage', 'x')), 'state');
  assert.ok(!fs.existsSync(path.join(dir, 'backup')));
  assert.ok(!fs.existsSync(path.join(m.userData, 'GPUCache')));

  // Changes in PrintSilo stay in PrintSilo, and later launches do not copy again.
  fs.writeFileSync(path.join(dir, 'printventory.db'), 'changed');
  assert.strictEqual(seedFromPrintventory(m), null);
  assert.strictEqual(read(path.join(dir, 'printventory.db')), 'changed');
  assert.strictEqual(read(legacyDb), 'library');
  fs.rmSync(m.root, { recursive: true });
});

test('macOS: one folder for everything, as before', () => {
  const m = machine('darwin');
  put(path.join(m.appData, 'printventory', 'data', 'printventory.db'), 'library');
  assert.strictEqual(seedFromPrintventory(m), path.join(m.appData, 'printventory'));
  assert.strictEqual(read(path.join(m.userData, 'data', 'printventory.db')), 'library');
  fs.rmSync(m.root, { recursive: true });
});

test('no Printventory: nothing to copy', () => {
  const m = machine('win32');
  assert.strictEqual(seedFromPrintventory(m), null);
  fs.rmSync(m.root, { recursive: true });
});

test('Windows hears about a release only when it has an installer', () => {
  const mac = { tag_name: 'v3.1.0', assets: [{ name: 'PrintSilo-3.1.0-universal.dmg' }] };
  const both = { tag_name: 'v3.1.0', assets: [...mac.assets, { name: 'PrintSilo-Setup-3.1.0.exe' }] };
  assert.strictEqual(releaseVersion(mac, 'darwin'), '3.1.0');
  assert.strictEqual(releaseVersion(mac, 'win32'), null);
  assert.strictEqual(releaseVersion(both, 'win32'), '3.1.0');
  assert.strictEqual(releaseVersion({}, 'darwin'), null);
});

test('the Windows backup task is not the one Printventory uses', () => {
  assert.strictEqual(scheduledBackup.WINDOWS_TASK_NAME, 'PrintSilo\\Database Backup');
});
