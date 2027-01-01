const { test: base, expect, _electron: electron } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { strToU8, zipSync } = require('fflate');
const { getElectronLaunchOptions, acceptTerms, dismissOnboarding, getSmallFixtureScanPath } = require('./test-utils');

const test = base.extend({
  library: async ({}, use) => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'printsilo-preview-'));
    const fixtureDir = getSmallFixtureScanPath();
    const opts = getElectronLaunchOptions({
      PRINTVENTORY_DB_PATH: path.join(scratch, 'catalog.db'),
      PRINTVENTORY_TEST_SCAN_PATH: fixtureDir,
      PRINTSILO_NO_ANALYTICS: '1'
    });
    opts.args = [opts.cwd, '--user-data-dir=' + path.join(scratch, 'profile')];
    let app;
    try {
      app = await electron.launch(opts);
      const page = await app.firstWindow();
      await page.waitForLoadState('domcontentloaded');
      console.log('Isolated preview test window', page.url());
      await acceptTerms(page);
      await dismissOnboarding(page);
      await use({ page, scratch, fixtureDir });
    } finally {
      await app?.close();
      fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
    }
  }
});
test.setTimeout(90000);

function writePlate(file, width) {
  const xml = '<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">' +
    '<resources><object id="1" type="model"><mesh><vertices>' +
    '<vertex x="0" y="0" z="0"/><vertex x="' + width + '" y="0" z="0"/>' +
    '<vertex x="0" y="2" z="0"/><vertex x="0" y="0" z="3"/></vertices><triangles>' +
    '<triangle v1="0" v2="1" v3="2"/><triangle v1="0" v2="2" v3="3"/>' +
    '<triangle v1="0" v2="3" v3="1"/><triangle v1="1" v2="3" v3="2"/>' +
    '</triangles></mesh></object></resources><build><item objectid="1"/></build></model>';
  fs.writeFileSync(file, zipSync({ '3D/3dmodel.model': strToU8(xml) }, { level: 0 }));
}

test('3MF preview reuses studio resources and revalidates geometry before reopening', async ({ library }) => {
  const { page, scratch, fixtureDir } = library;
  const file = path.join(scratch, 'part.3mf');
  writePlate(file, 11);
  const result = await page.evaluate(async file => {
    const api = window.PreviewSceneApi;
    const close = () => document.getElementById('close-preview').click();
    const frame = () => new Promise(requestAnimationFrame);
    const original = THREE.WebGLRenderer;
    const counts = window.previewResourceCounts = { made: 0, disposed: 0 };
    THREE.WebGLRenderer = class extends original {
      constructor(...args) {
        super(...args);
        counts.made++;
        const dispose = this.dispose.bind(this);
        this.dispose = () => { counts.disposed++; dispose(); };
      }
    };
    const a = await window.electron.get3MFPreviewIfChanged(file, 'revision-a', '');
    const b = await window.electron.get3MFPreviewIfChanged(file, 'revision-b', a.revision);
    const object = window.createPreview3mfObject(a.json);
    const shared = object.geometry.attributes.position.array === a.json.geometries[0].data.attributes.position.array;
    const regular = await window.electron.parse3MFPreview(file, 'legacy');
    await window.openPreview(file);
    await frame();
    const mesh = api.model, oldScene = api.scene;
    const env = oldScene.environment;
    const key = oldScene.children.find(o => o.isDirectionalLight);
    const positions = mesh.geometry.attributes.position.array;
    let disposed = 0;
    mesh.geometry.addEventListener('dispose', () => disposed++);
    mesh.userData.transientTest = true;
    close();
    const closed = !api.scene && !api.model && !api.camera && !api.controls;
    await window.openPreview(file);
    await frame();
    const sameData = positions === api.model.geometry.attributes.position.array;
    const reused = !!env && api.scene.environment === env && key.parent === api.scene;
    const fresh = oldScene !== api.scene && api.model !== mesh && !api.model.userData.transientTest;
    close();
    return { changed: b.unchanged && !b.json, legacy: !!regular.geometries,
      shared, sameData, reused, fresh, disposed, closed, made: counts.made, revision: a.revision };
  }, file);
  expect(result).toMatchObject({ changed: true, legacy: true, shared: true, sameData: true,
    reused: true, fresh: true, disposed: 1, closed: true, made: 1 });
  const before = fs.statSync(file);
  writePlate(file, 22);
  expect(fs.statSync(file).size).toBe(before.size);
  fs.utimesSync(file, before.atime, new Date(before.mtimeMs + 2000));
  const after = await page.evaluate(async ({ file, revision, stl }) => {
    const api = window.PreviewSceneApi;
    const close = () => document.getElementById('close-preview').click();
    const changed = await window.electron.get3MFPreviewIfChanged(file, 'revision-c', revision);
    await window.openPreview(file);
    const width = Math.max(...api.model.geometry.attributes.position.array);
    close();
    const first = window.openPreview(file);
    await window.openPreview(stl);
    await first;
    const current = api.filePath === stl && !!api.model;
    close();
    const pending = window.openPreview(file);
    close();
    await pending;
    return { changed: changed.revision !== revision && !!changed.json, width, current,
      closed: !api.scene && !api.model && !document.getElementById('preview-dialog').open };
  }, { file, revision: result.revision, stl: path.join(fixtureDir, 'cube.stl') });
  expect(after).toEqual({ changed: true, width: 22, current: true, closed: true });
  await page.waitForFunction(() => window.previewResourceCounts.disposed === 1, null, { timeout: 24000 });
  expect(await page.evaluate(() => window.previewResourceCounts.made)).toBe(1);
});

test('opening a 3MF card in the viewer reuses its buffers and rechecks the outer ZIP', async ({ library }) => {
  const { page, scratch } = library;
  const part = path.join(scratch, 'inner.3mf');
  const zip = path.join(scratch, 'parts.zip');
  const entry = zip + '::folder/part.3mf';
  function replace(width) {
    writePlate(part, width);
    fs.writeFileSync(zip, zipSync({ 'folder/part.3mf': fs.readFileSync(part) }, { level: 0 }));
  }
  replace(33);
  const result = await page.evaluate(async file => {
    const card = document.createElement('div');
    card.dataset.filepath = file;
    card.innerHTML = '<div style="width:180px;height:180px"></div>';
    document.body.appendChild(card);
    const original = window.createPreview3mfObject;
    let positions;
    window.createPreview3mfObject = json => {
      const object = original(json);
      positions = object.geometry.attributes.position.array;
      return object;
    };
    try {
      await window.PrintSiloQuick3D.open(card, card.firstChild, file);
      if (!card.querySelector('.ps-quick3d.is-ready')) throw Error('Quick preview failed');
      window.createPreview3mfObject = original;
      await window.openPreview(file);
      const current = window.PreviewSceneApi.model.geometry.attributes.position.array;
      return { reused: current === positions, width: Math.max(...current),
        closed: !card.querySelector('.ps-quick3d') };
    } finally {
      window.createPreview3mfObject = original;
      window.PrintSiloQuick3D.close();
      document.getElementById('close-preview').click();
      card.remove();
    }
  }, entry);
  expect(result).toEqual({ reused: true, width: 33, closed: true });
  const before = fs.statSync(zip);
  replace(44);
  expect(fs.statSync(zip).size).toBe(before.size);
  fs.utimesSync(zip, before.atime, new Date(before.mtimeMs + 2000));
  const width = await page.evaluate(async file => {
    await window.openPreview(file);
    const positions = window.PreviewSceneApi.model.geometry.attributes.position.array;
    document.getElementById('close-preview').click();
    return Math.max(...positions);
  }, entry);
  expect(width).toBe(44);
});

test('viewer recovers a lost WebGL context and discards it when it is idle', async ({ library }) => {
  const { page, scratch } = library;
  const file = path.join(scratch, 'context.3mf');
  writePlate(file, 12);
  const result = await page.evaluate(async file => {
    const canvas = document.getElementById('preview-canvas');
    const api = window.PreviewSceneApi;
    const next = type => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error(type + ' timed out')), 8000);
      canvas.addEventListener(type, () => { clearTimeout(timer); resolve(); }, { once: true });
    });
    const close = () => document.getElementById('close-preview').click();
    const frame = () => new Promise(requestAnimationFrame);
    const open = async () => { await window.openPreview(file); await frame(); await frame(); };
    const Native = THREE.WebGLRenderer;
    let made = 0, disposed = 0, draws = 0;
    THREE.WebGLRenderer = class extends Native {
      constructor(...args) {
        super(...args);
        if (this.domElement !== canvas) return;
        made++;
        const dispose = this.dispose.bind(this);
        const render = this.render.bind(this);
        this.dispose = () => { disposed++; dispose(); };
        this.render = (scene, ...rest) => {
          if (scene === api.scene && api.model) draws++;
          return render(scene, ...rest);
        };
      }
    };
    try {
      await open();
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      const ext = gl.getExtension('WEBGL_lose_context');
      if (!ext) return null;
      const restore = async () => {
        const lost = next('webglcontextlost');
        ext.loseContext();
        await lost;
        await frame();
        const restored = next('webglcontextrestored');
        ext.restoreContext();
        await restored;
        await frame();
        await frame();
      };
      const env = api.scene.environment;
      draws = 0;
      await restore();
      const recovered = !!api.scene.environment && env !== api.scene.environment && draws > 0;
      close();
      await restore();
      draws = 0;
      await open();
      return { made, disposed, recovered, reopened: !!api.model && draws > 0 && !gl.isContextLost() };
    } finally {
      close();
      THREE.WebGLRenderer = Native;
    }
  }, file);
  test.skip(!result, 'The test GPU does not expose WEBGL_lose_context');
  expect(result).toEqual({ made: 2, disposed: 1, recovered: true, reopened: true });
});

test('a new renderer after idle sizes the Retina canvas only once', async ({ library }) => {
  const { page, scratch } = library;
  const file = path.join(scratch, 'retina.3mf');
  writePlate(file, 17);
  const result = await page.evaluate(async file => {
    const canvas = document.getElementById('preview-canvas');
    const container = document.getElementById('preview-canvas-container');
    const ratio = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    const close = () => document.getElementById('close-preview').click();
    const frame = () => new Promise(requestAnimationFrame);
    const Native = THREE.WebGLRenderer;
    let disposed;
    const released = new Promise(resolve => { disposed = resolve; });
    THREE.WebGLRenderer = class extends Native {
      constructor(...args) {
        super(...args);
        if (this.domElement !== canvas) return;
        const dispose = this.dispose.bind(this);
        this.dispose = () => { dispose(); disposed(); };
      }
    };
    const sizes = { width: [], height: [] };
    let layout;
    try {
      Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
      await window.openPreview(file);
      await frame();
      close();
      await released;
      for (const key of ['width', 'height']) {
        const { get, set } = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, key);
        Object.defineProperty(canvas, key, {
          configurable: true, get,
          set(value) {
            // The dimensions label can reflow the dialog after loading.
            layout ??= { width: container.clientWidth, height: container.clientHeight };
            sizes[key].push(value);
            set.call(this, value);
          }
        });
      }
      await window.openPreview(file);
      await frame();
      return {
        sizes, visible: !!window.PreviewSceneApi.model, pixels: [canvas.width, canvas.height],
        css: [canvas.style.width, canvas.style.height],
        ...layout
      };
    } finally {
      close();
      for (const key of ['width', 'height']) delete canvas[key];
      if (ratio) Object.defineProperty(window, 'devicePixelRatio', ratio);
      else delete window.devicePixelRatio;
      THREE.WebGLRenderer = Native;
    }
  }, file);
  expect(result.visible).toBe(true);
  expect(result.pixels).toEqual([result.width * 2, result.height * 2]);
  expect(result.css).toEqual([result.width + 'px', result.height + 'px']);
  expect(result.sizes).toEqual({ width: [result.width * 2], height: [result.height * 2] });
});

test('first paint with no cached thumbnails renders and saves every visible model without a resize', async ({ library }) => {
  const { page, scratch, fixtureDir } = library;
  const dir = path.join(scratch, 'uncached');
  fs.mkdirSync(dir);
  const names = ['first', 'second', 'third', 'fourth'];
  for (const name of names) fs.copyFileSync(path.join(fixtureDir, 'cube.stl'), path.join(dir, name + '.stl'));
  const stats = await page.evaluate(async root => {
    const original = window.dropRenderTask;
    const dropped = [];
    window.dropRenderTask = (task, reason) => {
      if (task.filePath.startsWith(root)) dropped.push(reason);
      return original(task, reason);
    };
    try {
      await window.electron.scanDirectory(root);
      const models = await window.electron.getModelsFiltered({});
      await window.renderFiles(models);
      return { count: models.length, dropped };
    } finally {
      window.dropRenderTask = original;
    }
  }, dir);
  expect(stats).toEqual({ count: names.length, dropped: [] });
  await expect.poll(() => page.evaluate(async () => {
    const cells = [...document.querySelectorAll('.file-grid .file-item')];
    const saved = await Promise.all(cells.map(async cell => {
      const image = cell.querySelector('.thumbnail-container img');
      // Failure artwork is also a decodable data URL. Check the actual stored image.
      if (!image || image.naturalWidth <= 1 || !window.isRealThumbnailDataUrl(image.src)) return false;
      if (!cell.querySelector('.thumbnail-menu-button')) return false;
      const model = await window.electron.getModel(cell.dataset.filepath);
      return model?.thumbnail === image.src;
    }));
    return saved.filter(Boolean).length;
  }), { timeout: 20000 }).toBe(names.length);
});

test('a picture added during a queued render keeps its place in the database and on the card', async ({ library }) => {
  const { page, scratch, fixtureDir } = library;
  const dir = path.join(scratch, 'edited');
  fs.mkdirSync(dir);
  fs.copyFileSync(path.join(fixtureDir, 'cube.stl'), path.join(dir, 'edited.stl'));
  const result = await page.evaluate(async root => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    canvas.getContext('2d').fillRect(0, 0, 32, 32);
    const custom = canvas.toDataURL();
    const enqueue = window.enqueueRenderTask;
    let finish;
    const completed = new Promise(resolve => { finish = resolve; });
    window.enqueueRenderTask = task => {
      if (!task.filePath.startsWith(root)) return enqueue(task);
      return enqueue({
        ...task,
        async resolve(generated) {
          // The user edits the card after rendering starts but before the result is committed.
          await window.electron.saveThumbnail(task.filePath, custom);
          await task.resolve(generated);
          const model = await window.electron.getModel(task.filePath);
          const image = document.querySelector('.file-grid .file-item .thumbnail-container img');
          finish({
            generated: window.isRealThumbnailDataUrl(generated) && generated !== custom,
            stored: model.thumbnail === custom,
            displayed: image?.src === custom
          });
        }
      });
    };
    try {
      await window.electron.scanDirectory(root);
      await window.renderFiles(await window.electron.getModelsFiltered({}));
      return await completed;
    } finally {
      window.enqueueRenderTask = enqueue;
    }
  }, dir);
  expect(result).toEqual({ generated: true, stored: true, displayed: true });
});

test('preview draws on demand, reuses shadows while orbiting and drops cancelled loads', async ({ library }) => {
  const { page, fixtureDir } = library;
  const result = await page.evaluate(async (file) => {
    const api = window.PreviewSceneApi;
    const NativeRenderer = THREE.WebGLRenderer;
    const frames = async (n) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
    };
    const draws = [];
    const close = () => document.getElementById('close-preview').click();
    THREE.WebGLRenderer = class extends NativeRenderer {
      constructor(...args) {
        super(...args);
        const render = this.render;
        this.render = function (scene, ...rest) {
          if (scene === api.scene) draws.push(this.shadowMap.autoUpdate || this.shadowMap.needsUpdate);
          return render.call(this, scene, ...rest);
        };
      }
    };
    try {
      await window.openPreview(file);
      await frames(6);
      const geometry = api.model.geometry;
      const stats = {
        vertices: geometry.attributes.position.count,
        normals: geometry.attributes.normal.count,
        radius: geometry.boundingSphere.radius,
        initialShadow: draws.includes(true)
      };
      draws.length = 0;
      await frames(6);
      stats.idle = draws.length;
      api.camera.position.x += 5;
      api.controls.update();
      await frames(5);
      stats.orbit = draws.splice(0);
      for (let i = 0; i < 8; i++) api.requestRender();
      await frames(4);
      stats.changed = draws.splice(0);
      close();
      const pending = window.openPreview(file);
      close();
      await pending;
      await frames(3);
      stats.closed = !api.scene && !api.model && !document.getElementById('preview-dialog').open;
      stats.afterClose = draws.length;
      return stats;
    } finally {
      THREE.WebGLRenderer = NativeRenderer;
    }
  }, path.join(fixtureDir, 'cube.stl'));
  expect(result.vertices).toBe(9);
  expect(result.normals).toBe(result.vertices);
  expect(result.radius).toBeGreaterThan(0);
  expect(result.initialShadow).toBe(true);
  expect(result.idle).toBe(0);
  expect(result.orbit.length).toBeGreaterThan(0);
  expect(result.orbit).not.toContain(true);
  expect(result.changed).toEqual([true]);
  expect(result.closed).toBe(true);
  expect(result.afterClose).toBe(0);
});
