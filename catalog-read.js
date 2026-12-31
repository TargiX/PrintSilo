'use strict';

// Long reads get their own SQLite connection. The app connection remains the
// only writer, including any repair following an integrity check.
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { buildFolderForest } = require('./folder-tree-lib');
const ORDER_WINDOW = 100000;

function read(db, task, options) {
  if (task === 'integrity') return db.pragma('integrity_check');
  if (task === 'folders') {
    const paths = db.prepare('SELECT filePath FROM models').pluck().iterate();
    return buildFolderForest(paths, options);
  }
  if (task === 'order') {
    const { where, order, params, offset } = options;
    return db.prepare(`SELECT models.id FROM models ${where} ${order} LIMIT ? OFFSET ?`)
      .pluck().all(...params, ORDER_WINDOW, offset);
  }
  throw new Error('Unknown catalog operation');
}

if (!isMainThread && workerData?.catalogRead) {
  const Database = require('./printsilo-missing').withEveryLetter(require('better-sqlite3'));
  parentPort.on('message', ({ task, options }) => {
    const db = new Database(workerData.filename, { readonly: true, fileMustExist: true });
    let result;
    try {
      result = read(db, task, options);
    } finally {
      db.close();
    }
    parentPort.postMessage(result);
  });
}

const pending = new WeakMap();
const idle = new WeakMap();

// Keep at most one warm thread between searches. The file is always closed
// before publishing a result, so the idle thread holds no database lock.
function takeReader(db) {
  const spare = idle.get(db);
  if (!spare) return null;
  idle.delete(db);
  clearTimeout(spare.timer);
  spare.worker.ref();
  return spare.worker;
}

function runInReader(db, task, options) {
  return new Promise((resolve, reject) => {
    const worker = takeReader(db) || new Worker(__filename, {
      workerData: { catalogRead: true, filename: db.name }
    });
    const onExit = code => reject(new Error(`Catalog reader exited without a result (${code})`));
    worker.once('error', reject);
    worker.once('exit', onExit);
    worker.once('message', result => {
      worker.off('error', reject);
      worker.off('exit', onExit);
      if (idle.has(db) || !db.open) {
        worker.terminate();
      } else {
        worker.unref();
        const timer = setTimeout(() => takeReader(db)?.terminate(), 15000);
        timer.unref();
        idle.set(db, { worker, timer });
      }
      resolve(result);
    });
    try {
      worker.postMessage({ task, options });
    } catch (err) {
      worker.terminate();
      reject(err);
    }
  });
}

function readCatalog(db, task, options) {
  if (db.memory || !db.name) return Promise.resolve(read(db, task, options));
  let reads = pending.get(db);
  if (!reads) pending.set(db, reads = new Map());
  const key = JSON.stringify([task, options]);
  if (reads.has(key)) return reads.get(key);

  const operation = runInReader(db, task, options).catch(error => {
    // Keep the old path usable on platforms where the worker cannot load the native module.
    if (!db.open) throw error;
    console.warn(`Catalog reader unavailable for ${task}, using the main connection:`, error.message);
    return read(db, task, options);
  }).finally(() => reads.delete(key));
  reads.set(key, operation);
  return operation;
}

async function checkIntegrity(db) {
  // In rollback-journal mode the read lock can outlast SQLite's default
  // five-second writer timeout. Let an edit wait for the check as it did when
  // this was synchronous. WAL readers already allow concurrent writes.
  if (db.memory || db.pragma('journal_mode', { simple: true }) === 'wal') {
    return readCatalog(db, 'integrity');
  }
  const timeout = db.pragma('busy_timeout', { simple: true });
  if (timeout >= 120000) return readCatalog(db, 'integrity');
  db.pragma('busy_timeout = 120000');
  try {
    return await readCatalog(db, 'integrity');
  } finally {
    if (db.open) db.pragma(`busy_timeout = ${timeout}`);
  }
}

// On Windows even a read-only handle may prevent replacing a database file.
async function finishCatalogReads(db) {
  const reads = pending.get(db);
  while (reads?.size) await Promise.allSettled(reads.values());
  takeReader(db)?.terminate();
  orders.delete(db);
}

function ensureCatalogIndexes(db) {
  // SQLite needs the ascending id tie-breaker even on the descending date sort.
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_models_active_added ON models(deleted_at, dateAdded ASC, id ASC);
    CREATE INDEX IF NOT EXISTS idx_models_active_modified ON models(deleted_at, modifiedDate DESC, id ASC);
  `);
}

// SQLite matches an expression index by its syntax. Keep the tests for a
// thumbnail and for a multi-image separator identical in the SELECT and DDL.
function thumbnailExpressions(prefix = '') {
  const image = prefix + 'thumbnail';
  return [
    `CASE WHEN ${image} IS NOT NULL AND ${image} != '' AND ${image} != '3d.png' THEN 1 ELSE 0 END`,
    `CASE WHEN ${image} IS NOT NULL AND INSTR(${image}, '::') > 0 THEN 1 ELSE 0 END`
  ];
}

function thumbnailFlags(prefix) {
  const [present, multiple] = thumbnailExpressions(prefix);
  return `${present} AS hasThumbnail, ${multiple} AS hasMultipleThumbnails`;
}

function ensurePageIndex(db) {
  // Reading even a small field stored after a large image may require walking
  // its overflow pages. Include those fields and two flags, never the image.
  db.exec(`CREATE INDEX IF NOT EXISTS idx_models_page_v1 ON models(
    id, ${thumbnailExpressions().join(', ')},
    parentModel, hash, size, license, modifiedDate, dateAdded, isNew, rating, favorite,
    bundleKey, bundleLabel, bundleKind, print_status, print_count, last_printed_at
  )`);
}

function pageSource(db) {
  // Restoring a pre-index backup swaps the database without restarting.
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_models_page_v1'").get()
    ? 'models INDEXED BY idx_models_page_v1'
    : 'models';
}

// Sorts without a covering index would otherwise repeat a full sort for
// every OFFSET. Keep one bounded window of IDs per database, never model
// contents. Only the main process supplies SQL fragments, just as for paging.
const orders = new WeakMap();

function revision(db) {
  // total_changes sees this connection's writes, data_version sees other writers.
  return db.prepare("SELECT total_changes() || '/' || data_version FROM pragma_data_version").pluck().get();
}

async function orderedPageIds(db, { where, order, params, offset, limit }) {
  const key = JSON.stringify([where, order, params]);
  let state = orders.get(db);
  if (offset) {
    if (state?.key !== key || state.next !== offset || state.revision !== revision(db)) return null;
  } else {
    orders.delete(db);
    // For small libraries the extra connection costs more than a direct query.
    if (!db.prepare('SELECT 1 FROM models LIMIT 1 OFFSET 2000').get()) return null;
    state = { key, revision: revision(db) };
    orders.set(db, state);
  }
  if (!state.ids || (state.ids.length === ORDER_WINDOW && offset + limit > state.start + ORDER_WINDOW)) {
    state.start = offset;
    state.ids = await readCatalog(db, 'order', { where, order, params, offset, revision: state.revision });
    if (orders.get(db) !== state || !db.open || state.revision !== revision(db)) return null;
  }
  const start = offset - state.start;
  const page = state.ids.slice(start, start + limit);
  state.next = offset + page.length;
  if (page.length < limit) orders.delete(db);
  return page;
}

module.exports = {
  readCatalog, checkIntegrity, finishCatalogReads, ensureCatalogIndexes, orderedPageIds,
  ensurePageIndex, thumbnailFlags, pageSource
};
