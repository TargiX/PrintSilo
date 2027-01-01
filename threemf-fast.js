// Specialized scanner for the ordered mesh tags emitted by common slicers.
// Any unsupported form goes back to the original, general per-mesh parser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./threemf-native.js'));
  } else {
    root.ThreeMFFast = factory(null);
  }
})(typeof self !== 'undefined' ? self : this, function (native) {
  'use strict';

  // Integer powers through 10^22 are represented exactly as doubles.
  const powers = Float64Array.from({ length: 23 }, (_, i) => Number('1e' + i));

  function scanBody(body) {
    const raw = typeof body !== 'string';
    // An inflated Buffer already obeys the archive's XML budget and the
    // native bridge's 512 MiB view limit. Strings still need conversion.
    const maxBytes = (raw ? 512 : 256) * 1024 * 1024;
    if (body.length > maxBytes || (!raw && !/^\s*<vertices>/.test(body))) return null;
    const split = body.indexOf('</vertices>');
    if (split <= 0) return null;
    // Keep the original capacities for ordinary meshes. For larger views
    // bound scratch allocations to the native clustering limits and retry
    // with the general parser if either limit is reached.
    const large = body.length > 256 * 1024 * 1024;
    const vertices = Math.ceil(split / 26);
    const faces = Math.ceil((body.length - split) / 31);
    const positions = new Float32Array(3 * (large ? Math.min(4000000, vertices) : vertices));
    const paints = new Uint8Array(large ? Math.min(10000000, faces) : faces);
    const indices = new Uint32Array(3 * paints.length);
    const sizes = new Uint32Array(4 + 3 * 256);
    const code = native?.xml(body, positions, indices, paints, sizes, powers)
      ?? (raw ? -1 : scanJS(body, positions, indices, paints, sizes));
    if (code !== 1) return null;

    // Accepted input is ASCII. Reparse rare exponents with JS's full decimal
    // conversion without making another pass over a multi-megabyte mesh.
    for (let i = 0; i < sizes[3]; i++) {
      const j = 4 + i * 3;
      const start = sizes[j + 1], end = sizes[j + 2];
      positions[sizes[j]] = parseFloat(raw ? body.toString('ascii', start, end) : body.slice(start, end));
    }
    return {
      positions: positions.subarray(0, sizes[0]),
      indices: indices.subarray(0, sizes[1]),
      paints: sizes[2] ? paints.subarray(0, sizes[1] / 3) : null
    };
  }

  // Same grammar and conversion boundaries. JS reads the original string;
  // native versions pay for conversion to UTF-8 as required by their ABI.
  function hexDigit(c) {
    if (c >= 48 && c <= 57) return c - 48
    if (c >= 65 && c <= 70) return c - 55
    if (c >= 97 && c <= 102) return c - 87
    return 16
  }
  function scanJS(s, xyz, idx, colors, sizes) {
    let at = 0, p = 0, t = 0, painted = 0
    const weights = new Float64Array(20)
    const stack = new Float64Array(512)
    function space() {
      while (at < s.length) {
        const c = s.charCodeAt(at)
        if (c !== 32 && c !== 10 && c !== 9 && c !== 13) break
        at++
      }
    }
    function take(token) {
      if (!s.startsWith(token, at)) return false
      at += token.length
      return true
    }
    function coord(k) {
      const begin = at
      const neg = s.charCodeAt(at) === 45
      if (neg) at++
      let digits = 0, acc = 0, exp = 0, dot = false
      while (at < s.length) {
        const c = s.charCodeAt(at)
        if (c === 46 && !dot) { dot = true; at++; continue }
        if (c < 48 || c > 57) break
        acc = acc * 10 + (c - 48)
        if (acc > Number.MAX_SAFE_INTEGER) return false
        digits++
        if (dot) exp--
        at++
      }
      if (digits === 0 || at >= s.length) return false
      if (s.charCodeAt(at) === 69 || s.charCodeAt(at) === 101) {
        at++
        const minus = s.charCodeAt(at) === 45
        if (minus || s.charCodeAt(at) === 43) at++
        const start = at
        let e = 0
        while (at < s.length && s.charCodeAt(at) >= 48 && s.charCodeAt(at) <= 57) {
          e = e * 10 + s.charCodeAt(at++) - 48
          if (e > 128) return false
        }
        if (start === at) return false
        exp += minus ? -e : e
      }
      if (s.charCodeAt(at) !== 34) return false
      at++
      if (exp < -22 || exp > 22) {
        const off = 4 + sizes[3] * 3
        if (off + 2 >= sizes.length) return false
        sizes[off] = k
        sizes[off + 1] = begin
        sizes[off + 2] = at - 1
        sizes[3]++
        return true
      }
      const x = neg ? -acc : acc
      xyz[k] = exp < 0 ? x / powers[-exp] : x * powers[exp]
      return true
    }
    function id(k, n) {
      let acc = 0
      const start = at
      while (at < s.length && s.charCodeAt(at) >= 48 && s.charCodeAt(at) <= 57) {
        acc = acc * 10 + s.charCodeAt(at++) - 48
        if (acc >= n) return false
      }
      if (at === start || s.charCodeAt(at) !== 34) return false
      at++
      idx[k] = acc
      return true
    }
    function paint(begin) {
      weights.fill(0)
      stack[0] = 1
      let pos = at, depth = 1
      while (depth && pos > begin) {
        const weight = stack[--depth]
        const code = hexDigit(s.charCodeAt(--pos))
        const split = code & 3
        if (split) {
          const children = split + 1
          if (depth + children > stack.length) return 255
          const piece = weight / children
          for (let i = 0; i < children; i++) stack[depth++] = piece
        } else {
          const state = (code & 12) === 12 && pos > begin ? hexDigit(s.charCodeAt(--pos)) + 3 : code >> 2
          weights[state] += weight
        }
      }
      let best = 0
      for (let i = 1; i < 20; i++) if (weights[i] > weights[best]) best = i
      return best
    }
    space()
    if (!take('<vertices>')) return -3
    for (;;) {
      space()
      if (!take('<vertex x="')) break
      if (p + 3 > xyz.length) return -4
      if (!coord(p)) return -5
      if (!take(' y="')) return -6
      if (!coord(p + 1)) return -5
      if (!take(' z="')) return -6
      if (!coord(p + 2)) return -5
      space()
      if (!take('/>')) return -7
      p += 3
    }
    if (!p || !take('</vertices>')) return -8
    space()
    if (!take('<triangles>')) return -9
    const n = p / 3
    for (;;) {
      space()
      if (!take('<triangle v1="')) break
      if (t + 3 > idx.length || t / 3 >= colors.length) return -10
      if (!id(t, n)) return -11
      if (!take(' v2="')) return -12
      if (!id(t + 1, n)) return -11
      if (!take(' v3="')) return -12
      if (!id(t + 2, n)) return -11
      if (s.charCodeAt(at) === 32) {
        space()
        if (take('paint_color="') || take('slic3rpe:mmu_segmentation="')) {
          const start = at
          while (at < s.length && hexDigit(s.charCodeAt(at)) < 16) at++
          if (s.charCodeAt(at) !== 34) return -13
          const state = paint(start)
          if (state === 255) return -14
          colors[t / 3] = state
          painted = 1
          at++
          space()
        }
      }
      if (!take('/>')) return -15
      t += 3
    }
    if (!t || !take('</triangles>')) return -16
    space()
    if (at !== s.length) return -17
    sizes[0] = p
    sizes[1] = t
    sizes[2] = painted
    return 1
  }

  return { scanBody, native };
});
