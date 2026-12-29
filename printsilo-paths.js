/**
 * PrintSilo: where the library lives, and the first-launch copy of a Printventory library.
 *
 * PrintSilo keeps its own data folders so it can run next to Printventory without sharing a
 * database. The first packaged launch copies an existing Printventory library (database,
 * caches, settings); the original folders are only read.
 *
 * macOS and Linux: everything is in userData, the database in userData/data.
 * Windows: Printventory keeps settings in %APPDATA%\printventory and the database apart, in
 * %LOCALAPPDATA%\Printventory\data. PrintSilo mirrors that under its own name.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const DB_NAME = 'printventory.db';
// Lock files, backup copies and Chromium caches: large and rebuildable.
const SKIP = /^(Singleton(Lock|Socket|Cookie)|lockfile|DevToolsActivePort|backup|backup[-_].*\.db.*|Cache|Code Cache|GPUCache|DawnGraphiteCache|DawnWebGPUCache|Crashpad|logs)$/;

/** Folder of PrintSilo's own database. */
function databaseDir({ platform, userData, localAppData }) {
  if (platform === 'win32' && localAppData) return path.join(localAppData, 'PrintSilo', 'data');
  return path.join(userData, 'data');
}

/** Copies the Printventory library once. Returns the folder it came from, or null. */
function seedFromPrintventory(options) {
  const { platform, userData, appData, localAppData } = options;
  const legacyUserData = path.join(appData, 'printventory');
  const split = platform === 'win32' && Boolean(localAppData);
  const legacyDbDir = split
    ? path.join(localAppData, 'Printventory', 'data')
    : path.join(legacyUserData, 'data');
  const target = databaseDir(options);
  if (path.resolve(target) === path.resolve(legacyDbDir)) return null;
  if (fs.existsSync(path.join(target, DB_NAME))) return null;
  if (!fs.existsSync(path.join(legacyDbDir, DB_NAME))) return null;

  const copy = (from, to) => fs.cpSync(from, to, {
    recursive: true,
    force: false,
    errorOnExist: false,
    filter: (src) => !SKIP.test(path.basename(src))
  });
  if (!split) {
    copy(legacyUserData, userData);
    return legacyUserData;
  }
  copy(legacyDbDir, target);
  // Window state and caches are a bonus: a running Printventory keeps some of them locked.
  try {
    if (fs.existsSync(legacyUserData)) copy(legacyUserData, userData);
  } catch (error) {
    console.warn('[PrintSilo] Copied the library without all of its caches:', error.message);
  }
  return legacyDbDir;
}

module.exports = { databaseDir, seedFromPrintventory };
