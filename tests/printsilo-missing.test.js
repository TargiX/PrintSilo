// A file that is not where it was: its tags, notes and prints wait for it and come back.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const missing = require('../printsilo-missing');

const DAY = '2026-12-01T10:00:00.000Z';

function library(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-missing-'));
  const db = new Database(':memory:');
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE models (id INTEGER PRIMARY KEY AUTOINCREMENT, filePath TEXT UNIQUE, fileName TEXT, notes TEXT, thumbnail TEXT, hash TEXT,
      size INTEGER, modifiedDate DATETIME, bundleKey TEXT, bundleLabel TEXT, bundleKind TEXT, deleted_at DATETIME);
    CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE model_tags (model_id INTEGER REFERENCES models(id), tag_id INTEGER REFERENCES tags(id), PRIMARY KEY (model_id, tag_id));
    CREATE TABLE print_events (id INTEGER PRIMARY KEY AUTOINCREMENT, model_id INTEGER NOT NULL REFERENCES models(id), outcome TEXT);
    CREATE TABLE print_event_parts (event_id INTEGER, part_id INTEGER, PRIMARY KEY (event_id, part_id));
    CREATE TABLE model_embeddings (model_id INTEGER PRIMARY KEY REFERENCES models(id) ON DELETE CASCADE, embedding BLOB);
    INSERT INTO tags VALUES (1, 'one'), (2, 'two');
  `);
  const at = (name) => path.join(dir, name);
  const add = (name, { size = 100, time = DAY, hash = '', rich = false } = {}) => {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), 'x');
    const id = Number(db.prepare('INSERT INTO models (filePath, fileName, size, modifiedDate, hash, bundleKey) VALUES (?, ?, ?, ?, ?, ?)')
      .run(at(name), path.basename(name), size, time, hash, path.dirname(name)).lastInsertRowid);
    if (rich) {
      db.prepare("UPDATE models SET notes = ?, thumbnail = 'data:x' WHERE id = ?").run(`about ${name}`, id);
      db.prepare('INSERT INTO model_tags VALUES (?, 1), (?, 2)').run(id, id);
      const print = db.prepare("INSERT INTO print_events (model_id, outcome) VALUES (?, 'printed')").run(id).lastInsertRowid;
      db.prepare('INSERT INTO print_event_parts VALUES (?, 7)').run(print);
      db.prepare('INSERT INTO model_embeddings VALUES (?, ?)').run(id, Buffer.from([1, 2, 255]));
    }
    return id;
  };
  const gone = (name) => fs.rmSync(at(name));
  const about = (name) => {
    const row = db.prepare('SELECT * FROM models WHERE filePath = ?').get(at(name));
    if (!row) return null;
    const count = (sql) => db.prepare(sql).pluck().get(row.id);
    return { id: row.id, notes: row.notes, bundle: row.bundleKey,
      tags: count('SELECT COUNT(*) FROM model_tags WHERE model_id = ?'), prints: count('SELECT COUNT(*) FROM print_events WHERE model_id = ?'),
      parts: count('SELECT COUNT(*) FROM print_event_parts WHERE event_id IN (SELECT id FROM print_events WHERE model_id = ?)') };
  };
  const scan = (names, options = {}) => missing.afterScan(db, { fresh: names.map(at), ...options });
  return { db, at, add, gone, about, scan };
}
const all = (id, notes, bundle) => ({ id, notes, bundle, tags: 2, prints: 1, parts: 1 });

test('a missing file leaves the library whole and comes back whole', async (t) => {
  const { db, add, gone, about, scan } = library(t);
  const id = add('a/fox.stl', { rich: true });
  gone('a/fox.stl');
  assert.strictEqual(missing.keep(db, [{ id }]), 1);
  for (const table of ['models', 'model_tags', 'print_events', 'print_event_parts', 'model_embeddings']) {
    assert.strictEqual(db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get(), 0, table);
  }
  assert.strictEqual(missing.list(db).count, 1);
  add('a/fox.stl', { size: 120 }); // the scan makes an empty model for it; the file was changed meanwhile
  const result = await scan(['a/fox.stl']);
  assert.deepStrictEqual([result.back, result.moved, result.fresh], [1, 0, []]);
  assert.deepStrictEqual(about('a/fox.stl'), all(id, 'about a/fox.stl', 'a'));
  assert.deepStrictEqual(db.prepare('SELECT embedding FROM model_embeddings').pluck().get(), Buffer.from([1, 2, 255]));
  assert.strictEqual(db.prepare('SELECT size FROM models').pluck().get(), 120);
  assert.strictEqual(missing.list(db).count, 0);
});

test('a moved file is known by name, size and time, a renamed one by size and time', async (t) => {
  const { add, gone, about, scan } = library(t);
  const moved = add('a/fox.stl', { rich: true });
  const renamed = add('a/whale.stl', { rich: true, size: 200 });
  gone('a/fox.stl'); gone('a/whale.stl');
  add('b/fox.stl'); add('a/blue whale.stl', { size: 200 }); add('b/new.stl', { size: 300 });
  const result = await scan(['b/fox.stl', 'a/blue whale.stl', 'b/new.stl']);
  assert.strictEqual(result.moved, 2);
  assert.strictEqual(result.fresh.length, 1);
  assert.deepStrictEqual(about('b/fox.stl'), all(moved, 'about a/fox.stl', 'b'));
  assert.deepStrictEqual(about('a/blue whale.stl'), all(renamed, 'about a/whale.stl', 'a'));
  assert.strictEqual(about('a/fox.stl'), null);
});

test('a copy takes nothing from a file that is still there', async (t) => {
  const { add, about, scan } = library(t);
  const id = add('a/fox.stl', { rich: true });
  add('b/fox.stl');
  assert.strictEqual((await scan(['b/fox.stl'])).moved, 0);
  assert.deepStrictEqual(about('a/fox.stl'), all(id, 'about a/fox.stl', 'a'));
  assert.strictEqual(about('b/fox.stl').tags, 0);
});

test('files that cannot be told apart are left alone, a folder of namesakes keeps its order', async (t) => {
  const { add, gone, about, scan } = library(t);
  add('a/left.stl', { rich: true }); add('a/right.stl', { rich: true }); // mirrored parts out of one ZIP
  gone('a/left.stl'); gone('a/right.stl');
  add('a/part 1.stl'); add('a/part 2.stl');
  assert.strictEqual((await scan(['a/part 1.stl', 'a/part 2.stl'])).moved, 0);
  const one = add('sets/one/body.stl', { rich: true, size: 500 });
  const two = add('sets/two/body.stl', { rich: true, size: 500 });
  gone('sets/one/body.stl'); gone('sets/two/body.stl');
  add('done/two/body.stl', { size: 500 }); add('done/one/body.stl', { size: 500 });
  assert.strictEqual((await scan(['done/two/body.stl', 'done/one/body.stl'])).moved, 2);
  assert.deepStrictEqual([about('done/one/body.stl').id, about('done/two/body.stl').id], [one, two]);
});

test('the hash decides where there is one', async (t) => {
  const { add, gone, about, scan } = library(t);
  const [a, b] = ['a'.repeat(32), 'b'.repeat(32)];
  const id = add('a/fox.stl', { rich: true, hash: a });
  add('a/cat.stl', { rich: true, hash: b, size: 200 });
  gone('a/fox.stl'); gone('a/cat.stl');
  add('b/other name.stl', { time: '2020-01-01T00:00:00.000Z' }); add('b/cat.stl', { size: 200 });
  const result = await scan(['b/other name.stl', 'b/cat.stl'], { hashOf: async () => a });
  assert.strictEqual(result.moved, 1);
  assert.strictEqual(about('b/other name.stl').id, id);
  assert.strictEqual(about('b/cat.stl').tags, 0, 'same name and size, another content');
});

test('a tag deleted meanwhile stays deleted, a disk that is away is not a move', async (t) => {
  const { db, add, gone, about, scan } = library(t);
  const id = add('a/fox.stl', { rich: true });
  gone('a/fox.stl');
  missing.keep(db, [{ id }]);
  db.prepare('DELETE FROM tags WHERE id = 2').run();
  add('a/fox.stl');
  await scan(['a/fox.stl']);
  assert.deepStrictEqual({ ...about('a/fox.stl') }, { ...all(id, 'about a/fox.stl', 'a'), tags: 1 });
  db.prepare("UPDATE models SET filePath = '/Volumes/No such disk/fox.stl' WHERE id = ?").run(id);
  add('b/fox.stl');
  assert.strictEqual((await scan(['b/fox.stl'])).moved, 0);
});

test('delete for good', (t) => {
  const { db, add } = library(t);
  missing.keep(db, [{ id: add('a/fox.stl', { rich: true }) }]);
  assert.strictEqual(missing.forget(db), 1);
  assert.strictEqual(missing.list(db).count, 0);
});

test('Restore in Recently Removed takes the model off the list', (t) => {
  const { db, add } = library(t);
  const softDelete = require('../soft-delete');
  add('a/first.stl');
  const id = add('a/fox.stl', { rich: true });
  softDelete.softRemoveFromLibrary(db, id);
  assert.strictEqual(softDelete.listRecentlyRemoved(db).length, 1);
  softDelete.restoreModel(db, id);
  assert.strictEqual(softDelete.listRecentlyRemoved(db).length, 0);
});

test('LOWER in the database knows more than A to Z', () => {
  const db = new (missing.withEveryLetter(Database))(':memory:');
  assert.strictEqual(db.prepare('SELECT LOWER(?)').pluck().get('Мои модели/ÜBUNGEN/Fox.STL'), 'мои модели/übungen/fox.stl');
  assert.strictEqual(db.prepare('SELECT LOWER(NULL)').pluck().get(), null);
  assert.strictEqual(db.prepare('SELECT LOWER(12)').pluck().get(), '12');
  assert.strictEqual(db.transaction(() => db.prepare("SELECT 'Ж' LIKE 'ж' OR LOWER('Ж') LIKE 'ж'").pluck().get())(), 1);
  db.close();
});
