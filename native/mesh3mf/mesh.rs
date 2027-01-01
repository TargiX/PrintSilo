//! Synchronous functions called only by bridge.c with distinct, checked arrays.
//! Each converted slice lives for one invocation. No extra worker threads.
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::slice::{from_raw_parts as ro, from_raw_parts_mut as rw};

macro_rules! ffi {
    ($name:ident, $inner:ident, $($p:ident:$ty:ty, $n:ident => $slice:ident),+) => {
        /// # Safety
        /// The caller must own the buffers for the synchronous call and enforce
        /// the view and disjointness contract described in bridge.c.
        #[no_mangle]
        pub unsafe extern "C" fn $name($($p: $ty, $n: usize),+) -> i32 {
            // SAFETY: bridge.c validates element types, alignment, non-empty
            // unshared backing stores, byte bounds and pairwise disjointness.
            // No JS or foreign callbacks can run while these slices are live.
            $(let $p = unsafe { $slice($p,$n) };)+
            catch_unwind(AssertUnwindSafe(|| $inner($($p),+))).unwrap_or(-2)
        }
    };
}

#[inline]
fn add_normal(out: &mut [f32], p: usize, x: f64, y: f64, z: f64) {
    out[p] = (out[p] as f64 + x) as f32;
    out[p + 1] = (out[p + 1] as f64 + y) as f32;
    out[p + 2] = (out[p + 2] as f64 + z) as f32;
}

fn normals(pos: &[f32], idx: &[u32], out: &mut [f32]) -> i32 {
    if pos.len() != out.len() || idx.len() % 3 != 0 || pos.len() % 3 != 0 {
        return -1;
    }
    for face in idx.chunks_exact(3) {
        let a = face[0] as usize * 3;
        let b = face[1] as usize * 3;
        let c = face[2] as usize * 3;
        if a + 2 >= pos.len() || b + 2 >= pos.len() || c + 2 >= pos.len() {
            return -1;
        }
        let x = pos[a] as f64;
        let y = pos[a + 1] as f64;
        let z = pos[a + 2] as f64;
        let ux = pos[b] as f64 - x;
        let uy = pos[b + 1] as f64 - y;
        let uz = pos[b + 2] as f64 - z;
        let vx = pos[c] as f64 - x;
        let vy = pos[c + 1] as f64 - y;
        let vz = pos[c + 2] as f64 - z;
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        add_normal(out, a, nx, ny, nz);
        add_normal(out, b, nx, ny, nz);
        add_normal(out, c, nx, ny, nz);
    }
    for n in out.chunks_exact_mut(3) {
        let x = n[0] as f64;
        let y = n[1] as f64;
        let z = n[2] as f64;
        let len = (x * x + y * y + z * z).sqrt();
        if len > 0.0 {
            n[0] = (x / len) as f32;
            n[1] = (y / len) as f32;
            n[2] = (z / len) as f32;
        }
    }
    1
}

// The JS caller computes the same grid on both paths. Non-finite inputs
// are left to the general implementation rather than saturating casts.
fn cluster(
    pos: &[f32],
    grid: &[f64],
    cells: &mut [u32],
    sums: &mut [f64],
    remap: &mut [u32],
) -> i32 {
    if grid.len() != 7 || pos.len() != remap.len() * 3 {
        return -1;
    }
    let dx = grid[5] as usize;
    let dy = grid[6] as usize;
    let mut count = 0usize;
    for (xyz, r) in pos.chunks_exact(3).zip(remap.iter_mut()) {
        let x = xyz[0] as f64;
        let y = xyz[1] as f64;
        let z = xyz[2] as f64;
        if !x.is_finite() || !y.is_finite() || !z.is_finite() {
            return -1;
        }
        let cx = ((x - grid[0]) * grid[3]) as usize;
        let cy = ((y - grid[1]) * grid[3]) as usize;
        let cz = ((z - grid[2]) * grid[4]) as usize;
        if cx >= dx || cy >= dy || cz >= cells.len() {
            return -1;
        }
        let key = cx + cy * dx + cz * dx * dy;
        if key >= cells.len() {
            return -1;
        }
        let mut id = cells[key] as usize;
        if id == 0 {
            let k = count * 4;
            count += 1;
            id = count;
            cells[key] = id as u32;
            sums[k] = x;
            sums[k + 1] = y;
            sums[k + 2] = z;
            sums[k + 3] = 1.;
        } else {
            let k = (id - 1) * 4;
            sums[k] += x;
            sums[k + 1] += y;
            sums[k + 2] += z;
            sums[k + 3] += 1.;
        }
        *r = (id - 1) as u32;
    }
    count as i32
}

fn reduce(sums: &[f64], out: &mut [f32]) -> i32 {
    if out.len() % 3 != 0 || out.len() / 3 > sums.len() / 4 {
        return -1;
    }
    for (s, xyz) in sums.chunks_exact(4).zip(out.chunks_exact_mut(3)) {
        xyz[0] = (s[0] / s[3]) as f32;
        xyz[1] = (s[1] / s[3]) as f32;
        xyz[2] = (s[2] / s[3]) as f32;
    }
    1
}

#[inline]
fn slot_for(mut x: u32, mut y: u32, mut z: u32) -> usize {
    if x > y {
        std::mem::swap(&mut x, &mut y);
    }
    if y > z {
        std::mem::swap(&mut y, &mut z);
    }
    if x > y {
        std::mem::swap(&mut x, &mut y);
    }
    (x.wrapping_mul(73856093) ^ y.wrapping_mul(19349663) ^ z.wrapping_mul(83492791)) as usize
}

fn faces(idx: &[u32], remap: &[u32], slots: &mut [u32], out: &mut [u32]) -> i32 {
    if idx.len() % 3 != 0
        || out.len() < idx.len()
        || slots.len() <= idx.len() / 3
        || !slots.len().is_power_of_two()
    {
        return -1;
    }
    let mask = slots.len() - 1;
    let mut used = 0;
    for face in idx.chunks_exact(3) {
        let ia = face[0] as usize;
        let ib = face[1] as usize;
        let ic = face[2] as usize;
        if ia >= remap.len() || ib >= remap.len() || ic >= remap.len() {
            return -1;
        }
        let a = remap[ia];
        let b = remap[ib];
        let c = remap[ic];
        if a == b || b == c || a == c {
            continue;
        }
        let start = slot_for(a, b, c) & mask;
        let mut slot = start;
        loop {
            if slots[slot] == 0 {
                slots[slot] = (used + 1) as u32;
                out[used] = a;
                out[used + 1] = b;
                out[used + 2] = c;
                used += 3;
                break;
            }
            let k = slots[slot] as usize - 1;
            let x = out[k];
            let y = out[k + 1];
            let z = out[k + 2];
            if (a == x || a == y || a == z)
                && (b == x || b == y || b == z)
                && (c == x || c == y || c == z)
            {
                break;
            }
            slot = (slot + 1) & mask;
            if slot == start {
                return -1;
            }
        }
    }
    used as i32
}

// Specialized parser for a narrow, explicit subset of mesh XML.
// All other syntax returns a negative code to use PrintSilo's original parser.
#[inline]
fn space(s: &[u8], at: &mut usize) {
    while *at < s.len() && matches!(s[*at], b' ' | b'\t' | b'\r' | b'\n') {
        *at += 1;
    }
}
#[inline]
fn take(s: &[u8], at: &mut usize, token: &[u8]) -> bool {
    if !s[*at..].starts_with(token) {
        return false;
    }
    *at += token.len();
    true
}
#[inline]
fn coord(
    s: &[u8],
    at: &mut usize,
    powers: &[f64],
    out: &mut [f32],
    k: usize,
    sizes: &mut [u32],
) -> bool {
    let begin = *at;
    let neg = *at < s.len() && s[*at] == b'-';
    if neg {
        *at += 1;
    }
    let mut digits = 0;
    let mut acc = 0u64;
    let mut exp = 0i64;
    let mut dot = false;
    while *at < s.len() {
        let c = s[*at];
        if c == b'.' && !dot {
            dot = true;
            *at += 1;
            continue;
        }
        if !c.is_ascii_digit() {
            break;
        }
        acc = acc * 10 + u64::from(c - b'0');
        if acc > 9007199254740991 {
            return false;
        }
        digits += 1;
        if dot {
            exp -= 1;
        }
        *at += 1;
    }
    if digits == 0 || *at >= s.len() {
        return false;
    }
    if s[*at] == b'E' || s[*at] == b'e' {
        *at += 1;
        if *at >= s.len() {
            return false;
        }
        let minus = s[*at] == b'-';
        if minus || s[*at] == b'+' {
            *at += 1;
        }
        let start = *at;
        let mut e = 0i64;
        while *at < s.len() && s[*at].is_ascii_digit() {
            e = e * 10 + i64::from(s[*at] - b'0');
            if e > 128 {
                return false;
            }
            *at += 1;
        }
        if *at == start {
            return false;
        }
        exp = if minus { exp - e } else { exp + e };
    }
    if *at >= s.len() || s[*at] != b'"' {
        return false;
    }
    *at += 1;
    if !(-22..=22).contains(&exp) {
        let offset = 4 + sizes[3] as usize * 3;
        if offset + 2 >= sizes.len() {
            return false;
        }
        sizes[offset] = k as u32;
        sizes[offset + 1] = begin as u32;
        sizes[offset + 2] = (*at - 1) as u32;
        sizes[3] += 1;
        return true;
    }
    let x = if neg { -(acc as f64) } else { acc as f64 };
    let value = if exp < 0 {
        x / powers[(-exp) as usize]
    } else {
        x * powers[exp as usize]
    };
    out[k] = value as f32;
    true
}
#[inline]
fn vertex_id(s: &[u8], at: &mut usize, idx: &mut [u32], k: usize, n: usize) -> bool {
    let mut acc = 0usize;
    let start = *at;
    while *at < s.len() && s[*at].is_ascii_digit() {
        acc = acc * 10 + usize::from(s[*at] - b'0');
        if acc >= n {
            return false;
        }
        *at += 1;
    }
    if *at == start || *at >= s.len() || s[*at] != b'"' {
        return false;
    }
    *at += 1;
    idx[k] = acc as u32;
    true
}
#[inline]
fn nib(c: u8) -> usize {
    usize::from(match c {
        b'0'..=b'9' => c - 48,
        b'A'..=b'F' => c - 55,
        b'a'..=b'f' => c - 87,
        _ => 16,
    })
}
fn paint(hex: &[u8]) -> u8 {
    if hex.is_empty() {
        return 0;
    }
    let mut weights = [0.0f64; 20];
    let mut stack = [0.0f64; 512];
    let mut depth = 1usize;
    stack[0] = 1.;
    let mut pos = hex.len();
    while depth > 0 && pos > 0 {
        depth -= 1;
        let weight = stack[depth];
        pos -= 1;
        let code = nib(hex[pos]);
        let split = code & 3;
        if split != 0 {
            let children = split + 1;
            if depth + children > stack.len() {
                return 255;
            }
            let piece = weight / children as f64;
            for i in 0..children {
                stack[depth + i] = piece;
            }
            depth += children;
        } else {
            let mut state = code >> 2;
            if code & 12 == 12 && pos > 0 {
                pos -= 1;
                state = nib(hex[pos]) + 3;
            }
            weights[state] += weight;
        }
    }
    let mut best = 0;
    for i in 1..20 {
        if weights[i] > weights[best] {
            best = i;
        }
    }
    best as u8
}

// sizes[0..3] records coordinate and index lengths and the paint flag.
// sizes[3] counts rare decimals that JS will round. The remaining triples
// contain coordinate offsets and ASCII byte ranges within the mesh body.
fn xml(
    s: &[u8],
    xyz: &mut [f32],
    idx: &mut [u32],
    colors: &mut [u8],
    sizes: &mut [u32],
    powers: &[f64],
) -> i32 {
    if sizes.len() < 4 || powers.len() < 23 {
        return -1;
    }
    sizes[3] = 0;
    let mut at = 0;
    let mut p = 0;
    let mut t = 0;
    let mut painted = 0;
    space(s, &mut at);
    if !take(s, &mut at, b"<vertices>") {
        return -3;
    }
    loop {
        space(s, &mut at);
        if !take(s, &mut at, b"<vertex x=\"") {
            break;
        }
        if p + 3 > xyz.len() {
            return -4;
        }
        if !coord(s, &mut at, powers, xyz, p, sizes) {
            return -5;
        }
        if !take(s, &mut at, b" y=\"") {
            return -6;
        }
        if !coord(s, &mut at, powers, xyz, p + 1, sizes) {
            return -5;
        }
        if !take(s, &mut at, b" z=\"") {
            return -6;
        }
        if !coord(s, &mut at, powers, xyz, p + 2, sizes) {
            return -5;
        }
        space(s, &mut at);
        if !take(s, &mut at, b"/>") {
            return -7;
        }
        p += 3;
    }
    if p == 0 || !take(s, &mut at, b"</vertices>") {
        return -8;
    }
    space(s, &mut at);
    if !take(s, &mut at, b"<triangles>") {
        return -9;
    }
    let n = p / 3;
    loop {
        space(s, &mut at);
        if !take(s, &mut at, b"<triangle v1=\"") {
            break;
        }
        if t + 3 > idx.len() || t / 3 >= colors.len() {
            return -10;
        }
        if !vertex_id(s, &mut at, idx, t, n) {
            return -11;
        }
        if !take(s, &mut at, b" v2=\"") {
            return -12;
        }
        if !vertex_id(s, &mut at, idx, t + 1, n) {
            return -11;
        }
        if !take(s, &mut at, b" v3=\"") {
            return -12;
        }
        if !vertex_id(s, &mut at, idx, t + 2, n) {
            return -11;
        }
        if at < s.len() && s[at] == b' ' {
            space(s, &mut at);
            if take(s, &mut at, b"paint_color=\"")
                || take(s, &mut at, b"slic3rpe:mmu_segmentation=\"")
            {
                let begin = at;
                while at < s.len() && nib(s[at]) < 16 {
                    at += 1;
                }
                if at >= s.len() || s[at] != b'"' {
                    return -13;
                }
                let state = paint(&s[begin..at]);
                if state == 255 {
                    return -14;
                }
                colors[t / 3] = state;
                painted = 1;
                at += 1;
                space(s, &mut at);
            }
            // These are slicer hints, unused by the general preview path.
            // Accept only an explicit, non-empty hex payload. Leave every
            // other attribute and any out-of-order tags to the general path.
            for hint in [b"face_property=\"".as_slice(), b"paint_seam=\"".as_slice()] {
                if take(s, &mut at, hint) {
                    let start = at;
                    while at < s.len() && nib(s[at]) < 16 {
                        at += 1;
                    }
                    if at == start || !take(s, &mut at, b"\"") {
                        return -15;
                    }
                    space(s, &mut at);
                }
            }
        }
        if !take(s, &mut at, b"/>") {
            return -15;
        }
        t += 3;
    }
    if t == 0 || !take(s, &mut at, b"</triangles>") {
        return -16;
    }
    space(s, &mut at);
    if at != s.len() {
        return -17;
    }
    sizes[0] = p as u32;
    sizes[1] = t as u32;
    sizes[2] = painted;
    1
}

// -1 and codes <= -3 ask JS to use its general parser. -2 is a caught panic.
ffi!(mesh_normals, normals, pos:*const f32,pn=>ro, idx:*const u32,tn=>ro, out:*mut f32,on=>rw);
ffi!(mesh_cluster, cluster, pos:*const f32,pn=>ro, grid:*const f64,gn=>ro, cells:*mut u32,cn=>rw,
    sums:*mut f64,sn=>rw, remap:*mut u32,rn=>rw);
ffi!(mesh_reduce, reduce, sums:*const f64,sn=>ro, out:*mut f32,on=>rw);
ffi!(mesh_faces, faces, idx:*const u32,tn=>ro, remap:*const u32,rn=>ro, slots:*mut u32,sn=>rw,
    out:*mut u32,on=>rw);
ffi!(mesh_xml, xml, s:*const u8,len=>ro, xyz:*mut f32,pn=>rw,idx:*mut u32,tn=>rw,
    colors:*mut u8,cn=>rw,sizes:*mut u32,sn=>rw,powers:*const f64,fnn=>ro);

// Mark only points referenced by live triangles and the original extremal
// points used by Box3 and Sphere. Unreferenced vertices are never rendered.
fn compact(pos: &[f32], idx: &[u32], used: &mut [u32], out: &mut [f32], faces: &mut [u32]) -> i32 {
    if pos.len() != used.len() * 3
        || idx.len() % 3 != 0
        || faces.len() != idx.len()
        || pos.len() < 3
    {
        return -1;
    }
    used.fill(0);
    for &i in idx {
        if i as usize >= used.len() {
            return -1;
        }
        used[i as usize] = 1;
    }
    let mut lo = [f32::INFINITY; 3];
    let mut hi = [f32::NEG_INFINITY; 3];
    let mut ends = [0; 6];
    for (i, p) in pos.chunks_exact(3).enumerate() {
        for k in 0..3 {
            if !p[k].is_finite() {
                return -1;
            }
            if p[k] < lo[k] {
                lo[k] = p[k];
                ends[k] = i;
            }
            if p[k] > hi[k] {
                hi[k] = p[k];
                ends[k + 3] = i;
            }
        }
    }
    for &i in &ends {
        used[i] = 1;
    }
    let mut center = [0.; 3];
    for k in 0..3 {
        center[k] = (f64::from(lo[k]) + f64::from(hi[k])) * 0.5;
    }
    let mut max = -1.;
    let mut far = 0;
    for (i, p) in pos.chunks_exact(3).enumerate() {
        let x = f64::from(p[0]) - center[0];
        let y = f64::from(p[1]) - center[1];
        let z = f64::from(p[2]) - center[2];
        let d = x * x + y * y + z * z;
        if d > max {
            max = d;
            far = i;
        }
    }
    used[far] = 1;
    let mut n = 0;
    for (p, slot) in pos.chunks_exact(3).zip(used.iter_mut()) {
        if *slot == 0 {
            continue;
        }
        if n * 3 + 3 > out.len() {
            return -1;
        }
        out[n * 3..n * 3 + 3].copy_from_slice(p);
        *slot = n as u32;
        n += 1;
    }
    for (v, &i) in faces.iter_mut().zip(idx) {
        *v = used[i as usize];
    }
    n as i32
}
ffi!(mesh_compact, compact, pos:*const f32,pn=>ro, idx:*const u32,tn=>ro, used:*mut u32,un=>rw, out:*mut f32,on=>rw,faces:*mut u32,fnn=>rw);

// The dense grid is uneconomical for some filament subsets. Store only
// occupied cells in a bounded open-address table keyed by (z*dy+y)*dx+x.
fn sparse(
    pos: &[f32],
    grid: &[f64],
    table: &mut [u32],
    sums: &mut [f64],
    remap: &mut [u32],
) -> i32 {
    let n = remap.len();
    let cap = table.len() / 3;
    if grid.len() != 7
        || pos.len() != 3 * n
        || n == 0
        || !grid.iter().all(|v| v.is_finite())
        || table.len() != cap * 3
        || !cap.is_power_of_two()
        || cap <= n
        || sums.len() < n * 4
    {
        return -1;
    }
    let dx = grid[5] as usize;
    let dy = grid[6] as usize;
    let mask = cap - 1;
    let shift = u64::BITS - cap.trailing_zeros();
    if dx == 0 || dy == 0 {
        return -1;
    }
    let mut count = 0usize;
    for (point, r) in pos.chunks_exact(3).zip(remap.iter_mut()) {
        let x = f64::from(point[0]);
        let y = f64::from(point[1]);
        let z = f64::from(point[2]);
        if !x.is_finite() || !y.is_finite() || !z.is_finite() {
            return -1;
        }
        let cx = (((x - grid[0]) * grid[3]) as usize).min(dx - 1);
        let cy = (((y - grid[1]) * grid[3]) as usize).min(dy - 1);
        let cz = ((z - grid[2]) * grid[4]) as usize;
        let Some(key) = cz
            .checked_mul(dy)
            .and_then(|v| v.checked_add(cy))
            .and_then(|v| v.checked_mul(dx))
            .and_then(|v| v.checked_add(cx))
        else {
            return -1;
        };
        let key = key as u64;
        if key > 9007199254740991 {
            return -1;
        }
        let start = (key.wrapping_mul(0x9e3779b97f4a7c15) >> shift) as usize;
        let mut slot = start;
        let low = key as u32;
        let high = (key >> 32) as u32;
        loop {
            let i = slot * 3;
            let id = table[i + 2] as usize;
            if id == 0 {
                let off = count * 4;
                sums[off] = x;
                sums[off + 1] = y;
                sums[off + 2] = z;
                sums[off + 3] = 1.;
                *r = count as u32;
                count += 1;
                table[i] = low;
                table[i + 1] = high;
                table[i + 2] = count as u32;
                break;
            }
            if table[i] == low && table[i + 1] == high {
                if id > count {
                    return -1;
                }
                let off = (id - 1) * 4;
                sums[off] += x;
                sums[off + 1] += y;
                sums[off + 2] += z;
                sums[off + 3] += 1.;
                *r = (id - 1) as u32;
                break;
            }
            slot = (slot + 1) & mask;
            if slot == start {
                return -1;
            }
        }
    }
    count as i32
}
ffi!(mesh_sparse,sparse,pos:*const f32,pn=>ro,grid:*const f64,gn=>ro,table:*mut u32,tn=>rw,sums:*mut f64,sn=>rw,remap:*mut u32,rn=>rw);

// Stable scatter by filament, with one allocation for output indices.
fn groups(idx: &[u32], colors: &[u8], counts: &mut [u32], out: &mut [u32]) -> i32 {
    if counts.len() != 256 || idx.len() != colors.len() * 3 || out.len() != idx.len() {
        return -1;
    }
    counts.fill(0);
    for &color in colors {
        counts[color as usize] += 3;
    }
    let mut at = [0usize; 256];
    let mut n = 0i32;
    let mut start = 0;
    for (i, &len) in counts.iter().enumerate() {
        if len > 0 {
            at[i] = start;
            start += len as usize;
            n += 1;
        }
    }
    if n == 1 {
        return n;
    }
    for (face, &color) in idx.chunks_exact(3).zip(colors) {
        let off = &mut at[color as usize];
        out[*off..*off + 3].copy_from_slice(face);
        *off += 3;
    }
    n
}
ffi!(mesh_groups,groups,idx:*const u32,tn=>ro,colors:*const u8,cn=>ro,counts:*mut u32,ln=>rw,out:*mut u32,on=>rw);

// Uncoloured, exact-size binary STL. Mirror prepareStlPreviewGeometry's
// double intermediates and float32 cross-product rounding.
fn stl(src: &[u8], p: &mut [f32], n: &mut [f32], bounds: &mut [f64]) -> i32 {
    if src.len() < 84 || bounds.len() != 10 { return -1; }
    let count = u32::from_le_bytes(src[80..84].try_into().unwrap()) as usize;
    if !(1..=10_000_000).contains(&count) || src.len() != 84 + count*50 ||
        p.len() != count*9 || n.len() != p.len() { return -1; }
    let mut lo = [f64::INFINITY;3];
    let mut hi = [f64::NEG_INFINITY;3];
    for ((face, pts), norms) in src[84..].chunks_exact(50).zip(p.chunks_exact_mut(9)).zip(n.chunks_exact_mut(9)) {
        for (i, b) in face[12..48].chunks_exact(4).enumerate() {
            let x = f32::from_le_bytes(b.try_into().unwrap());
            if !x.is_finite() { return -1; }
            pts[i] = x;
            lo[i%3] = lo[i%3].min(x as f64);
            hi[i%3] = hi[i%3].max(x as f64);
        }
        let diff = |j:usize,k:usize| pts[j+k] as f64 - pts[3+k] as f64;
        let cross = |i,j| (diff(6,i)*diff(0,j)-diff(6,j)*diff(0,i)) as f32 as f64;
        let (x,y,z) = (cross(1,2),cross(2,0),cross(0,1));
        let length = (x*x+y*y+z*z).sqrt();
        if !length.is_finite() { return -1; }
        let inv = if length == 0.0 { 1.0 } else { 1.0/length };
        for v in norms.chunks_exact_mut(3) {
            v.copy_from_slice(&[(x*inv) as f32,(y*inv) as f32,(z*inv) as f32]);
        }
    }
    for i in 0..3 {
        bounds[i] = lo[i];
        bounds[i+3] = hi[i];
        bounds[i+6] = (lo[i]+hi[i])*0.5;
    }
    let mut radius_sq = 0.0_f64;
    for v in p.chunks_exact(3) {
        let d = |i:usize| bounds[6+i]-v[i] as f64;
        radius_sq = radius_sq.max(d(0)*d(0)+d(1)*d(1)+d(2)*d(2));
    }
    bounds[9] = radius_sq.sqrt();
    0
}
ffi!(mesh_stl,stl,src:*const u8,s=>ro,p:*mut f32,a=>rw,n:*mut f32,b=>rw,bounds:*mut f64,c=>rw);

// Length-delimited UTF-8 keys normalized by the renderer in its own locale.
// Return the first matching row for each key in stable catalog order.
fn group_rows(keys: &[u8], ends: &[u32], leaders: &mut [u32]) -> i32 {
    if ends.len() != leaders.len() || ends.len() > 1_000_000 {
        return -1;
    }
    let mut first = std::collections::HashMap::with_capacity(ends.len());
    let mut start = 0;
    for (i, &end) in ends.iter().enumerate() {
        let end = end as usize;
        if end <= start || end > keys.len() {
            return -1;
        }
        leaders[i] = *first.entry(&keys[start..end]).or_insert(i as u32);
        start = end;
    }
    if start != keys.len() { return -1; }
    0
}
ffi!(catalog_groups, group_rows, keys:*const u8,kn=>ro, ends:*const u32,en=>ro, leaders:*mut u32,ln=>rw);
