'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { scanSummary } = require('../scan-summary');

test('limits thumbnail work to active models in the scanned scope for both query paths', t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE models(filePath TEXT PRIMARY KEY, thumbnail TEXT, deleted_at TEXT);
    CREATE INDEX idx_models_missing_image ON models(filePath)
    WHERE (thumbnail IS NULL OR thumbnail = '' OR thumbnail = '3d.png') AND deleted_at IS NULL;
    INSERT INTO models VALUES ('other', NULL, NULL), ('0', 'ok', NULL), ('1', NULL, 'gone'),
      ('2', NULL, NULL), ('3', '', NULL), ('4', '3d.png', NULL);`);
  const files = Array.from({length: 3001}, (_, i) => ({filePath: String(i)}));
  for (const scope of [files.slice(0, 5), files]) {
    const small = scanSummary(db, scope, 3);
    assert.equal(small.thumbnailCount, 3);
    assert.equal(small.fileCount, scope.length);
    assert.deepEqual(small.files.map(f => f.filePath).sort(), ['2', '3', '4']);
    assert.deepEqual(scanSummary(db, scope, 2), {
      compact: true, fileCount: scope.length, thumbnailCount: 3, files: []
    });
  }
});


test('ready-path index counts only active ingested models, including restored files', t => {
  const db = new Database(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE models(id INTEGER PRIMARY KEY, filePath TEXT UNIQUE, thumbnail TEXT, deleted_at TEXT);
    WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x < 3010)
    INSERT INTO models SELECT x, 'file'||x, CASE WHEN x<=3000 THEN 'image' END, CASE WHEN x=3010 THEN 'gone' END FROM n;`);
  require('../catalog-performance').ensureReadyIndex(db);
  const files = db.prepare('select filePath from models').all();
  const count = () => scanSummary(db,files,80,true);
  assert.equal(count().thumbnailCount,9);
  assert.equal(count().files.length,9);
  db.exec("UPDATE models SET deleted_at=NULL; UPDATE models SET thumbnail='3d.png' WHERE id=2");
  assert.equal(count().thumbnailCount,11);
  assert.equal(scanSummary(db,files,10,true).files.length,0);
});
