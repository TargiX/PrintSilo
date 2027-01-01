'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createWatch } = require('../library-watch');

test('coalesces edits, verifies losses and drops stale callbacks on remount', async t => {
  const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'library-watch-'));
  const root = path.join(dir, 'models');
  const file = path.join(root, 'test.stl');
  const calls = [];
  let publish, stopped = 0;
  const watcher = createWatch({
    debounce: 5,
    events: { constants: { UserDropped: 2 }, watch(_, callback) {
      publish = callback;
      return () => { stopped++; };
    } },
    async reconcile(_, paths, valid) { calls.push([paths, await valid()]); }
  });
  t.after(async () => { watcher.close(); await fs.rm(dir, { recursive: true }); });
  await fs.mkdir(root);
  await watcher.sync([root]);
  publish(file, 0);
  publish(file, 0);
  await delay(60);
  assert.deepEqual(calls, [[[file], true]]);
  publish(file, 0);
  publish(file, 2);
  await delay(60);
  assert.deepEqual(calls[1], [null, true]);
  const stale = publish;
  await fs.rename(root, root + '-offline');
  await watcher.sync([root]);
  assert.equal(stopped, 1);
  await fs.mkdir(root);
  await watcher.sync([root]);
  stale(file, 2);
  await delay(60);
  assert.equal(calls.length, 2);
});
