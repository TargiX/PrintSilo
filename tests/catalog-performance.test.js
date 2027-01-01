'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('../printsilo-missing').withEveryLetter(require('better-sqlite3'));
const { trackCatalog, optimizeIndexes, ensureSearch, narrowSearch, revision } = require('../catalog-performance');

function fixture(t) {
  const db = new Database(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE models(id INTEGER PRIMARY KEY, filePath TEXT UNIQUE, fileName, designer,
    parentModel, notes, source, license, thumbnail);
    CREATE INDEX idx_models_thumbnail ON models(thumbnail);
    CREATE INDEX idx_models_filepath ON models(filePath);
    CREATE TABLE model_tags(model_id); CREATE TABLE model_filaments(model_id);
    INSERT INTO models(id,filePath,fileName) VALUES (1,'1','MyDRAGON'),(2,'2','дракон');`);
  return db;
}

test('thumbnail writes retain order, but membership, tags and titles invalidate it', t => {
  const db = fixture(t);
  optimizeIndexes(db);
  optimizeIndexes(db);
  trackCatalog(db);
  const indexes = db.pragma('index_list(models)').map(x => x.name);
  assert(indexes.includes('idx_models_missing_image'));
  assert(!indexes.includes('idx_models_thumbnail') && !indexes.includes('idx_models_filepath'));
  assert.throws(() => db.exec("INSERT INTO models(filePath) VALUES ('1')"), /UNIQUE/);
  const first = revision(db);
  db.exec("UPDATE models SET thumbnail='photo'");
  assert.equal(first, revision(db));
  for (const sql of ["UPDATE models SET fileName='new',thumbnail=NULL", 'INSERT INTO model_tags VALUES(1)', 'DELETE FROM models']) {
    const prev = revision(db);
    db.exec(sql);
    assert.notEqual(prev, revision(db));
  }
});

test('trigram candidates track imports, edits, deletions and related rows', t => {
  const db = fixture(t);
  ensureSearch(db);
  const conditions = [], params = [];
  narrowSearch(db, {searchTokens:[{t:'clause',value:'dragon'}]}, conditions, params);
  const find = () => db.prepare('SELECT id FROM models WHERE ' + conditions[0] + ' ORDER BY id').pluck().all(...params);
  assert.deepEqual(find(), [1]);
  db.exec("UPDATE models SET fileName='other'; INSERT INTO models(id,notes) VALUES(3,'dragon'); INSERT INTO model_tags VALUES(2)");
  assert.deepEqual(find(), [2,3]);
  db.exec("DELETE FROM models WHERE id=3; INSERT INTO model_filaments VALUES(1)");
  assert.deepEqual(find(), [1,2]);
  for (const f of [{search:'дракон'},{search:'ab'},{search:'a_bc'},{search:'dragon',searchInverted:true},
    {searchTokens:[{t:'clause',value:'one'},{t:'op',op:'OR'},{t:'clause',value:'two'}]}]) {
    const guards = [];
    narrowSearch(db, f, guards, []);
    assert.equal(guards.length, 0);
  }
});
