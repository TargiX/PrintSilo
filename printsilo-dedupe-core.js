/**
 * PrintSilo: duplicate search on big libraries (main process, fork-only).
 *
 * Exact duplicates always have the same size, so a file whose size nobody shares needs no
 * hash at all. On a 65,530-file library (1,054 GB) that leaves 20,753 files (115 GB) to read.
 * Files are read in folder order and a few at a time: 50 parallel reads make an external
 * hard disk spend its time seeking.
 */
'use strict';

// Rows without a known size are kept: nothing can be ruled out for them.
const SIZE_MATE_SQL = `(size IS NULL OR size = 0 OR size IN (
  SELECT size FROM models WHERE filePath NOT LIKE 'url::%' GROUP BY size HAVING COUNT(*) > 1
))`;

const READ_CONCURRENCY = 4;
const READ_CHUNK = 1024 * 1024;
const BINS = 64;
// Opening a file costs about as much disk time as reading this many bytes, so progress and
// the time estimate stay honest for both thousands of small files and a few huge ones.
const OPEN_COST = 1.5e6;

/** Progress for one run: work done, duplicates found so far, and where along the run they were. */
function createTracker(models, known = []) {
  const cost = (m) => OPEN_COST + (Number(m.size) || 0);
  const workTotal = models.reduce((sum, m) => sum + cost(m), 0);
  const seen = new Set(known.filter(Boolean));
  const bins = new Array(BINS).fill(0);
  let work = 0;
  let duplicates = 0;
  let duplicateBytes = 0;
  return {
    done(model, hash) {
      const bin = Math.min(BINS - 1, Math.floor((work / (workTotal || 1)) * BINS));
      work += cost(model);
      if (!hash) return;
      if (seen.has(hash)) {
        duplicates += 1;
        duplicateBytes += Number(model.size) || 0;
        bins[bin] += 1;
      } else {
        seen.add(hash);
      }
    },
    stats: () => ({ work, workTotal, duplicates, duplicateBytes, bins: bins.slice() })
  };
}

/** Runs worker over items, limit at a time, without waiting for whole batches. */
async function runPool(items, limit, worker, stopped = () => false) {
  let next = 0;
  const lane = async () => {
    while (next < items.length && !stopped()) await worker(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}

module.exports = { SIZE_MATE_SQL, READ_CONCURRENCY, READ_CHUNK, BINS, createTracker, runPool };
