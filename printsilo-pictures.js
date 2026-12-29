/**
 * PrintSilo: the pictures on the cards (fork-only).
 *
 * A slicer usually saves a picture in the project and the card shows that one. Without it
 * renderer.js draws the model itself. Here that picture gets the filament colors of the
 * file, a frame that follows the outline of the model, and pixels enough for a sharp screen.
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
})();
