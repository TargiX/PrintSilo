/**
 * PrintSilo: a file that is not where it was does not lose what was written about it.
 *
 * Upstream deletes the model of a missing file with its tags, notes and prints. A moved file
 * was meant to be recognized by its hash, but a scan has no hashes, so it came back empty.
 *
 * Here the model of a missing file leaves the library whole: its row and every row that
 * belongs to it go to the table missing_models, so no other query meets a model without a
 * file. When a scan finds the file, at the old place or at a new one, all of it comes back
 * under the same id.
 */
'use strict';

const fs = require('fs');
const { runPool } = require('./printsilo-dedupe-core');

const TABLE = 'missing_models';
// The place of a model. Taken from the file that was found, all the rest from what was kept.
const PLACE = ['filePath', 'fileName', 'size', 'modifiedDate', 'bundleKey', 'bundleLabel', 'bundleKind'];
const FIELDS = 'id, filePath, fileName, size, hash, modifiedDate';

const quoted = (name) => `"${String(name).replace(/"/g, '""')}"`;
const columns = (db, table) => db.prepare(`PRAGMA table_info(${quoted(table)})`).all().map((c) => c.name);
const diskPath = (filePath) => String(filePath).split('::')[0];

function ensureSchema(db) {
  db.prepare(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      model_id INTEGER PRIMARY KEY,
      filePath TEXT NOT NULL,
      fileName TEXT,
      size INTEGER,
      hash TEXT,
      modifiedDate DATETIME,
      missing_at DATETIME NOT NULL,
      kept_json TEXT NOT NULL
    )
  `).run();
}

/** Tables with rows of a model, and with rows of a print of a model: also those added later. */
function relatives(db) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name)
    .filter((name) => name !== TABLE && name !== 'removed_models');
  const columnsOf = Object.fromEntries([...tables, 'models'].map((name) => [name, columns(db, name)]));
  const having = (column) => tables.filter((name) => columnsOf[name].includes(column));
  return { ofModel: having('model_id'), ofPrint: having('event_id'), columnsOf };
}

const PRINTS = 'event_id IN (SELECT id FROM print_events WHERE model_id = ?)';

function rowsOf(db, tables, id) {
  const rows = {};
  for (const name of tables.ofModel) rows[name] = db.prepare(`SELECT * FROM ${quoted(name)} WHERE model_id = ?`).all(id);
  for (const name of tables.ofPrint) rows[name] = db.prepare(`SELECT * FROM ${quoted(name)} WHERE ${PRINTS}`).all(id);
  return rows;
}

function drop(db, tables, id) {
  for (const name of tables.ofPrint) db.prepare(`DELETE FROM ${quoted(name)} WHERE ${PRINTS}`).run(id);
  for (const name of tables.ofModel) db.prepare(`DELETE FROM ${quoted(name)} WHERE model_id = ?`).run(id);
  db.prepare('DELETE FROM models WHERE id = ?').run(id);
}

const toText = (value) => JSON.stringify(value, (key, v) => (v && v.type === 'Buffer' && Array.isArray(v.data) ? { $blob: Buffer.from(v.data).toString('base64') } : v));
const fromText = (text) => JSON.parse(text, (key, v) => (v && typeof v.$blob === 'string' ? Buffer.from(v.$blob, 'base64') : v));

function insert(db, tables, table, row) {
  const names = tables.columnsOf[table].filter((name) => Object.prototype.hasOwnProperty.call(row, name));
  db.prepare(`INSERT INTO ${quoted(table)} (${names.map(quoted).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`)
    .run(...names.map((name) => row[name]));
}

/** Takes the models of missing files out of the library, with all that belongs to them. */
function keep(db, files) {
  ensureSchema(db);
  const now = new Date().toISOString();
  const find = db.prepare('SELECT * FROM models WHERE id = ?');
  const put = db.prepare(`INSERT OR REPLACE INTO ${TABLE} (model_id, filePath, fileName, size, hash, modifiedDate, missing_at, kept_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  return db.transaction(() => {
    const tables = relatives(db);
    let count = 0;
    for (const { id } of files) {
      const model = find.get(id);
      if (!model) continue;
      put.run(id, model.filePath, model.fileName, model.size, model.hash, model.modifiedDate, now, toText({ model, rows: rowsOf(db, tables, id) }));
      drop(db, tables, id);
      count += 1;
    }
    return count;
  })();
}

/** Puts a kept model back, in place of the empty one the scan has just made for its file. */
function giveBack(db, tables, id, found) {
  const { model, rows } = fromText(db.prepare(`SELECT kept_json FROM ${TABLE} WHERE model_id = ?`).get(id).kept_json);
  drop(db, tables, found.id);
  if (model.size !== found.size) model.hash = null;
  for (const name of PLACE) model[name] = found[name];
  insert(db, tables, 'models', model);
  for (const name of [...tables.ofModel, ...tables.ofPrint]) {
    for (const row of rows[name] || []) {
      try { insert(db, tables, name, row); } catch (error) {
        // A tag, a filament or a collection that was deleted in the meantime stays deleted.
        if (!/^SQLITE_CONSTRAINT/.test(error.code || '')) throw error;
      }
    }
  }
  db.prepare(`DELETE FROM ${TABLE} WHERE model_id = ?`).run(id);
}

/** The model is still in the library, its file went elsewhere. */
function follow(db, tables, id, found) {
  drop(db, tables, found.id);
  db.prepare(`UPDATE models SET ${PLACE.map((name) => `${name} = ?`).join(', ')} WHERE id = ?`).run(...PLACE.map((name) => found[name]), id);
}

/** The disk itself is not there: its files did not move, they are away with it. */
function away(filePath) {
  const name = diskPath(filePath).replace(/\\/g, '/');
  const disk = name.match(/^(\/Volumes\/[^/]+|\/(?:run\/)?media\/[^/]+\/[^/]+|\/mnt\/[^/]+|[a-z]:\/|\/\/[^/]+\/[^/]+\/)/i);
  return !!disk && !fs.existsSync(disk[1]);
}

/** How many folders from the end the two paths have in common. */
function kinship(a, b) {
  const [x, y] = [a, b].map((p) => String(p).split(/[\\/]|::/).reverse());
  let n = 0;
  while (n < x.length && x[n] === y[n]) n += 1;
  return n;
}

const extension = (name) => (String(name).match(/\.[^.]+$/) || [''])[0].toLowerCase();
const isHash = (hash) => /^[0-9a-f]{32}$/i.test(hash || '');

/**
 * Which found file is which lost one. The size is the same; then the hash decides where there
 * is one, else the name with the time of the last change, the name, or the time (renamed).
 * The last two only where there is no other to mix it up with.
 */
async function pair(lost, found, hashOf) {
  const pairs = [];
  const bySize = new Map();
  for (const one of lost) {
    if (!(one.size > 0)) continue;
    if (!bySize.has(one.size)) bySize.set(one.size, []);
    bySize.get(one.size).push(one);
  }
  const groups = new Map();
  for (const one of found) {
    if (!bySize.has(one.size)) continue;
    if (!groups.has(one.size)) groups.set(one.size, []);
    groups.get(one.size).push(one);
  }

  for (const [size, files] of groups) {
    const olds = new Set(bySize.get(size));
    const news = new Set(files);
    const hashes = new Map();
    if ([...olds].some((old) => isHash(old.hash))) {
      for (const file of news) hashes.set(file, isHash(file.hash) ? file.hash : await hashOf(file.filePath).catch(() => null));
    }
    const known = (old, file) => isHash(old.hash) && isHash(hashes.get(file));
    const other = (old, file) => known(old, file) && old.hash !== hashes.get(file);
    const named = (old, file) => old.fileName === file.fileName;
    const timed = (old, file) => Math.abs(Date.parse(old.modifiedDate) - Date.parse(file.modifiedDate)) <= 2000; // FAT counts in two seconds
    const take = (same, single) => {
      for (const file of [...news]) {
        const fits = [...olds].filter((old) => same(old, file) && !other(old, file));
        if (!fits.length) continue;
        if (single && (fits.length > 1 || [...news].filter((one) => same(fits[0], one)).length > 1)) continue;
        const old = fits.sort((a, b) => kinship(b.filePath, file.filePath) - kinship(a.filePath, file.filePath))[0];
        olds.delete(old);
        news.delete(file);
        pairs.push([old, file]);
      }
    };
    take((old, file) => known(old, file) && named(old, file));
    take(known);
    take((old, file) => named(old, file) && timed(old, file));
    take(named, true);
    take((old, file) => timed(old, file) && extension(old.fileName) === extension(file.fileName), true);
  }
  return pairs;
}

/**
 * After a scan: the models of the files it found again, or found elsewhere, get back what they
 * had. `fresh` are the paths it had not known, `gone` the ids of models it saw no file for.
 * Returns the paths that are new indeed.
 */
async function afterScan(db, { fresh, gone = [], seen, incomplete, hashOf = async () => null }) {
  ensureSchema(db);
  const result = { back: 0, moved: 0, fresh };
  if (!fresh.length) return result;
  const paths = new Set(fresh);
  const kept = db.prepare(`SELECT model_id AS id, filePath, fileName, size, hash, modifiedDate, 1 AS kept FROM ${TABLE}`).all();
  const live = "deleted_at IS NULL AND filePath NOT LIKE 'url::%'";
  const select = `SELECT ${FIELDS}, bundleKey, bundleLabel, bundleKind FROM models WHERE ${live}`;
  // A typical rescan adds only a few files. Limit candidate metadata to
  // those paths and matching sizes, keeping id order for ambiguous moves.
  const all = paths.size > 400 ? db.prepare(`${select} ORDER BY id`).all() : null;
  const placeholders = set => Array(set.size).fill('?').join(',');
  const found = all
    ? all.filter(one => paths.has(one.filePath))
    : db.prepare(`${select} AND filePath IN (${placeholders(paths)}) ORDER BY id`).all(...paths);
  if (!found.length || (!kept.length && all && found.length === all.length)) return result;

  const at = new Map(kept.map((one) => [one.filePath, one]));
  const pairs = found.filter((file) => at.has(file.filePath)).map((file) => [at.get(file.filePath), file]);
  const paired = new Set(pairs.flat());

  const rest = found.filter((file) => !paired.has(file));
  const sizes = new Set(rest.map((file) => file.size));
  const lostIds = new Set(gone);
  const lost = kept.filter((one) => !paired.has(one) && sizes.has(one.size));
  if (!incomplete && sizes.size) {
    const candidates = all || db.prepare(`${select} AND size IN (${placeholders(sizes)}) ORDER BY id`).all(...sizes);
    const possible = candidates.filter(one =>
      !paths.has(one.filePath) && !seen?.has(one.filePath) && sizes.has(one.size));
    await runPool(possible, 12, async one => {
      if (lostIds.has(one.id)) return;
      // A matching size may also belong to a file moved from another root.
      // A permission or device error must never be treated as a move.
      try {
        await fs.promises.access(diskPath(one.filePath));
      } catch (error) {
        if ((error.code === 'ENOENT' || error.code === 'ENOTDIR') && !away(one.filePath)) lostIds.add(one.id);
      }
    });
    // Retain ID order regardless of which disk answered first.
    for (const one of possible) if (lostIds.has(one.id)) lost.push(one);
  }
  pairs.push(...await pair(lost, rest, hashOf));
  if (!pairs.length) return result;

  db.transaction(() => {
    const tables = relatives(db);
    for (const [old, file] of pairs) {
      if (old.kept) giveBack(db, tables, old.id, file); else follow(db, tables, old.id, file);
      if (old.filePath === file.filePath) result.back += 1; else result.moved += 1;
      paths.delete(file.filePath);
    }
  })();
  result.fresh = fresh.filter((filePath) => paths.has(filePath));
  return result;
}

function list(db, limit = 200) {
  ensureSchema(db);
  return {
    count: db.prepare(`SELECT COUNT(*) AS n FROM ${TABLE}`).get().n,
    files: db.prepare(`SELECT model_id AS id, filePath, fileName, missing_at FROM ${TABLE} ORDER BY missing_at DESC, filePath LIMIT ?`).all(limit)
  };
}

function forget(db) {
  ensureSchema(db);
  return db.prepare(`DELETE FROM ${TABLE}`).run().changes;
}

/**
 * SQLite's own LOWER() knows only A to Z, while paths and search words are lowered here in
 * full. In a folder such as "Мои модели" or "Übungen" a scan saw no missing files, the folder
 * filter was empty, and a search for a name with a capital letter found nothing.
 * The database is opened again after a repair or a restore, so this is part of opening it.
 */
function withEveryLetter(Database) {
  return class extends Database {
    constructor(...args) {
      super(...args);
      this.function('lower', { deterministic: true }, (text) => (text == null ? null : String(text).toLowerCase()));
    }
  };
}

function installMain({ ipcMain }, getDb) {
  ipcMain.handle('printsilo-missing-list', () => list(getDb()));
  ipcMain.handle('printsilo-missing-forget', () => forget(getDb()));
}

module.exports = { installMain, withEveryLetter, keep, afterScan, list, forget };
