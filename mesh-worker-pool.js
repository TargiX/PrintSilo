'use strict';

(function () {
  // Callers give the worker ownership of the returned buffer. Never transfer
  // unrelated bytes from a sliced view or a pooled Node Buffer.
  function exactBuffer(raw) {
    if (raw instanceof ArrayBuffer) return raw;
    if (!(raw?.buffer instanceof ArrayBuffer)) return null;
    const start = raw.byteOffset || 0;
    const size = raw.byteLength ?? raw.length ?? 0;
    if (start === 0 && size === raw.buffer.byteLength) return raw.buffer;
    return raw.buffer.slice(start, start + size);
  }

  function createPool({
    limit = 1, maxBytes = Infinity, idleMs = 30000,
    createWorker = () => new Worker('parse-worker.js')
  } = {}) {
    const idle = new Set();
    const waiting = [];
    let nextId = 0;
    let running = 0;
    let bytesInUse = 0;

    function release(worker, retire) {
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      if (retire) {
        worker.terminate();
        return;
      }
      const slot = { worker };
      slot.timer = setTimeout(() => {
        idle.delete(slot);
        worker.terminate();
      }, idleMs);
      slot.timer.unref?.();
      idle.add(slot);
    }

    function dispatch() {
      while (waiting.length && running < limit) {
        // A single oversized job can always make progress.
        if (running && bytesInUse + waiting[0].bytes > maxBytes) break;
        const job = waiting.shift();
        running++;
        bytesInUse += job.bytes;
        start(job);
      }
    }

    function finish(job, error, data, retire = false) {
      if (job.done) return;
      job.done = true;
      job.signal?.removeEventListener('abort', job.abort);
      const queued = waiting.indexOf(job);
      if (queued >= 0) waiting.splice(queued, 1);
      else {
        running--;
        bytesInUse -= job.bytes;
        if (job.worker) release(job.worker, retire);
      }
      if (error) job.reject(error);
      else job.resolve(data);
      dispatch();
    }

    async function start(job) {
      const unavailable = event => {
        const error = new Error(event?.message || 'Mesh worker unavailable');
        error.workerUnavailable = true;
        finish(job, error, null, true);
      };
      try {
        const slot = idle.values().next().value;
        if (slot) {
          idle.delete(slot);
          clearTimeout(slot.timer);
        }
        const worker = job.worker = slot ? slot.worker : createWorker();
        worker.onerror = worker.onmessageerror = unavailable;
        worker.onmessage = ({ data }) => {
          if (data?.id !== job.id) return;
          const error = data.success ? null : new Error(data.error || 'Mesh parse failed');
          finish(job, error, data);
        };

        // Read only after a slot is available. Do not queue file contents in RAM.
        let payload;
        try {
          payload = await job.prepare();
        } catch (error) {
          finish(job, error);
          return;
        }
        if (job.done) return;
        const buffers = [payload.arrayBuffer, ...(payload.extraBuffers || [])];
        const transfers = [...new Set(buffers.filter(buffer => buffer instanceof ArrayBuffer))];
        worker.postMessage({ ...payload, id: job.id }, transfers);
      } catch (error) {
        unavailable(error);
      }
    }

    function run(prepare, { signal, bytes = 0 } = {}) {
      return new Promise((resolve, reject) => {
        const job = { id: ++nextId, prepare, signal, bytes, resolve, reject };
        job.abort = () => {
          const error = new Error('Load aborted');
          error.name = 'AbortError';
          error.thumbnailLoadAborted = true;
          finish(job, error, null, true);
        };
        waiting.push(job);
        if (signal?.aborted) return job.abort();
        signal?.addEventListener('abort', job.abort, { once: true });
        dispatch();
      });
    }

    return { run };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { createPool, exactBuffer };
  if (typeof window !== 'undefined') {
    // Reserve an interactive slot so a thumbnail batch cannot block the viewer.
    // CAD has a separate, serial worker to reuse the large OCCT WASM instance.
    window.MeshWorkers = {
      exactBuffer,
      preview: createPool(),
      cad: createPool({ idleMs: 120000 }),
      thumbnails: createPool({ limit: 5, maxBytes: 100 * 1024 * 1024 })
    };
  }
})();
