/**
 * PrintSilo: updates itself. Main process only:
 *   require('./printsilo-update').installMain(require('electron'), { beforeQuit })
 *
 * It looks at the GitHub releases of the fork at startup and every six hours, downloads a
 * newer version in the background and installs it on "Restart" (Mac and Windows: also when
 * the app is closed). electron-updater does the download, compares the checksum and swaps
 * the app; on a Mac the system also compares the signature. The window's part is in
 * printsilo-update-ui.js.
 *
 * Which release fits is decided here and not by electron-updater: Mac releases and Windows
 * and Linux betas come out one without the other, so the newest release may have nothing
 * for this system. Betas are offered to betas only.
 *
 * Where the app cannot replace itself (opened from the disk image, a folder without write
 * access, an unpacked copy), and after two failed tries, it links to the download page.
 * Development runs and server mode never update.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const REPO = 'TargiX/PrintSilo';
const FIRST_CHECK_MS = 8 * 1000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const MAX_TRIES = 2;

// What a release must have: the list of files for electron-updater, and the file itself.
const FILES = {
  darwin: { list: 'latest-mac.yml', pack: /\.zip$/i, byHand: /\.dmg$/i },
  win32: { list: 'latest.yml', pack: /\.exe$/i, byHand: /\.exe$/i },
  linux: { list: 'latest-linux.yml', pack: /\.(AppImage|deb)$/i, byHand: /\.(AppImage|deb)$/i }
};

/** "v3.1.2-beta.1" -> { numbers: [3, 1, 2], beta: ['beta', 1] }; null for anything else. */
function parseVersion(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9a-z.-]+))?$/i.exec(String(text || '').trim());
  if (!match) return null;
  return {
    numbers: match.slice(1, 4).map(Number),
    beta: match[4] ? match[4].split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part)) : null
  };
}

/** Above zero when a is newer. A beta is older than the release with the same number. */
function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x.numbers[i] !== y.numbers[i]) return x.numbers[i] - y.numbers[i];
  if (!x.beta || !y.beta) return (x.beta ? 0 : 1) - (y.beta ? 0 : 1);
  for (let i = 0; i < Math.max(x.beta.length, y.beta.length); i++) {
    const [p, q] = [x.beta[i], y.beta[i]];
    if (p === q) continue;
    if (p === undefined || q === undefined) return p === undefined ? -1 : 1;
    if (typeof p === typeof q) return p < q ? -1 : 1;
    return typeof p === 'number' ? -1 : 1;
  }
  return 0;
}

/**
 * The newest release for this system that is newer than the running version, or null.
 * `itself` is false when the release has only files to install by hand.
 */
function pickRelease(releases, { platform, current }) {
  const files = FILES[platform];
  const running = parseVersion(current);
  if (!files || !running || !Array.isArray(releases)) return null;
  let best = null;
  for (const release of releases) {
    const version = String((release && release.tag_name) || '').replace(/^v/i, '');
    const parsed = parseVersion(version);
    if (!parsed || release.draft) continue;
    if ((release.prerelease || parsed.beta) && !running.beta) continue;
    if (compareVersions(version, best ? best.version : current) <= 0) continue;
    const names = (release.assets || []).map((asset) => asset.name);
    const itself = names.includes(files.list) && names.some((name) => files.pack.test(name));
    if (!itself && !names.some((name) => files.byHand.test(name))) continue;
    best = { version, tag: release.tag_name, itself };
  }
  return best;
}

/** How this copy of the app can be replaced: 'mac', 'nsis', 'appimage', 'deb', or null. */
function installKind({ platform, execPath, resourcesPath, env = {} }) {
  const writable = (folder) => {
    try { fs.accessSync(folder, fs.constants.W_OK); return true; } catch (_) { return false; }
  };
  if (platform === 'darwin') {
    const bundle = path.resolve(execPath, '..', '..', '..');
    // macOS runs a freshly downloaded app from a read-only copy until it is moved.
    if (bundle.includes('/AppTranslocation/')) return null;
    return writable(bundle) && writable(path.dirname(bundle)) ? 'mac' : null;
  }
  if (platform === 'win32') {
    return fs.existsSync(path.join(path.dirname(execPath), 'Uninstall PrintSilo.exe')) ? 'nsis' : null;
  }
  if (platform === 'linux') {
    if (env.APPIMAGE) return writable(path.dirname(env.APPIMAGE)) ? 'appimage' : null;
    try {
      return fs.readFileSync(path.join(resourcesPath, 'package-type'), 'utf8').trim() === 'deb' ? 'deb' : null;
    } catch (_) { return null; }
  }
  return null;
}

/** Checks of the update itself serve the files from this computer; no other address is taken. */
function testServer(env) {
  const match = /^http:\/\/127\.0\.0\.1:\d+$/.exec(env.PRINTSILO_UPDATE_SERVER || '');
  return match ? match[0] : null;
}

/**
 * The steps from "checking" to "ready", without Electron so they can be tested.
 * status: idle, checking, available, downloading, ready, installing, byhand.
 */
function createUpdater({ platform, current, kind, server, readSettings, writeSettings, fetchReleases, loadUpdater, restart, beforeQuit, notify, log = console }) {
  let state = { status: 'idle', version: null, percent: 0, current, asked: false };
  let release = null;
  let updater = null;
  // Closing the app to install must not leave a half-written backup, nor a queue of prompts.
  const onQuit = kind === 'mac' || kind === 'nsis';

  // `message` is said once, with the change it belongs to; it is not part of the state.
  const set = (change, message = null) => { state = { ...state, ...change }; notify({ ...state, message }); return state; };
  const save = (change) => { const settings = { ...readSettings(), ...change }; writeSettings(settings); return settings; };
  const automatic = () => readSettings().auto !== false;

  // Tries are counted when an install starts and dropped once the new version runs.
  const tries = (version) => { const t = readSettings().tries; return t && t.version === version ? t.count : 0; };
  const countTry = () => save({ tries: { version: release.version, count: tries(release.version) + 1 } });
  const usable = () => Boolean(kind) && release.itself && tries(release.version) < MAX_TRIES;
  function forgetOldTries() {
    const t = readSettings().tries;
    if (t && compareVersions(t.version, current) <= 0) save({ tries: undefined });
  }

  function failed(error, asked) {
    log.error('[PrintSilo update]', error && (error.stack || error.message || error));
    if (state.status === 'installing') {
      if (kind === 'deb') { // the password was not given: nothing has changed, the app stays open
        set({ status: 'ready' }, 'The update was not installed.');
      } else { // the app has already put its work away
        restart();
      }
      return;
    }
    // A file that arrived but was refused (signature, checksum) will not get better.
    if (state.status === 'downloading' && state.percent >= 100) set({ status: 'byhand', asked: false });
    else set({ status: 'available', asked: false }, asked ? 'Could not download the update. Check the connection and try again.' : null);
  }

  function prepare() {
    if (updater) return updater;
    updater = loadUpdater();
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = onQuit;
    updater.autoRunAppAfterInstall = true;
    updater.allowDowngrade = false;
    updater.disableWebInstaller = true;
    // The Windows installer is one packed block: there is nothing to download in parts.
    updater.disableDifferentialDownload = platform === 'win32';
    updater.logger = { info() {}, debug() {}, warn: (m) => log.warn('[PrintSilo update]', m), error: (m) => log.warn('[PrintSilo update]', m) };
    updater.on('download-progress', (p) => {
      const percent = Math.floor(p.percent);
      if (state.status === 'downloading' && percent !== state.percent) set({ percent });
    });
    updater.on('error', (error) => { if (state.status === 'installing' || state.status === 'downloading') failed(error, state.asked); });
    return updater;
  }

  /** Downloads the release that was found. `asked`: the user is waiting for it. */
  async function download(asked = false) {
    if (asked && state.status === 'downloading') return set({ asked });
    if (!release || !['available', 'checking'].includes(state.status)) return state;
    set({ status: 'downloading', percent: 0, asked });
    try {
      const u = prepare();
      u.setFeedURL({
        provider: 'generic',
        url: server ? `${server}/download/${release.tag}` : `https://github.com/${REPO}/releases/download/${release.tag}`,
        channel: 'latest',
        useMultipleRangeRequest: false
      });
      const found = await u.checkForUpdates();
      if (!found || !found.updateInfo || found.updateInfo.version !== release.version) {
        throw new Error(`The file list of ${release.tag} is for ${found && found.updateInfo && found.updateInfo.version}`);
      }
      await u.downloadUpdate();
      await u.staged; // Mac: the system has unpacked the update and accepted its signature
      if (state.status === 'downloading') set({ status: 'ready', percent: 100 });
    } catch (error) {
      if (state.status === 'downloading') failed(error, state.asked);
    }
    return state;
  }

  /**
   * Looks for a newer release; the download goes on after this returns. `asked`: from the
   * menu, so there is an answer even when nothing is new.
   */
  async function check(asked = false) {
    if (asked && state.status === 'downloading') return set({ asked });
    if (!['idle', 'available', 'byhand'].includes(state.status)) return state;
    const before = state.status;
    set({ status: 'checking' });
    let found;
    try {
      found = pickRelease(await fetchReleases(), { platform, current });
    } catch (error) {
      log.warn('[PrintSilo update] Check failed:', error && error.message);
      return set({ status: before }, asked ? 'Could not check for updates. Check the connection and try again.' : null);
    }
    release = found;
    if (!release) return set({ status: 'idle', version: null }, asked ? `PrintSilo ${current} is the newest version.` : null);
    state.version = release.version;
    if (!usable()) return set({ status: 'byhand' });
    if (!automatic()) return set({ status: 'available' });
    download(asked);
    return state;
  }

  async function install() {
    if (state.status !== 'ready') return state;
    set({ status: 'installing' });
    if (kind !== 'deb') countTry(); // a refused password is not a broken update
    try {
      // The Windows installer and the new AppImage start before this app is gone: backups
      // are finished first. For a .deb the password comes first; it may be refused.
      if (kind !== 'deb') await beforeQuit();
      updater.quitAndInstall(true, true);
    } catch (error) {
      failed(error, true);
    }
    return state;
  }

  return {
    check, download, install,
    state: () => ({ ...state, auto: automatic(), can: Boolean(kind) }),
    page: () => `https://github.com/${REPO}/releases/${release ? `tag/${release.tag}` : 'latest'}`,
    setAutomatic(on) {
      save({ auto: Boolean(on) });
      if (on && state.status === 'available') download(false);
    },
    start: forgetOldTries,
    closing() { if (state.status === 'ready' && onQuit) countTry(); }
  };
}

let handling = false;

function installMain(electron, { beforeQuit = async () => {} } = {}) {
  const { app, ipcMain, net, shell, BrowserWindow } = electron || {};
  if (!app || !ipcMain) return;
  if (process.argv.includes('--server') || process.argv.includes('--scheduled-backup')) return;
  if (!app.isPackaged) {
    // The desktop UI still asks whether the update control is available.
    ipcMain.handle('printsilo-update-state', () => ({ status: 'idle', can: false, auto: false }));
    return;
  }
  handling = true;

  const file = path.join(app.getPath('userData'), 'printsilo-update.json');
  const readSettings = () => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch (_) { return {}; }
  };
  const writeSettings = (settings) => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(settings, null, 2));
    } catch (e) { console.warn('[PrintSilo update] could not save settings:', e.message); }
  };

  const tell = (state) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('printsilo-update', state);
    }
  };

  const server = testServer(process.env);
  const kind = installKind({ platform: process.platform, execPath: process.execPath, resourcesPath: process.resourcesPath, env: process.env });
  const updates = createUpdater({
    platform: process.platform,
    current: app.getVersion(),
    kind,
    server,
    readSettings,
    writeSettings,
    async fetchReleases() {
      const url = server ? `${server}/releases` : `https://api.github.com/repos/${REPO}/releases?per_page=30`;
      const res = await net.fetch(url, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      return res.json();
    },
    loadUpdater() {
      const { autoUpdater } = require('electron-updater');
      if (process.platform === 'darwin') {
        const native = electron.autoUpdater;
        autoUpdater.staged = new Promise((resolve, reject) => {
          native.once('update-downloaded', resolve);
          native.once('error', reject);
        });
        autoUpdater.staged.catch(() => {});
      }
      return autoUpdater;
    },
    async beforeQuit() {
      await beforeQuit();
      // The new AppImage starts while this app is still closing; it would take it for a
      // second window and quit.
      if (kind === 'appimage') app.releaseSingleInstanceLock();
    },
    restart() {
      app.relaunch(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE } : undefined);
      app.quit();
    },
    notify: tell
  });

  ipcMain.handle('printsilo-update-state', () => updates.state());
  ipcMain.handle('printsilo-update-download', () => updates.download(true));
  ipcMain.handle('printsilo-update-install', () => updates.install());
  ipcMain.handle('printsilo-update-auto', (_event, on) => updates.setAutomatic(on));
  ipcMain.handle('printsilo-update-page', () => shell.openExternal(updates.page()));

  app.on('quit', () => updates.closing());
  app.whenReady().then(() => {
    updates.start();
    setTimeout(() => updates.check(), server ? 1000 : FIRST_CHECK_MS);
    setInterval(() => updates.check(), CHECK_EVERY_MS);
  });
  module.exports.checkNow = async () => {
    await updates.check(true);
    tell({ ...updates.state(), look: true });
  };
}

module.exports = {
  installMain, createUpdater, pickRelease, compareVersions, installKind, testServer,
  /** True when this module offers updates, so the older "Update Available" question stays quiet. */
  handles: () => handling,
  checkNow: null
};
