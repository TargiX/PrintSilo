/**
 * PrintSilo: the pictures on the cards (fork-only).
 *
 * A slicer usually saves a picture in the project and the card shows that one. Without it
 * renderer.js draws the model itself. Here that picture gets the filament colors of the
 * file, a frame that follows the outline of the model, and pixels enough for a sharp screen.
 * Pictures from before that are drawn again as they come into view.
 */
(() => {
  'use strict';
  const plain = window.loadModel;
  if (typeof plain !== 'function' || !window.electron?.invoke) return;

  /* ---------- Frame ---------- */
  // Upstream stands far enough for the longest side of the box in any direction: a model
  // took a third to a half of the picture. The camera stays where it is and the picture is
  // cut to what is really seen.
  const FILL = 0.84;
  const MAX_POINTS = 300000;

  /** The model's outline on the picture, both ways from -1 to 1. */
  function outline(object, camera) {
    const view = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const matrix = new THREE.Matrix4();
    const box = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity };
    object.traverse((child) => {
      const points = child.isMesh && child.geometry?.attributes.position;
      if (!points) return;
      const m = matrix.multiplyMatrices(view, child.matrixWorld).elements;
      const step = Math.ceil(points.count / MAX_POINTS) || 1;
      for (let i = 0; i < points.count; i += step) {
        const x = points.getX(i), y = points.getY(i), z = points.getZ(i);
        const w = m[3] * x + m[7] * y + m[11] * z + m[15];
        if (!(w > 0)) continue;
        const px = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
        const py = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
        if (px < box.left) box.left = px;
        if (px > box.right) box.right = px;
        if (py < box.bottom) box.bottom = py;
        if (py > box.top) box.top = py;
      }
    });
    return box;
  }
  function cut(object, camera) {
    camera.clearViewOffset();
    const box = outline(object, camera);
    const side = Math.max(box.right - box.left, box.top - box.bottom) / 2 / FILL;
    if (!Number.isFinite(side) || side <= 0) return;
    const x = (box.left + box.right) / 4 + 0.5 - side / 2;
    const y = 0.5 - (box.top + box.bottom) / 4 - side / 2;
    camera.setViewOffset(1000, 1000, x * 1000, y * 1000, side * 1000, side * 1000);
  }
  const fit = window.fitCameraToObject;
  window.fitCameraToObject = (camera, object, scene, renderer) => {
    // Before every picture: upstream moves the camera once more when the first one is empty.
    scene.onBeforeRender = () => cut(object, camera);
    fit(camera, object, scene, renderer);
  };

  /* ---------- Sharpness ---------- */
  // 250 pixels were stretched over 550 on a sharp screen. Twice as many, and still lighter
  // than before: WebP keeps the clear background like PNG and takes an eighth of the space.
  const shared = window.getSharedRenderer;
  window.getSharedRenderer = () => {
    const renderer = shared();
    if (renderer.getPixelRatio() !== 2) {
      const canvas = renderer.domElement;
      renderer.setPixelRatio(2);
      canvas.toDataURL = () => HTMLCanvasElement.prototype.toDataURL.call(canvas, 'image/webp', 0.9);
    }
    return renderer;
  };

  /* ---------- Colors ---------- */
  async function colored(filePath) {
    const packed = filePath.includes('::'); // a file inside a ZIP
    const path = packed ? await window.electron.extractModelFromZip(filePath) : filePath;
    let json = null;
    try {
      json = await window.electron.invoke('printsilo-colored-3mf', path);
    } finally {
      if (packed) window.electron.deleteTempFile?.(path)?.catch?.(() => {});
    }
    if (!json) return null;
    const object = new THREE.ObjectLoader().parse(json);
    let meshes = 0;
    object.traverse((child) => {
      if (!child.isMesh) return;
      meshes += 1;
      if (!child.geometry.attributes.normal) child.geometry.computeVertexNormals();
      const paint = (material) => new THREE.MeshStandardMaterial({
        // The picture is lit for a pale grey; at full strength bright filament burns out.
        color: material.color.clone().multiplyScalar(0.78), metalness: 0.1, roughness: 0.6, side: material.side
      });
      child.material = Array.isArray(child.material) ? child.material.map(paint) : paint(child.material);
    });
    if (!meshes) return null;
    const group = new THREE.Group(); // print files stand on Z, the picture is taken with Y up
    group.add(object);
    group.rotation.x = -Math.PI / 2;
    return group;
  }

  // Only the pictures pass options; the 3D views read their colors by themselves.
  window.loadModel = async (filePath, options) => {
    if (options && !options.skipMaterials && /\.3mf$/i.test(String(filePath)) && !options.signal?.aborted) {
      const model = await colored(filePath).catch(() => null);
      if (model && !options.signal?.aborted) return model;
    }
    return plain(filePath, options);
  };

  /* ---------- Old pictures ---------- */
  // Pictures drawn before 3.1 are small and in one color. They are drawn again when their card
  // is on the screen: one at a time, and only while nothing else is waiting to be drawn.
  // They are told by the start of the file, a clear picture of 250 by 250. Pictures out of a
  // project or added by hand have other sizes; one that happens to have this size is told by
  // its corners. A picture that cannot be drawn now (no such disk) stays until the next start.
  if (!/Electron/i.test(navigator.userAgent)) return; // not in a browser on somebody's phone
  const OLD = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAPoAAAD6CAYAAA';
  const isOld = (picture) => typeof picture === 'string' && picture.startsWith(OLD);
  const owners = new Map(); // picture -> file: the card of a set does not say whose picture it shows
  const leave = new Set();
  let timer = 0;
  let busy = false;
  const soon = (ms = 400) => { clearTimeout(timer); timer = setTimeout(next, ms); };

  const fetchPrimary = window.fetchPrimaryThumbnailForGrid;
  window.fetchPrimaryThumbnailForGrid = async (filePath) => {
    const picture = await fetchPrimary(filePath);
    if (isOld(picture)) { owners.set(picture, filePath); soon(); }
    return picture;
  };

  const cardPath = (image) => image.closest('.file-item')?.dataset.filepath || '';
  const fileOf = (image) => cardPath(image) || owners.get(image.src) || '';
  const pictures = () => [...document.querySelectorAll('.file-grid img')].filter((image) => isOld(image.src));
  const onScreen = (image) => {
    const box = image.getBoundingClientRect();
    return box.width > 0 && box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth;
  };
  /** Ours are clear all around the model. */
  function clearCorners(image) {
    const canvas = Object.assign(document.createElement('canvas'), { width: 250, height: 250 });
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, 250, 250);
    return [[0, 0], [249, 0], [0, 249], [249, 249]].every(([x, y]) => context.getImageData(x, y, 1, 1).data[3] === 0);
  }
  const draw = (filePath) => new Promise((resolve, reject) => {
    enqueueRenderTask({ filePath, container: document.createElement('div'), retainDetached: true, thumbPriority: THUMB_PRIORITY_BACKGROUND, resolve, reject });
    processRenderQueue();
  });

  /** Everything that holds the old picture gets the new one. */
  function replace(filePath, old, fresh) {
    const swap = (list) => list.map((picture) => (picture === old ? fresh : picture));
    const model = findKnownModel(filePath);
    if (typeof model?.thumbnail === 'string') model.thumbnail = swap(model.thumbnail.split('::')).join('::');
    for (const [key, list] of groupThumbnailCache) if (list.includes(old)) groupThumbnailCache.set(key, swap(list));
    const preferred = Object.keys(groupThumbnailPreferences).filter((key) => groupThumbnailPreferences[key] === old);
    preferred.forEach((key) => { groupThumbnailPreferences[key] = fresh; });
    if (preferred.length) saveGroupThumbnailPreferences();
    for (const image of pictures()) {
      if (image.src !== old || (cardPath(image) || filePath) !== filePath) continue;
      const wrap = image.closest('[data-thumbnails]');
      const list = wrap && swap(JSON.parse(wrap.dataset.thumbnails));
      if (list && !cardPath(image)) {
        updateParentModelGroupThumbnailCarousel(wrap, image, list); // its arrows remember the pictures
        image.src = list[Number(wrap.dataset.currentIndex)] || fresh;
      } else {
        if (list) wrap.dataset.thumbnails = JSON.stringify(list);
        image.src = fresh;
      }
    }
    owners.delete(old);
  }

  async function renew(image) {
    const old = image.src;
    const filePath = fileOf(image);
    if (!filePath || !clearCorners(image)) return false;
    let stored = await window.electron.getAllThumbnails(filePath);
    if (!stored.includes(old)) { // done already, this card had not heard of it
      if (!stored[0] || isOld(stored[0])) return false;
      replace(filePath, old, stored[0]);
      return true;
    }
    const before = stored.length;
    const fresh = await draw(filePath);
    if (typeof fresh !== 'string' || !fresh.startsWith('data:image') || isOld(fresh)) return false;
    if (isFailurePlaceholderThumbnail(fresh) || await isMostlyEmptyThumbnailDataUrl(fresh)) return false;
    stored = await window.electron.getAllThumbnails(filePath); // a picture may have been added meanwhile
    if (!stored.includes(old)) return false;
    stored = stored.length > before
      ? stored.filter((picture) => picture !== old) // the project had pictures of its own, now stored
      : stored.map((picture) => (picture === old ? fresh : picture));
    await window.electron.saveThumbnail(filePath, stored.join('::'));
    setCachedPrimaryThumbnail(filePath, stored[0]);
    replace(filePath, old, stored[0]);
    return true;
  }

  async function next() {
    if (busy || document.hidden) return;
    const image = pictures().find((one) => onScreen(one) && one.complete && !leave.has(fileOf(one) || one.src));
    if (!image) return;
    if (renderQueue.length || activeRenders || window._serverBulkThumbnailJobActive || document.querySelector('dialog[open]')) {
      soon(1000);
      return;
    }
    busy = true;
    const name = fileOf(image) || image.src;
    const old = image.src;
    const done = await renew(image).catch((e) => { console.warn('[printsilo-pictures] not renewed:', e?.message); return false; });
    if (!done || (image.isConnected && image.src === old)) leave.add(name);
    busy = false;
    soon(50);
  }

  document.addEventListener('scroll', () => soon(), { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => soon());
  const grid = document.querySelector('.file-grid');
  if (grid) new MutationObserver(() => soon()).observe(grid, { childList: true, subtree: true });
})();
