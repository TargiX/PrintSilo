/**
 * Checks in a running PrintSilo that a file that went missing or was moved keeps its tags,
 * notes and print history (printsilo-missing.js). Uses folders and a database of its own.
 *
 *   node tests/missing-files-check.js <program>            the desktop app
 *   node tests/missing-files-check.js <program> --server   server mode, through a browser
 *   node tests/missing-files-check.js .                    this source tree
 *
 * Server mode listens on every network interface and takes local folders only in Docker, so
 * that check is for a throwaway Linux machine with /.dockerenv (build-linux.yml).
 */
'use strict';

const assert = require('assert');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startApart } = require('./test-utils');

const [program, mode] = process.argv.slice(2);
const SERVER = mode === '--server';
const ROOT = path.join(__dirname, '..');
const WORK = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'printsilo-missing-'));
const LOG = path.join(ROOT, 'app-check', `missing${SERVER ? '-server' : ''}.log`);
const PORT = 5000;
const [exe, ownArgs] = program === '.' ? [require('electron'), [ROOT]] : [program, []];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const home = path.join(WORK, 'home');
const env = {
  PRINTSILO_NO_ANALYTICS: '1',
  PRINTVENTORY_DB_PATH: path.join(WORK, 'library.db'),
  ...(process.platform === 'darwin' && { HOME: home, CFFIXED_USER_HOME: home })
};
const args = [...ownArgs, `--user-data-dir=${path.join(WORK, 'user-data')}`];

/** Opens the app, or the server and a browser. close() ends both. */
async function open() {
  if (!SERVER) {
    const { page, closed } = await startApart(exe, { args: ['--enable-unsafe-swiftshader', ...args], env, log: LOG });
    return { page, close: async () => { page.evaluate(() => { window.electron.invoke('quitApp'); }).catch(() => {}); await closed; } };
  }
  const out = fs.openSync(LOG, 'a');
  const server = spawn(exe, [...args, '--server'], { env: { ...process.env, ...env }, stdio: ['ignore', out, out], detached: true });
  const browser = await require('playwright').chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage();
  for (let i = 0; ; i++) {
    try { await page.goto(`http://127.0.0.1:${PORT}`); break; } catch (error) { if (i > 60) throw error; await wait(1000); }
  }
  return { page, close: async () => {
    await browser.close();
    const gone = new Promise((resolve) => server.once('exit', resolve));
    process.kill(-server.pid, 'SIGTERM');
    await gone;
  } };
}

async function ready(page) {
  for (let i = 0; ; i++) {
    try { return await page.evaluate(() => window.electron.getTotalModelCount()); } catch (error) { if (i > 60) throw error; await wait(1000); }
  }
}

const models = path.join(WORK, 'Мои модели & co');
const at = (...names) => path.join(models, ...names);
const cube = fs.readFileSync(path.join(__dirname, 'test-fixtures', 'scan-me', 'cube.stl'));
const write = (file, extra) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.concat([cube, Buffer.from('\n'.repeat(extra))])); };
const move = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); };

(async () => {
  fs.mkdirSync(path.join(home, 'Library', 'Application Support'), { recursive: true });
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  const [cat, fox, stays] = [at('животные', 'Кот №1.stl'), at('животные', 'fox.stl'), at('stays.stl')];
  write(cat, 1); write(fox, 2); write(stays, 3);

  let { page, close } = await open();
  await ready(page);
  const scan = (p) => p.evaluate((dir) => window.electron.scanDirectory(dir), models);
  const about = (p, file) => p.evaluate(async (f) => {
    const m = await window.electron.getModel(f);
    if (!m) return null;
    const prints = await window.electron.getPrintEvents(m.id);
    return { id: m.id, notes: m.notes, tags: [...m.tags].sort(), prints: (prints.events || prints).map((e) => `${e.outcome} ${e.notes || ''}`.trim()) };
  }, file);
  const missing = (p) => p.evaluate(() => window.electron.invoke('printsilo-missing-list'));

  await scan(page);
  for (const file of [cat, fox]) {
    await page.evaluate(async (f) => {
      await window.electron.applyTagsToModels([f], { addTags: ['любимое', 'for kids'] });
      const m = await window.electron.getModel(f);
      await window.electron.saveModel({ ...m, notes: `0.2 mm, no supports: ${m.fileName}` });
      await window.electron.logPrintEvent({ modelId: m.id, outcome: 'success', notes: 'blue PLA' });
    }, file);
  }
  const before = { cat: await about(page, cat), fox: await about(page, fox) };
  console.log('written:', JSON.stringify(before.cat));
  assert.deepStrictEqual(before.cat.tags, ['for kids', 'любимое']);
  assert.match(before.cat.notes, /no supports/);
  assert.strictEqual(before.cat.prints.length, 1);

  // The same words in another case: names, folders and search work beyond A to Z.
  const found = (p, filters) => p.evaluate(async (f) => {
    const answer = await window.electron.getModelsFiltered({ limit: 50, ...f });
    return (answer.models || answer).map((m) => m.fileName).sort();
  }, filters);
  assert.deepStrictEqual(await found(page, { search: 'КОТ' }), ['Кот №1.stl']);
  assert.deepStrictEqual(await found(page, { directory: at('животные') }), ['fox.stl', 'Кот №1.stl']);
  console.log('ok search and folder filter');

  // One file goes away, the other to another folder.
  const aside = path.join(WORK, 'aside.stl');
  const foxNow = at('лес', 'fox.stl');
  move(cat, aside);
  move(fox, foxNow);
  await scan(page);
  assert.strictEqual(await about(page, cat), null);
  assert.strictEqual((await missing(page)).count, 1, 'the missing file is kept apart');
  assert.deepStrictEqual(await about(page, foxNow), before.fox);
  console.log('ok a moved file has its tags, notes and prints');

  // The app is closed and opened in between.
  await close();
  ({ page, close } = await open());
  await ready(page);
  assert.strictEqual((await missing(page)).count, 1);
  const catNow = at('дом', 'Кот №1.stl');
  move(aside, catNow);
  await scan(page);
  assert.deepStrictEqual(await about(page, catNow), before.cat);
  assert.strictEqual((await missing(page)).count, 0);
  assert.strictEqual(await page.evaluate(() => window.electron.getTotalModelCount()), 3);
  console.log('ok a missing file came back with its tags, notes and prints');
  await close();
  fs.rmSync(WORK, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  process.exit(0);
})().catch((error) => { console.error('FAIL', error); process.exit(1); });
