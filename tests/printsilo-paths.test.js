'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { databaseDir, seedFromPrintventory } = require('../printsilo-paths');
const { releaseVersion } = require('../brand');
const scheduledBackup = require('../scheduled-backup');
const { launchEnv } = require('../slicer-launch');
const { detectInstalledSlicers } = require('../slicer-detect');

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

test('Windows and Linux hear about a release only when it has a file for them', () => {
  const mac = { tag_name: 'v3.1.0', assets: [{ name: 'PrintSilo-3.1.0-universal.dmg' }] };
  const both = { tag_name: 'v3.1.0', assets: [...mac.assets, { name: 'PrintSilo-Setup-3.1.0.exe' }] };
  assert.strictEqual(releaseVersion(mac, 'darwin'), '3.1.0');
  assert.strictEqual(releaseVersion(mac, 'win32'), null);
  assert.strictEqual(releaseVersion(both, 'win32'), '3.1.0');
  assert.strictEqual(releaseVersion(both, 'linux'), null);
  assert.strictEqual(releaseVersion({ tag_name: 'v3.1.0', assets: [{ name: 'PrintSilo-3.1.0-x86_64.AppImage' }] }, 'linux'), '3.1.0');
  assert.strictEqual(releaseVersion({}, 'darwin'), null);
});

test('the Windows backup task is not the one Printventory uses', () => {
  assert.strictEqual(scheduledBackup.WINDOWS_TASK_NAME, 'PrintSilo\\Database Backup');
});

test('Linux: own backup unit, started from the AppImage file and not from its mount', () => {
  assert.strictEqual(scheduledBackup.SYSTEMD_UNIT_NAME, 'printsilo-backup');
  assert.strictEqual(scheduledBackup.linuxExePath({ APPIMAGE: '/home/a/PrintSilo.AppImage' }, '/tmp/.mount_x/printsilo'), '/home/a/PrintSilo.AppImage');
  assert.strictEqual(scheduledBackup.linuxExePath({}, '/opt/PrintSilo/printsilo.bin'), '/opt/PrintSilo/printsilo');
});

test('a slicer does not inherit paths into the AppImage mount', () => {
  const env = launchEnv({ APPDIR: '/tmp/.mount_x', APPIMAGE: '/a', PATH: '/tmp/.mount_x:/tmp/.mount_x/usr/sbin:/usr/bin', LD_LIBRARY_PATH: '/tmp/.mount_x/usr/lib:', HOME: '/home/a' });
  assert.deepStrictEqual(env, { PATH: '/usr/bin', HOME: '/home/a' });
  const plain = { PATH: '/usr/bin' };
  assert.strictEqual(launchEnv(plain), plain);
});

test('Linux: finds AppImages lying in the home folders, and Flatpaks', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'printsilo-home-'));
  put(path.join(home, 'Applications', 'Bambu_Studio_ubuntu-24.04_PR-8583.AppImage'), '');
  put(path.join(home, 'Downloads', 'notes.AppImage'), '');
  put(path.join(home, '.local', 'share', 'flatpak', 'exports', 'bin', 'com.orcaslicer.OrcaSlicer'), '');
  const names = detectInstalledSlicers({ platform: 'linux', home, env: {}, scanRoots: [] }).map((s) => s.name);
  assert.ok(names.includes('Bambu Studio') && names.includes('OrcaSlicer'), names.join());
  fs.rmSync(home, { recursive: true });
});

test('Linux: the program passes --no-sandbox and keeps arguments, also through a link', { skip: process.platform === 'win32' }, () => {
  const { wrapLinuxBinary } = require('../scripts/after-pack-linux-sandbox');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printsilo wrap-'));
  fs.writeFileSync(path.join(dir, 'printsilo'), '#!/bin/sh\nprintf "%s|" "$@"\n', { mode: 0o755 });
  wrapLinuxBinary(dir, 'printsilo');
  fs.symlinkSync(path.join(dir, 'printsilo'), path.join(dir, 'link'));
  const out = require('child_process').execFileSync(path.join(dir, 'link'), ['a b', '--x'], { encoding: 'utf8' });
  assert.strictEqual(out, '--no-sandbox|a b|--x|');
  fs.rmSync(dir, { recursive: true });
});
