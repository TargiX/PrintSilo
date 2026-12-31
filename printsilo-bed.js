/**
 * PrintSilo: show the model on a print bed in the 3D Preview.
 *
 * - A 3MF from Bambu Studio / OrcaSlicer / PrusaSlicer is shown on the plate(s) it was
 *   saved on, with every object where it was placed (plates laid out the way Bambu Studio
 *   does: a grid, 1.2 bed widths apart).
 * - The bed is the Preview's default view (the Print bed button turns it off), on the printer
 *   chosen as the default: any of yours from Printers, a known model, or a typed-in size.
 *   It replaces the saved bed: each plate's layout is kept and centred on the chosen bed.
 * - Anything else (STL, OBJ, a rotated pose) sits centred on the bed.
 *
 * Renderer only. Talks to preview.js through window.PreviewSceneApi and the preview:* events,
 * and to the main process through 'printsilo-bed-info' (printsilo-bed-main.js).
 */
(function () {
  'use strict';

  const STORE_ON = 'printsilo.previewBed.on';
  const STORE_PRINTER = 'printsilo.previewBed.printer';
  const STORE_SIZES = 'printsilo.previewBed.sizes'; // { 'p:<id>' | 'custom': [w, d, h] }
  const DEFAULT_SIZE = [256, 256, 256];
  const PLATE_GAP = 0.2; // Bambu Studio: plates sit 1 + 1/5 bed widths apart

  // Bed sizes (mm, width x depth x height) of common printers, for a printer chosen as the
  // default and for printers saved in Printers. A 3MF's own bed always wins when shown "as saved".
  const CATALOG = [
    { key: 'bambu-a1', name: 'Bambu Lab A1', bed: [256, 256, 256], match: ['bambu lab a1', 'a1'] },
    { key: 'bambu-a1-mini', name: 'Bambu Lab A1 mini', bed: [180, 180, 180], match: ['a1 mini', 'a1mini'] },
    { key: 'bambu-p1s', name: 'Bambu Lab P1S', bed: [256, 256, 250], exclude: [[0, 0], [18, 0], [18, 28], [0, 28]], match: ['p1s'] },
    { key: 'bambu-p1p', name: 'Bambu Lab P1P', bed: [256, 256, 250], exclude: [[0, 0], [18, 0], [18, 28], [0, 28]], match: ['p1p'] },
    { key: 'bambu-p2s', name: 'Bambu Lab P2S', bed: [256, 256, 256], match: ['p2s'] },
    { key: 'bambu-x1c', name: 'Bambu Lab X1 Carbon', bed: [256, 256, 250], exclude: [[0, 0], [18, 0], [18, 28], [0, 28]], match: ['x1 carbon', 'x1c', 'x1e', 'x1'] },
    { key: 'bambu-h2d', name: 'Bambu Lab H2D', bed: [350, 320, 325], match: ['h2d'] },
    { key: 'prusa-mk4', name: 'Prusa MK4 / MK4S', bed: [250, 210, 220], match: ['mk4s', 'mk4', 'mk3.9', 'mk3s', 'mk3'] },
    { key: 'prusa-core-one', name: 'Prusa CORE One', bed: [250, 220, 270], match: ['core one', 'coreone'] },
    { key: 'prusa-mini', name: 'Prusa MINI', bed: [180, 180, 180], match: ['mini'] },
    { key: 'prusa-xl', name: 'Prusa XL', bed: [360, 360, 360], match: ['xl'] },
    { key: 'creality-ender3', name: 'Creality Ender-3', bed: [220, 220, 250], match: ['ender-3', 'ender3', 'ender 3'] },
    { key: 'creality-k1', name: 'Creality K1 / K1C', bed: [220, 220, 250], match: ['k1c', 'k1'] },
    { key: 'creality-k1-max', name: 'Creality K1 Max', bed: [300, 300, 300], match: ['k1 max', 'k1max'] },
    { key: 'creality-k2-plus', name: 'Creality K2 Plus', bed: [350, 350, 350], match: ['k2 plus', 'k2plus'] },
    { key: 'elegoo-neptune4', name: 'Elegoo Neptune 4 / 4 Pro', bed: [225, 225, 265], match: ['neptune 4', 'neptune4'] },
    { key: 'anycubic-kobra3', name: 'Anycubic Kobra 3', bed: [250, 250, 260], match: ['kobra 3', 'kobra3'] },
    { key: 'voron-350', name: 'Voron 2.4 350', bed: [350, 350, 340], match: ['voron'] }
  ];

  const state = {
    // The bed is the Preview's default view; the Print bed button turns it off.
    on: readStore(STORE_ON) !== '0',
    printer: readStore(STORE_PRINTER) || 'file',
    sizes: readSizes(),
    myPrinters: [],
    fileBed: null,
    fileBedFor: null,
    root: null,
    restQuat: null,
    shifted: [],
    savedBackground: undefined,
    savedVisibility: null,
    loadToken: 0
  };

  function readStore(key) {
    try { return window.localStorage.getItem(key); } catch (_) { return null; }
  }
  function writeStore(key, value) {
    try { window.localStorage.setItem(key, value); } catch (_) { /* per-viewer convenience */ }
  }

  function readSizes() {
    try {
      const parsed = JSON.parse(readStore(STORE_SIZES) || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function api() { return window.PreviewSceneApi || null; }

  // ---------- Printer choice ----------

  function normalize(text) {
    return String(text || '').toLowerCase().replace(/bambu\s*lab|original\s*prusa|prusa\s*research|creality|elegoo|anycubic/g, ' ').replace(/[^a-z0-9.+ -]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  /** Best catalog entry for a printer model name ("Bambu Lab P1S", "MK4S", "A1 mini"). */
  function catalogFor(modelName) {
    const text = ` ${normalize(modelName)} `;
    if (!text.trim()) return null;
    let best = null;
    let bestLen = 0;
    CATALOG.forEach((entry) => {
      entry.match.forEach((m) => {
        const needle = ` ${m} `;
        if ((text.includes(needle) || text.trim() === m) && m.length > bestLen) {
          best = entry;
          bestLen = m.length;
        }
      });
    });
    return best;
  }

  function bedFromCatalog(entry, label) {
    return {
      source: 'printer',
      printerModel: label || entry.name,
      bedType: null,
      originX: 0,
      originY: 0,
      width: entry.bed[0],
      depth: entry.bed[1],
      height: entry.bed[2],
      exclude: entry.exclude || null,
      plates: 1
    };
  }

  function printerLabel(p) {
    return p.nickname || [p.manufacturer, p.model].filter(Boolean).join(' ') || `Printer ${p.id}`;
  }

  function myPrinterEntry(p) {
    return catalogFor(`${p.manufacturer || ''} ${p.model || ''}`);
  }

  /** Key under which a typed-in bed size is kept for this choice, or null when it has a known size. */
  function sizeKeyFor(choice) {
    if (choice === 'u:custom') return 'custom';
    if (choice && choice.startsWith('p:')) {
      const printer = state.myPrinters.find((p) => String(p.id) === choice.slice(2));
      return printer && !myPrinterEntry(printer) ? choice : null;
    }
    return null;
  }

  function sizeFor(key) {
    const size = state.sizes[key];
    return Array.isArray(size) && size.length === 3 && size.every((n) => n > 0) ? size : DEFAULT_SIZE;
  }

  function chosenPrinterBed() {
    const choice = state.printer;
    if (!choice || choice === 'file') return null;
    if (choice.startsWith('c:')) {
      const entry = CATALOG.find((c) => c.key === choice.slice(2));
      return entry ? bedFromCatalog(entry) : null;
    }
    if (choice === 'u:custom') {
      const [w, d, h] = sizeFor('custom');
      return bedFromCatalog({ name: 'Custom bed', bed: [w, d, h] });
    }
    if (choice.startsWith('p:')) {
      const printer = state.myPrinters.find((p) => String(p.id) === choice.slice(2));
      if (!printer) return null;
      const entry = myPrinterEntry(printer);
      if (entry) return bedFromCatalog(entry, printer.nickname || entry.name);
      const [w, d, h] = sizeFor(choice);
      return bedFromCatalog({ name: printerLabel(printer), bed: [w, d, h] });
    }
    return null;
  }

  const FALLBACK_BED = bedFromCatalog(CATALOG[0]);

  function myFirstPrinterBed() {
    for (const p of state.myPrinters) {
      const entry = catalogFor(`${p.manufacturer || ''} ${p.model || ''}`);
      if (entry) return bedFromCatalog(entry, p.nickname || entry.name);
    }
    return null;
  }

  async function loadMyPrinters() {
    try {
      const rows = await window.electron.getAllPrinters();
      state.myPrinters = Array.isArray(rows) ? rows : [];
    } catch (_) {
      state.myPrinters = [];
    }
  }

  // ---------- UI ----------

  const ICON_BED = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 15l9 4 9-4-9-4-9 4z"/><path d="M3 15v2l9 4 9-4v-2"/><path d="M12 11V4"/><path d="M9 7l3-3 3 3"/></svg>';

  function ensureControls() {
    const group = document.querySelector('#preview-dialog .preview-control-group');
    if (!group || document.getElementById('ps-bed-toggle')) return;
    const studio = document.getElementById('preview-toggle-studio');

    const wrap = document.createElement('span');
    wrap.className = 'ps-bed-control';
    wrap.innerHTML = `
      <button type="button" id="ps-bed-toggle" class="preview-control-button" aria-pressed="false" title="Show the model on the print bed">${ICON_BED}<span>Print bed</span></button>
      <select id="ps-bed-printer" class="ps-bed-printer" aria-label="Default printer for the print bed" title="Default printer: every model opens on its bed" hidden></select>
      <span id="ps-bed-size" class="ps-bed-size" hidden>
        <input type="number" min="50" max="2000" step="1" data-axis="0" aria-label="Bed width, mm" title="Width, mm">
        <span aria-hidden="true">×</span>
        <input type="number" min="50" max="2000" step="1" data-axis="1" aria-label="Bed depth, mm" title="Depth, mm">
        <span aria-hidden="true">×</span>
        <input type="number" min="10" max="2000" step="1" data-axis="2" aria-label="Print height, mm" title="Print height, mm">
        <span class="ps-bed-unit">mm</span>
      </span>`;
    if (studio && studio.nextSibling) group.insertBefore(wrap, studio.nextSibling);
    else group.appendChild(wrap);

    wrap.querySelector('#ps-bed-toggle').addEventListener('click', () => {
      state.on = !state.on;
      writeStore(STORE_ON, state.on ? '1' : '0');
      syncControls();
      refresh({ frame: true });
    });
    wrap.querySelector('#ps-bed-printer').addEventListener('change', (e) => {
      state.printer = e.target.value;
      writeStore(STORE_PRINTER, state.printer);
      syncControls();
      refresh({ frame: true });
    });
    wrap.querySelectorAll('#ps-bed-size input').forEach((input) => {
      input.addEventListener('change', () => {
        const key = sizeKeyFor(state.printer);
        if (!key) return;
        const size = [...sizeFor(key)];
        const value = Math.round(Number(input.value));
        const axis = Number(input.dataset.axis);
        if (!(value >= Number(input.min) && value <= Number(input.max))) {
          input.value = size[axis];
          return;
        }
        size[axis] = value;
        state.sizes[key] = size;
        writeStore(STORE_SIZES, JSON.stringify(state.sizes));
        fillPrinterSelect();
        refresh({ frame: true });
      });
    });
  }

  function fillPrinterSelect() {
    const select = document.getElementById('ps-bed-printer');
    if (!select) return;
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const auto = myFirstPrinterBed() || FALLBACK_BED;
    const fileLabel = state.fileBed && state.fileBed.printerModel
      ? `As saved (${state.fileBed.printerModel})`
      : `Automatic (${auto.printerModel})`;
    let html = `<option value="file">${esc(fileLabel)}</option>`;
    if (state.myPrinters.length) {
      html += '<optgroup label="My printers">';
      state.myPrinters.forEach((p) => {
        const entry = myPrinterEntry(p);
        const name = printerLabel(p);
        let label;
        if (entry) label = name !== entry.name ? `${name} (${entry.name})` : entry.name;
        else {
          const size = state.sizes[`p:${p.id}`];
          label = size ? `${name} · ${size[0]}×${size[1]}` : `${name} · set bed size`;
        }
        html += `<option value="p:${esc(p.id)}">${esc(label)}</option>`;
      });
      html += '</optgroup>';
    }
    html += '<optgroup label="Printers">';
    CATALOG.forEach((c) => {
      html += `<option value="c:${c.key}">${esc(c.name)} · ${c.bed[0]}×${c.bed[1]}</option>`;
    });
    const custom = sizeFor('custom');
    html += `<option value="u:custom">Custom size… · ${custom[0]}×${custom[1]}</option>`;
    html += '</optgroup>';
    select.innerHTML = html;
    const known = [...select.options].some((o) => o.value === state.printer);
    select.value = known ? state.printer : 'file';
  }

  function syncControls() {
    const button = document.getElementById('ps-bed-toggle');
    const select = document.getElementById('ps-bed-printer');
    if (button) {
      button.classList.toggle('active', state.on);
      button.setAttribute('aria-pressed', state.on ? 'true' : 'false');
    }
    if (select) select.hidden = !state.on;
    const editor = document.getElementById('ps-bed-size');
    if (editor) {
      const key = state.on ? sizeKeyFor(state.printer) : null;
      editor.hidden = !key;
      if (key) {
        const size = sizeFor(key);
        editor.querySelectorAll('input').forEach((input) => {
          if (document.activeElement !== input) input.value = size[Number(input.dataset.axis)];
        });
      }
    }
  }

  function setCaption(text) {
    let caption = document.getElementById('ps-bed-caption');
    const info = document.querySelector('#preview-dialog .preview-info');
    if (!caption && info) {
      caption = document.createElement('span');
      caption.id = 'ps-bed-caption';
      caption.className = 'ps-bed-caption';
      info.appendChild(caption);
    }
    if (caption) {
      caption.textContent = text || '';
      caption.hidden = !text;
    }
  }

  // ---------- Scene ----------

  function plateOrigins(bed) {
    const count = Math.max(1, bed.plates || 1);
    const cols = Math.ceil(Math.sqrt(count));
    const out = [];
    for (let i = 0; i < count; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      out.push([bed.originX + col * bed.width * (1 + PLATE_GAP), bed.originY - row * bed.depth * (1 + PLATE_GAP)]);
    }
    return out;
  }

  function plateColor(bedType) {
    const t = String(bedType || '').toLowerCase();
    if (t.includes('textured')) return 0x3b3428; // textured PEI: dark gold
    if (t.includes('cool') || t.includes('supertack')) return 0x2a2d33;
    if (t.includes('engineering') || t.includes('high temp')) return 0x34302b;
    return 0x2c2e35;
  }

  function labelTexture(text) {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '600 44px -apple-system, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 6, 34);
    const texture = new THREE.CanvasTexture(canvas);
    texture.anisotropy = 4;
    return texture;
  }

  /** Bed content in Z-up 3MF coordinates (mm). */
  function buildBed(bed) {
    const group = new THREE.Group();
    group.name = 'printsilo-print-bed';
    const W = bed.width;
    const D = bed.depth;
    const origins = plateOrigins(bed);
    // The studio environment map would wash a dark plate out to light grey.
    const plateMat = new THREE.MeshStandardMaterial({ color: plateColor(bed.bedType), roughness: 0.9, metalness: 0, envMapIntensity: 0.08 });
    // three r128 reads hex as linear while the renderer outputs sRGB: convert, or the
    // dark plate renders as light grey.
    if (typeof plateMat.color.convertSRGBToLinear === 'function') plateMat.color.convertSRGBToLinear();
    const fine = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.07, depthWrite: false });
    const major = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, depthWrite: false });
    const edge = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthWrite: false });

    origins.forEach(([ox, oy], index) => {
      const slab = new THREE.Mesh(new THREE.BoxGeometry(W, D, 1.6), plateMat);
      slab.position.set(ox + W / 2, oy + D / 2, -0.85);
      slab.receiveShadow = true;
      group.add(slab);

      const finePts = [];
      const majorPts = [];
      for (let x = 10; x < W; x += 10) (x % 50 === 0 ? majorPts : finePts).push(ox + x, oy, 0.05, ox + x, oy + D, 0.05);
      for (let y = 10; y < D; y += 10) (y % 50 === 0 ? majorPts : finePts).push(ox, oy + y, 0.05, ox + W, oy + y, 0.05);
      const lines = (pts, mat) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        return new THREE.LineSegments(g, mat);
      };
      group.add(lines(finePts, fine));
      group.add(lines(majorPts, major));
      group.add(lines([
        ox, oy, 0.06, ox + W, oy, 0.06,
        ox + W, oy, 0.06, ox + W, oy + D, 0.06,
        ox + W, oy + D, 0.06, ox, oy + D, 0.06,
        ox, oy + D, 0.06, ox, oy, 0.06
      ], edge));

      if (bed.exclude) {
        const xs = bed.exclude.map((p) => p[0]);
        const ys = bed.exclude.map((p) => p[1]);
        const ew = Math.max(...xs) - Math.min(...xs);
        const ed = Math.max(...ys) - Math.min(...ys);
        if (ew > 0 && ed > 0) {
          const ex = new THREE.Mesh(
            new THREE.PlaneGeometry(ew, ed),
            new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.38, depthWrite: false })
          );
          ex.position.set(ox + Math.min(...xs) - bed.originX + ew / 2, oy + Math.min(...ys) - bed.originY + ed / 2, 0.08);
          group.add(ex);
        }
      }

      if (origins.length > 1) {
        const label = new THREE.Mesh(
          new THREE.PlaneGeometry(W * 0.16, W * 0.08),
          new THREE.MeshBasicMaterial({ map: labelTexture(String(index + 1).padStart(2, '0')), transparent: true, depthWrite: false })
        );
        label.position.set(ox + W - W * 0.09, oy - W * 0.055, 0.05);
        group.add(label);
      }
    });

    return group;
  }

  function disposeObject(object) {
    object.traverse((child) => {
      if (child.geometry) child.geometry.dispose();
      const mats = Array.isArray(child.material) ? child.material : child.material ? [child.material] : [];
      mats.forEach((m) => {
        if (m.map) m.map.dispose();
        m.dispose();
      });
    });
  }

  /** Mesh bounding boxes in the model's own (Z-up for 3MF) frame. */
  function localMeshBoxes(model) {
    const out = [];
    model.updateMatrixWorld(true);
    const toLocal = new THREE.Matrix4().copy(model.matrixWorld).invert();
    model.traverse((child) => {
      if (!child.isMesh || !child.geometry) return;
      if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
      const m = new THREE.Matrix4().multiplyMatrices(toLocal, child.matrixWorld);
      out.push({ mesh: child, box: child.geometry.boundingBox.clone().applyMatrix4(m) });
    });
    return out;
  }

  function plateIndexFor(box, bed, origins) {
    const cx = (box.min.x + box.max.x) / 2;
    const cy = (box.min.y + box.max.y) / 2;
    return origins.findIndex(([ox, oy]) => cx >= ox - 1 && cx <= ox + bed.width + 1 && cy >= oy - 1 && cy <= oy + bed.depth + 1);
  }

  /** The plate a part stands by when it stands on none. */
  function nearestPlate(box, bed, origins) {
    const cx = (box.min.x + box.max.x) / 2;
    const cy = (box.min.y + box.max.y) / 2;
    const far = origins.map(([ox, oy]) => Math.hypot(cx - (ox + bed.width / 2), cy - (oy + bed.depth / 2)));
    return far.indexOf(Math.min(...far));
  }

  function undoShifts() {
    state.shifted.forEach(({ mesh, x, y }) => {
      mesh.position.x = x;
      mesh.position.y = y;
      mesh.updateMatrixWorld(true);
    });
    state.shifted = [];
  }

  function clearBed() {
    const a = api();
    undoShifts();
    if (state.root) {
      if (state.root.parent) state.root.parent.remove(state.root);
      disposeObject(state.root);
      state.root = null;
    }
    if (a && state.savedVisibility) {
      state.savedVisibility.forEach(([obj, visible]) => { obj.visible = visible; });
      state.savedVisibility = null;
    }
    if (a && a.scene && state.savedBackground !== undefined) {
      a.scene.background = state.savedBackground;
      state.savedBackground = undefined;
    }
    a?.requestRender?.();
    setCaption('');
  }

  function hideStudio() {
    const a = api();
    if (!a) return;
    if (!state.savedVisibility) state.savedVisibility = a.studioObjects.map((o) => [o, o.visible]);
    a.studioObjects.forEach((o) => { o.visible = false; });
    if (a.scene) {
      if (state.savedBackground === undefined) state.savedBackground = a.scene.background;
      a.scene.background = new THREE.Color(0x1c1b21);
    }
  }

  /** Keep the bed glued to the model (preview.js seats and recentres the model). */
  function syncRoot() {
    const a = api();
    const model = a && a.model;
    if (!state.root || !model) return;
    const { mode, bed } = state.root.userData;
    if (mode === 'saved') {
      state.root.position.copy(model.position);
      state.root.quaternion.copy(model.quaternion);
      state.root.scale.copy(model.scale);
    } else {
      const box = new THREE.Box3().setFromObject(model);
      if (model.parent) {
        const inv = new THREE.Matrix4().copy(model.parent.matrixWorld).invert();
        box.applyMatrix4(inv);
      }
      const c = box.getCenter(new THREE.Vector3());
      state.root.quaternion.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
      state.root.scale.set(1, 1, 1);
      state.root.position.set(c.x - (bed.originX + bed.width / 2), box.min.y, c.z + (bed.originY + bed.depth / 2));
    }
    state.root.updateMatrixWorld(true);
    hideStudio();
    a.requestRender?.();
  }

  /** Corners of everything on show, in world coordinates. */
  function cornersOf(...objects) {
    const points = [];
    objects.filter(Boolean).forEach((object) => {
      object.updateMatrixWorld(true);
      object.traverse((child) => {
        if (!child.isMesh || !child.geometry) return;
        if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
        const { min, max } = child.geometry.boundingBox;
        for (let k = 0; k < 8; k++) {
          points.push(new THREE.Vector3(k & 1 ? max.x : min.x, k & 2 ? max.y : min.y, k & 4 ? max.z : min.z).applyMatrix4(child.matrixWorld));
        }
      });
    });
    return points;
  }

  /** From above and the side, as near as all plates and parts stay in the picture, in its middle. */
  function frameBed() {
    const a = api();
    if (!a || !a.camera || !state.root) return;
    const points = cornersOf(state.root, a.model);
    const box = new THREE.Box3().setFromPoints(points);
    const size = box.getSize(new THREE.Vector3());
    const target = box.getCenter(new THREE.Vector3());
    const level = box.min.y + Math.min(size.y, Math.max(size.x, size.z, 1)) * 0.18; // the view turns around a point on the bed
    const back = new THREE.Vector3(1, 1, 1).normalize();
    const right = new THREE.Vector3(1, 0, -1).normalize();
    const up = new THREE.Vector3().crossVectors(back, right);
    const tanY = Math.tan((a.camera.fov || 45) * Math.PI / 360);
    const tanX = tanY * (a.camera.aspect || 1);
    let dist = 1;
    for (let round = 0; round < 6; round++) { // near things look larger, so the middle is found step by step
      target.addScaledVector(back, (level - target.y) / back.y);
      const seen = points.map((point) => {
        const p = point.clone().sub(target);
        return [p.dot(right), p.dot(up), p.dot(back)];
      });
      dist = Math.max(1, ...seen.map(([x, y, z]) => z + Math.max(Math.abs(x) / tanX, Math.abs(y) / tanY) * 1.08));
      if (round === 5) break;
      const middle = (k) => {
        const at = seen.map((p) => p[k] / (dist - p[2]));
        return (Math.min(...at) + Math.max(...at)) / 2 * dist;
      };
      target.addScaledVector(right, middle(0)).addScaledVector(up, middle(1));
    }
    a.camera.position.copy(target).addScaledVector(back, dist);
    a.camera.lookAt(target);
    if (a.controls) {
      a.controls.target.copy(target);
      a.controls.update();
    }
  }

  /** "does not fit on plate 01" when a part pokes out of its plate or above the print height. */
  function platesThatDoNotFit(model, bed, mode) {
    const tol = 0.5;
    if (mode !== 'saved') {
      const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
      const flat = [size.x, size.z].sort((x, y) => x - y);
      const bedFlat = [bed.width, bed.depth].sort((x, y) => x - y);
      const tooBig = flat[0] > bedFlat[0] + tol || flat[1] > bedFlat[1] + tol || (bed.height && size.y > bed.height + tol);
      return tooBig ? 'does not fit on this bed' : '';
    }
    const origins = plateOrigins(bed);
    const bad = new Set();
    let aside = 0;
    localMeshBoxes(model).forEach(({ box }) => {
      const on = plateIndexFor(box, bed, origins);
      if (on < 0) { aside += 1; return; }
      const [ox, oy] = origins[on];
      const out = box.min.x < ox - tol || box.max.x > ox + bed.width + tol || box.min.y < oy - tol || box.max.y > oy + bed.depth + tol
        || (bed.height && box.max.z > bed.height + tol);
      if (out) bad.add(on + 1);
    });
    const off = aside ? `${aside} ${aside === 1 ? 'part' : 'parts'} beside the ${origins.length > 1 ? 'plates' : 'plate'}` : '';
    if (!bad.size) return off;
    const list = [...bad].sort((x, y) => x - y).map((n) => String(n).padStart(2, '0'));
    const misfit = bed.plates > 1 ? `does not fit on plate ${list.join(', ')}` : 'does not fit on this bed';
    return [misfit, off].filter(Boolean).join(' · ');
  }

  function describe(bed, note) {
    const parts = [bed.printerModel || 'Print bed'];
    if (bed.bedType) parts.push(bed.bedType);
    parts.push(`${Math.round(bed.width)} × ${Math.round(bed.depth)}${bed.height ? ` × ${Math.round(bed.height)}` : ''} mm`);
    if (bed.plates > 1) parts.push(`${bed.plates} plates`);
    if (note) parts.push(note);
    return parts.join(' · ');
  }

  async function refresh({ frame = false } = {}) {
    const a = api();
    const token = ++state.loadToken;
    clearBed();
    if (!state.on || !a || !a.model || !window.THREE) return;
    const filePath = a.filePath;
    if (filePath && state.fileBedFor !== filePath) {
      state.fileBedFor = filePath;
      state.fileBed = null;
      try {
        state.fileBed = await window.electron.invoke('printsilo-bed-info', filePath);
      } catch (_) {
        state.fileBed = null;
      }
      if (token !== state.loadToken) return;
      fillPrinterSelect();
    }
    if (!filePath) state.fileBed = null;

    const model = a.model;
    const fileBed = filePath ? state.fileBed : null;
    const chosen = chosenPrinterBed();
    let bed = chosen || fileBed || myFirstPrinterBed() || FALLBACK_BED;
    let mode = 'centered';
    let note = '';

    const posed = state.restQuat && !model.quaternion.equals(state.restQuat);
    if (fileBed && !posed) {
      const origins = plateOrigins(fileBed);
      const boxes = localMeshBoxes(model);
      const plateOf = boxes.map(({ box }) => plateIndexFor(box, fileBed, origins));
      // Parts left beside the plates are common. The file is on its plates as long as something is.
      if (plateOf.some((i) => i >= 0)) {
        mode = 'saved';
        if (chosen) {
          // Keep each plate's layout, centred on the chosen printer's bed.
          bed = { ...chosen, plates: fileBed.plates };
          const target = plateOrigins(bed);
          boxes.forEach(({ mesh, box }, k) => {
            const i = plateOf[k] >= 0 ? plateOf[k] : nearestPlate(box, fileBed, origins);
            const dx = (target[i][0] + bed.width / 2) - (origins[i][0] + fileBed.width / 2);
            const dy = (target[i][1] + bed.depth / 2) - (origins[i][1] + fileBed.depth / 2);
            if (!dx && !dy) return;
            state.shifted.push({ mesh, x: mesh.position.x, y: mesh.position.y });
            mesh.position.x += dx;
            mesh.position.y += dy;
            mesh.updateMatrixWorld(true);
          });
          if (fileBed.printerModel && fileBed.printerModel !== bed.printerModel) note = `saved for ${fileBed.printerModel}`;
        }
      }
    }
    if (mode === 'centered') bed = { ...bed, plates: 1 };
    const misfit = platesThatDoNotFit(model, bed, mode);
    if (misfit) note = note ? `${note} · ${misfit}` : misfit;

    const root = new THREE.Group();
    root.name = 'printsilo-print-bed-root';
    root.add(buildBed(bed));
    root.userData = { mode, bed };
    (a.turntable || a.scene).add(root);
    state.root = root;
    syncRoot();
    setCaption(describe(bed, note));
    if (frame) frameBed();
  }

  // ---------- Wiring ----------

  window.addEventListener('preview:model', async () => {
    const a = api();
    ensureControls();
    state.restQuat = a && a.model ? a.model.quaternion.clone() : null;
    state.fileBedFor = null;
    state.fileBed = null;
    await loadMyPrinters(); // printers added since the last Preview show up too
    fillPrinterSelect();
    syncControls();
    if (state.on) refresh({ frame: true });
  });
  window.addEventListener('preview:studio', () => { if (state.root) syncRoot(); });
  window.addEventListener('preview:pose', () => { if (state.on) refresh({ frame: false }); });
  window.addEventListener('preview:closing', () => {
    state.loadToken++;
    clearBed();
    state.restQuat = null;
  });

  window.PrintSiloPrintBed = { catalogFor, CATALOG, refresh };
})();
