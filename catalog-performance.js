'use strict';

const tracked = new WeakSet();
const searchable = new WeakSet();
const fields = ['fileName', 'designer', 'parentModel', 'notes', 'filePath', 'source', 'license'];
const text = prefix => fields.map(f => "lower(coalesce(" + prefix + f + ",''))").join(' || char(10) || ');

// Build only on the first desktop scan, never in the window startup path.
function ensureReadyIndex(db) {
  db.exec(`CREATE INDEX IF NOT EXISTS idx_models_ready_path ON models(filePath)
    WHERE thumbnail IS NOT NULL AND thumbnail <> '' AND thumbnail <> '3d.png' AND deleted_at IS NULL`);
}

function optimizeIndexes(db) {
  db.transaction(() => {
    db.exec(`CREATE INDEX IF NOT EXISTS idx_models_missing_image ON models(id)
      WHERE thumbnail IS NULL OR thumbnail = '' OR thumbnail = '3d.png';
      DROP INDEX IF EXISTS idx_models_thumbnail;`);
    // Older imported databases may lack the unique constraint.
    const hasPath = db.pragma('index_list(models)').some(index => {
      if (!index.unique || index.partial || index.origin !== 'u') return false;
      const cols = db.prepare('SELECT * FROM pragma_index_xinfo(?) WHERE key=1').all(index.name);
      return cols.length === 1 && cols[0].name === 'filePath' && cols[0].coll === 'BINARY';
    });
    db.exec(hasPath ? 'DROP INDEX IF EXISTS idx_models_filepath'
      : 'CREATE INDEX IF NOT EXISTS idx_models_filepath ON models(filePath)');
  })();
}

// Local writes which affect membership/order advance the counter transactionally.
// An external writer is always treated conservatively, including thumbnail edits.
function trackCatalog(db) {
  if (tracked.has(db)) return;
  db.transaction(() => {
    db.exec('CREATE TEMP TABLE catalog_epoch(n INTEGER); INSERT INTO catalog_epoch VALUES (0)');
    for (const table of ['models','tags','model_tags','filaments','model_filaments','collection_models','collections','model_embeddings','model_geometry']) {
      const cols = db.pragma('table_info(' + table + ')');
      if (!cols.length) continue;
      const update = table === 'models' ? 'UPDATE OF ' + cols.filter(c => c.name !== 'thumbnail')
        .map(c => '"' + c.name.replaceAll('"', '""') + '"').join(',') : 'UPDATE';
      for (const event of ['INSERT', 'DELETE', update]) {
        db.exec(`CREATE TEMP TRIGGER epoch_${table}_${event.split(' ')[0]} AFTER ${event} ON main.${table}
          BEGIN UPDATE catalog_epoch SET n=n+1; END`);
      }
    }
  })();
  tracked.add(db);
}

function revision(db) {
  const counter = tracked.has(db) ? '(SELECT n FROM temp.catalog_epoch)' : 'total_changes()';
  return db.prepare("SELECT " + counter + " || '/' || data_version FROM pragma_data_version").pluck().get();
}

function ensureSearch(db) {
  if (searchable.has(db)) return;
  db.transaction(() => {
    const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE name='catalog_text_v1'").get();
    db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS catalog_text_v1 USING fts5(body, tokenize='trigram', detail=none);
      CREATE TRIGGER IF NOT EXISTS catalog_text_insert AFTER INSERT ON models BEGIN
        INSERT OR REPLACE INTO catalog_text_v1(rowid,body) VALUES(new.id,${text('new.')});
      END;
      CREATE TRIGGER IF NOT EXISTS catalog_text_delete AFTER DELETE ON models BEGIN
        DELETE FROM catalog_text_v1 WHERE rowid=old.id;
      END;
      CREATE TRIGGER IF NOT EXISTS catalog_text_update AFTER UPDATE OF id,${fields.join(',')} ON models
      WHEN old.id IS NOT new.id OR ${fields.map(f => 'old.' + f + ' IS NOT new.' + f).join(' OR ')} BEGIN
        DELETE FROM catalog_text_v1 WHERE rowid=old.id;
        INSERT OR REPLACE INTO catalog_text_v1(rowid,body) VALUES(new.id,${text('new.')});
      END;`);
    if (!exists) db.exec('INSERT INTO catalog_text_v1(rowid,body) SELECT id,' + text('') + ' FROM models');
    db.prepare('SELECT rowid FROM catalog_text_v1 LIMIT 0').all();
  })();
  searchable.add(db);
}

// Only narrow positive literals. Keep the full original predicate for final
// verification including notes preference, tags and filament matches.
function narrowSearch(db, filters, conditions, params) {
  if (!searchable.has(db) || filters.searchInverted) return;
  const clauses = filters.searchTokens?.length ? filters.searchTokens : filters.searchClauses;
  let term = filters.search;
  if (clauses?.length) {
    const c = clauses[0];
    if (clauses.length !== 1 || (c.t && c.t !== 'clause') || (c.field && c.field !== 'all')) return;
    term = c.value;
  }
  if (typeof term !== 'string' || !/^[a-zA-Z0-9 .-]{3,128}$/.test(term.trim())) return;
  conditions.push(`models.id IN (SELECT rowid FROM catalog_text_v1 WHERE body LIKE ?
    UNION ALL SELECT model_id FROM model_tags UNION ALL SELECT model_id FROM model_filaments)`);
  params.push('%' + term.trim().toLowerCase() + '%');
}
module.exports = { ensureReadyIndex, optimizeIndexes, trackCatalog, revision, ensureSearch, narrowSearch };

// The in-memory revision used for pagination doesn't survive a restart.
// A transactional stamp also catches changes made by other SQLite connections.
const gridTracked = new WeakSet();
const mutations = ['INSERT','UPDATE','DELETE'];
function ensureGridStamp(db) {
  db.transaction(() => {
    db.exec('CREATE TABLE IF NOT EXISTS printsilo_grid_version (id INTEGER PRIMARY KEY CHECK(id=1), stamp TEXT NOT NULL)');
    const names = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='models'").pluck().all());
    for (const op of mutations) {
      const name = 'printsilo_grid_v1_' + op;
      if (names.has(name)) continue;
      db.exec(`CREATE TRIGGER ${name} AFTER ${op} ON models BEGIN
        UPDATE printsilo_grid_version SET stamp=hex(randomblob(16)) WHERE id=1;
      END; DELETE FROM printsilo_grid_version`);
    }
    db.exec('INSERT OR IGNORE INTO printsilo_grid_version VALUES(1,hex(randomblob(16)))');
  })();
  gridTracked.add(db);
}
function gridStamp(db) {
  if (!gridTracked.has(db) || !db.open) return null;
  try {
    return db.prepare("SELECT stamp FROM printsilo_grid_version WHERE id=1 AND (SELECT count(*) FROM sqlite_master WHERE type='trigger' AND tbl_name='models' AND name GLOB 'printsilo_grid_v1_*')=3").pluck().get() || null;
  } catch { return null; }
}
module.exports.ensureGridStamp = ensureGridStamp;
module.exports.gridStamp = gridStamp;

// Use Node's native Base64 codec once in main. Binary bytes cross IPC before
// the catalog is requested, never embedded in a second JSON envelope.
function packCovers(front) {
  return JSON.parse(front).slice(0,50).flatMap(({id,filePath,image},index) => {
    const match = typeof image === 'string' && /^data:image\/(png|jpeg|webp);base64,/.exec(image);
    if (!match) return [];
    const bytes = Buffer.from(image.slice(match[0].length),'base64');
    return bytes.length ? [{index,id,filePath,prefix:match[0],bytes}] : [];
  });
}
module.exports.packCovers = packCovers;

// A multi-image column can exceed the normal IPC cap even if its first
// image is small. Read a bounded prefix only for missed startup covers.
function fillCoverGaps(db, cards, thumbs) {
  const cap = 256 * 1024;
  let remaining = 2 * 1024 * 1024;
  let attempts = 0;
  const prefix = db.prepare(`SELECT substr(CAST(thumbnail AS BLOB),1,?) AS bytes,
    octet_length(thumbnail) AS size FROM models
    WHERE id=? AND filePath=? AND deleted_at IS NULL AND octet_length(thumbnail) <= 2097152`);
  for (const {id,filePath} of cards) {
    if (thumbs[filePath] !== undefined) continue;
    if (++attempts > 16 || remaining <= 0) break;
    const row = prefix.get(Math.min(cap,remaining) + 2,id,filePath);
    if (!row?.bytes) continue;
    const split = row.bytes.indexOf('::');
    const end = split === -1 ? row.size : split;
    if (end > cap || end > remaining) continue;
    const data = row.bytes.toString('utf8',0,end);
    if (!/^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(data)) continue;
    thumbs[filePath] = data;
    remaining -= end;
  }
}
module.exports.fillCoverGaps = fillCoverGaps;
