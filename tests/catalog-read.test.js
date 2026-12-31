'use strict';

// Run with Electron in Node mode to use the project's better-sqlite3 binary.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const {
  readCatalog, checkIntegrity, finishCatalogReads, ensureCatalogIndexes, orderedPageIds,
  ensurePageIndex, pageSource, thumbnailFlags
} = require('../catalog-read');
const { buildFolderForest } = require('../folder-tree-lib');
const { ensureSchema } = require('../soft-delete');

function fixture(t, memory = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-read-'));
  const db = new Database(memory ? ':memory:' : path.join(dir, 'catalog.db'));
  t.after(() => {
    if (db.open) db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  db.exec('CREATE TABLE models (id INTEGER PRIMARY KEY, filePath TEXT UNIQUE, dateAdded DATETIME, modifiedDate DATETIME)');
  ensureSchema(db);
  const add = db.prepare('INSERT INTO models VALUES (?, ?, ?, ?, ?)');
  db.transaction(() => {
    for (let id = 1; id <= 2200; id++) {
      add.run(id, `/模型/${id % 5}/${id}.stl`, id % 20 || null, id % 3 || null, id % 17 === 0 ? 1 : null);
    }
    add.run(2201, '/模型/pack.zip::a/b.stl', 0, 1, null);
  })();
  return db;
}

test('both catalog sorts page without losing ties, null dates or soft deletes', t => {
  const db = fixture(t);
  for (const order of ['dateAdded ASC, id ASC', 'modifiedDate DESC, id ASC']) {
    const sql = `SELECT id FROM models WHERE deleted_at IS NULL ORDER BY ${order}`;
    const expected = db.prepare(sql.replace('FROM models', 'FROM models NOT INDEXED')).pluck().all();
    ensureCatalogIndexes(db);
    const page = sql + ' LIMIT ? OFFSET ?';
    const plan = db.prepare('EXPLAIN QUERY PLAN ' + page).all(500, 0).map(r => r.detail).join(' ');
    assert.match(plan, /COVERING INDEX idx_models_active_/);
    assert.doesNotMatch(plan, /TEMP B-TREE/);
    const read = db.prepare(page).pluck();
    assert.deepEqual([...read.all(500, 0), ...read.all(1200, 500), ...read.all(1200, 1700)], expected);
    assert(!expected.includes(17));
  }
});

test('worker checks a real database without using the writer or changing its state', async t => {
  const db = fixture(t);
  const options = { stlHome: '/模型', roots: ['/模型'] };
  const expected = buildFolderForest(db.prepare('SELECT filePath FROM models').pluck().all(), options);
  // Fail if a broken worker silently falls back to the writer.
  db.pragma = db.prepare = () => { throw Error('used the writer'); };
  const check = readCatalog(db, 'integrity');
  const folders = readCatalog(db, 'folders', options);
  assert.equal(readCatalog(db, 'folders', options), folders);
  await finishCatalogReads(db);
  assert.deepEqual(await check, [{ integrity_check: 'ok' }]);
  assert.deepEqual(await folders, expected);
  assert(db.open);
});

test('an in-memory catalog keeps its own connection', async t => {
  const db = fixture(t, true);
  assert.deepEqual(await readCatalog(db, 'integrity'), [{ integrity_check: 'ok' }]);
  const options = { roots: ['/模型'] };
  const paths = db.prepare('SELECT filePath FROM models').pluck().all();
  assert.deepEqual(await readCatalog(db, 'folders', options), buildFolderForest(paths, options));
});

test('integrity checks preserve journal mode and restore the writer timeout', async t => {
  const db = fixture(t);
  for (const mode of ['delete', 'wal']) {
    db.pragma('journal_mode = ' + mode);
    db.pragma('busy_timeout = 250');
    const checking = checkIntegrity(db);
    const wait = db.pragma('busy_timeout', { simple: true });
    assert(mode === 'wal' ? wait === 250 : wait > 5000);
    db.exec("UPDATE models SET modifiedDate = 120 WHERE id = 1");
    assert.deepEqual(await checking, [{ integrity_check: 'ok' }]);
    assert.equal(db.pragma('busy_timeout', { simple: true }), 250);
    assert.equal(db.pragma('journal_mode', { simple: true }), mode);
    await finishCatalogReads(db);
  }
});

test('list pages keep exact flags and metadata through edits, rescans and a legacy restore', t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE models (id INTEGER PRIMARY KEY, filePath TEXT UNIQUE, thumbnail TEXT,
    parentModel TEXT, hash TEXT, size INTEGER, license TEXT, modifiedDate TEXT, dateAdded TEXT,
    isNew INTEGER, rating INTEGER, favorite INTEGER, bundleKey TEXT, bundleLabel TEXT, bundleKind TEXT,
    print_status TEXT, print_count INTEGER, last_printed_at TEXT)`);
  const insert = db.prepare('INSERT INTO models (filePath, thumbnail) VALUES (?, ?)');
  const thumbs = [null, '', '3d.png', 'data:image/png;base64,abc', 'first::second', 'x'.repeat(100000) + '::last'];
  thumbs.forEach((data, i) => insert.run(i + '.stl', data));
  const query = () => `SELECT models.id, models.filePath, models.rating, models.size, ${thumbnailFlags('models.')}
    FROM json_each('[6,5,3,1,4,2]') AS page JOIN ${pageSource(db)} ON models.id = page.value ORDER BY page.key`;
  const reference = db.prepare(query()).all();
  assert.deepEqual(reference.map(r => [r.hasThumbnail, r.hasMultipleThumbnails]),
    [[1, 1], [1, 1], [0, 0], [0, 0], [1, 0], [0, 0]]);
  ensurePageIndex(db);
  ensurePageIndex(db);
  assert.match(query(), /INDEXED BY/);
  assert.deepEqual(db.prepare(query()).all(), reference);
  assert(!db.prepare('EXPLAIN ' + query()).all().some(op => /^instr\(/.test(op.p4)));
  db.exec("UPDATE models SET size = 765, rating = 3, thumbnail = '3d.png' WHERE id = 6");
  const current = db.prepare(query()).all();
  assert.deepEqual(current[0], {
    id: 6, filePath: '5.stl', rating: 3, size: 765, hasThumbnail: 0, hasMultipleThumbnails: 0
  });
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  db.exec('DROP INDEX idx_models_page_v1');
  assert.doesNotMatch(query(), /INDEXED BY/);
  assert.deepEqual(db.prepare(query()).all(), current);
});

test('ordered pages preserve nulls, ties and non-ASCII filters, then drop the finished window', async t => {
  const db = fixture(t);
  const where = 'WHERE models.deleted_at IS NULL AND filePath LIKE ?';
  const order = 'ORDER BY modifiedDate ASC, dateAdded DESC, id ASC';
  const params = ['/模型/%'];
  const full = db.prepare(`SELECT id FROM models ${where} ${order}`).pluck().all(...params);
  const ids = [];
  for (const limit of [500, 1200, 1200]) {
    const page = await orderedPageIds(db, { where, order, params, offset: ids.length, limit });
    const rows = db.prepare('SELECT models.id FROM json_each(?) AS page JOIN models ON models.id = page.value ORDER BY page.key')
      .pluck().all(JSON.stringify(page));
    ids.push(...rows);
  }
  assert.deepEqual(ids, full);
  assert.equal(await orderedPageIds(db, { where, order, params, offset: ids.length, limit: 1 }), null);
});

test('a desktop page crossing the 100,000-ID window keeps tied rows exactly once', async t => {
  const db = fixture(t);
  db.exec(`
    WITH RECURSIVE seq(n) AS (
      VALUES (2202) UNION ALL SELECT n + 1 FROM seq WHERE n < 125000
    )
    INSERT INTO models (id, filePath, modifiedDate)
      SELECT n, n || '.stl', n % 3 FROM seq
  `);
  const order = 'ORDER BY modifiedDate DESC, id ASC';
  const expected = db.prepare('SELECT id FROM models ' + order).pluck().all();
  assert.equal(expected.length, 125000);
  try {
    for (let offset = 0; offset < expected.length;) {
      // One small first page, then larger pages that don't divide the window evenly.
      const limit = offset ? 2400 : 500;
      const ids = await orderedPageIds(db, { where: '', params: [], order, offset, limit });
      assert.deepEqual(ids, expected.slice(offset, offset + limit));
      offset += ids.length;
    }
  } finally {
    await finishCatalogReads(db);
  }
});

test('offsets, filter changes and writes on either connection invalidate an ordered page', async t => {
  const db = fixture(t);
  const opts = { where: 'WHERE id > ?', params: [0], order: 'ORDER BY id DESC', offset: 0, limit: 5 };
  const next = { ...opts, offset: 5 };
  assert.deepEqual(await orderedPageIds(db, opts), [2201, 2200, 2199, 2198, 2197]);
  assert.equal(await orderedPageIds(db, { ...next, params: [50] }), null);
  assert.equal(await orderedPageIds(db, { ...next, offset: 7 }), null);
  db.exec('DELETE FROM models WHERE id = 2196');
  assert.equal(await orderedPageIds(db, next), null);
  await orderedPageIds(db, opts);
  const other = new Database(db.name);
  try { other.exec('DELETE FROM models WHERE id = 2195'); } finally { other.close(); }
  assert.equal(await orderedPageIds(db, next), null);
});
