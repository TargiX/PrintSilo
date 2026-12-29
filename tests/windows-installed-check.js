/**
 * Checks an installed PrintSilo on Windows, next to a Printventory library. Run by
 * .github/workflows/build-windows.yml; needs a throwaway machine (it writes to %LOCALAPPDATA%).
 *
 *   node tests/windows-installed-check.js old-library <PrintSilo.exe>   make a Printventory library
 *   node tests/windows-installed-check.js app <PrintSilo.exe>           first launch, scan, slicer
 *   node tests/windows-installed-check.js after-uninstall <PrintSilo.exe>
 */
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { zipSync } = require('fflate');
const { _electron: electron } = require('playwright');
const { acceptTerms } = require('./test-utils');

const [step, exe] = process.argv.slice(2);
const LOCAL = process.env.LOCALAPPDATA;
const OLD_DB = path.join(LOCAL, 'Printventory', 'data', 'printventory.db');
const NEW_DB = path.join(LOCAL, 'PrintSilo', 'data', 'printventory.db');
const WORK = path.join(os.tmpdir(), 'printsilo-check');
const SHOTS = path.join(__dirname, '..', 'windows-check');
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

async function launch({ scan, env = {}, args = [] }) {
  const fullEnv = { ...process.env, PRINTSILO_NO_ANALYTICS: '1', PRINTVENTORY_TEST_SCAN_PATH: scan, ...env };
  delete fullEnv.ELECTRON_RUN_AS_NODE;
  // The runner has no graphics card; a real PC does not need this switch.
  const app = await electron.launch({ executablePath: exe, args: ['--enable-unsafe-swiftshader', ...args], env: fullEnv, timeout: 60000 });
  app.process().stdout.on('data', (d) => fs.appendFileSync(path.join(SHOTS, `${step}.log`), d));
  app.process().stderr.on('data', (d) => fs.appendFileSync(path.join(SHOTS, `${step}.log`), d));
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await acceptTerms(page);
  await closeOnboarding(page);
  return { app, page };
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
  assert.strictEqual(await page.title(), 'PrintSilo');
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

  await app.close();
  assert.strictEqual(hash(OLD_DB), fs.readFileSync(path.join(WORK, 'old.md5'), 'utf8'), 'Printventory database is untouched');
  console.log('ok Printventory database is untouched');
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
  .then({ 'old-library': oldLibrary, app: appCheck, 'after-uninstall': afterUninstall }[step])
  .then(() => process.exit(0), (error) => { console.error('FAIL', error); process.exit(1); });
