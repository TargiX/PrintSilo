/**
 * Checks on a Mac that a signed PrintSilo replaces itself. Works on copies with their own
 * name and bundle ID, in a home folder of their own, so the installed app is not touched:
 *
 *   node tests/mac-update-check.js <folder for the builds>
 *
 * The copies run from the startup disk: launchd does not start the program that swaps the
 * app from an external one, and asks the user before a new app may write there.
 *
 * 1. Version 98 finds 99, downloads it and is replaced when it is closed; 99 opens the library.
 * 2. Version 98 finds 100, a stand-in that only writes a file: "Restart" swaps and opens it.
 *    The real app must not be the one that opens there: macOS starts it without our folders.
 * 3. A file signed by somebody else is refused, and the app offers the download page.
 */
'use strict';

const assert = require('assert');
const { execFileSync, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const { acceptTerms, startApart } = require('./test-utils');

const ROOT = path.join(__dirname, '..');
const WORK = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'printsilo-mac-update'));
const LIVE = path.join(os.homedir(), 'Library', 'Caches', 'printsilo-update-check');
const NAME = 'PrintSilo Update Check';
const ID = 'app.printsilo.updatecheck';
const IDENTITY = process.env.CSC_NAME || 'Ilya Moskovkin (DV3YJVS7GN)';
const MARK = path.join(LIVE, 'stand-in-ran.txt');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, check, timeout) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) { console.log('ok', what); return value; }
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await wait(300);
  }
}

/** The real app, built and signed as for a release, but not notarized. Made once. */
function build(version) {
  const dir = path.join(WORK, version);
  if (fs.existsSync(path.join(dir, 'latest-mac.yml'))) return Promise.resolve(dir);
  const args = [path.join(ROOT, 'node_modules', 'electron-builder', 'cli.js'), '--mac', 'zip', '--arm64', '--publish', 'never', '-c.npmRebuild=false',
    '-c.mac.notarize=false', `-c.appId=${ID}`, `-c.productName=${NAME}`, '-c.extraMetadata.name=printsilo-update-check',
    `-c.extraMetadata.productName=${NAME}`, `-c.extraMetadata.version=${version}`, `-c.directories.output=${dir}`];
  return new Promise((resolve, reject) => {
    const log = fs.openSync(path.join(WORK, `${version}.log`), 'w');
    const p = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, CSC_NAME: IDENTITY }, stdio: ['ignore', log, log] });
    p.on('exit', (code) => (code ? reject(new Error(`Building ${version} failed, see ${version}.log`)) : resolve(dir)));
  });
}

/** The app of `from` with other contents: it writes a file and quits. */
function standIn(version, from, sign) {
  const dir = path.join(WORK, version);
  if (fs.existsSync(path.join(dir, 'latest-mac.yml'))) return dir;
  fs.rmSync(dir, { recursive: true, force: true });
  const app = path.join(dir, 'mac-arm64', `${NAME}.app`);
  fs.mkdirSync(path.dirname(app), { recursive: true });
  execFileSync('ditto', [path.join(from, 'mac-arm64', `${NAME}.app`), app]);
  const resources = path.join(app, 'Contents', 'Resources');
  for (const name of ['app.asar', 'app.asar.unpacked']) fs.rmSync(path.join(resources, name), { recursive: true, force: true });
  fs.mkdirSync(path.join(resources, 'app'));
  fs.writeFileSync(path.join(resources, 'app', 'package.json'), JSON.stringify({ name: 'stand-in', version, main: 'main.js' }));
  fs.writeFileSync(path.join(resources, 'app', 'main.js'), `const { app } = require('electron');
app.setPath('userData', ${JSON.stringify(path.join(LIVE, 'stand-in-data'))});
app.whenReady().then(() => { require('fs').writeFileSync(${JSON.stringify(MARK)}, app.getVersion()); app.quit(); });\n`);
  for (const key of ['CFBundleShortVersionString', 'CFBundleVersion']) execFileSync('plutil', ['-replace', key, '-string', version, path.join(app, 'Contents', 'Info.plist')]);
  sign(app);
  const zip = `${NAME}-${version}-arm64-mac.zip`;
  execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, path.join(dir, zip)]);
  const url = zip.replace(/ /g, '-');
  const sha512 = crypto.createHash('sha512').update(fs.readFileSync(path.join(dir, zip))).digest('base64');
  fs.writeFileSync(path.join(dir, 'latest-mac.yml'), yaml.dump({ version, files: [{ url, sha512, size: fs.statSync(path.join(dir, zip)).size }], path: url, sha512 }));
  return dir;
}
const signed = (app) => execFileSync('codesign', ['--force', '--options', 'runtime', '--timestamp=none', '--entitlements', path.join(ROOT, 'build', 'entitlements.mac.plist'), '-s', `Developer ID Application: ${IDENTITY}`, app], { stdio: 'pipe' });
const foreign = (app) => execFileSync('codesign', ['--force', '--deep', '-s', '-', app], { stdio: 'pipe' });

function serve(dir) {
  const { version } = yaml.load(fs.readFileSync(path.join(dir, 'latest-mac.yml'), 'utf8'));
  const names = fs.readdirSync(dir).filter((name) => /\.(yml|zip|blockmap)$/.test(name) && name !== 'builder-debug.yml');
  const onDisk = (url) => names.find((name) => name.replace(/ /g, '-') === url); // GitHub has no spaces in names either
  const server = http.createServer((req, res) => {
    if (req.url === '/releases') return res.end(JSON.stringify([{ tag_name: `v${version}`, assets: names.map((name) => ({ name })) }]));
    const name = onDisk(path.basename(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    if (!name) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Length': fs.statSync(path.join(dir, name)).size });
    return fs.createReadStream(path.join(dir, name)).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

const bundle = (name) => path.join(LIVE, 'installed', name, `${NAME}.app`);
const versionOf = (app) => {
  try { return execFileSync('defaults', ['read', path.join(app, 'Contents', 'Info'), 'CFBundleShortVersionString'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch (_) { return null; }
};
function installOld(name, from) {
  fs.rmSync(path.dirname(bundle(name)), { recursive: true, force: true });
  fs.mkdirSync(path.dirname(bundle(name)), { recursive: true });
  execFileSync('ditto', [path.join(from, 'mac-arm64', `${NAME}.app`), bundle(name)]);
}
async function open(name, url) {
  const home = path.join(LIVE, 'home', name);
  fs.mkdirSync(path.join(home, 'Library', 'Application Support'), { recursive: true });
  const env = { HOME: home, CFFIXED_USER_HOME: home, PRINTSILO_NO_ANALYTICS: '1', PRINTSILO_UPDATE_SERVER: url };
  const { page, closed } = await startApart(path.join(bundle(name), 'Contents', 'MacOS', NAME), { env, log: path.join(WORK, `${name}.log`) });
  await acceptTerms(page);
  const quit = async () => { page.evaluate(() => { window.electron.invoke('quitApp'); }).catch(() => {}); await closed; };
  return { page, closed, quit };
}
/** The welcome window and the guide of a first launch. */
const closeDialogs = (page) => page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
const line = (page) => page.locator('.ps-update-go');
const says = (page, text) => async () => (await line(page).isVisible()) && (await line(page).textContent()) === text;

async function onClose(old, next) {
  const { server, url } = await serve(next);
  installOld('close', old);
  const { page, quit } = await open('close', url);
  await until('close: 99 is ready', says(page, 'Restart'), 90000);
  await closeDialogs(page);
  await page.screenshot({ path: path.join(WORK, 'ready.png') });
  await quit();
  await until('close: the app on the disk is 99', () => versionOf(bundle('close')) === '99.0.0', 60000);
  execFileSync('codesign', ['--verify', '--deep', '--strict', bundle('close')]);
  await wait(2000);
  const again = await open('close', url);
  assert.strictEqual(await again.page.evaluate(() => window.electron.getAppVersion()), '99.0.0');
  await again.page.evaluate(() => window.electron.getTotalModelCount());
  await again.quit();
  server.close();
  console.log('ok close: 99 opens');
}

async function onRestart(old, next) {
  fs.rmSync(MARK, { force: true });
  const { server, url } = await serve(next);
  installOld('restart', old);
  const { page, closed } = await open('restart', url);
  await until('restart: 100 is ready', says(page, 'Restart'), 90000);
  await closeDialogs(page);
  await line(page).click({ noWaitAfter: true });
  await closed;
  await until('restart: the new version opened by itself', () => fs.existsSync(MARK) && fs.readFileSync(MARK, 'utf8') === '100.0.0', 90000);
  assert.strictEqual(versionOf(bundle('restart')), '100.0.0');
  server.close();
}

async function onForeign(old, next) {
  const { server, url } = await serve(next);
  installOld('foreign', old);
  const { page, quit } = await open('foreign', url);
  await until('foreign: the download page is offered instead', says(page, 'Download'), 90000);
  await quit();
  await wait(5000);
  assert.strictEqual(versionOf(bundle('foreign')), '98.0.0');
  server.close();
  console.log('ok foreign: still 98');
}

(async () => {
  assert.strictEqual(process.platform, 'darwin');
  fs.mkdirSync(WORK, { recursive: true });
  const [old, next] = await Promise.all([build('98.0.0'), build('99.0.0')]);
  // One after another: macOS has one updater job for a bundle ID.
  let failed = 0;
  for (const [check, files] of [[onClose, next], [onRestart, standIn('100.0.0', old, signed)], [onForeign, standIn('101.0.0', old, foreign)]]) {
    await check(old, files).catch((error) => { failed++; console.error('FAIL', check.name, error); });
  }
  if (!failed) fs.rmSync(LIVE, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})();
