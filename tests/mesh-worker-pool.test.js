'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createPool, exactBuffer } = require('../mesh-worker-pool');

const tick = () => new Promise(resolve => setImmediate(resolve));

function setup(options = {}) {
  const workers = [];
  const pool = createPool({ limit: 1, ...options, createWorker() {
    const worker = {
      postMessage(data, transfers) {
        this.last = structuredClone(data, { transfer: transfers });
      },
      terminate() { this.stopped = true; },
      done(id = this.last.id) { this.onmessage({ data: { id, success: true } }); }
    };
    workers.push(worker);
    return worker;
  } });
  return { workers, pool };
}

test('transfer whole buffers, copy only the requested slice of shared storage', () => {
  const bytes = new Uint8Array([1, 2, 3, 4]);
  assert.equal(exactBuffer(bytes.buffer), bytes.buffer);
  assert.equal(exactBuffer(bytes), bytes.buffer);
  assert.deepEqual(new Uint8Array(exactBuffer(bytes.subarray(1, 3))), new Uint8Array([2, 3]));
  assert.equal(exactBuffer(null), null);
});

test('queue defers file reads, transfers the payload, reuses workers and rejects stale replies', async () => {
  const { workers, pool } = setup({ limit: 2, maxBytes: 100 });
  const bytes = new Uint8Array([4, 5]);
  let reads = 0;
  const first = pool.run(() => ({ arrayBuffer: bytes.buffer }), { bytes: 70 });
  const second = pool.run(() => { reads++; return {}; }, { bytes: 40 });
  await tick();
  assert.equal(bytes.byteLength, 0);
  assert.equal(reads, 0);
  const worker = workers[0];
  assert.deepEqual(new Uint8Array(worker.last.arrayBuffer), new Uint8Array([4, 5]));
  const id = worker.last.id;
  worker.done();
  await first;
  await tick();
  assert.equal(reads, 1);
  assert.equal(workers.length, 1);
  worker.done(id);
  worker.done();
  assert.equal((await second).id, worker.last.id);
});

test('aborting a queued or running model discards only its job', async () => {
  const { workers, pool } = setup();
  const a = new AbortController(), b = new AbortController();
  let reads = 0;
  const first = pool.run(() => ({}), { signal: a.signal });
  const second = pool.run(() => { reads++; return {}; }, { signal: b.signal });
  const last = pool.run(() => ({}));
  await tick();
  b.abort();
  await assert.rejects(second, { thumbnailLoadAborted: true });
  assert.equal(reads, 0);
  a.abort();
  await assert.rejects(first, { name: 'AbortError' });
  await tick();
  assert.ok(workers[0].stopped);
  workers[1].done();
  await last;
});

test('a worker error retires that worker, and idle workers expire', async () => {
  const { workers, pool } = setup({ idleMs: 5 });
  const job = pool.run(() => ({}));
  await tick();
  workers[0].onerror({ message: 'bad worker' });
  await assert.rejects(job, { workerUnavailable: true });
  assert.ok(workers[0].stopped);
  const next = pool.run(() => ({}));
  await tick();
  workers[1].done();
  await next;
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.ok(workers[1].stopped);
});
