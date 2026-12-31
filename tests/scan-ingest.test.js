'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { zipSync } = require('fflate');
const Database = require('better-sqlite3');
const { collectMissing, prepareScanUpdate } = require('../scan-ingest');
const { afterScan } = require('../printsilo-missing');
const { Worker } = require('node:worker_threads');

test('scan worker flushes full batches and their tail exactly once on mixed roots', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'printsilo-scan-batches-'));
  const worker = new Worker(require.resolve('../scan-worker'));
  t.after(async () => {
    await worker.terminate();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const files = new Set();
  const folder = path.join(root, 'sub');
  fs.mkdirSync(folder);
  for (let i = 0; i < 2103; i++) {
    const name = path.join(i % 2 ? folder : root, i + '.stl');
    fs.writeFileSync(name, 'abc');
    files.add(name);
  }
  const archive = path.join(root, 'parts.zip');
  fs.writeFileSync(archive, zipSync({ 'part.3mf': new Uint8Array([1, 2, 3]) }));
  files.add(archive + '::part.3mf');
  const batches = [];
  const result = await new Promise((resolve, reject) => {
    worker.on('error', reject);
    worker.on('message', message => {
      if (message.type === 'error') reject(new Error(message.error));
      if (message.type === 'batch') batches.push(message.files);
      if (message.type === 'done') resolve(message.result);
    });
    worker.postMessage({ directoryPath: root, enableZipArchives: true, maxFileSize: 100000 });
  });
  assert.equal(result.incomplete, false);
  assert.equal(result.files.length, 0);
  assert(batches.length >= 3);
  for (const batch of batches) {
    assert(batch.length > 0 && batch.length <= 1000);
    for (const { filePath, size, mtime } of batch) {
      assert(files.delete(filePath), 'unexpected or duplicate scan result');
      assert.equal(size, 3);
      assert(mtime instanceof Date);
    }
  }
  assert.equal(files.size, 0);
});

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'print-scan-'));
  const db = new Database(':memory:');
  t.after(() => {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  db.exec(`CREATE TABLE models (
    id INTEGER PRIMARY KEY, filePath TEXT UNIQUE, fileName TEXT, hash TEXT, size INTEGER,
    modifiedDate DATETIME, bundleKey TEXT, bundleLabel TEXT, bundleKind TEXT, notes TEXT, deleted_at DATETIME
  )`);
  const at = file => path.join(root, file);
  const add = file => db.prepare('INSERT INTO models(filePath, fileName, size) VALUES (?, ?, ?)')
    .run(at(file), path.basename(file), 123).lastInsertRowid;
  return { root, db, at, add };
}

test('replaying an unchanged batch does not write or clear hashes and metadata', t => {
  const { db, at, add } = setup(t);
  add('a.stl');
  const update = prepareScanUpdate(db);
  db.exec("UPDATE models SET hash = 'original', notes = 'keep'");
  const row = {
    filePath: at('a.stl'), size: 123, hash: '', modifiedDate: null,
    bundleKey: null, bundleLabel: null, bundleKind: null
  };
  assert.equal(update.run(row).changes, 0);
  for (const [key, value] of Object.entries({
    modifiedDate: '2026-10-10', size: 7, bundleKey: 'key', bundleLabel: 'label', bundleKind: 'zip', hash: 'new'
  })) {
    row[key] = value;
    assert.equal(update.run(row).changes, 1);
    assert.equal(update.run(row).changes, 0);
  }
  row.bundleKey = null;
  row.hash = null;
  assert.equal(update.run(row).changes, 1);
  assert.equal(update.run(row).changes, 0);
  assert.deepEqual(db.prepare('SELECT hash, notes, bundleKey FROM models').get(), {
    hash: 'new', notes: 'keep', bundleKey: null
  });
});

test('verify only unseen paths under this root, respecting size skips, exclusions and moves', async t => {
  const { db, at, add, root } = setup(t);
  const seen = new Set([at('seen.stl')]);
  add('seen.stl');
  add('large.stl');
  fs.writeFileSync(at('large.stl'), 'sample');
  add('excluded/part.stl');
  add('hidden/part.stl');
  const gone = add('gone.stl');
  db.prepare('INSERT INTO models (filePath) VALUES (?)').run(root + '-sibling/unrelated.stl');
  const options = { seen, excludeDirectories: ['excluded'], excludeNames: new Set(['hidden']) };
  const rows = await collectMissing(db, root, options);
  assert.deepEqual(rows.map(r => r.reason).sort(), ['missing', 'skipped']);
  assert.equal(rows.find(r => r.reason === 'missing').id, gone);
  db.prepare('UPDATE models SET filePath = ? WHERE id = ?').run(at('moved.stl'), gone);
  assert.deepEqual((await collectMissing(db, root, { ...options, candidates: rows })).map(r => r.reason), ['skipped']);
  assert.deepEqual(await collectMissing(db, at('disconnected'), { candidates: [{ id: gone, filePath: at('disconnected/x.stl') }] }), []);
});

test('preserve a readable ZIP entry and all entries of an unreadable archive', async t => {
  const { db, at, add, root } = setup(t);
  fs.writeFileSync(at('a.zip'), zipSync({ 'dir/ok.stl': new Uint8Array([1, 2]) }));
  fs.writeFileSync(at('bad.zip'), 'not a zip');
  add('a.zip::dir\\ok.stl');
  add('bad.zip::dir/protected.stl');
  const removed = add('a.zip::dir/removed.stl');
  const gone = add('missing.zip::part.stl');
  const rows = await collectMissing(db, root, {});
  assert.deepEqual(rows.map(r => r.id).sort(), [removed, gone].sort());
});

test('an incomplete walk cannot pair a fresh file with an unseen live row', async t => {
  const { db, at, add } = setup(t);
  const id = add('old/part.stl');
  add('new/part.stl');
  const fresh = [at('new/part.stl')];
  const result = await afterScan(db, { fresh, incomplete: true, gone: [id] });
  assert.equal(result.moved, 0);
  assert.deepEqual(result.fresh, fresh);
  assert.equal(db.prepare('SELECT count(*) FROM models').pluck().get(), 2);
});
