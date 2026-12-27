/** Browser side of make-thumbs.js: renders a shape on a clear background, like a slicer's plate image. */
import { AmbientLight, BufferAttribute, BufferGeometry, Color, DirectionalLight, Group, Mesh, MeshPhysicalMaterial, NeutralToneMapping, PerspectiveCamera, PMREMGenerator, Scene, WebGLRenderer, Box3, Vector3 } from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mesh } from './shapes.js';

const cache = new Map();
function build(shape, colors, res) {
  const key = shape + res;
  if (!cache.has(key)) cache.set(key, mesh(shape, res));
  const m = cache.get(key);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(m.positions, 3));
  const idx = []; const groups = [];
  colors.forEach((_, f) => { const s = idx.length; for (let t = 0; t < m.filaments.length; t++) if ((m.filaments[t] < colors.length ? m.filaments[t] : 0) === f) idx.push(m.indices[t * 3], m.indices[t * 3 + 1], m.indices[t * 3 + 2]); groups.push([s, idx.length - s, f]); });
  g.setIndex(idx); groups.forEach((x) => g.addGroup(...x)); g.computeVertexNormals();
  return new Mesh(g, colors.map((c) => new MeshPhysicalMaterial({ color: new Color(c), roughness: 0.45, clearcoat: 0.25, clearcoatRoughness: 0.5 })));
}
window.renderThumb = (items, { width = 512, height = 512, yaw = 0.62, pitch = 0.42, res = 120, margin = 1.12, fov = 24 } = {}) => {
  const canvas = document.createElement('canvas');
  const r = new WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  r.setPixelRatio(1); r.setSize(width, height, false); r.toneMapping = NeutralToneMapping; r.shadowMap.enabled = true;
  const scene = new Scene();
  scene.environment = new PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.03).texture; scene.environmentIntensity = 0.7;
  scene.add(new AmbientLight(0xffffff, 0.25));
  const sun = new DirectionalLight(0xffffff, 2.2); sun.position.set(4, 9, 7); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.03;
  Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7 }); scene.add(sun);
  const all = new Group();
  for (const it of items) { const m = build(it.shape, it.colors, it.res || res); m.castShadow = m.receiveShadow = true; const s = it.scale || 1; m.scale.setScalar(s); m.position.set(it.x || 0, 0, it.z || 0); m.rotation.y = it.rot || 0; all.add(m); }
  scene.add(all);
  const cam = new PerspectiveCamera(fov, width / height, 0.1, 200);
  const box = new Box3().setFromObject(all), c = box.getCenter(new Vector3());
  const dir = new Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
  let d = 4;
  for (let q = 0; q < 60; q++) {
    cam.position.copy(c).addScaledVector(dir, d); cam.lookAt(c); cam.updateMatrixWorld();
    let mx = 0;
    for (let i = 0; i < 8; i++) { const v = new Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(cam); mx = Math.max(mx, Math.abs(v.x), Math.abs(v.y)); }
    if (mx * margin <= 1) break; d *= 1.06;
  }
  r.render(scene, cam);
  const url = canvas.toDataURL('image/png'); r.dispose(); r.forceContextLoss();
  return url;
};
