'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { compareVersions, pickRelease, installKind, testServer, createUpdater } = require('../printsilo-update');
const { checkFolder } = require('../scripts/update-files');

const release = (tag, names, more = {}) => ({ tag_name: tag, prerelease: /-/.test(tag), draft: false, assets: names.map((name) => ({ name })), ...more });
const MAC = ['latest-mac.yml', 'PrintSilo-universal.dmg', 'PrintSilo-universal-mac.zip'];
const PC = ['latest.yml', 'PrintSilo-Setup.exe', 'latest-linux.yml', 'PrintSilo.AppImage', 'PrintSilo.deb'];

test('development startup answers the sidebar without starting the updater', () => {
  const handlers = new Map();
  const updates = require('../printsilo-update');
  updates.installMain({ app: { isPackaged: false }, ipcMain: { handle: (key, cb) => handlers.set(key, cb) } });
  assert.deepStrictEqual([...handlers.keys()], ['printsilo-update-state']);
  assert.strictEqual(handlers.get('printsilo-update-state')().can, false);
  assert.strictEqual(updates.handles(), false);
});

test('versions: numbers count, a beta comes before its release', () => {
  const order = ['3.1.1', '3.1.2-beta.1', '3.1.2-beta.2', '3.1.2-beta.10', '3.1.2', '3.2.0', '10.0.0'];
  for (let i = 0; i < order.length; i++) {
    for (let j = 0; j < order.length; j++) assert.strictEqual(Math.sign(compareVersions(order[i], `v${order[j]}`)), Math.sign(i - j), `${order[i]} ${order[j]}`);
  }
});

test('a release fits only with files for this system', () => {
  const releases = [release('v3.1.4', MAC), release('v3.1.3', [...MAC, ...PC]), release('v3.1.2', MAC)];
  assert.deepStrictEqual(pickRelease(releases, { platform: 'darwin', current: '3.1.2' }), { version: '3.1.4', tag: 'v3.1.4', itself: true });
  assert.strictEqual(pickRelease(releases, { platform: 'win32', current: '3.1.2-beta.1' }).version, '3.1.3');
  assert.strictEqual(pickRelease(releases, { platform: 'win32', current: '3.1.3' }), null);
});

test('betas are offered to betas only, drafts to nobody', () => {
  const releases = [release('v3.1.4-beta.1', PC), release('v3.1.5', PC, { draft: true }), release('v3.1.3', PC), release('v3.1.6', PC, { prerelease: true })];
  assert.strictEqual(pickRelease(releases, { platform: 'linux', current: '3.1.2' }).version, '3.1.3');
  assert.strictEqual(pickRelease(releases, { platform: 'linux', current: '3.1.2-beta.1' }).version, '3.1.6');
});

test('a Mac release without the zip is installed by hand', () => {
  const old = [release('v3.1.4', ['latest-mac.yml', 'PrintSilo-universal.dmg'])];
  assert.strictEqual(pickRelease(old, { platform: 'darwin', current: '3.1.2' }).itself, false);
  assert.strictEqual(pickRelease([release('v3.1.4', ['notes.txt'])], { platform: 'darwin', current: '3.1.2' }), null);
  assert.strictEqual(pickRelease({ message: 'rate limit' }, { platform: 'darwin', current: '3.1.2' }), null);
});

test('only a copy that can be replaced updates itself', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'printsilo-'));
  const bin = path.join(root, 'PrintSilo.app', 'Contents', 'MacOS');
  fs.mkdirSync(bin, { recursive: true });
  assert.strictEqual(installKind({ platform: 'darwin', execPath: path.join(bin, 'PrintSilo') }), 'mac');
  assert.strictEqual(installKind({ platform: 'darwin', execPath: '/private/var/folders/x/AppTranslocation/1/d/PrintSilo.app/Contents/MacOS/PrintSilo' }), null);

  const exe = path.join(root, 'PrintSilo.exe');
  assert.strictEqual(installKind({ platform: 'win32', execPath: exe }), null);
  fs.writeFileSync(path.join(root, 'Uninstall PrintSilo.exe'), '');
  assert.strictEqual(installKind({ platform: 'win32', execPath: exe }), 'nsis');

  const linux = { platform: 'linux', execPath: '/x', resourcesPath: root };
  assert.strictEqual(installKind({ ...linux, env: { APPIMAGE: path.join(root, 'PrintSilo.AppImage') } }), 'appimage');
  assert.strictEqual(installKind({ ...linux, env: {} }), null);
  fs.writeFileSync(path.join(root, 'package-type'), 'deb');
  assert.strictEqual(installKind({ ...linux, env: {} }), 'deb');
});

test('the address for checks is this computer only', () => {
  assert.strictEqual(testServer({ PRINTSILO_UPDATE_SERVER: 'http://127.0.0.1:8123' }), 'http://127.0.0.1:8123');
  for (const url of ['http://127.0.0.1:80@example.com', 'http://example.com:80', 'https://127.0.0.1:1/x', '']) {
    assert.strictEqual(testServer({ PRINTSILO_UPDATE_SERVER: url }), null, url);
  }
});

/* ---------- The steps, with a stand-in for electron-updater ---------- */
class Fake extends EventEmitter {
  constructor(options = {}) { super(); this.options = options; this.calls = []; }
  setFeedURL(feed) { this.feed = feed; }
  async checkForUpdates() { return { updateInfo: { version: this.options.lists || '3.1.3' } }; }
  async downloadUpdate() {
    this.calls.push('download');
    this.emit('download-progress', { percent: this.options.stopsAt || 100 });
    if (this.options.error) { const e = new Error(this.options.error); this.emit('error', e); throw e; }
  }
  quitAndInstall() {
    this.calls.push('install');
    if (this.options.installError) this.emit('error', new Error(this.options.installError));
  }
}
function setUp({ kind = 'mac', platform = 'darwin', settings = {}, releases = [release('v3.1.3', [...MAC, ...PC])], fake = new Fake() } = {}) {
  const seen = [];
  const done = [];
  const store = { ...settings };
  const updates = createUpdater({
    platform, kind, current: '3.1.2', server: null, log: { warn() {}, error() {} },
    readSettings: () => ({ ...store }),
    writeSettings: (next) => { Object.keys(store).forEach((k) => delete store[k]); Object.assign(store, JSON.parse(JSON.stringify(next))); },
    fetchReleases: async () => { if (releases instanceof Error) throw releases; return releases; },
    loadUpdater: () => fake,
    beforeQuit: async () => { fake.calls.push('backup'); },
    restart: () => done.push('restart'),
    notify: (state) => seen.push(state)
  });
  return { updates, fake, seen, done, store, settle: () => new Promise((resolve) => setTimeout(resolve, 20)) };
}

test('found, downloaded in the background, installed on Restart after the backup', async () => {
  const { updates, fake, store, settle } = setUp();
  await updates.check();
  await settle();
  assert.strictEqual(updates.state().status, 'ready');
  assert.strictEqual(fake.feed.url, 'https://github.com/TargiX/PrintSilo/releases/download/v3.1.3');
  assert.strictEqual(fake.autoInstallOnAppQuit, true);
  await updates.install();
  assert.deepStrictEqual(fake.calls, ['download', 'backup', 'install']);
  assert.deepStrictEqual(store.tries, { version: '3.1.3', count: 1 });
  await updates.install(); // a second press does nothing
  assert.strictEqual(fake.calls.length, 3);
});

test('with the switch off it waits for a press', async () => {
  const { updates, fake, settle } = setUp({ settings: { auto: false } });
  await updates.check();
  await settle();
  assert.strictEqual(updates.state().status, 'available');
  assert.deepStrictEqual(fake.calls, []);
  await updates.download(true);
  assert.strictEqual(updates.state().status, 'ready');
});

test('nothing new, or no connection: quiet by itself, an answer when asked', async () => {
  const same = setUp({ releases: [release('v3.1.2', MAC)] });
  await same.updates.check();
  assert.ok(same.seen.every((s) => !s.message));
  await same.updates.check(true);
  assert.match(same.seen.at(-1).message, /3\.1\.2 is the newest/);

  const offline = setUp({ releases: new Error('offline') });
  await offline.updates.check();
  assert.ok(offline.seen.every((s) => !s.message));
  await offline.updates.check(true);
  assert.match(offline.seen.at(-1).message, /Check the connection/);
  assert.strictEqual(offline.updates.state().status, 'idle');
});

test('a broken connection is tried again, a refused file leads to the download page', async () => {
  const broken = setUp({ fake: new Fake({ error: 'socket hang up', stopsAt: 40 }) });
  await broken.updates.check();
  await broken.settle();
  assert.strictEqual(broken.updates.state().status, 'available');
  delete broken.fake.options.error;
  await broken.updates.check();
  await broken.settle();
  assert.strictEqual(broken.updates.state().status, 'ready');

  const refused = setUp({ fake: new Fake({ error: 'sha512 checksum mismatch' }) });
  await refused.updates.check();
  await refused.settle();
  assert.strictEqual(refused.updates.state().status, 'byhand');
  assert.match(refused.updates.page(), /releases\/tag\/v3\.1\.3$/);
});

test('a list of files for another version is not installed', async () => {
  const { updates, fake, settle } = setUp({ fake: new Fake({ lists: '3.1.1' }) });
  await updates.check();
  await settle();
  assert.deepStrictEqual(fake.calls, []);
  assert.notStrictEqual(updates.state().status, 'ready');
});

test('after two failed tries it links to the download page, until a newer version', async () => {
  const again = setUp({ settings: { tries: { version: '3.1.3', count: 2 } } });
  again.updates.start();
  await again.updates.check();
  assert.strictEqual(again.updates.state().status, 'byhand');
  assert.deepStrictEqual(again.fake.calls, []);

  const newer = setUp({ settings: { tries: { version: '3.1.2', count: 2 } } });
  newer.updates.start();
  assert.strictEqual(newer.store.tries, undefined);
});

test('closing the app counts as a try only where it installs', async () => {
  for (const [kind, platform, count] of [['mac', 'darwin', 1], ['nsis', 'win32', 1], ['deb', 'linux', undefined], ['appimage', 'linux', undefined]]) {
    const { updates, fake, store, settle } = setUp({ kind, platform });
    await updates.check();
    await settle();
    updates.closing();
    assert.strictEqual(fake.autoInstallOnAppQuit, count === 1, kind);
    assert.strictEqual(store.tries && store.tries.count, count, kind);
  }
});

test('a refused password leaves the .deb app open, any other failure starts it again', async () => {
  const deb = setUp({ kind: 'deb', platform: 'linux', fake: new Fake({ installError: 'exited with code 126' }) });
  await deb.updates.check();
  await deb.settle();
  await deb.updates.install();
  assert.strictEqual(deb.updates.state().status, 'ready');
  assert.deepStrictEqual(deb.fake.calls, ['download', 'install']);
  assert.match(deb.seen.at(-1).message, /not installed/);
  assert.deepStrictEqual(deb.done, []);

  const mac = setUp({ fake: new Fake({ installError: 'read-only volume' }) });
  await mac.updates.check();
  await mac.settle();
  await mac.updates.install();
  assert.deepStrictEqual(mac.done, ['restart']);
});

test('release files: a changed installer is noticed and can be put right', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'printsilo-'));
  assert.strictEqual(checkFolder(folder).length, 1);
  fs.writeFileSync(path.join(folder, 'PrintSilo-Setup-3.1.3.exe'), 'signed now');
  fs.writeFileSync(path.join(folder, 'latest.yml'), 'version: 3.1.3\nfiles:\n  - url: PrintSilo-Setup-3.1.3.exe\n    sha512: old\n    size: 1\npath: PrintSilo-Setup-3.1.3.exe\nsha512: old\nreleaseDate: "2026-12-30T00:00:00.000Z"\n');
  assert.match(checkFolder(folder)[0], /another checksum/);
  assert.deepStrictEqual(checkFolder(folder, { fix: true }), []);
  assert.deepStrictEqual(checkFolder(folder), []);
  const list = path.join(folder, 'latest.yml');
  fs.writeFileSync(list, fs.readFileSync(list, 'utf8').replace(/ +size: \d+\n/, '')); // as electron-builder writes it on Windows
  assert.deepStrictEqual(checkFolder(folder), []);
});
