'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createTracker, runPool, SIZE_MATE_SQL, BINS } = require('../printsilo-dedupe-core');

test('counts extra copies, including copies of files hashed earlier', () => {
  const models = [{ size: 100 }, { size: 100 }, { size: 100 }, { size: 50 }];
  const t = createTracker(models, ['old']);
  t.done(models[0], 'a'); t.done(models[1], 'a'); t.done(models[2], null); t.done(models[3], 'old');
  const s = t.stats();
  assert.strictEqual(s.duplicates, 2);
  assert.strictEqual(s.duplicateBytes, 150);
  assert.strictEqual(s.work, s.workTotal);
  assert.strictEqual(s.bins.length, BINS);
  assert.strictEqual(s.bins.reduce((a, b) => a + b), 2);
});

test('pool runs every item once, within the limit, and stops when asked', async () => {
  let active = 0, peak = 0; const seen = [];
  await runPool([1, 2, 3, 4, 5, 6, 7], 3, async (i) => { peak = Math.max(peak, ++active); await new Promise((r) => setTimeout(r, 2)); seen.push(i); active--; });
  assert.deepStrictEqual(seen.sort(), [1, 2, 3, 4, 5, 6, 7]);
  assert.strictEqual(peak, 3);
  const some = [];
  await runPool([1, 2, 3, 4], 1, async (i) => { some.push(i); }, () => some.length === 2);
  assert.deepStrictEqual(some, [1, 2]);
});

test('only files that share a size, or have no size, are hashed', () => {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE models (filePath TEXT, size INTEGER); INSERT INTO models VALUES ('a',10),('b',10),('c',11),('d',NULL),('e',0),('url::x',11)");
  const rows = db.prepare(`SELECT filePath FROM models WHERE filePath NOT LIKE 'url::%' AND ${SIZE_MATE_SQL} ORDER BY filePath`).all();
  assert.deepStrictEqual(rows.map((r) => r.filePath), ['a', 'b', 'd', 'e']);
});
