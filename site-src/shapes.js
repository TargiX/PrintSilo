/**
 * Original models for printsilo.app, described as signed distance fields and meshed with
 * surface nets. Everything shown on the site is made here, so no third-party model or
 * license is involved. Y is up, the bed is y = 0, units are roughly "one model tall = 2".
 */
'use strict';

const { hypot, max, min, abs, sqrt, sin, cos, PI, atan2, floor, round } = Math;
const clamp = (v, a, b) => max(a, min(b, v));

// ---- primitives (approximate SDFs are fine for surface nets)
const sphere = (x, y, z, cx, cy, cz, r) => hypot(x - cx, y - cy, z - cz) - r;
function ell(x, y, z, cx, cy, cz, rx, ry, rz) {
  const px = x - cx, py = y - cy, pz = z - cz;
  const k0 = hypot(px / rx, py / ry, pz / rz);
  const k1 = hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  return k1 < 1e-9 ? -min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
}
function cap(x, y, z, a, b, ra, rb = ra) {
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const pax = x - a[0], pay = y - a[1], paz = z - a[2];
  const h = clamp((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz), 0, 1);
  return hypot(pax - bax * h, pay - bay * h, paz - baz * h) - (ra + (rb - ra) * h);
}
function box(x, y, z, cx, cy, cz, hx, hy, hz, r = 0) {
  const qx = abs(x - cx) - hx + r, qy = abs(y - cy) - hy + r, qz = abs(z - cz) - hz + r;
  return hypot(max(qx, 0), max(qy, 0), max(qz, 0)) + min(max(qx, qy, qz), 0) - r;
}
function cyl(x, y, z, cx, cz, y0, y1, r, round_ = 0) {
  const dx = hypot(x - cx, z - cz) - r + round_, dy = abs(y - (y0 + y1) / 2) - (y1 - y0) / 2 + round_;
  return min(max(dx, dy), 0) + hypot(max(dx, 0), max(dy, 0)) - round_;
}
const smin = (a, b, k) => { const h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k * 0.25; };
const smax = (a, b, k) => -smin(-a, -b, k);
const rot2 = (x, y, a) => [x * cos(a) - y * sin(a), x * sin(a) + y * cos(a)];

// ---- models: f returns [distance, filament index]
const pick = (list) => { let b = list[0]; for (const e of list) if (e[0] < b[0]) b = e; return b; };

const TAIL = [[0, 0.36, -0.3, 0.33], [0.1, 0.26, -0.62, 0.25], [0.32, 0.2, -0.88, 0.185], [0.6, 0.19, -0.98, 0.135], [0.84, 0.3, -0.9, 0.09], [0.95, 0.46, -0.78, 0.055]];
const PLATES = [
  [0, 2.0, 0.1, 0.15, 0.2], [0, 1.93, -0.2, 0.2, 0.9], [0, 1.66, -0.4, 0.19, 1.45], [0, 1.28, -0.4, 0.19, 1.6],
  [0, 0.96, -0.52, 0.21, 1.5], [0.01, 0.62, -0.62, 0.17, 1.0], [0.18, 0.49, -0.82, 0.13, 0.5], [0.42, 0.38, -0.99, 0.1, 0.3]
];
const SPOTS = [[0.5, 0.95, -0.12, 0.13], [0.47, 0.66, -0.3, 0.1], [-0.5, 0.9, -0.14, 0.14], [-0.46, 0.6, -0.3, 0.09], [0.36, 1.78, -0.16, 0.12], [-0.38, 1.74, -0.18, 0.1], [0.5, 1.5, -0.12, 0.08], [-0.5, 1.48, -0.1, 0.09]];
function dino(x, y, z) {
  const ax = abs(x);
  let body = ell(x, y, z, 0, 0.66, 0, 0.53, 0.62, 0.47);
  let head = ell(x, y, z, 0, 1.55, 0.08, 0.54, 0.44, 0.46);
  head = smin(head, ell(x, y, z, 0, 1.4, 0.44, 0.38, 0.25, 0.27), 0.16);
  body = smin(body, head, 0.22);
  body = smin(body, ell(ax, y, z, 0.42, 0.24, 0.26, 0.23, 0.25, 0.36), 0.1);
  body = smin(body, cap(ax, y, z, [0.42, 0.95, 0.2], [0.55, 0.76, 0.5], 0.12, 0.1), 0.08);
  for (let i = 0; i < TAIL.length - 1; i++) body = smin(body, cap(x, y, z, TAIL[i], TAIL[i + 1], TAIL[i][3], TAIL[i + 1][3]), 0.12);
  let plates = 9;
  for (const [px, py, pz, r, a] of PLATES) {
    const [dy, dz] = rot2(y - py, z - pz, a);
    plates = min(plates, ell(x - px, dy, dz, 0, 0, 0, 0.075, r, r * 0.72));
  }
  const eye = sphere(ax, y, z, 0.27, 1.64, 0.45, 0.1);
  const glint = sphere(ax, y, z, 0.262, 1.685, 0.525, 0.036);
  const toes = min(sphere(ax, y, z, 0.32, 0.09, 0.58, 0.08), sphere(ax, y, z, 0.44, 0.09, 0.61, 0.085), sphere(ax, y, z, 0.56, 0.09, 0.56, 0.075));
  let id = 0;
  const leg = ell(ax, y, z, 0.42, 0.24, 0.26, 0.23, 0.25, 0.36);
  if ((ell(x, y, z, 0, 0.62, 0.42, 0.35, 0.47, 0.3) < 0 && leg > 0.03) || ell(x, y, z, 0, 1.33, 0.62, 0.42, 0.2, 0.36) < 0) id = 1;
  for (const [sx, sy, sz, r] of SPOTS) if (sphere(x, y, z, sx, sy, sz, r) < 0) id = 2;
  if (z > 0.45 && hypot(ax - 0.1, y - 1.47) < 0.031) id = 3; // nostrils
  if (z > 0.45 && y < 1.36 && abs(hypot(x, y - 1.46) - 0.17) < 0.014) id = 3; // smile
  const r = pick([[body, id], [plates, 2], [eye, 3], [glint, 4], [toes, 1]]);
  return [max(r[0], -y), r[1]];
}

const twist = (amp, turns, sides, h, r0, r1) => (x, y, z) => {
  const t = clamp(y / h, 0, 1);
  const a = atan2(z, x) + t * turns;
  const prof = r0 + (r1 - r0) * t + 0.12 * sin(t * PI);
  const r = prof * (1 + amp * cos(a * sides));
  const d = (hypot(x, z) - r) * 0.7;
  const inner = (hypot(x, z) - r + 0.09) * 0.7;
  return [max(d, -y, y - h, -max(inner, 0.08 - y)), 0];
};
function gear(x, y, z, r, n, h, hole) {
  const a = atan2(z, x), rr = hypot(x, z);
  const tooth = clamp(cos(a * n) * 2.2, -1, 1) * 0.07 * r;
  return max((rr - r - tooth) * 0.8, abs(y - h / 2) - h / 2, hole - rr);
}

const M = {
  dino: { f: dino, b: [[-0.85, 0, -1.3], [1.12, 2.3, 0.85]] },
  whale: {
    f(x, y, z) {
      let b = ell(x, y, z, 0, 0.55, 0.1, 0.62, 0.56, 0.9);
      b = smin(b, cap(x, y, z, [0, 0.5, -0.6], [0, 1.05, -1.3], 0.28, 0.1), 0.25);
      b = smin(b, ell(abs(x), y, z, 0.24, 1.2, -1.42, 0.3, 0.07, 0.18), 0.08);
      b = smin(b, ell(abs(x), y, z, 0.68, 0.3, 0.2, 0.28, 0.07, 0.18), 0.08);
      const eye = sphere(abs(x), y, z, 0.5, 0.62, 0.68, 0.075);
      const id = y < 0.42 + 0.1 * z && z > -0.6 ? 1 : 0;
      const r = pick([[b, id], [eye, 3], [cap(x, y, z, [0, 1.05, 0.2], [0, 1.4, 0.2], 0.06), 2], [ell(abs(x), y, z, 0.14, 1.48, 0.2, 0.17, 0.09, 0.09), 2]]);
      return [max(r[0], -y), r[1]];
    }, b: [[-1.05, 0, -1.75], [1.05, 1.7, 1.1]]
  },
  mushroom: {
    f(x, y, z) {
      const stem = smin(cyl(x, y, z, 0, 0, 0, 1, 0.3, 0.05), ell(x, y, z, 0, 0.1, 0, 0.46, 0.22, 0.46), 0.15);
      const capd = smax(ell(x, y, z, 0, 0.95, 0, 0.95, 0.78, 0.95), -(y - 0.88), 0.12);
      let id = 0;
      for (const [a, e, r] of [[0.4, 0.5, 0.2], [1.7, 0.7, 0.17], [2.9, 0.42, 0.19], [4.1, 0.75, 0.16], [5.2, 0.45, 0.2], [0, 1.55, 0.22]]) {
        if (sphere(x, y, z, cos(a) * cos(e) * 0.95, 0.95 + sin(e) * 0.78, sin(a) * cos(e) * 0.95, r) < 0) id = 1;
      }
      const r = pick([[stem, 1], [capd, id], [sphere(abs(x), y, z, 0.12, 0.6, 0.28, 0.05), 3]]);
      return [max(r[0], -y), r[1]];
    }, b: [[-1.05, 0, -1.05], [1.05, 1.85, 1.05]]
  },
  cactus: {
    f(x, y, z) {
      const a = atan2(z, x);
      const rib = 0.03 * cos(a * 10);
      let c = cap(x, y, z, [0, 0.7, 0], [0, 1.7, 0], 0.3) - rib;
      c = smin(c, min(cap(x, y, z, [0.2, 1.05, 0], [0.62, 1.1, 0], 0.13), cap(x, y, z, [0.62, 1.1, 0], [0.62, 1.5, 0], 0.14)), 0.06);
      c = smin(c, min(cap(x, y, z, [-0.2, 1.25, 0], [-0.56, 1.3, 0], 0.11), cap(x, y, z, [-0.56, 1.3, 0], [-0.56, 1.62, 0], 0.12)), 0.06);
      const pot = max((hypot(x, z) - 0.42 - 0.2 * y) * 0.95, -y, y - 0.62);
      const rim = cyl(x, y, z, 0, 0, 0.55, 0.74, 0.62, 0.04);
      const fl = min(sphere(x, y, z, 0, 2.03, 0, 0.13), sphere(x, y, z, 0.62, 1.67, 0, 0.09));
      return pick([[c, 0], [pot, 2], [rim, 1], [fl, 2]]);
    }, b: [[-0.8, 0, -0.75], [0.85, 2.25, 0.75]]
  },
  rocket: {
    f(x, y, z) {
      const r = hypot(x, z), t = (y - 0.35) / 1.75;
      const prof = 0.44 * sqrt(max(0, 1 - Math.pow(abs(clamp(t, 0, 1) * 1.25 - 0.25), 2.2)));
      const b = max((r - prof) * 0.8, 0.35 - y, y - 2.12);
      let fins = 9;
      for (let i = 0; i < 3; i++) {
        const [px, pz] = rot2(x, z, (i * 2 * PI) / 3 + 0.5);
        fins = min(fins, smax(box(px, y, pz, 0.5, 0.42, 0, 0.32, 0.42, 0.05, 0.04), px * 0.8 + y * 0.6 - 0.95, 0.05));
      }
      const win = max(hypot(x, y - 1.25) - 0.17, 0.2 - z, z - 0.48);
      const ring = max(hypot(x, y - 1.25) - 0.23, 0.2 - z, z - 0.45);
      const noz = max(r - 0.3 + 0.2 * (y - 0.1), 0.12 - y, y - 0.4);
      return pick([[b, y > 1.68 ? 2 : 1], [fins, 2], [win, 0], [ring, 3], [noz, 3]]);
    }, b: [[-0.9, 0, -0.9], [0.9, 2.2, 0.9]]
  },
  duck: {
    f(x, y, z) {
      let b = ell(x, y, z, 0, 0.45, -0.1, 0.6, 0.48, 0.82);
      b = smin(b, ell(x, y, z, 0, 0.78, -0.85, 0.2, 0.16, 0.24), 0.25);
      b = smin(b, sphere(x, y, z, 0, 1.2, 0.35, 0.42), 0.16);
      b = smin(b, ell(abs(x), y, z, 0.56, 0.55, -0.15, 0.12, 0.25, 0.42), 0.04);
      const beak = ell(x, y, z, 0, 1.1, 0.8, 0.22, 0.08, 0.2);
      const r = pick([[b, 0], [beak, 2], [sphere(abs(x), y, z, 0.19, 1.32, 0.67, 0.06), 3]]);
      return [max(r[0], -y), r[1]];
    }, b: [[-0.75, 0, -1.15], [0.75, 1.7, 1.08]]
  },
  ghost: {
    f(x, y, z) {
      const a = atan2(z, x);
      const skirt = 0.06 * cos(a * 7) * clamp(1 - y / 0.7, 0, 1);
      const b = y > 1.1 ? sphere(x, y, z, 0, 1.1, 0, 0.62) : hypot(x, z) - 0.62 - 0.12 * (1.1 - y) * (1.1 - y) - skirt;
      const r = pick([[smin(b * 0.9, cap(abs(x), y, z, [0.55, 1.0, 0.2], [0.8, 1.15, 0.35], 0.14, 0.1), 0.1), 1], [ell(abs(x), y, z, 0.2, 1.2, 0.56, 0.08, 0.13, 0.08), 3], [ell(x, y, z, 0, 0.93, 0.62, 0.08, 0.07, 0.06), 3], [ell(abs(x), y, z, 0.36, 1.0, 0.5, 0.09, 0.05, 0.05), 2]]);
      return [max(r[0], -y), r[1]];
    }, b: [[-0.95, 0, -0.95], [0.95, 1.8, 0.95]]
  },
  snail: {
    f(x, y, z) {
      let b = cap(x, y, z, [0, 0.14, -0.95], [0, 0.2, 0.6], 0.12, 0.24);
      b = smin(b, cap(x, y, z, [0, 0.25, 0.6], [0, 0.8, 0.85], 0.2, 0.22), 0.15);
      b = smin(b, cap(abs(x), y, z, [0.08, 0.95, 0.88], [0.17, 1.3, 0.98], 0.05), 0.04);
      const dy = y - 0.78, dz = z + 0.15, rr = hypot(dy, dz), a = atan2(dy, dz);
      const swirl = sin(a + rr * 13);
      const shell = ell(x, y, z, 0, 0.78, -0.15, 0.4, 0.66, 0.66) - 0.025 * swirl;
      const r = pick([[b, 1], [shell * 0.85, swirl > 0.35 ? 2 : 0], [sphere(abs(x), y, z, 0.17, 1.34, 0.99, 0.075), 3]]);
      return [max(r[0], -y), r[1]];
    }, b: [[-0.55, 0, -1.15], [0.55, 1.6, 1.15]]
  },
  fox: {
    f(x, y, z) {
      const ax = abs(x);
      let b = ell(x, y, z, 0, 0.55, 0, 0.42, 0.56, 0.42);
      let h = smin(ell(x, y, z, 0, 1.3, 0.1, 0.5, 0.38, 0.4), cap(x, y, z, [0, 1.2, 0.35], [0, 1.14, 0.68], 0.2, 0.07), 0.14);
      h = smin(h, max(cap(ax, y, z, [0.3, 1.5, 0.02], [0.44, 2.0, -0.02], 0.19, 0.03), abs(z) - 0.12), 0.06);
      b = smin(b, h, 0.1);
      const tail = smin(cap(x, y, z, [0.2, 0.2, -0.3], [0.75, 0.35, -0.4], 0.14, 0.26), cap(x, y, z, [0.75, 0.35, -0.4], [0.85, 0.95, -0.35], 0.26, 0.04), 0.1);
      const feet = ell(ax, y, z, 0.2, 0.08, 0.38, 0.14, 0.12, 0.2);
      let id = 0;
      if (ell(x, y, z, 0, 0.62, 0.42, 0.26, 0.4, 0.3) < 0 || (y < 1.24 - ax * 0.1 && y > 0.9 && z > 0.2)) id = 1;
      const r = pick([[b, id], [tail, y > 0.62 ? 1 : 0], [feet, 3], [sphere(ax, y, z, 0.2, 1.36, 0.46, 0.06), 3], [sphere(x, y, z, 0, 1.17, 0.75, 0.065), 3]]);
      return [max(r[0], -y), r[1]];
    }, b: [[-0.7, 0, -0.75], [1.15, 2.1, 0.88]]
  },
  heartbox: {
    f(x, y, z) {
      const heart = (px, pz, s) => { const X = abs(px) / s, Z = -pz / s; return (Z + X > 1 ? hypot(X - 0.25, Z - 0.75) - 0.3536 : sqrt(min(X * X + (Z - 1) ** 2, (X - 0.5 * max(X + Z, 0)) ** 2 + (Z - 0.5 * max(X + Z, 0)) ** 2)) * Math.sign(X - Z)) * s; };
      const base = max(heart(x, z - 0.8, 1.55), abs(y - 0.3) - 0.3, -max(heart(x, z - 0.8, 1.55) + 0.1, 0.1 - y));
      const [dz, dy] = rot2(z - 0.4, y - 0.62, -0.0);
      const lid = max(heart(x, dz + 0.4 - 0.8, 1.62), abs(dy - 0.1) - 0.09);
      return pick([[base, 0], [lid, 2]]);
    }, b: [[-1.1, 0, -1.2], [1.1, 0.85, 1.0]]
  },
  planter: { f: twist(0.07, 1.1, 12, 1.5, 0.55, 0.85), b: [[-1.15, 0, -1.15], [1.15, 1.55, 1.15]] },
  vase: { f: twist(0.13, 2.4, 5, 2.2, 0.5, 0.5), b: [[-0.85, 0, -0.85], [0.85, 2.25, 0.85]] },
  gears: {
    f: (x, y, z) => pick([[gear(x + 0.55, y, z, 0.72, 16, 0.32, 0.18), 0], [gear(...rot2(x - 0.6, z - 0.35, 0.18).reduce((a, v, i) => (i ? [a[0], y, v] : [v]), []), 0.42, 9, 0.32, 0.12), 2], [gear(x - 0.45, y, z + 0.72, 0.3, 7, 0.32, 0.1), 1]]),
    b: [[-1.45, 0, -1.2], [1.2, 0.36, 0.95]]
  },
  hook: {
    f(x, y, z) {
      const plate = box(x, y, z, 0, 0.09, 0, 0.36, 0.09, 0.95, 0.06);
      const hk = min(cap(x, y, z, [0, 0.15, 0.4], [0, 0.75, 0.5], 0.14, 0.12), cap(x, y, z, [0, 0.75, 0.5], [0, 0.92, 0.12], 0.12, 0.13));
      const holes = min(hypot(x, z + 0.65), hypot(x, z - 0.02) + 0) - 0.1;
      return [max(smin(plate, hk, 0.12), -holes), 0];
    }, b: [[-0.45, 0, -1.05], [0.45, 1.12, 1.05]]
  },
  stand: {
    f(x, y, z) {
      const base = box(x, y, z, 0, 0.08, 0, 0.75, 0.08, 0.75, 0.06);
      const [ry, rz] = rot2(y - 0.1, z + 0.3, -0.32);
      const back = box(x, ry, rz, 0, 0.75, 0, 0.62, 0.78, 0.07, 0.05);
      const lip = box(x, y, z, 0, 0.22, 0.42, 0.62, 0.2, 0.06, 0.05);
      const cut = max(hypot(x, ry - 0.8) - 0.32, abs(rz) - 0.3);
      return [max(smin(min(base, back), lip, 0.05), -cut, -y), 0];
    }, b: [[-0.8, 0, -1.05], [0.8, 1.75, 0.8]]
  },
  die: {
    f(x, y, z) {
      const b = max(box(x, y, z, 0, 0.7, 0, 0.7, 0.7, 0.7, 0.16), hypot(x, y - 0.7, z) - 1.02);
      let pips = 9;
      const s = 0.33, p = (a, c, d) => { pips = min(pips, sphere(x, y, z, a, c, d, 0.13)); };
      p(0, 1.44, 0);
      for (const u of [-s, s]) for (const v of [-s, 0, s]) p(u, 0.7 + v, 0.74);
      p(0.74, 0.7 + s, -s); p(0.74, 0.7, 0); p(0.74, 0.7 - s, s);
      return [max(b, -pips), pips < 0.02 ? 1 : 0];
    }, b: [[-0.8, 0, -0.8], [0.8, 1.45, 0.8]]
  },
  bolt: {
    f(x, y, z) {
      const a = atan2(z, x), r = hypot(x, z);
      const hex = max(max(abs(x) * 0.866 + abs(z) * 0.5, abs(z)) - 0.62, abs(y - 0.22) - 0.22);
      const th = max((r - 0.33 - 0.045 * sin(y * 34 + a)) * 0.6, 0.4 - y, y - 1.75);
      const nut = max(max(abs(x - 1.15) * 0.866 + abs(z) * 0.5, abs(z)) - 0.55, abs(y - 0.2) - 0.2, 0.35 - hypot(x - 1.15, z));
      return pick([[hex, 0], [th, 0], [nut, 2]]);
    }, b: [[-0.75, 0, -0.7], [1.85, 1.8, 0.7]]
  },
  castle: {
    f(x, y, z) {
      const wall = max(box(x, y, z, 0, 0.42, 0, 0.8, 0.42, 0.8, 0.02), -box(x, y, z, 0, 0.6, 0, 0.62, 0.6, 0.62));
      const cren = max(box(x, y, z, 0, 0.9, 0, 0.8, 0.1, 0.8), -box(x, y, z, 0, 0.9, 0, 0.64, 0.3, 0.64), sin(x * 21) > 0 && abs(z) > 0.6 ? 0.03 : -9, sin(z * 21) > 0 && abs(x) > 0.6 ? 0.03 : -9);
      const ax = abs(x) - 0.8, az = abs(z) - 0.8;
      const tw = cyl(ax, y, z, 0, 0, 0, 1.25, 9) * 0 + max(hypot(ax, az) - 0.24, -y, y - 1.25);
      const roof = max(hypot(ax, az) * 0.86 - (1.85 - y) * 0.46, 1.25 - y);
      const door = max(hypot(x, max(0, y - 0.32)) - 0.18, 0.7 - z, z - 0.86);
      return pick([[wall, 1], [cren, 1], [tw, 1], [roof, 2], [door, 0]]);
    }, b: [[-1.15, 0, -1.15], [1.15, 1.9, 1.15]]
  },
  pawn: {
    f(x, y, z) {
      const r = hypot(x, z);
      let d = cyl(x, y, z, 0, 0, 0, 0.28, 0.6, 0.08);
      d = smin(d, max((r - 0.18 - 0.35 * Math.pow(clamp(1.3 - y, 0, 1.3) / 1.3, 2.2)) * 0.8, 0.15 - y, y - 1.35), 0.06);
      d = min(d, cyl(x, y, z, 0, 0, 1.25, 1.38, 0.36, 0.05), sphere(x, y, z, 0, 1.66, 0, 0.35));
      return [d, 0];
    }, b: [[-0.7, 0, -0.7], [0.7, 2.05, 0.7]]
  },
  organizer: {
    f(x, y, z) {
      const o = box(x, y, z, 0, 0.35, 0, 1.2, 0.35, 0.8, 0.08);
      const bin = (cx, cz, hx, hz) => box(x, y, z, cx, 0.5, cz, hx, 0.42, hz, 0.06);
      return [max(o, -min(bin(-0.76, 0, 0.36, 0.72), bin(0.4, -0.38, 0.72, 0.33), bin(0.02, 0.38, 0.34, 0.33), bin(0.78, 0.38, 0.34, 0.33))), 0];
    }, b: [[-1.25, 0, -0.85], [1.25, 0.75, 0.85]]
  },
  cat: {
    f(x, y, z) {
      const ax = abs(x);
      let b = ell(x, y, z, 0, 0.52, -0.05, 0.46, 0.54, 0.45);
      let h = ell(x, y, z, 0, 1.28, 0.08, 0.46, 0.37, 0.38);
      h = smin(h, cap(ax, y, z, [0.26, 1.5, 0.05], [0.36, 1.78, 0.05], 0.15, 0.03), 0.05);
      b = smin(b, h, 0.12);
      b = smin(b, cap(ax, y, z, [0.2, 0.5, 0.3], [0.2, 0.08, 0.45], 0.13, 0.12), 0.08);
      const tail = min(cap(x, y, z, [0.2, 0.14, -0.35], [0.7, 0.14, -0.2], 0.11), cap(x, y, z, [0.7, 0.14, -0.2], [0.78, 0.18, 0.3], 0.11, 0.09));
      const stripe = sin(y * 19 + 0.6) > 0.45 && z < 0.12;
      const r = pick([[b, z > 0.32 && y < 1.2 && ax < 0.24 ? 1 : stripe ? 2 : 0], [tail, sin((x + z) * 16) > 0.2 ? 2 : 0], [ell(ax, y, z, 0.17, 1.33, 0.42, 0.065, 0.08, 0.05), 3], [ell(x, y, z, 0, 1.2, 0.47, 0.045, 0.03, 0.03), 2]]);
      return [max(r[0], -y), r[1]];
    }, b: [[-0.62, 0, -0.65], [0.95, 1.92, 0.72]]
  }
};

/** Surface nets: watertight mesh with one filament index per triangle. */
function mesh(name, res = 90) {
  const { f, b } = M[name];
  const pad = 0.06;
  const lo = b[0].map((v) => v - pad), hi = b[1].map((v) => v + pad);
  const step = max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / res;
  const n = [0, 1, 2].map((i) => Math.ceil((hi[i] - lo[i]) / step) + 1);
  const at = (i, j, k) => i + n[0] * (j + n[1] * k);
  const d = new Float32Array(n[0] * n[1] * n[2]);
  const ids = new Uint8Array(d.length);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) {
    const y = lo[1] + j * step;
    const r = f(lo[0] + i * step, y, lo[2] + k * step);
    d[at(i, j, k)] = max(r[0], -y);
    ids[at(i, j, k)] = r[1];
  }
  const cell = new Int32Array(d.length).fill(-1);
  const pos = [];
  for (let k = 0; k < n[2] - 1; k++) for (let j = 0; j < n[1] - 1; j++) for (let i = 0; i < n[0] - 1; i++) {
    let sx = 0, sy = 0, sz = 0, c = 0;
    const v = [];
    for (let q = 0; q < 8; q++) v.push(d[at(i + (q & 1), j + ((q >> 1) & 1), k + (q >> 2))]);
    for (let q = 0; q < 8; q++) for (const bit of [1, 2, 4]) {
      if (q & bit) continue;
      const a = v[q], e = v[q | bit];
      if (a < 0 === e < 0) continue;
      const t = a / (a - e);
      sx += (q & 1) + (bit === 1 ? t : 0); sy += ((q >> 1) & 1) + (bit === 2 ? t : 0); sz += (q >> 2) + (bit === 4 ? t : 0); c++;
    }
    if (!c) continue;
    cell[at(i, j, k)] = pos.length / 3;
    pos.push(lo[0] + (i + sx / c) * step, max(0, lo[1] + (j + sy / c) * step), lo[2] + (k + sz / c) * step);
  }
  const idx = [], tri = [];
  const quad = (a, b_, c, e, flip) => {
    if (a < 0 || b_ < 0 || c < 0 || e < 0) return;
    const q = flip ? [a, c, b_, b_, c, e] : [a, b_, c, b_, e, c];
    for (let t = 0; t < 6; t += 3) {
      idx.push(q[t], q[t + 1], q[t + 2]);
      tri.push(0);
    }
  };
  for (let k = 1; k < n[2] - 1; k++) for (let j = 1; j < n[1] - 1; j++) for (let i = 1; i < n[0] - 1; i++) {
    const s = d[at(i, j, k)] < 0;
    if (s !== d[at(i + 1, j, k)] < 0) quad(cell[at(i, j - 1, k - 1)], cell[at(i, j, k - 1)], cell[at(i, j - 1, k)], cell[at(i, j, k)], !s);
    if (s !== d[at(i, j + 1, k)] < 0) quad(cell[at(i - 1, j, k - 1)], cell[at(i - 1, j, k)], cell[at(i, j, k - 1)], cell[at(i, j, k)], !s);
    if (s !== d[at(i, j, k + 1)] < 0) quad(cell[at(i - 1, j - 1, k)], cell[at(i, j - 1, k)], cell[at(i - 1, j, k)], cell[at(i, j, k)], !s);
  }
  // Cut triangles that straddle two filaments along the real color border, so painted
  // edges are smooth lines instead of a zigzag of whole triangles.
  const idAt = (o) => f(pos[o * 3], pos[o * 3 + 1], pos[o * 3 + 2])[1];
  const vid = [];
  for (let o = 0; o < pos.length / 3; o++) vid.push(idAt(o));
  const cuts = new Map();
  const cut = (a, c) => {
    if (a > c) [a, c] = [c, a];
    const key = a * 4194304 + c;
    if (cuts.has(key)) return cuts.get(key);
    let t0 = 0, t1 = 1;
    const p = (t) => [0, 1, 2].map((q) => pos[a * 3 + q] + (pos[c * 3 + q] - pos[a * 3 + q]) * t);
    for (let q = 0; q < 9; q++) { const t = (t0 + t1) / 2; if (f(...p(t))[1] === vid[a]) t0 = t; else t1 = t; }
    const o = pos.length / 3;
    pos.push(...p(clamp((t0 + t1) / 2, 0.06, 0.94)));
    cuts.set(key, o);
    return o;
  };
  const I = [], T = [];
  const add = (a, c, e, id) => { I.push(a, c, e); T.push(id); };
  for (let t = 0; t < tri.length; t++) {
    const v = [idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]];
    const q = v.map((o) => vid[o]);
    if (q[0] === q[1] && q[1] === q[2]) { add(...v, q[0]); continue; }
    if (q[0] !== q[1] && q[1] !== q[2] && q[0] !== q[2]) {
      const [ab, bc, ca] = [cut(v[0], v[1]), cut(v[1], v[2]), cut(v[2], v[0])];
      add(v[0], ab, ca, q[0]); add(ab, v[1], bc, q[1]); add(ca, bc, v[2], q[2]); add(ab, bc, ca, q[0]);
      continue;
    }
    const o = q[1] === q[2] ? 0 : q[0] === q[2] ? 1 : 2;
    const [a, c, e] = [v[o], v[(o + 1) % 3], v[(o + 2) % 3]];
    const ac = cut(a, c), ae = cut(a, e);
    add(a, ac, ae, vid[a]); add(ac, c, e, vid[c]); add(ac, e, ae, vid[c]);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(I), filaments: Uint8Array.from(T), bounds: b };
}

module.exports = { M, mesh };
