/**
 * printsilo.app hero: a printer that really prints the dino, layer by layer. The bed drops
 * as the model grows, the nozzle follows each layer's outline, and the cut shows infill.
 * Scrolling lifts the printer away and leaves the model on its bed. Drag turns it.
 * Build with site-src/build.sh.
 */
import {
  AmbientLight, BufferAttribute, BufferGeometry, CanvasTexture, CatmullRomCurve3, Color, ConeGeometry, CylinderGeometry,
  DirectionalLight, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, NeutralToneMapping, PCFSoftShadowMap,
  PerspectiveCamera, Plane, PlaneGeometry, PMREMGenerator, PointLight, Scene, ShadowMaterial, SRGBColorSpace, TorusGeometry, TubeGeometry, Vector3, WebGLRenderer
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const LAYERS = 110;
const NOZZLE_Y = 3.72;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
const span = (v, a, b) => smooth((v - a) / (b - a));

export async function loadDino(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('model ' + res.status);
  let buf = await res.arrayBuffer();
  // Some hosts already undo the gzip through Content-Encoding.
  const sig = new Uint8Array(buf, 0, 2);
  if (sig[0] === 0x1f && sig[1] === 0x8b) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const head = new Float32Array(buf, 0, 12);
  const n = head[0];
  const q = new Uint16Array(buf, 48, n * 3);
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < pos.length; i++) pos[i] = head[1 + (i % 3)] + (q[i] / 65535) * (head[4 + (i % 3)] - head[1 + (i % 3)]);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setIndex(new BufferAttribute(new Uint16Array(buf, 48 + n * 6), 1));
  let start = 0;
  for (let i = 0; i < 5; i++) { g.addGroup(start, head[7 + i], i); start += head[7 + i]; }
  g.computeVertexNormals();
  g.userData = { height: head[5], pos };
  return g;
}

/** Outline of every layer, as a radius per angle around the layer's middle. */
function layerPaths(pos, height) {
  const BINS = 40;
  const layers = Array.from({ length: LAYERS }, () => ({ x0: 9, x1: -9, z0: 9, z1: -9, pts: [] }));
  for (let i = 0; i < pos.length; i += 3) {
    const l = layers[clamp(Math.floor((pos[i + 1] / height) * LAYERS), 0, LAYERS - 1)];
    l.pts.push(pos[i], pos[i + 2]);
    l.x0 = Math.min(l.x0, pos[i]); l.x1 = Math.max(l.x1, pos[i]); l.z0 = Math.min(l.z0, pos[i + 2]); l.z1 = Math.max(l.z1, pos[i + 2]);
  }
  return layers.map((l) => {
    const cx = (l.x0 + l.x1) / 2, cz = (l.z0 + l.z1) / 2;
    const r = new Float32Array(BINS);
    for (let i = 0; i < l.pts.length; i += 2) {
      const b = Math.floor(((Math.atan2(l.pts[i + 1] - cz, l.pts[i] - cx) / (Math.PI * 2) + 1) % 1) * BINS);
      r[b] = Math.max(r[b], Math.hypot(l.pts[i] - cx, l.pts[i + 1] - cz));
    }
    for (let b = 0; b < BINS; b++) if (!r[b]) r[b] = r[(b + BINS - 1) % BINS] || 0.1;
    return { cx, cz, r };
  });
}

function filamentMaterial(shared, plane) {
  const m = new MeshPhysicalMaterial({ roughness: 0.42, clearcoat: 0.25, clearcoatRoughness: 0.45, side: DoubleSide, shadowSide: DoubleSide, clippingPlanes: [plane], clipShadows: true });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWorldP; varying float vLocalY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWorldP = (modelMatrix * vec4(position, 1.0)).xyz; vLocalY = position.y;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldP; varying float vLocalY; uniform float uCut; uniform float uHeat; uniform float uLayer; uniform float uYaw; uniform vec3 uCore;')
      // Layer lines: tilt the normal a little with height, faded out when they get too fine.
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { float ph = vLocalY / uLayer * 6.2831853; float fw = fwidth(ph);
          vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          normal = normalize(normal + upV * sin(ph) * 0.22 * (1.0 - smoothstep(1.2, 3.0, fw))); }`)
      .replace('#include <opaque_fragment>', `
        float fresh = smoothstep(uCut - 0.10, uCut, vWorldP.y) * uHeat;
        outgoingLight += vec3(1.0, 0.42, 0.12) * fresh * fresh * 0.55;
        if (!gl_FrontFacing) {
          // Looking into the open top: draw the layer being printed as walls and grid infill,
          // on the cutting plane rather than on the inside wall that was actually hit.
          vec3 d = normalize(vWorldP - cameraPosition);
          vec3 p = cameraPosition + d * ((uCut - cameraPosition.y) / d.y);
          float c = cos(uYaw), s0 = sin(uYaw);
          vec2 q = vec2(c * p.x - s0 * p.z, s0 * p.x + c * p.z) * 5.2;
          q = vec2(q.x + q.y, q.x - q.y);
          vec2 g = abs(fract(q) - 0.5); vec2 aa = fwidth(q);
          float line = max(smoothstep(0.36 - aa.x, 0.36 + aa.x, g.x), smoothstep(0.36 - aa.y, 0.36 + aa.y, g.y));
          outgoingLight = mix(uCore * 0.34, uCore * 0.98, line) + vec3(0.25, 0.08, 0.0) * uHeat * line;
        }
        #include <opaque_fragment>`);
  };
  return m;
}

function buildPrinter() {
  const shell = new Group(), base = new Group();
  const dark = new MeshStandardMaterial({ color: 0x26252c, roughness: 0.55, metalness: 0.15 });
  const mid = new MeshStandardMaterial({ color: 0x3b3944, roughness: 0.5, metalness: 0.25 });
  const steel = new MeshStandardMaterial({ color: 0xc9ccd4, roughness: 0.22, metalness: 1 });
  const add = (geo, mat, x, y, z, parent = shell) => { const m = new Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; parent.add(m); return m; };
  const rbox = (w, h, d, r = 0.12) => new RoundedBoxGeometry(w, h, d, 5, r);

  add(rbox(5.3, 0.78, 5, 0.2), dark, 0, 0.45, 0, base);
  add(rbox(5.3, 0.5, 5, 0.2), dark, 0, 5.05, 0);
  for (const x of [-2.45, 2.45]) for (const z of [-2.3, 2.3]) add(rbox(0.4, 4.4, 0.4, 0.14), dark, x, 2.8, z);
  add(rbox(5, 4.4, 0.14, 0.05), mid, 0, 2.8, -2.36);
  const glass = new MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.09, roughness: 0.05, metalness: 0, side: DoubleSide, depthWrite: false });
  for (const x of [-2.55, 2.55]) { const g = add(rbox(0.05, 4.1, 4.2, 0.02), glass, x, 2.8, 0); g.castShadow = false; }
  // feet
  for (const x of [-2, 2]) for (const z of [-1.9, 1.9]) add(new CylinderGeometry(0.28, 0.32, 0.14, 24), mid, x, 0.05, z, base);
  // light bar
  const bar = add(rbox(3.8, 0.07, 0.12, 0.03), new MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), 0, 4.77, 2.1);
  bar.castShadow = false;
  // lead screws
  for (const x of [-2.05, 2.05]) add(new CylinderGeometry(0.06, 0.06, 4, 16), steel, x, 2.8, -1.95);
  // y rails
  for (const x of [-2.1, 2.1]) add(rbox(0.12, 0.12, 4.2, 0.04), steel, x, 4.42, 0);

  // progress screen on the front of the base
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 128;
  const tex = new CanvasTexture(cv); tex.colorSpace = SRGBColorSpace;
  const screen = add(new PlaneGeometry(1.72, 0.43), new MeshBasicMaterial({ map: tex, toneMapped: false }), -1.35, 0.46, 2.512, base);
  screen.castShadow = false;
  const drawScreen = (pct, layer, color) => {
    const c = cv.getContext('2d');
    c.fillStyle = '#0f0f13'; c.fillRect(0, 0, 512, 128);
    c.fillStyle = '#fff'; c.font = '600 62px Onest, sans-serif'; c.textBaseline = 'middle'; c.fillText(pct >= 100 ? 'Done' : pct + '%', 28, 52);
    c.fillStyle = '#9b99a6'; c.font = '500 30px Onest, sans-serif'; c.textAlign = 'right'; c.fillText(`Layer ${layer}/${LAYERS}`, 484, 52); c.textAlign = 'left';
    c.fillStyle = '#34333c'; c.fillRect(28, 98, 456, 10); c.fillStyle = color; c.fillRect(28, 98, (456 * pct) / 100, 10);
    tex.needsUpdate = true;
  };

  // gantry and toolhead
  const gantry = new Group(); shell.add(gantry);
  for (const dy of [0, 0.2]) { const r = add(new CylinderGeometry(0.05, 0.05, 4.2, 16), steel, 0, 4.36 + dy, 0, gantry); r.rotation.z = Math.PI / 2; }
  const head = new Group(); gantry.add(head);
  add(rbox(0.86, 0.72, 0.62, 0.14), mid, 0, 4.42, 0.12, head);
  const accent = new MeshStandardMaterial({ roughness: 0.4 });
  add(rbox(0.6, 0.46, 0.08, 0.04), accent, 0, 4.46, 0.44, head);
  const fan = add(new TorusGeometry(0.14, 0.035, 12, 32), dark, 0, 4.46, 0.49, head); fan.castShadow = false;
  add(rbox(0.3, 0.2, 0.3, 0.05), steel, 0, 3.98, 0.02, head);
  const brass = new MeshStandardMaterial({ color: 0xe0a640, roughness: 0.25, metalness: 1 });
  const cone = add(new ConeGeometry(0.11, 0.2, 24), brass, 0, NOZZLE_Y + 0.1, 0, head); cone.rotation.x = Math.PI;

  // spools on top, one per filament in the model
  const spools = [];
  const rod = add(new CylinderGeometry(0.07, 0.07, 4.6, 16), steel, 0, 6.35, -0.5); rod.rotation.z = Math.PI / 2;
  for (const x of [-2.25, 2.25]) add(rbox(0.16, 1.2, 0.5, 0.06), dark, x, 5.85, -0.5);
  for (let i = 0; i < 4; i++) {
    const g = new Group(); g.position.set(-1.56 + i * 1.04, 6.35, -0.5); g.rotation.z = Math.PI / 2; shell.add(g);
    const coil = new MeshStandardMaterial({ roughness: 0.55 });
    add(new CylinderGeometry(0.76, 0.76, 0.62, 48), coil, 0, 0, 0, g);
    for (let k = 0; k < 6; k++) { const t = add(new TorusGeometry(0.765, 0.045, 8, 48), coil, 0, -0.25 + k * 0.1, 0, g); t.rotation.x = Math.PI / 2; }
    for (const y of [-0.36, 0.36]) {
      add(new CylinderGeometry(0.92, 0.92, 0.06, 48), mid, 0, y, 0, g);
      for (let k = 0; k < 5; k++) { const a = (k / 5) * Math.PI * 2; const hole = add(new CylinderGeometry(0.13, 0.13, 0.075, 20), dark, Math.cos(a) * 0.55, y, Math.sin(a) * 0.55, g); hole.castShadow = false; }
    }
    spools.push({ g, coil });
  }
  // four strands run from the spools into the lid
  add(rbox(0.62, 0.22, 0.42, 0.08), mid, 0, 5.38, 1.0);
  spools.forEach((sp, i) => {
    const x = -1.56 + i * 1.04, end = -0.18 + i * 0.12;
    const curve = new CatmullRomCurve3([new Vector3(x, 6.55, 0.23), new Vector3(mix(x, end, 0.25), 6.6, 0.75), new Vector3(mix(x, end, 0.8), 6.05, 1.06), new Vector3(end, 5.45, 1.0)]);
    add(new TubeGeometry(curve, 40, 0.038, 10), sp.coil, 0, 0, 0);
  });
  const lamp = new PointLight(0xfff4e6, 16, 9, 1.7); lamp.position.set(0, 4.6, 1.7); shell.add(lamp);
  return { shell, base, gantry, head, accent, spools, drawScreen, lamp };
}

export async function createHero({ canvas, modelUrl, reduced, textEnd = () => 0 }) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.localClippingEnabled = true;
  const scene = new Scene();
  const pm = new PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.03).texture;
  scene.environmentIntensity = 0.62;
  const camera = new PerspectiveCamera(27, 1, 0.1, 80);
  scene.add(new AmbientLight(0xffffff, 0.25));
  const sun = new DirectionalLight(0xffffff, 2.1);
  sun.position.set(5, 11, 7); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03; sun.shadow.radius = 5;
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 8, bottom: -5, near: 1, far: 30 });
  scene.add(sun);
  const floor = new Mesh(new PlaneGeometry(60, 60), new ShadowMaterial({ opacity: 0.24 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);

  const geo = await loadDino(modelUrl);
  const SIZE = 1.24, H = geo.userData.height * SIZE;
  const paths = layerPaths(geo.userData.pos.map((v) => v * SIZE), H);
  const plane = new Plane(new Vector3(0, -1, 0), 0);
  const shared = { uCut: { value: 0 }, uHeat: { value: 1 }, uLayer: { value: geo.userData.height / LAYERS }, uYaw: { value: 0 }, uCore: { value: new Color() } };
  const mats = Array.from({ length: 5 }, () => filamentMaterial(shared, plane));
  mats[3].roughness = 0.12; mats[3].clearcoat = 1;
  const dino = new Mesh(geo, mats); dino.castShadow = dino.receiveShadow = true;
  const OFF = { x: -0.1, z: 0.22 };
  dino.position.set(OFF.x, 0, OFF.z); dino.scale.setScalar(SIZE);

  // bed: grid plate on a carrier
  const bed = new Group(); scene.add(bed);
  const cv = document.createElement('canvas'); cv.width = cv.height = 1024;
  const c = cv.getContext('2d'); c.fillStyle = '#4d4739'; c.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i <= 50; i++) { c.strokeStyle = i % 5 ? 'rgba(255,255,255,.05)' : 'rgba(255,255,255,.2)'; c.lineWidth = i % 5 ? 1.5 : 2.5; const p = (i / 50) * 1024; c.beginPath(); c.moveTo(p, 0); c.lineTo(p, 1024); c.moveTo(0, p); c.lineTo(1024, p); c.stroke(); }
  const grid = new CanvasTexture(cv); grid.colorSpace = SRGBColorSpace; grid.anisotropy = 8;
  const plate = new Mesh(new RoundedBoxGeometry(3.7, 0.07, 3.7, 4, 0.03), new MeshStandardMaterial({ color: 0x4d4739, roughness: 0.8 }));
  plate.position.y = -0.037; plate.receiveShadow = plate.castShadow = true;
  const top = new Mesh(new PlaneGeometry(3.62, 3.62), new MeshStandardMaterial({ map: grid, roughness: 0.85 }));
  top.rotation.x = -Math.PI / 2; top.position.y = 0.001; top.receiveShadow = true;
  const turn = new Group(); turn.add(plate, top, dino); bed.add(turn);
  const carrier = new Mesh(new RoundedBoxGeometry(3.4, 0.16, 3.4, 4, 0.06), new MeshStandardMaterial({ color: 0x1b1b20, roughness: 0.6 }));
  carrier.position.y = -0.16; carrier.castShadow = true; turn.add(carrier);

  const P = buildPrinter(); scene.add(P.shell, P.base);
  let theme = null;
  const setTheme = (t) => {
    theme = t;
    [t.body, t.belly, t.accent, '#17171b', '#ffffff'].forEach((h, i) => mats[i].color.set(h));
    shared.uCore.value.set(t.body); P.accent.color.set(t.body);
    [t.body, t.belly, t.accent, '#17171b'].forEach((h, i) => P.spools[i].coil.color.set(h));
    lastShown = -1;
  };

  let progress = reduced ? 1 : 0.3, speed = 1 / 15, lastShown = -1;
  const reprint = () => { if (!reduced) { progress = 0.04; speed = 1 / 6.5; } };
  let scroll = 0, yaw = 0, yawTo = 0, headX = 0, headZ = 0, w = 1, h = 1, visible = true, raf = 0, prev = 0, angle = 0, roomTop = 0;

  function resize() {
    w = canvas.clientWidth || 1; h = canvas.clientHeight || 1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, w < 700 ? 1.75 : 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h; roomTop = textEnd() + 6; draw(0);
  }

  function draw(dt) {
    const lift = span(scroll, 0.08, 0.42), focus = span(scroll, 0.12, 0.55);
    if (scroll > 0.06) progress = Math.min(1, progress + dt * 0.9);
    else progress = Math.min(1, progress + dt * speed);
    const printing = progress < 1;
    const ht = progress * H;
    const bedY = mix(NOZZLE_Y - Math.max(ht, 0.02), 1.5, focus);
    bed.position.y = bedY;
    plane.constant = bedY + ht + (printing ? 0 : 0.2);
    shared.uCut.value = plane.constant;
    shared.uHeat.value = mix(shared.uHeat.value, printing ? 1 : 0, clamp(dt * 3));
    yaw += (yawTo - yaw) * clamp(dt * 7);
    turn.rotation.y = yaw * focus - 0.12 * focus;
    dino.rotation.y = 0.1;
    shared.uYaw.value = turn.rotation.y + dino.rotation.y;

    // nozzle follows the layer outline, then parks at the back
    const layer = clamp(Math.floor(progress * LAYERS), 0, LAYERS - 1), path = paths[layer];
    angle += dt * 5.2;
    const u = ((angle / (Math.PI * 2)) % 1) * path.r.length, b = Math.floor(u), r = mix(path.r[b], path.r[(b + 1) % path.r.length], u - b) * 0.96;
    let nx = path.cx + Math.cos(angle) * r, nz = path.cz + Math.sin(angle) * r;
    const a = shared.uYaw.value; [nx, nz] = [Math.cos(a) * nx + Math.sin(a) * nz, -Math.sin(a) * nx + Math.cos(a) * nz];
    nx += OFF.x; nz += OFF.z;
    if (!printing) { nx = -1.55; nz = -1.45; }
    const k = clamp(dt * (printing ? 14 : 3));
    headX += (nx - headX) * k; headZ += (nz - headZ) * k;
    P.gantry.position.z = headZ; P.head.position.x = headX;
    if (printing) P.spools[0].g.rotation.x += dt * 0.7;
    // the frame lifts off, the base drops out: nothing passes through the model
    P.shell.position.y = lift * lift * 12; P.base.position.y = -lift * lift * 7;
    P.shell.visible = P.base.visible = lift < 0.995;
    floor.material.opacity = 0.24 * (1 - span(scroll, 0.08, 0.2));
    P.lamp.intensity = 16 * (1 - focus);

    const pct = Math.round(progress * 100);
    if (pct !== lastShown && theme) { lastShown = pct; P.drawScreen(pct, layer + 1, theme.body); }

    // camera: beside the headline first, then centered on the bed
    const narrow = w / h < 0.95;
    const base = 0.5 + yaw * 0.6 * (1 - focus);
    // Portrait: the printer (0.49 of the height at distance 34) fits between the button and the spools.
    const roomEnd = h - 52, room = Math.max(0.22, (roomEnd - roomTop) / h);
    const dist = mix(narrow ? 34 * Math.max(1, 0.49 / room) : 20.6 * Math.max(1, 1.68 / (w / h)), narrow ? 20 : 11.4, focus), pitch = mix(0.2, 0.42, focus);
    const ty = mix(3.42, 2.72, focus);
    camera.position.set(Math.sin(base) * Math.cos(pitch) * dist, ty + Math.sin(pitch) * dist, Math.cos(base) * Math.cos(pitch) * dist);
    camera.lookAt(0, ty, 0);
    const sx = narrow ? 0 : -0.235 * (1 - focus), sy = narrow ? (0.51 - (roomTop + roomEnd) / 2 / h) * (1 - focus) : 0.0;
    camera.setViewOffset(w, h, w * sx, h * sy, w, h);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }
  function loop(t) {
    raf = 0;
    if (!visible) return;
    const dt = prev ? Math.min(0.05, (t - prev) / 1000) : 0; prev = t;
    draw(dt);
    raf = requestAnimationFrame(loop);
  }
  const start = () => { if (!raf) { prev = 0; raf = requestAnimationFrame(loop); } };
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) start(); }).observe(canvas);
  document.addEventListener('visibilitychange', () => { visible = !document.hidden; if (visible) start(); });
  new ResizeObserver(resize).observe(canvas);

  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y0: yawTo }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => { if (drag) yawTo = drag.y0 + ((e.clientX - drag.x) / w) * 4.2; });
  for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, () => { drag = null; });

  return { setTheme, reprint, resize, setScroll: (v) => { scroll = v; }, setProgress: (v) => { progress = v; speed = 0; }, setYaw: (v) => { yaw = yawTo = v; }, start };
}
