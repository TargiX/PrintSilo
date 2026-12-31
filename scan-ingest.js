'use strict';

const fs = require('fs');
const path = require('path');
const { compileExcludeDirs, isExcludedPath, shouldSkipEntryPath } = require('./scan-skip');
const { withZipFileLock } = require('./zip-extract');

function prepareScanUpdate(db) {
  // The scanner normally sends no hash. Never clear a hash calculated by the
  // background task. IS NOT is also correct for transitions to and from NULL.
  return db.prepare(`
    UPDATE models
    SET hash = COALESCE(NULLIF(@hash, ''), hash), size = @size, modifiedDate = @modifiedDate,
        bundleKey = @bundleKey, bundleLabel = @bundleLabel, bundleKind = @bundleKind
    WHERE filePath = @filePath AND (
      hash IS NOT COALESCE(NULLIF(@hash, ''), hash) OR size IS NOT @size OR modifiedDate IS NOT @modifiedDate
      OR bundleKey IS NOT @bundleKey OR bundleLabel IS NOT @bundleLabel OR bundleKind IS NOT @bundleKind
    )
  `);
}

async function confirmedMissing(filePath) {
  try {
    await fs.promises.access(filePath);
    return false;
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') return false;
    const normalized = path.normalize(filePath);
    return normalized === filePath || confirmedMissing(normalized);
  }
}

// Only paths the worker did not report need a second look. They may still
// exist, for example when the size limit or the set of extensions changed.
async function collectMissing(db, root, { seen, candidates, excludeDirectories, excludeNames }) {
  const prefix = root.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() + '/';
  const excluded = compileExcludeDirs(excludeDirectories, root);
  const regular = [];
  const archives = new Map();
  const missing = [];
  // id + filePath are covered by the unique path index. Do not load images,
  // or keep a SQLite iterator open across an asynchronous filesystem call.
  const rows = candidates || db.prepare('SELECT id, filePath FROM models').iterate();
  for (const row of rows) {
    const file = row.filePath;
    if (!file || seen?.has(file) || !file.replace(/\\/g, '/').toLowerCase().startsWith(prefix)) continue;
    if (isExcludedPath(file, excluded)) continue;
    const sep = file.indexOf('::');
    const disk = sep < 0 ? file : file.slice(0, sep);
    const entry = sep < 0 ? '' : file.slice(sep + 2);
    if (shouldSkipEntryPath(disk, excludeNames) || shouldSkipEntryPath(entry, excludeNames)) {
      missing.push({ ...row, reason: 'skipped' });
    } else if (sep < 0) {
      regular.push(row);
    } else {
      if (!archives.has(disk)) archives.set(disk, []);
      archives.get(disk).push({ row, entry: entry.replace(/\\/g, '/') });
    }
  }

  for (let i = 0; i < regular.length; i += 20) {
    await Promise.all(regular.slice(i, i + 20).map(async row => {
      if (await confirmedMissing(row.filePath)) missing.push({ ...row, reason: 'missing' });
    }));
  }
  // Read each archive directory at most once per check. A corrupt or locked
  // archive is not evidence that its models were deleted.
  for (const [disk, entries] of archives) {
    let names;
    if (!(await confirmedMissing(disk))) {
      try {
        names = await withZipFileLock(disk, async () => {
          const StreamZip = require('node-stream-zip');
          const zip = new StreamZip.async({ file: disk });
          try {
            const items = await zip.entries();
            return new Set(Object.keys(items).map(name => name.replace(/\\/g, '/')));
          } finally {
            await zip.close();
          }
        });
      } catch (error) {
        console.warn('Skipping missing-file checks for unreadable archive:', error.message);
        continue;
      }
    }
    for (const { row, entry } of entries) {
      if (!names?.has(entry)) missing.push({ ...row, reason: 'missing' });
    }
  }
  if (!missing.length) return [];
  // A disconnected root or a move during the scan must not retire a live id.
  try {
    if (!(await fs.promises.stat(root)).isDirectory()) return [];
  } catch (_) {
    return [];
  }
  const stillHere = db.prepare('SELECT 1 FROM models WHERE id = ? AND filePath = ? AND deleted_at IS NULL');
  return missing.filter(row => stillHere.get(row.id, row.filePath));
}

module.exports = { prepareScanUpdate, collectMissing };
