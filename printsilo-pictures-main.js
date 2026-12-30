/**
 * PrintSilo: the pictures on the cards, the part that needs files (printsilo-pictures.js).
 *
 * Main process only: require('./printsilo-pictures-main').installMain(require('electron')).
 * Answers 'printsilo-colored-3mf' (filePath) with the same JSON the 3D preview gets, or null
 * when the file names no filament colors. The preview's own channel cannot be used here: it
 * stops whatever it was reading for the sake of the newest request, and cards ask by the dozen.
 * Answers 'printsilo-slicer-icon' (path of the program) with its own icon, for the buttons.
 * Keeps pictures added by hand through "Regenerate Thumbnails": keepAdded, withKept, besideAdded.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');

const MAX_BYTES = 80 * 1024 * 1024;
const MAX_MS = 60 * 1000;
const CONFIGS = ['Metadata/project_settings.config', 'Metadata/Slic3r_PE.config'];

/** True when the slicer saved filament colors in the project. Reads two small files, not the mesh. */
function namesColors(bytes, { unzipSync, strFromU8 }) {
  const files = unzipSync(bytes, { filter: (entry) => CONFIGS.includes(entry.name) });
  const [bambu, prusa] = CONFIGS.map((name) => (files[name] ? strFromU8(files[name]) : ''));
  if (bambu) {
    try {
      const settings = JSON.parse(bambu);
      const colors = settings.filament_colour || settings.filament_color || [];
      if ([].concat(colors).some((color) => /^#[0-9a-f]{6}/i.test(String(color)))) return true;
    } catch (_) { /* not JSON */ }
  }
  return /^;?\s*(filament|extruder)_colour\s*=.*#[0-9a-f]{6}/im.test(prusa);
}

function parse(filePath) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'preview-3mf-worker-node.js'), {
      resourceLimits: { maxOldGenerationSizeMb: 1024 }
    });
    const end = (settle, value) => {
      clearTimeout(timer);
      worker.removeAllListeners();
      worker.on('error', () => {}); // a late one must not take the app down
      worker.terminate();
      settle(value);
    };
    const timer = setTimeout(() => end(reject, new Error('Reading the colors took too long')), MAX_MS);
    worker.on('message', (message) => {
      if (message.type === 'status') return;
      if (message.ok) end(resolve, message.json);
      else end(reject, new Error(message.error));
    });
    worker.on('error', (error) => end(reject, error));
    worker.on('exit', () => end(reject, new Error('The reader stopped')));
    worker.postMessage({ filePath });
  });
}

/** Our pictures are WebP, an eighth of the size of PNG. Local AI models often read only PNG. */
function sendPngToAi({ BrowserWindow }) {
  const tagging = require('./aitagging');
  const generate = tagging.generateTagsForImage;
  const toPng = async (data) => {
    if (!/^[A-Za-z0-9+/=]+$/.test(data)) throw new Error('not base64');
    const [window] = BrowserWindow.getAllWindows(); // a page can read WebP, Electron itself cannot
    const url = await window.webContents.executeJavaScript(`(async () => {
      const image = new Image();
      image.src = 'data:image/webp;base64,${data}';
      await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
      canvas.getContext('2d').drawImage(image, 0, 0);
      return canvas.toDataURL('image/png');
    })()`);
    return url.split(',')[1];
  };
  tagging.generateTagsForImage = async (data, model, options, ...rest) => {
    if (options?.mimeType !== 'image/webp') return generate(data, model, options, ...rest);
    const png = await toPng(data).catch((e) => console.warn('[printsilo-pictures] sent as WebP:', e.message));
    return png ? generate(png, model, { ...options, mimeType: 'image/png' }, ...rest) : generate(data, model, options, ...rest);
  };
}

/* ---------- Pictures added by hand ---------- */
// "Regenerate Thumbnails" empties every model and draws it anew, and what a person had added
// was gone. It is put aside first and joins the new picture when that is saved. Pictures out
// of a project cannot be told from added ones, so they are put aside as well; the same
// picture is then not taken twice.
const DRAWN_BEFORE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAPoAAAD6CAYAAA'; // 250 by 250
const DRAWN = '*'; // where the drawn picture stood among the others
let anyKept = true; // until the first look

function pixels(picture, size) {
  const image = require('electron').nativeImage.createFromDataURL(picture);
  if (image.isEmpty()) return null;
  return { ratio: image.getAspectRatio(), bitmap: image.resize({ width: size, height: size }).toBitmap() };
}

/** "Model may be corrupted" and the like: a plate of one color, where a model has clear corners. */
function isPlate(picture) {
  if (!picture.startsWith(DRAWN_BEFORE)) return false;
  const { bitmap } = pixels(picture, 250) || {};
  if (!bitmap) return false;
  const corner = (x, y) => bitmap.readUInt32LE((y * 250 + x) * 4);
  return corner(0, 0) >>> 24 === 255 && [[249, 0], [0, 249], [249, 249]].every(([x, y]) => corner(x, y) === corner(0, 0));
}

function isDrawn(picture, alone) {
  if (!picture.startsWith('data:image') || picture.startsWith('data:image/svg')) return true;
  if (picture.startsWith('data:image/webp')) { // ours: clear, 500 by 500
    const head = Buffer.from(picture.slice(picture.indexOf(',') + 1).slice(0, 44), 'base64');
    return head.toString('latin1', 12, 16) === 'VP8X' && (head[20] & 16) > 0 && head.readUIntLE(24, 3) === 499 && head.readUIntLE(27, 3) === 499;
  }
  if (!picture.startsWith(DRAWN_BEFORE)) return false;
  if (alone) return true;
  const { bitmap } = pixels(picture, 250) || {};
  return !bitmap || bitmap[3] === 0 || isPlate(picture);
}

/** The same picture, also when one of the two was packed anew. */
function alike(a, b) {
  if (a === b) return true;
  const [x, y] = [pixels(a, 16), pixels(b, 16)];
  if (!x || !y || Math.abs(x.ratio - y.ratio) > 0.02) return false;
  let sum = 0;
  for (let i = 0; i < x.bitmap.length; i += 1) sum += Math.abs(x.bitmap[i] - y.bitmap[i]);
  return sum / x.bitmap.length < 6;
}

/** Before all pictures are emptied. */
function keepAdded(db) {
  db.prepare(`CREATE TABLE IF NOT EXISTS kept_pictures (
    model_id INTEGER PRIMARY KEY, pictures TEXT NOT NULL,
    FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE)`).run();
  const ids = db.prepare("SELECT id FROM models WHERE thumbnail LIKE 'data:%'").pluck().all();
  const read = db.prepare('SELECT thumbnail FROM models WHERE id = ?').pluck();
  const put = db.prepare('INSERT OR REPLACE INTO kept_pictures (model_id, pictures) VALUES (?, ?)');
  db.transaction(() => {
    for (const id of ids) {
      const all = read.get(id).split('::').filter(Boolean);
      const marked = all.map((picture) => (isDrawn(picture, all.length === 1) ? DRAWN : picture));
      if (marked.some((picture) => picture !== DRAWN)) put.run(id, marked.filter((picture, i) => picture !== DRAWN || marked.indexOf(DRAWN) === i).join('::'));
    }
  })();
  anyKept = true;
}

/** What was put aside for this file, taken out. */
function takeKept(db, filePath) {
  if (!anyKept) return null;
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'kept_pictures'").get() || !db.prepare('SELECT 1 FROM kept_pictures LIMIT 1').get()) {
    anyKept = false;
    return null;
  }
  const row = db.prepare('SELECT model_id, pictures FROM kept_pictures WHERE model_id = (SELECT id FROM models WHERE filePath = ?)').get(filePath);
  if (row) db.prepare('DELETE FROM kept_pictures WHERE model_id = ?').run(row.model_id);
  return row;
}

/** The pictures to store for a model that has just got a new one. */
function withKept(db, filePath, value) {
  const row = takeKept(db, filePath);
  if (!row) return value;
  const all = row.pictures.split('::');
  const free = new Set(all);
  const fresh = String(value || '').split('::').filter((picture) => {
    if (!picture.startsWith('data:image') || isPlate(picture)) return false;
    const twin = [...free].find((one) => one !== DRAWN && alike(one, picture));
    return !free.delete(twin);
  });
  return join(all, fresh, filePath);
}

/** The new pictures go where the drawn one stood. */
function join(all, fresh, filePath) {
  const kept = all.filter((picture) => picture !== DRAWN);
  const place = all.indexOf(DRAWN);
  // It had none: a first drawn one goes last. In a 3MF new ones go first, the others may be
  // out of the project as it was before.
  const none = fresh.length && isDrawn(fresh[0], true) && !/\.3mf$/i.test(filePath) ? kept.length : 0;
  kept.splice(place >= 0 ? place : none, 0, ...fresh);
  return kept.join('::');
}

/**
 * One model is drawn by its card, by the job and once more by its check, in any order. A drawn
 * picture takes the place of a drawn one and never of the others.
 */
function besideAdded(stored, value, filePath) {
  if (!stored || typeof value !== 'string' || value.includes('::') || !isDrawn(value, true)) return value;
  const all = stored.split('::').filter(Boolean);
  const marked = all.map((picture) => (isDrawn(picture, all.length === 1) ? DRAWN : picture));
  if (marked.every((picture) => picture === DRAWN)) return value;
  if (!value.startsWith('data:image') || isPlate(value)) return stored; // it could not be drawn
  return join(marked.filter((picture, i) => picture !== DRAWN || marked.indexOf(DRAWN) === i), [value], filePath);
}

/* ---------- Icons of the slicers ---------- */
const icons = new Map(); // path -> PNG

/** macOS answers with a blank or, in dark mode, a black and white icon. The program has its own in color. */
async function ownIcon(bundle) {
  const plist = await fs.promises.readFile(path.join(bundle, 'Contents/Info.plist'), 'latin1');
  const [, name] = plist.match(/<key>CFBundleIconFile<\/key>\s*<string>([^<]+)</) || [null, 'Icon'];
  const file = await fs.promises.readFile(path.join(bundle, 'Contents/Resources', `${name.replace(/\.icns$/i, '')}.icns`));
  const parts = new Map();
  for (let at = 8; at + 8 < file.length; at += Math.max(8, file.readUInt32BE(at + 4))) {
    parts.set(file.toString('latin1', at, at + 4), file.subarray(at + 8, at + file.readUInt32BE(at + 4)));
  }
  // 64, 128, 256 and 32 pixels; old files have JPEG 2000 under the same names.
  return ['ic12', 'ic07', 'ic08', 'ic13', 'ic11'].map((type) => parts.get(type)).find((part) => part && part.toString('latin1', 1, 4) === 'PNG');
}

async function iconOf(electron, program) {
  // On Linux every program has the same gray gear for the system; the buttons have a better one.
  if (typeof program !== 'string' || process.platform === 'linux') return null;
  if (!icons.has(program)) {
    const [bundle] = program.match(/^.*?\.app(?=\/|$)/i) || [program];
    if (!fs.existsSync(bundle)) return null;
    let png = process.platform === 'darwin' && await ownIcon(bundle).catch(() => null);
    if (!png) {
      const icon = process.platform === 'darwin'
        ? await electron.nativeImage.createThumbnailFromPath(bundle, { width: 64, height: 64 })
        : await electron.app.getFileIcon(bundle, { size: 'normal' });
      if (icon.isEmpty()) return null;
      png = icon.toPNG();
    }
    icons.set(program, png);
  }
  return `data:image/png;base64,${icons.get(program).toString('base64')}`;
}

/** For the right-click menu, which cannot wait: known once the buttons have asked for it. */
function menuIcon(program) {
  if (!icons.has(program)) return undefined;
  const { nativeImage } = require('electron');
  const small = nativeImage.createFromBuffer(icons.get(program)).resize({ width: 32, height: 32, quality: 'best' });
  return nativeImage.createFromBuffer(small.toPNG(), { scaleFactor: 2 });
}

function installMain(electron) {
  const { ipcMain } = electron || {};
  if (!ipcMain) return;
  ipcMain.handle('printsilo-slicer-icon', (_event, program) => iconOf(electron, program).catch(() => null));
  // Later than the start: it loads the client of the AI services.
  electron.app.whenReady().then(() => setTimeout(() => sendPngToAi(electron), 3000));
  let fflate = null;
  try {
    fflate = require('fflate');
  } catch (e) {
    console.error('[printsilo-pictures] fflate unavailable:', e.message);
    return;
  }
  let queue = Promise.resolve(); // one at a time: a big plate takes hundreds of megabytes
  ipcMain.handle('printsilo-colored-3mf', (_event, filePath) => {
    const work = async () => {
      try {
        if (typeof filePath !== 'string' || !/\.3mf$/i.test(filePath)) return null;
        const stat = await fs.promises.stat(filePath);
        if (!stat.isFile() || stat.size > MAX_BYTES) return null;
        if (!namesColors(new Uint8Array(await fs.promises.readFile(filePath)), fflate)) return null;
        return await parse(filePath);
      } catch (e) {
        console.warn('[printsilo-pictures]', path.basename(String(filePath || '')), e.message);
        return null; // the picture is drawn in one color then, as before
      }
    };
    queue = queue.then(work, work);
    return queue;
  });
}

module.exports = { installMain, namesColors, keepAdded, withKept, besideAdded, menuIcon };
