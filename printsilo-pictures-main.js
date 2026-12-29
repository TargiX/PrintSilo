/**
 * PrintSilo: the pictures on the cards, the part that needs files (printsilo-pictures.js).
 *
 * Main process only: require('./printsilo-pictures-main').installMain(require('electron')).
 * Answers 'printsilo-colored-3mf' (filePath) with the same JSON the 3D preview gets, or null
 * when the file names no filament colors. The preview's own channel cannot be used here: it
 * stops whatever it was reading for the sake of the newest request, and cards ask by the dozen.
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

function installMain(electron) {
  const { ipcMain } = electron || {};
  if (!ipcMain) return;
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

module.exports = { installMain, namesColors };
