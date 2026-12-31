const { test: base, expect, _electron: electron } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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
