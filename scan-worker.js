const { parentPort } = require('worker_threads');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const {
  normalizeExcludeNames,
  shouldSkipDirectoryName,
  shouldSkipFileName,
  shouldSkipEntryPath,
  compileExcludeDirs,
  isExcludedDir
} = require('./scan-skip');

// We'll load StreamZip after receiving the node_modules path from the main process
let StreamZip = null;
let nodeModulesPath = null;

// Function to load StreamZip from the correct location
function loadStreamZip() {
  if (StreamZip) return StreamZip;
  
  try {
    // First try normal require (works when worker is in app directory)
    StreamZip = require('node-stream-zip');
    return StreamZip;
  } catch (error) {
    // If that fails, try to find it from the app's node_modules
    const possiblePaths = [];
    
    // Add the passed node_modules path if available (make it absolute)
    if (nodeModulesPath) {
      const absoluteNodeModules = path.isAbsolute(nodeModulesPath) 
        ? nodeModulesPath 
        : path.resolve(nodeModulesPath);
      possiblePaths.push(path.join(absoluteNodeModules, 'node-stream-zip'));
    }
    
    // Add common locations - use process.resourcesPath for built Electron apps
    const resourcesPath = process.resourcesPath || path.dirname(__dirname);
    possiblePaths.push(
      path.resolve(__dirname, '..', 'node_modules', 'node-stream-zip'),
      path.resolve(__dirname, '..', '..', 'node_modules', 'node-stream-zip'),
      path.resolve(resourcesPath, 'app.asar.unpacked', 'node_modules', 'node-stream-zip'),
      path.resolve(resourcesPath, 'app.asar', 'node_modules', 'node-stream-zip'),
      path.resolve(resourcesPath, 'app', 'node_modules', 'node-stream-zip'),
      // Windows-specific paths
      path.resolve(path.dirname(resourcesPath), 'app.asar.unpacked', 'node_modules', 'node-stream-zip'),
      path.resolve(path.dirname(resourcesPath), 'Resources', 'app.asar.unpacked', 'node_modules', 'node-stream-zip')
    );
    
    // Try each path (normalize to absolute paths)
    for (let modulePath of possiblePaths) {
      // Normalize to absolute path
      if (!path.isAbsolute(modulePath)) {
        modulePath = path.resolve(modulePath);
      }
      
      if (fs.existsSync(modulePath)) {
        try {
          // Try requiring the directory (Node will resolve to index.js or main from package.json)
          // Use path.resolve to ensure we have an absolute path
          const resolvedPath = path.resolve(modulePath);
          StreamZip = require(resolvedPath);
          console.log(`[Worker] Loaded node-stream-zip from: ${resolvedPath}`);
          return StreamZip;
        } catch (requireError) {
          console.log(`[Worker] Failed to require ${modulePath}:`, requireError.message);
          // If directory require fails, try requiring the main file directly
          try {
            const packageJsonPath = path.join(modulePath, 'package.json');
            if (fs.existsSync(packageJsonPath)) {
              const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
              const mainFile = packageJson.main || 'index.js';
              const mainPath = path.resolve(modulePath, mainFile);
              if (fs.existsSync(mainPath)) {
                StreamZip = require(mainPath);
                console.log(`[Worker] Loaded node-stream-zip from main file: ${mainPath}`);
                return StreamZip;
              }
            }
          } catch (mainFileError) {
            console.log(`[Worker] Failed to load from main file:`, mainFileError.message);
            // Continue to next path
            continue;
          }
          // Continue to next path
          continue;
        }
      }
    }
    
    // Last resort: modify Module._nodeModulePaths to include the node_modules path
    if (nodeModulesPath && fs.existsSync(nodeModulesPath)) {
      const originalNodeModulePaths = Module._nodeModulePaths;
      const originalResolveFilename = Module._resolveFilename;
      
      // Modify both _nodeModulePaths and _resolveFilename for better compatibility
      Module._nodeModulePaths = function(from) {
        const paths = originalNodeModulePaths.call(this, from);
        if (!paths.includes(nodeModulesPath)) {
          paths.unshift(nodeModulesPath);
        }
        return paths;
      };
      
      // Also modify _resolveFilename as a fallback
      Module._resolveFilename = function(request, parent, isMain, options) {
        if (request === 'node-stream-zip') {
          const streamZipPath = path.join(nodeModulesPath, 'node-stream-zip');
          if (fs.existsSync(streamZipPath)) {
            try {
              const packageJsonPath = path.join(streamZipPath, 'package.json');
              if (fs.existsSync(packageJsonPath)) {
                const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
                const mainFile = packageJson.main || 'index.js';
                const mainPath = path.join(streamZipPath, mainFile);
                if (fs.existsSync(mainPath)) {
                  return mainPath;
                }
              }
              return streamZipPath;
            } catch (e) {
              // Fall through to original resolver
            }
          }
        }
        return originalResolveFilename.call(this, request, parent, isMain, options);
      };
      
      try {
        StreamZip = require('node-stream-zip');
        Module._nodeModulePaths = originalNodeModulePaths;
        Module._resolveFilename = originalResolveFilename;
        console.log(`[Worker] Loaded node-stream-zip using modified Module paths from: ${nodeModulesPath}`);
        return StreamZip;
      } catch (requireError) {
        Module._nodeModulePaths = originalNodeModulePaths;
        Module._resolveFilename = originalResolveFilename;
        console.error(`[Worker] Failed to load node-stream-zip from ${nodeModulesPath}:`, requireError.message);
        console.error(`[Worker] Require error stack:`, requireError.stack);
        // Continue to throw error below
      }
    }
    
    // Log all attempted paths for debugging
    console.error(`[Worker] Cannot find node-stream-zip module. Worker location: ${__dirname}`);
    console.error(`[Worker] process.resourcesPath: ${process.resourcesPath || 'undefined'}`);
    console.error(`[Worker] nodeModulesPath: ${nodeModulesPath || 'undefined'}`);
    console.error(`[Worker] Tried paths:`);
    possiblePaths.forEach(p => {
      const exists = fs.existsSync(p);
      console.error(`[Worker]   ${p} - ${exists ? 'EXISTS' : 'NOT FOUND'}`);
    });
    
    throw new Error(`Cannot find node-stream-zip module. Worker location: ${__dirname}, resourcesPath: ${process.resourcesPath || 'undefined'}, nodeModulesPath: ${nodeModulesPath || 'undefined'}`);
  }
}

// Concurrency limit for file processing
// Higher concurrency in Docker/Server mode to compensate for slower file system operations
// Docker file system operations (especially on network shares) can be 10-100ms per operation
// vs <1ms for local file systems, so we need more parallel operations to maintain throughput
function isDockerContainer() {
  return require('fs').existsSync('/.dockerenv') || 
         (require('fs').existsSync('/proc/self/cgroup') && 
          require('fs').readFileSync('/proc/self/cgroup', 'utf8').includes('docker'));
}

const inDocker = isDockerContainer();
const MAX_CONCURRENT_OPS = inDocker ? 100 : 50;

/** Always scanned; main's getScanExtensions() merges these with settings-driven additional types. */
const BASE_SCAN_EXTENSIONS = ['.stl', '.3mf'];

/**
 * Root scan path must exist and be a directory. Nested folder errors are still skipped
 * during walk; failing silently on the root made Docker/TrueNAS host-path misconfigs
 * look like an empty library ("No files found").
 */
function formatScanRootError(directoryPath, err) {
  const code = err && err.code;
  const pathLabel = directoryPath || '(empty path)';
  if (code === 'ENOENT' || code === 'ENOTDIR') {
    let msg = `Directory not found: ${pathLabel}`;
    if (isDockerContainer()) {
      msg += '. In Docker/TrueNAS, mount your models folder into the container and set STL Home / Scan Directory to that container path (not the host path). Example: mount /mnt/tank/.../models as /mnt/models, then use /mnt/models.';
    } else {
      msg += '. Check that the folder exists and is reachable from this machine.';
    }
    return msg;
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return `Permission denied reading directory: ${pathLabel}`;
  }
  const detail = err && err.message ? err.message : String(err || 'unknown error');
  return `Cannot scan directory ${pathLabel}: ${detail}`;
}

async function assertScanRootReadable(directoryPath) {
  let stats;
  try {
    stats = await fs.promises.stat(directoryPath);
  } catch (err) {
    const error = new Error(formatScanRootError(directoryPath, err));
    error.code = err && err.code ? err.code : 'ENOENT';
    throw error;
  }
  if (!stats.isDirectory()) {
    const error = new Error(formatScanRootError(directoryPath, { code: 'ENOTDIR', message: 'not a directory' }));
    error.code = 'ENOTDIR';
    throw error;
  }
}

/**
 * Normalize extension list from main (includes ADDITIONAL_FILE_TYPES_CATALOG selections: .obj, .step, .stp, …).
 * Used for both directory-queue filtering and processFile / ZIP entry matching so behavior stays consistent.
 */
let scanExcludeNames = new Set();

function buildScanExtensionSet(scanExtensions) {
  const set = new Set();
  const add = (raw) => {
    if (raw == null || raw === '') return;
    const s = String(raw).trim().toLowerCase();
    if (!s) return;
    set.add(s.startsWith('.') ? s : `.${s}`);
  };
  BASE_SCAN_EXTENSIONS.forEach(add);
  if (Array.isArray(scanExtensions)) {
    for (const ext of scanExtensions) add(ext);
  }
  return set;
}

async function calculateFileHash(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('md5');
    const stream = fs.createReadStream(filePath);
    
    stream.on('error', err => {
      console.error(`Error reading file for hashing: ${filePath}`, err);
      reject(err);
    });

    stream.on('data', chunk => {
      try {
        hash.update(chunk);
      } catch (err) {
        console.error(`Error updating hash for file: ${filePath}`, err);
        reject(err);
      }
    });

    stream.on('end', () => {
      try {
        const fileHash = hash.digest('hex');
        resolve(fileHash);
      } catch (err) {
        console.error(`Error generating final hash for file: ${filePath}`, err);
        reject(err);
      }
    });
  });
}

async function scanDirectory(directoryPath, maxFileSize, enableZipArchives = false, scanExtensions = null, excludeDirectories = null, snapshot = null, focusPaths = null) {
  await assertScanRootReadable(directoryPath);

  const files = [];
  /** Model files (and zip entries) left out because they are larger than maxFileSize. */
  let skippedDueToSize = 0;
  /** Every file-type dirent seen while walking the tree (matches legacy totalFiles meaning). */
  let traversedFileEntries = 0;
  const extSet = buildScanExtensionSet(scanExtensions);
  // This is a dedicated worker. For local SSDs, a stat here is cheaper than
  // queuing each one in the shared I/O pool. Start shares in parallel mode
  // and switch to it on slow mounts, including mapped network drives.
  let directStats = !inDocker && !/^[\\/]{2}/.test(directoryPath);
  let statMs = 0;
  let statCount = 0;
  let batchSize = directStats ? 1000 : 400;

  const flushDiscoveredFiles = (force = false) => {
    while (files.length >= batchSize || (force && files.length > 0)) {
      const chunk = files.splice(0, batchSize);
      parentPort.postMessage({ type: 'batch', files: chunk });
    }
  };

  const shouldQueueFile = (fileName) => {
    if (shouldSkipFileName(fileName)) return false;
    const ext = path.extname(fileName).toLowerCase();
    if (extSet.has(ext)) return true;
    if (enableZipArchives && ext === '.zip') return true;
    return false;
  };

  // Throttle progress IPC: walking huge folders is sync; avoid flooding the main process.
  const TRAVERSE_PROGRESS_INTERVAL = inDocker ? 2000 : 1000;

  const reportTraversedFile = () => {
    traversedFileEntries++;
    if (traversedFileEntries % TRAVERSE_PROGRESS_INTERVAL === 0) {
      parentPort.postMessage({
        type: 'progress',
        processed: traversedFileEntries
      });
    }
  };

  // Use a simple queue system
  const excludedDirs = compileExcludeDirs(excludeDirectories, directoryPath);
  const queue = [];
  if (!focusPaths) queue.push({ type: 'dir', path: directoryPath });
  else {
    const accepted = [];
    for (const file of focusPaths.slice().sort((a,b) => a.length - b.length)) {
      const relative = path.relative(directoryPath, file);
      if (!relative || relative === '..' || relative.startsWith('../') || path.isAbsolute(relative) ||
          isExcludedDir(file, excludedDirs) || accepted.some(dir => file.startsWith(dir + path.sep))) continue;
      const segments = relative.split(path.sep);
      const name = segments.pop();
      if (segments.some(segment => shouldSkipDirectoryName(segment, scanExcludeNames))) continue;
      const stat = await fs.promises.lstat(file);
      if (stat.isDirectory() && !shouldSkipDirectoryName(name, scanExcludeNames)) {
        accepted.push(file);
        queue.push({ type: 'dir', path: file });
      } else if (stat.isFile() && shouldQueueFile(name)) queue.push({ type: 'file', path: file, name });
    }
  }
  let head = 0;
  let incomplete = false;
  const seenDirs = new Set();
  const previous = snapshot?.previous ? require('node:v8').deserialize(snapshot.previous) : null;
  let listing = snapshot ? new Map() : null;
  let reusedDirs = 0, recordedEntries = 0;
  // Directory times describe names only. Always stat model files (even on
  // a hit), and never trust a mount with a coarse or recently updated clock.
  async function listDirectory(dir) {
    if (!listing) return fs.promises.readdir(dir, { withFileTypes: true });
    const stat = await fs.promises.stat(dir);
    const key = [stat.dev, stat.ino, stat.mtimeMs, stat.ctimeMs, stat.size].join(':');
    const saved = previous?.get(dir);
    const stable = stat.ino && stat.mtimeMs % 1000 && Date.now() - stat.mtimeMs > 5000;
    let entries;
    if (stable && saved?.key === key) {
      reusedDirs++;
      entries = saved.entries;
    } else {
      const items = await fs.promises.readdir(dir, { withFileTypes: true });
      entries = items.map(item => [item.name, item.isDirectory()]);
    }
    recordedEntries += entries.length;
    if (recordedEntries > 250000 || seenDirs.size > 50000) listing = null;
    else if (stable) listing?.set(dir, { key, entries });
    return entries;
  }
  let activeOps = 0;

  // Promise to signal completion
  let resolveDone;
  const donePromise = new Promise(resolve => { resolveDone = resolve; });

  const processNext = () => {
    // If no active ops and queue is empty, we are done
    if (activeOps === 0 && head === queue.length) {
      if (traversedFileEntries > 0) {
        parentPort.postMessage({
          type: 'progress',
          processed: traversedFileEntries
        });
      }
      flushDiscoveredFiles(true);
      resolveDone({ files: [], totalFiles: traversedFileEntries, skippedDueToSize, incomplete });
      return;
    }

    // While we have capacity and items in queue, start processing
    // Preserve traversal order without shifting a directory's entire queue for every file.
    if (head >= 4096 && head * 2 >= queue.length) {
      queue.splice(0, head);
      head = 0;
    }
    while (activeOps < MAX_CONCURRENT_OPS && head < queue.length) {
      const item = queue[head];
      queue[head++] = null;
      activeOps++;

      if (item.type === 'dir') {
        processDirectory(item.path).finally(() => {
          activeOps--;
          processNext();
        });
      } else if (item.type === 'file') {
        processFile(item.path, item.name).finally(() => {
          activeOps--;
          processNext();
        });
      }
    }
  };

  const processDirectory = async (dirPath) => {
    if (isExcludedDir(dirPath, excludedDirs)) {
      console.log(`Skipping excluded directory ${dirPath}`);
      return;
    }
    if (seenDirs.has(dirPath)) return;
    seenDirs.add(dirPath);

    try {
      const entries = await listDirectory(dirPath);
      for (const entry of entries) {
        const [name, directory] = Array.isArray(entry) ? entry : [entry.name, entry.isDirectory()];
        const fullPath = path.join(dirPath, name);

        if (directory) {
          if (shouldSkipDirectoryName(name, scanExcludeNames)) {
            continue;
          }
          // Prioritize files over directories to keep memory usage lower?
          // Actually directories first might discover more work faster.
          queue.push({ type: 'dir', path: fullPath });
        } else {
          // Only queue model-like files (and zips when enabled). Queuing every file caused
          // millions of async processFile() calls on large trees even when stat() was skipped.
          reportTraversedFile();
          if (shouldQueueFile(name)) {
            queue.push({ type: 'file', path: fullPath, name });
          }
        }
      }
    } catch (err) {
      // Root path is validated before the walk starts; nested failures stay soft-skip.
      incomplete = true;
      console.error(`Skipping directory ${dirPath} due to error: ${err.message}`);
    }
  };

  const processFile = async (filePath, fileName) => {
    try {
      // Check extension FIRST to avoid unnecessary stat() calls
      const ext = path.extname(fileName).toLowerCase();

      if (extSet.has(ext)) {
        // Only call stat() for valid 3D model files
        let stats;
        if (directStats) {
          const start = performance.now();
          stats = fs.statSync(filePath);
          statMs += performance.now() - start;
          if (++statCount === 16 || statMs >= 2) {
            if (statMs >= 2) {
              directStats = false;
              batchSize = 400;
            }
            statCount = statMs = 0;
          }
        } else {
          stats = await fs.promises.stat(filePath);
        }
        if (stats.size <= maxFileSize) {
          // Add file without hash calculation (calculate later if needed)
          files.push({
            filePath,
            fileName,
            size: stats.size,
            mtime: stats.mtime,
            hash: null, // Calculate later if needed
            isZipArchive: false
          });
          flushDiscoveredFiles();
        } else {
          skippedDueToSize++;
        }
      } else if (enableZipArchives && ext === '.zip') {
          // Scan inside ZIP using same scanExtensions
        // ZIP files still need stat for size check
        const stats = await fs.promises.stat(filePath);
        if (stats.size <= maxFileSize) {
          const zipScan = await scanZipFile(filePath, maxFileSize, extSet, stats.mtime);
          if (zipScan.files.length > 0) {
            for (const file of zipScan.files) {
              files.push(file);
              if (files.length >= batchSize) flushDiscoveredFiles();
            }
          }
          skippedDueToSize += zipScan.skippedDueToSize;
        } else {
          skippedDueToSize++;
        }
      }
      // For all other files, do nothing - no stat() call!
    } catch (error) {
      incomplete = true;
      console.error(`Error processing file ${filePath}:`, error);
    }
  };

  // Start processing
  processNext();

  const result = await donePromise;
  if (snapshot && !result.incomplete) {
    // Keep the directory manifest opaque on the main thread.
    result.listing = listing && require('node:v8').serialize(listing);
    result.reusedDirs = reusedDirs;
  }
  return result;
}

async function scanZipFile(zipPath, maxFileSize, extSet, archiveMtime) {
    const files = [];
    let skippedDueToSize = 0;
  let zip = null;
    try {
    // Ensure StreamZip is loaded
      const StreamZipClass = loadStreamZip();
    zip = new StreamZipClass.async({ file: zipPath });
    const entries = await zip.entries();
    
    for (const entry of Object.values(entries)) {
      if (!entry.isDirectory) {
        if (shouldSkipEntryPath(entry.name, scanExcludeNames)) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (extSet.has(ext)) {
          if (entry.size <= maxFileSize) {
            // Use double colon format: zipPath::entryPath
            const filePath = `${zipPath}::${entry.name}`;
            // For zip entries, we can't easily calculate hash without extracting
            // Hash will be calculated later when the file is accessed
            files.push({
              filePath: filePath,
              fileName: entry.name,
              size: entry.size,
              mtime: entry.time ? new Date(entry.time) : archiveMtime,
              hash: null, // Hash calculated on-demand for zip entries
              isZipArchive: true,
              zipEntryPath: entry.name,
              zip_path: entry.name
            });
          } else {
            skippedDueToSize++;
          }
        }
      }
    }
    
  } catch (error) {
    const errorMessage = error && error.message ? error.message : String(error);
    if (/invalid entry header|not a zip|end of central directory/i.test(errorMessage)) {
      // Invalid archives should be skipped without noisy stack traces.
      console.warn(`Skipping invalid ZIP archive ${zipPath}: ${errorMessage}`);
    } else {
      console.error(`Error scanning ZIP file ${zipPath}:`, error);
    }
  } finally {
    if (zip) {
      try {
        await zip.close();
      } catch {}
    }
  }
  
  return { files, skippedDueToSize };
}

// Only read-only lookups may overlap a native walk. Never ingest until the
// footer AND a successful exit, including when a mount drops mid-stream.
async function nativeWalk(executable, root, maxSize, extensions, streaming) {
  const args = [root, extensions.join(','), ...require('./scan-skip').SYSTEM_DIR_NAMES, ...scanExcludeNames];
  const child = require('node:child_process').spawn(executable, args, {timeout:300000});
  const exit = new Promise(resolve => {
    child.once('error', () => resolve(false));
    child.once('close', code => resolve(code === 0));
  });
  child.stderr.on('data', chunk => {
    const processed = Number(String(chunk).trim().split('\n').pop());
    if (Number.isSafeInteger(processed)) parentPort.postMessage({type:'progress',processed});
  });
  let data = Buffer.alloc(0), totalFiles, skippedDueToSize = 0, bytes = 0;
  const files = [];
  function flush() {
    parentPort.postMessage({type: streaming ? 'stage' : 'batch', files:files.splice(0,1000)});
  }
  try {
    for await (const chunk of child.stdout) {
      bytes += chunk.length;
      if (bytes > 64 * 1024 * 1024 + 12) throw Error('Manifest too large');
      data = data.length ? Buffer.concat([data,chunk]) : chunk;
      let i = 0;
      while (data.length - i >= 4) {
        const n = data.readUInt32LE(i);
        if (n === 0) break;
        if (n > 65536) throw Error('Invalid path length');
        if (data.length - i < n + 20) break;
        const filePath = data.toString('utf8',i+4,i+4+n);
        const size = Number(data.readBigUInt64LE(i+n+4));
        const mtime = new Date(Number(data.readBigUInt64LE(i+n+12)));
        i += n+20;
        if (size > maxSize) { skippedDueToSize++; continue; }
        files.push({filePath,fileName:path.basename(filePath),size,mtime,hash:null,isZipArchive:false});
        if (streaming && files.length === 1000) flush();
      }
      data = data.subarray(i);
    }
    if (!await exit || data.length !== 12 || data.readUInt32LE(0)) throw Error('Incomplete manifest');
    totalFiles = Number(data.readBigUInt64LE(4));
    while (files.length) flush();
    return {files:[],totalFiles,skippedDueToSize,incomplete:false,engine:'rust'};
  } catch (err) {
    child.kill();
    if (streaming) parentPort.postMessage({type:'discard'});
    throw err;
  }
}

parentPort.on('message', async ({ streaming, focusPaths, nativeScanner, snapshot, directoryPath, maxFileSize, enableZipArchives, scanExtensions, excludeFolderNames, excludeDirectories, nodeModulesPath: passedNodeModulesPath }) => {
  scanExcludeNames = normalizeExcludeNames(excludeFolderNames);
  // Set the node_modules path if provided
  if (passedNodeModulesPath) {
    nodeModulesPath = passedNodeModulesPath;
    console.log(`[Worker] Received node_modules path: ${nodeModulesPath}`);
  }
  
  const extList = Array.from(buildScanExtensionSet(scanExtensions));
  
  // Load StreamZip only when ZIP archives are enabled (saves startup I/O on every scan).
  if (enableZipArchives) {
    try {
      loadStreamZip();
      if (!StreamZip) {
        throw new Error('loadStreamZip() returned without setting StreamZip');
      }
    } catch (error) {
      console.error(`[Worker] Error loading node-stream-zip:`, error);
      console.error(`[Worker] Error stack:`, error.stack);
      parentPort.postMessage({ type: 'error', error: `Failed to load node-stream-zip: ${error.message}` });
      return;
    }
  }
  try {
    let result;
    if (nativeScanner && !enableZipArchives && !excludeDirectories?.length &&
        path.isAbsolute(directoryPath) && extList.every(ext => /^\.[a-z0-9]+$/.test(ext))) {
      await assertScanRootReadable(directoryPath);
      try { result = await nativeWalk(nativeScanner, path.resolve(directoryPath), maxFileSize, extList, streaming); }
      catch (err) { console.warn('Native scan failed, retrying with JS:', err.code || err.message); }
    }
    if (!result) result = await scanDirectory(directoryPath, maxFileSize, enableZipArchives, extList, excludeDirectories, snapshot, focusPaths);
    parentPort.postMessage({ type: 'done', result });
  } catch (error) {
    parentPort.postMessage({ type: 'error', error: error.message });
  }
});
