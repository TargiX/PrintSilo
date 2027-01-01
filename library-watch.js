'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

async function identity(root) {
  const stat = await fs.stat(root);
  if (!stat.isDirectory()) throw new Error('Not a directory');
  return stat.dev + ':' + stat.ino;
}

// Event paths are hints only. Never infer deletion from an event, and never
// reuse a partial snapshot for reconciliation after an outage or overflow.
function createWatch({ events, reconcile, debounce = 1200, initial = 60000, interval = 6 * 3600000 }) {
  const states = new Map();
  const c = events?.constants || {};
  const loss = c.MustScanSubDirs | c.UserDropped | c.KernelDropped | c.EventIdsWrapped |
    c.RootChanged | c.Mount | c.Unmount;
  let closed = false;

  function enqueue(state, full, delay) {
    if (closed || !states.has(state.root)) return;
    state.full ||= full;
    if (state.timer) return;
    state.timer = setTimeout(() => run(state), delay);
    state.timer.unref();
  }
  async function run(state) {
    state.timer = null;
    if (closed || state.busy || states.get(state.root) !== state) return;
    state.busy = true;
    const paths = state.full ? null : [...state.changed];
    state.changed.clear();
    state.full = false;
    try {
      if (!state.key || await identity(state.root) !== state.key) throw new Error('Library offline or replaced');
      await reconcile(state.root, paths, async () => !closed && states.get(state.root) === state &&
        await identity(state.root) === state.key);
      if (!paths) state.lastFull = Date.now();
    } catch (err) {
      console.warn('Library check deferred:', err.message);
      enqueue(state, true, 60000);
    } finally {
      state.busy = false;
      if (state.full || state.changed.size) enqueue(state, state.full, debounce);
    }
  }
  function detach(state) {
    clearTimeout(state.timer);
    clearTimeout(state.first);
    states.delete(state.root);
    if (state.stop) Promise.resolve(state.stop()).catch(err => console.warn('FSEvents stop:', err.message));
  }
  function changed(state, file, flags) {
    if (states.get(state.root) !== state) return;
    const relative = path.relative(state.root, file);
    if (flags & loss || !relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) ||
        flags & (c.ItemRemoved | c.ItemRenamed | c.ItemIsSymlink) || state.changed.size >= 256) {
      enqueue(state, true, debounce);
    } else if (!(flags & c.ItemIsDir) || flags & c.ItemCreated) {
      state.changed.add(file);
      enqueue(state, false, debounce);
    }
  }
  async function sync(roots) {
    const desired = new Set(roots.filter(x => path.isAbsolute(x) && x !== path.parse(x).root).map(x => path.resolve(x)));
    for (const state of states.values()) if (!desired.has(state.root)) detach(state);
    for (const root of desired) {
      const key = await identity(root).catch(() => null);
      if (closed) return;
      let state = states.get(root);
      if (state && state.key !== key) { detach(state); state = null; }
      if (!key) {
        if (!state) states.set(root, { root, key });
        continue;
      }
      if (!state) {
        state = { root, key, changed: new Set(), lastFull: Date.now() };
        states.set(root, state);
        try {
          state.stop = events?.watch(root, (file, flags) => changed(state, file, flags));
        } catch (err) { console.warn('FSEvents unavailable:', err.message); }
        // Do not let the initial low-priority pass delay incoming changes.
        const first = setTimeout(() => {
          if (states.get(root) === state) enqueue(state, true, 0);
        }, initial);
        first.unref();
        state.first = first;
      } else if (Date.now() - state.lastFull >= (state.stop ? interval : 300000)) {
        enqueue(state, true, debounce);
      }
    }
  }
  return { sync, close() {
    closed = true;
    for (const state of states.values()) { clearTimeout(state.first); detach(state); }
  } };
}

module.exports = { createWatch };
