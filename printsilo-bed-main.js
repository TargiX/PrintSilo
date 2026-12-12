/**
 * PrintSilo: print bed facts saved in a 3MF, for the 3D Preview's "on the print bed" view.
 *
 * Main process only: require('./printsilo-bed-main').installMain(require('electron')).
 * Answers 'printsilo-bed-info' (filePath) with the printer, bed area, print height, plate
 * type, excluded area and plate count that Bambu Studio / OrcaSlicer
 * (Metadata/project_settings.config) or PrusaSlicer (Metadata/Slic3r_PE.config) stored,
 * or null when the file has none.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const MAX_READ_BYTES = 600 * 1024 * 1024;

function parsePoint(value) {
  const m = String(value || '').trim().match(/^(-?[\d.]+)\s*x\s*(-?[\d.]+)$/i);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

function parsePolygon(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(',');
  const points = list.map(parsePoint).filter(Boolean);
  return points.length >= 3 ? points : null;
}

function boundsOf(points) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

function firstValue(value) {
  if (Array.isArray(value)) return value.length ? value[0] : null;
  return value == null ? null : value;
}

/** PrusaSlicer config: "; key = value" lines. */
function parseIniConfig(text) {
  const out = {};
  String(text || '').split(/\r?\n/).forEach((line) => {
    const m = line.match(/^;?\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (m) out[m[1]] = m[2].trim();
  });
  return out;
}

function countPlates(modelSettingsXml) {
  if (!modelSettingsXml) return 1;
  const plates = String(modelSettingsXml).match(/<plate>/g);
  return plates ? plates.length : 1;
}

function bedFromSettings(settings, source, plates) {
  const area = parsePolygon(settings.printable_area || settings.bed_shape);
  if (!area) return null;
  const b = boundsOf(area);
  const width = b.maxX - b.minX;
  const depth = b.maxY - b.minY;
  if (!(width > 0 && depth > 0)) return null;
  const height = Number(firstValue(settings.printable_height || settings.max_print_height)) || null;
  const exclude = parsePolygon(settings.bed_exclude_area);
  const printerModel = String(firstValue(settings.printer_model) || '').trim()
    || String(firstValue(settings.printer_settings_id) || '').replace(/\s+[\d.]+\s*nozzle.*$/i, '').trim()
    || null;
  return {
    source,
    printerModel,
    bedType: String(firstValue(settings.curr_bed_type) || '').trim() || null,
    originX: b.minX,
    originY: b.minY,
    width,
    depth,
    height,
    exclude: exclude && boundsOf(exclude).maxX - boundsOf(exclude).minX > 0 ? exclude : null,
    plates: Math.max(1, plates || 1)
  };
}

function readBedInfo(filePath, unzipSync, strFromU8) {
  if (typeof filePath !== 'string' || !/\.3mf$/i.test(filePath) || filePath.includes('::')) return null;
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size > MAX_READ_BYTES) return null;
  const wanted = new Set([
    'Metadata/project_settings.config',
    'Metadata/model_settings.config',
    'Metadata/Slic3r_PE.config'
  ]);
  const files = unzipSync(new Uint8Array(fs.readFileSync(filePath)), {
    filter: (entry) => wanted.has(entry.name)
  });
  const text = (name) => (files[name] ? strFromU8(files[name]) : null);

  const bambu = text('Metadata/project_settings.config');
  if (bambu) {
    try {
      const settings = JSON.parse(bambu);
      const bed = bedFromSettings(settings, 'bambu', countPlates(text('Metadata/model_settings.config')));
      if (bed) return bed;
    } catch (_) { /* not JSON: fall through */ }
  }
  const prusa = text('Metadata/Slic3r_PE.config');
  if (prusa) return bedFromSettings(parseIniConfig(prusa), 'prusa', 1);
  return null;
}

function installMain(electron) {
  const { ipcMain } = electron || {};
  if (!ipcMain) return;
  let fflate = null;
  try {
    fflate = require('fflate');
  } catch (e) {
    console.error('[printsilo-bed] fflate unavailable:', e.message);
    return;
  }
  ipcMain.handle('printsilo-bed-info', async (_event, filePath) => {
    try {
      return readBedInfo(filePath, fflate.unzipSync, fflate.strFromU8);
    } catch (e) {
      console.warn('[printsilo-bed] could not read bed info for', path.basename(String(filePath || '')), e.message);
      return null;
    }
  });
}

module.exports = { installMain, readBedInfo, parsePolygon, parseIniConfig };
