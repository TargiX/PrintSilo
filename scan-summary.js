'use strict';

// Match the grid's thumbnail flags, including imported placeholder values.
// Keep an exact count above the lazy queue threshold without sending the paths.
function scanSummary(db, files, limit = 80, ingested = false) {
  // Only the desktop ingest caller guarantees unique paths already in models.
  if (ingested && files.length > 3000 &&
      db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_models_ready_path'").get()) {
    const ready = new Set(db.prepare(`SELECT filePath FROM models INDEXED BY idx_models_ready_path
      WHERE thumbnail IS NOT NULL AND thumbnail <> '' AND thumbnail <> '3d.png' AND deleted_at IS NULL
      UNION ALL SELECT filePath FROM models WHERE deleted_at IS NOT NULL`).pluck().all());
    let count = 0;
    const missing = [];
    for (const file of files) {
      if (!ready.has(file.filePath) && ++count <= limit) missing.push(file);
    }
    return { compact:true, fileCount:files.length, thumbnailCount:count, files:count > limit ? [] : missing };
  }
  const byPath = new Map(files.map(file => [file.filePath, file]));
  const missing = [];
  let count = 0;
  const index = db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_models_missing_image'").get();
  if (files.length > 3000 && index) {
    for (const row of db.prepare(`SELECT filePath FROM models WHERE
        (thumbnail IS NULL OR thumbnail = '' OR thumbnail = '3d.png') AND deleted_at IS NULL`).iterate()) {
      const file = byPath.get(row.filePath);
      if (!file) continue;
      if (++count <= limit) missing.push(file);
    }
  } else {
    const query = db.prepare(`SELECT filePath FROM models WHERE filePath IN (SELECT value FROM json_each(?))
        AND deleted_at IS NULL AND (thumbnail IS NULL OR thumbnail = '' OR thumbnail = '3d.png')`);
    for (let i = 0; i < files.length; i += 500) {
      for (const row of query.iterate(JSON.stringify(files.slice(i,i+500).map(f => f.filePath)))) {
        if (++count <= limit) missing.push(byPath.get(row.filePath));
      }
    }
  }
  return { compact: true, fileCount: files.length, thumbnailCount: count, files: count > limit ? [] : missing };
}
module.exports = { scanSummary };
