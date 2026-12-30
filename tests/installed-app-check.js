/**
 * Checks an installed PrintSilo on Windows or Linux, next to a Printventory library. Run by
 * .github/workflows/build-windows.yml and build-linux.yml; needs a throwaway machine (it
 * writes to the real app data folders).
 *
 *   node tests/installed-app-check.js old-library <program>       make a Printventory library
 *   node tests/installed-app-check.js app <program>               first launch, scan, slicer
 *   node tests/installed-app-check.js again <program>             later launch, library still there
 *   node tests/installed-app-check.js update <program> <folder>    updates itself to the version in the folder
 *   node tests/installed-app-check.js after-uninstall <program>   Windows only
 */
'use strict';

const assert = require('assert');
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { zipSync } = require('fflate');
const { _electron: electron } = require('playwright');
const { acceptTerms, startApart } = require('./test-utils');

const yaml = require('js-yaml');

const [step, exe, nextDir] = process.argv.slice(2);
const WINDOWS = process.platform === 'win32';
const DATA = WINDOWS ? process.env.LOCALAPPDATA : path.join(os.homedir(), '.config');
const OLD_DB = path.join(DATA, WINDOWS ? 'Printventory' : 'printventory', 'data', 'printventory.db');
const NEW_DB = path.join(DATA, 'PrintSilo', 'data', 'printventory.db');
const WORK = path.join(os.tmpdir(), 'printsilo-check');
const SHOTS = path.join(__dirname, '..', 'app-check');
const CUBE = path.join(__dirname, 'test-fixtures', 'scan-me', 'cube.stl');
const SLICER_ARGS = path.join(os.tmpdir(), 'slicer-args.txt');

const hash = (file) => crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, check, timeout = 90000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) { console.log('ok', what); return value; }
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await wait(500);
  }
}

/** Closes the welcome window and the guide if they come up in the first seconds. */
async function closeOnboarding(page) {
  for (let i = 0; i < 10; i++) {
    for (const [dialog, button] of [['#welcome-message', '#dismiss-welcome'], ['#quickstart-guide', '#guide-close-button']]) {
      if (!(await page.locator(`${dialog}[open]`).count())) continue;
      await page.screenshot({ path: path.join(SHOTS, `${step}-${dialog.slice(1)}.png`) });
      await page.locator(button).click();
    }
    await wait(500);
  }
}

async function launch({ scan, env = {}, args = [], program = exe }) {
  const fullEnv = { ...process.env, PRINTSILO_NO_ANALYTICS: '1', PRINTVENTORY_TEST_SCAN_PATH: scan, ...env };
  delete fullEnv.ELECTRON_RUN_AS_NODE;
  // The runner has no graphics card; a real PC does not need this switch.
  const app = await electron.launch({ executablePath: program, args: ['--enable-unsafe-swiftshader', ...args], env: fullEnv, timeout: 60000 });
  app.process().stdout.on('data', (d) => fs.appendFileSync(path.join(SHOTS, `${step}.log`), d));
  app.process().stderr.on('data', (d) => fs.appendFileSync(path.join(SHOTS, `${step}.log`), d));
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await acceptTerms(page);
  await closeOnboarding(page);
  return { app, page };
}

/** Opens the app's windows one by one and takes a picture of each. */
async function openWindows(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = (name) => () => page.locator('.sidebar button', { hasText: new RegExp(`^\\s*${name}\\s*$`) }).first().click();
  const event = (name) => () => page.evaluate((n) => { window._electronRealEventHandlers[n](); }, name);
  const windows = {
    queue: button('Queue'), dupes: button('Dupes'), collections: button('Collections'), tags: button('Tags'),
    filament: button('Filament'), printers: button('Printers'), settings: () => page.locator('.sidebar button[title^="Settings"]').first().click(),
    statistics: event('open-stats')
  };
  for (const [name, open] of Object.entries(windows)) {
    await open();
    await page.locator('dialog[open]').first().waitFor({ timeout: 15000 });
    await wait(1500);
    await page.screenshot({ path: path.join(SHOTS, `window-${name}.png`) });
    await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
    await wait(300);
    console.log('ok window', name);
  }
  await page.locator('.file-item').first().click();
  await wait(4000);
  await page.screenshot({ path: path.join(SHOTS, 'window-model.png') });
  assert.deepStrictEqual(errors, [], 'no errors on the page');
}
const count = (page) => page.evaluate(() => window.electron.getTotalModelCount());

async function oldLibrary() {
  const models = path.join(WORK, 'old models');
  fs.mkdirSync(models, { recursive: true });
  fs.copyFileSync(CUBE, path.join(models, 'old cube.stl'));
  const { app, page } = await launch({
    scan: models,
    env: { PRINTVENTORY_DB_PATH: OLD_DB },
    args: [`--user-data-dir=${path.join(WORK, 'old-user-data')}`]
  });
  await page.locator('#scan-directory-button').click();
  await until('Printventory library has one model', async () => (await count(page)) === 1);
  await wait(3000);
  await app.close();
  fs.writeFileSync(path.join(WORK, 'old.md5'), hash(OLD_DB));
  assert.ok(!fs.existsSync(NEW_DB), 'PrintSilo has no library yet');
}

async function appCheck() {
  const models = path.join(WORK, 'Мои модели (1) & co');
  fs.mkdirSync(models, { recursive: true });
  const cube = path.join(models, 'Кубик 20 мм.stl');
  fs.copyFileSync(CUBE, cube);
  fs.writeFileSync(path.join(models, 'pack.zip'), zipSync({ 'inside/zipped cube.stl': new Uint8Array(fs.readFileSync(CUBE)) }));

  const { app, page } = await launch({ scan: models });
  assert.match(await page.title(), /^PrintSilo/);
  await until('Printventory library was copied', async () => fs.existsSync(NEW_DB) && (await count(page)) === 1);
  await page.locator('#scan-directory-button').click();
  await until('new folder is scanned', async () => (await count(page)) >= 2);
  await until('STL got a thumbnail', () => page.evaluate(async (file) => {
    const thumb = await window.electron.getThumbnail(file);
    return Boolean(thumb && String(thumb.thumbnail || thumb).length > 500);
  }, cube));
  await wait(3000);
  console.log('models:', await count(page), JSON.stringify(await page.evaluate(async () => (await window.electron.getAllModels()).map((m) => m.filePath))));
  await page.screenshot({ path: path.join(SHOTS, 'library.png') });

  const slicers = await page.evaluate(() => window.electron.detectSlicers());
  console.log('slicers:', JSON.stringify(slicers));
  const bambu = slicers.find((s) => s.name === 'Bambu Studio');
  assert.ok(bambu, 'Bambu Studio is detected');
  await page.evaluate((s) => window.electron.saveSlicer({ name: s.name, path: s.path }), bambu);
  await page.evaluate((file) => window.electron.openFileInSlicer({ filePaths: [file], slicerName: 'Bambu Studio' }), cube);
  await until('slicer got the file', () => fs.existsSync(SLICER_ARGS) && fs.readFileSync(SLICER_ARGS, 'utf8').includes(cube));

  if (!WINDOWS) {
    assert.ok(!/\.mount_/.test(fs.readFileSync(SLICER_ARGS, 'utf8')), 'slicer has no paths into the AppImage');
    await page.evaluate((file) => window.electron.invoke('printsilo-ask-chatgpt', file), cube);
    const pasted = execFileSync('xclip', ['-selection', 'clipboard', '-t', 'text/uri-list', '-o'], { encoding: 'utf8', timeout: 10000 });
    assert.strictEqual(pasted.trim(), pathToFileURL(cube).href);
    console.log('ok the file is on the clipboard');
  }

  await openWindows(page);
  await app.close();
  if (WINDOWS) { // windows-installer-check.ps1 cleared the box
    const usage = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, 'PrintSilo', 'printsilo-analytics.json'), 'utf8'));
    assert.strictEqual(usage.enabled, false, 'usage counts are off, as chosen in the installer');
    console.log('ok usage counts are off, as chosen in the installer');
  }
  assert.strictEqual(hash(OLD_DB), fs.readFileSync(path.join(WORK, 'old.md5'), 'utf8'), 'Printventory database is untouched');
  console.log('ok Printventory database is untouched');
}

async function again() {
  const { app, page } = await launch({ scan: WORK });
  await until('library is still there', async () => (await count(page)) >= 2);
  await wait(3000);
  await page.screenshot({ path: path.join(SHOTS, 'again.png') });
  await app.close();
}

/** Stands in for GitHub: the list of releases and the files of one of them. */
function releaseServer(version) {
  const tag = `v${version}`;
  const assets = fs.readdirSync(nextDir).filter((name) => /\.(yml|exe|AppImage|deb)$/.test(name));
  const asked = [];
  const server = http.createServer((req, res) => {
    asked.push(`${req.method} ${req.url} ${req.headers.range || ''}`.trim());
    if (req.url === '/releases') {
      res.end(JSON.stringify([{ tag_name: tag, draft: false, prerelease: false, assets: assets.map((name) => ({ name })) }]));
      return;
    }
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(`/download/${tag}/`, '');
    if (!assets.includes(name)) { res.writeHead(404).end(); return; }
    const file = path.join(nextDir, name);
    const { size } = fs.statSync(file);
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || ''); // GitHub answers one range at a time too
    const start = range ? Number(range[1]) : 0;
    const end = range && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    res.writeHead(range ? 206 : 200, { 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes', ...(range && { 'Content-Range': `bytes ${start}-${end}/${size}` }) });
    fs.createReadStream(file, { start, end }).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, asked, url: `http://127.0.0.1:${server.address().port}` })));
}

/** Process ids of every running PrintSilo. */
function running() {
  try {
    const out = WINDOWS
      ? execFileSync('tasklist', ['/FI', 'IMAGENAME eq PrintSilo.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' })
      : execFileSync('pgrep', ['-f', 'printsilo[.]bin'], { encoding: 'utf8' });
    return WINDOWS ? [...out.matchAll(/^"PrintSilo\.exe","(\d+)"/gm)].map((m) => m[1]) : out.trim().split('\n').filter(Boolean);
  } catch (_) { return []; } // pgrep answers 1 when there is none
}

/** The app finds a newer version, downloads it, replaces itself and opens again. */
async function update() {
  const { version } = yaml.load(fs.readFileSync(path.join(nextDir, WINDOWS ? 'latest.yml' : 'latest-linux.yml'), 'utf8'));
  const { server, asked, url } = await releaseServer(version);
  const { page, closed } = await startApart(exe, {
    args: ['--enable-unsafe-swiftshader'],
    env: { PRINTSILO_NO_ANALYTICS: '1', PRINTVENTORY_TEST_SCAN_PATH: WORK, PRINTSILO_UPDATE_SERVER: url },
    log: path.join(SHOTS, 'update.log')
  });
  await acceptTerms(page);
  await closeOnboarding(page);
  const before = await count(page);
  const old = await page.evaluate(() => window.electron.getAppVersion());
  assert.notStrictEqual(old, version);
  assert.strictEqual(await page.locator('#ps-auto-update').isChecked(), true, 'the switch in Settings is there and on');
  const button = page.locator('.ps-update-go');
  await until('the new version is ready', async () => (await button.isVisible()) && (await button.textContent()) === 'Restart', 240000);
  await page.screenshot({ path: path.join(SHOTS, 'update-ready.png') });
  console.log('asked the server for:', asked.length, asked.slice(0, 6));

  const pids = running();
  await button.click({ noWaitAfter: true });
  await Promise.race([closed, wait(120000).then(() => { throw new Error('The old version did not close'); })]);
  await until('PrintSilo opened again by itself', () => running().some((pid) => !pids.includes(pid)), 180000);
  await wait(8000);
  assert.ok(running().length, 'and stays open');
  if (WINDOWS) execFileSync('taskkill', ['/F', '/T', '/IM', 'PrintSilo.exe']);
  else execFileSync('pkill', ['-f', 'printsilo[.]bin']);
  await until('it is closed', () => !running().length, 30000);

  // An AppImage with the version in its name gets the new name.
  const program = fs.existsSync(exe) ? exe : path.join(path.dirname(exe), path.basename(exe).replace(old, version));
  const next = await launch({ scan: WORK, env: { PRINTSILO_UPDATE_SERVER: url }, program });
  assert.strictEqual(await next.page.evaluate(() => window.electron.getAppVersion()), version);
  assert.strictEqual(await count(next.page), before, 'the library is the same');
  await wait(4000);
  assert.ok(!(await next.page.locator('.ps-update').isVisible()), 'nothing more to update');
  await next.page.screenshot({ path: path.join(SHOTS, 'update-done.png') });
  await next.app.close();
  server.close();
  console.log(`ok ${old} became ${version}`);
}

function afterUninstall() {
  assert.ok(!fs.existsSync(exe), 'PrintSilo is gone');
  assert.ok(fs.existsSync(NEW_DB), 'the PrintSilo library stays');
  assert.strictEqual(hash(OLD_DB), fs.readFileSync(path.join(WORK, 'old.md5'), 'utf8'), 'Printventory database is untouched');
  const menu = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  assert.ok(fs.existsSync(path.join(menu, 'Printventory', 'Printventory.lnk')), 'Printventory shortcut stays');
  assert.ok(!fs.existsSync(path.join(menu, 'PrintSilo.lnk')), 'PrintSilo shortcut is gone');
  console.log('ok uninstall removed PrintSilo only');
}

fs.mkdirSync(SHOTS, { recursive: true });
Promise.resolve()
  .then({ 'old-library': oldLibrary, app: appCheck, again, update, 'after-uninstall': afterUninstall }[step])
  .then(() => process.exit(0), (error) => { console.error('FAIL', error); process.exit(1); });
