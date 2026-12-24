import { m4, v3, TAU } from './math.js';

// Accumulates flat-shaded low-poly geometry. Vertex colour alpha is used as
// an emissive amount by the object shader and as ambient occlusion by the
// terrain shader. Passing a reference point to tri()/quad() makes the face
// wind outward (away from the point), so hand-built shapes cull correctly.
export class MeshBuilder {
  constructor() {
    this.position = [];
    this.normal = [];
    this.color = [];
    this.index = [];
    this.count = 0;
  }

  vertex(p, n, c) {
    this.position.push(p[0], p[1], p[2]);
    this.normal.push(n[0], n[1], n[2]);
    this.color.push(c[0], c[1], c[2], c[3] ?? 0);
    return this.count++;
  }

  // ref: faces wind away from this point (towards it when invert is set).
  tri(p0, p1, p2, color, ref, invert = false) {
    let n = v3.cross(v3.sub(p1, p0), v3.sub(p2, p0));
    const l = v3.len(n);
    if (l < 1e-9) return;
    n = v3.scale(n, 1 / l);
    if (ref) {
      const cen = [(p0[0] + p1[0] + p2[0]) / 3, (p0[1] + p1[1] + p2[1]) / 3, (p0[2] + p1[2] + p2[2]) / 3];
      const d = v3.dot(n, v3.sub(cen, ref));
      if (invert ? d > 0 : d < 0) {
        const t = p1; p1 = p2; p2 = t;
        n = v3.scale(n, -1);
      }
    }
    const a = this.vertex(p0, n, color), b = this.vertex(p1, n, color), c = this.vertex(p2, n, color);
    this.index.push(a, b, c);
  }

  quad(p0, p1, p2, p3, color, ref, invert = false) {
    this.tri(p0, p1, p2, color, ref, invert);
    this.tri(p0, p2, p3, color, ref, invert);
  }

  box(m, cx, cy, cz, sx, sy, sz, color) {
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const P = (x, y, z) => m4.transformPoint(m, [cx + x, cy + y, cz + z]);
    const c = [
      P(-hx, -hy, -hz), P(hx, -hy, -hz), P(hx, hy, -hz), P(-hx, hy, -hz),
      P(-hx, -hy, hz), P(hx, -hy, hz), P(hx, hy, hz), P(-hx, hy, hz),
    ];
    const ref = m4.transformPoint(m, [cx, cy, cz]);
    const faces = [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]];
    for (const f of faces) this.quad(c[f[0]], c[f[1]], c[f[2]], c[f[3]], color, ref);
  }

  // Connect a sequence of closed rings (each an array of local points).
  // colorFn(band, segment) or a colour. Faces wind outward from the ring
  // centroids, or from/to an explicit local `ref` point.
  loft(m, rings, colorFn, { capStart = true, capEnd = true, invert = false, ref = null } = {}) {
    const R = rings.map((r) => r.map((p) => m4.transformPoint(m, p)));
    const cen = R.map((r) => {
      const c = [0, 0, 0];
      for (const p of r) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
      return v3.scale(c, 1 / r.length);
    });
    // Default inside point: the mean of all ring centres. For a lathe that is
    // a point on the axis inside the solid, which also orients flat caps and
    // near-flat bands correctly (a per-band midpoint would lie in their plane).
    let fixed = ref ? m4.transformPoint(m, ref) : null;
    if (!fixed && R.length > 2) {
      const g = [0, 0, 0];
      for (const c of cen) { g[0] += c[0]; g[1] += c[1]; g[2] += c[2]; }
      fixed = v3.scale(g, 1 / cen.length);
    }
    const col = typeof colorFn === 'function' ? colorFn : () => colorFn;
    for (let i = 0; i < R.length - 1; i++) {
      const a = R[i], b = R[i + 1];
      const rp = fixed || v3.lerp(cen[i], cen[i + 1], 0.5);
      for (let j = 0; j < a.length; j++) {
        const j2 = (j + 1) % a.length;
        this.quad(a[j], a[j2], b[j2], b[j], col(i, j), rp, invert);
      }
    }
    if (capStart && R.length > 1) {
      const rp = fixed || v3.lerp(cen[0], cen[1], 0.5);
      const r = R[0];
      for (let j = 0; j < r.length; j++) this.tri(cen[0], r[j], r[(j + 1) % r.length], col('start', j), rp, invert);
    }
    if (capEnd && R.length > 1) {
      const n = R.length - 1;
      const rp = fixed || v3.lerp(cen[n], cen[n - 1], 0.5);
      const r = R[n];
      for (let j = 0; j < r.length; j++) this.tri(cen[n], r[j], r[(j + 1) % r.length], col('end', j), rp, invert);
    }
  }

  // Surface of revolution around the local Z axis. profile: [[radius, z], ...]
  // radiusFn(j, angle) scales each ring vertex (flutes, pleats, star ridges).
  // twist rotates each ring by twist * z radians (piped swirls).
  lathe(m, profile, segs, colorFn, { phase = 0, sx = 1, sy = 1, capStart = true, capEnd = true, invert = false, ref = null, radiusFn = null, twist = 0 } = {}) {
    const rings = profile.map(([r, z]) => {
      const ring = [];
      for (let j = 0; j < segs; j++) {
        const base = phase + (j / segs) * TAU;
        const a = base + twist * z;
        const k = radiusFn ? radiusFn(j, base) : 1;
        ring.push([Math.cos(a) * r * k * sx, Math.sin(a) * r * k * sy, z]);
      }
      return ring;
    });
    this.loft(m, rings, colorFn, { capStart, capEnd, invert, ref });
  }

  // Flat ring / disc in the plane z, facing +z (facing = 1) or -z (facing = -1).
  disc(m, rOuter, rInner, z, segs, color, facing = 1, opts = {}) {
    this.lathe(m, [[rOuter, z], [rInner, z]], segs, color, { ...opts, capStart: false, capEnd: false, ref: [0, 0, z - facing] });
  }

  // Tapered tube between two local points.
  cylinder(m, a, b, r, segs, color, { caps = true, r2 = r } = {}) {
    const axis = v3.norm(v3.sub(b, a));
    const helper = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = v3.norm(v3.cross(axis, helper));
    const w = v3.cross(axis, u);
    const ring = (c, rad) => {
      const out = [];
      for (let j = 0; j < segs; j++) {
        const t = (j / segs) * TAU;
        out.push(v3.add(c, v3.add(v3.scale(u, Math.cos(t) * rad), v3.scale(w, Math.sin(t) * rad))));
      }
      return out;
    };
    this.loft(m, [ring(a, r), ring(b, r2)], color, { capStart: caps, capEnd: caps });
  }

  // Chain of tubes through a list of points.
  tube(m, pts, r, segs, color, opts = {}) {
    for (let i = 0; i < pts.length - 1; i++) this.cylinder(m, pts[i], pts[i + 1], r, segs, color, { caps: i === 0 || i === pts.length - 2, ...opts });
  }

  // Ellipsoid centred at c. colorFn(ring, segment) or a colour.
  // jitter(x, y, z) may return a radial scale for lumpy shapes.
  ellipsoid(m, c, rx, ry, rz, colorFn, { segs = 10, rings = 7, jitter = null } = {}) {
    const R = [];
    for (let i = 0; i <= rings; i++) {
      const ph = (i / rings) * Math.PI;
      const ring = [];
      for (let j = 0; j < segs; j++) {
        const th = (j / segs) * TAU;
        let x = Math.sin(ph) * Math.cos(th), y = Math.cos(ph), z = Math.sin(ph) * Math.sin(th);
        const k = jitter && i > 0 && i < rings ? jitter(x, y, z) : 1;
        ring.push([c[0] + x * rx * k, c[1] + y * ry * k, c[2] + z * rz * k]);
      }
      R.push(ring);
    }
    this.loft(m, R, colorFn, { capStart: false, capEnd: false, ref: c });
  }

  // Extrude a convex 2D polygon. plane 'zy' extrudes along X (vertical fin),
  // 'zx' extrudes along Y (horizontal winglet). Points are [u, v] pairs.
  fin(m, poly, thickness, color, plane = 'zy', offset = 0) {
    const h = thickness / 2;
    const map = (u, v, w) => (plane === 'zy' ? [w, v, u] : [v, w, u]);
    const front = poly.map(([u, v]) => m4.transformPoint(m, map(u, v, offset - h)));
    const back = poly.map(([u, v]) => m4.transformPoint(m, map(u, v, offset + h)));
    const c = [0, 0, 0];
    for (const p of front.concat(back)) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
    const ref = v3.scale(c, 1 / (front.length * 2));
    for (let i = 1; i < poly.length - 1; i++) {
      this.tri(front[0], front[i], front[i + 1], color, ref);
      this.tri(back[0], back[i], back[i + 1], color, ref);
    }
    for (let i = 0; i < poly.length; i++) {
      const j = (i + 1) % poly.length;
      this.quad(front[i], front[j], back[j], back[i], color, ref);
    }
  }

  // Append finished mesh data (from data()) transformed by m. Mirroring
  // transforms flip the winding back so faces still point outward.
  append(d, m, colorFn = null) {
    const base = this.count;
    const P = d.position, Nn = d.normal, C = d.color, n = P.length / 3;
    const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
    for (let i = 0; i < n; i++) {
      const p = m4.transformPoint(m, [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
      const q = v3.norm(m4.transformDir(m, [Nn[i * 3], Nn[i * 3 + 1], Nn[i * 3 + 2]]));
      this.position.push(p[0], p[1], p[2]);
      this.normal.push(q[0], q[1], q[2]);
      let c = [C[i * 4], C[i * 4 + 1], C[i * 4 + 2], C[i * 4 + 3]];
      if (colorFn) c = colorFn(c);
      this.color.push(c[0], c[1], c[2], c[3]);
    }
    const I = d.index;
    for (let i = 0; i < I.length; i += 3) {
      if (det < 0) this.index.push(base + I[i], base + I[i + 2], base + I[i + 1]);
      else this.index.push(base + I[i], base + I[i + 1], base + I[i + 2]);
    }
    this.count += n;
  }

  // Torus around the local Z axis (ring in the XY plane).
  torus(m, R, r, segs, sides, colorFn) {
    const rings = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * TAU;
      const ca = Math.cos(a), sa = Math.sin(a);
      const ring = [];
      for (let j = 0; j < sides; j++) {
        const b = (j / sides) * TAU;
        const rr = R + Math.cos(b) * r;
        ring.push([ca * rr, sa * rr, Math.sin(b) * r]);
      }
      rings.push(ring);
    }
    const col = typeof colorFn === 'function' ? colorFn : () => colorFn;
    const M = m;
    for (let i = 0; i < segs; i++) {
      const a = (i + 0.5) / segs * TAU;
      const center = m4.transformPoint(M, [Math.cos(a) * R, Math.sin(a) * R, 0]);
      for (let j = 0; j < sides; j++) {
        const j2 = (j + 1) % sides;
        const P = (k, jj) => m4.transformPoint(M, rings[k][jj]);
        this.quad(P(i, j), P(i, j2), P(i + 1, j2), P(i + 1, j), col(i, j), center);
      }
    }
  }

  data() {
    return {
      position: new Float32Array(this.position),
      normal: new Float32Array(this.normal),
      color: new Float32Array(this.color),
      index: this.count > 65535 ? new Uint32Array(this.index) : new Uint16Array(this.index),
    };
  }
}

// Indexed grid with smooth normals. fill(r, c) must write position/colour/uv.
export function gridMeshData(rows, cols, fill, { flip = false, uv = false } = {}) {
  const count = rows * cols;
  const position = new Float32Array(count * 3);
  const color = new Float32Array(count * 4);
  const uvs = uv ? new Float32Array(count * 2) : null;
  const v = { p: [0, 0, 0], c: [1, 1, 1, 1], uv: [0, 0] };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      fill(r, c, v);
      const k = r * cols + c;
      position.set(v.p, k * 3);
      color.set(v.c, k * 4);
      if (uvs) uvs.set(v.uv, k * 2);
    }
  }
  const index = new Uint32Array((rows - 1) * (cols - 1) * 6);
  let o = 0;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c, b = a + 1, d = a + cols, e = d + 1;
      if (!flip) {
        index[o++] = a; index[o++] = b; index[o++] = d;
        index[o++] = b; index[o++] = e; index[o++] = d;
      } else {
        index[o++] = a; index[o++] = d; index[o++] = b;
        index[o++] = b; index[o++] = d; index[o++] = e;
      }
    }
  }
  const normal = computeSmoothNormals(position, index);
  const out = { position, normal, color, index };
  if (uvs) out.uv = uvs;
  return out;
}

export function computeSmoothNormals(position, index) {
  const normal = new Float32Array(position.length);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3;
    const e1x = position[b] - position[a], e1y = position[b + 1] - position[a + 1], e1z = position[b + 2] - position[a + 2];
    const e2x = position[c] - position[a], e2y = position[c + 1] - position[a + 1], e2z = position[c + 2] - position[a + 2];
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    for (const k of [a, b, c]) {
      normal[k] += nx; normal[k + 1] += ny; normal[k + 2] += nz;
    }
  }
  for (let k = 0; k < normal.length; k += 3) {
    const l = Math.hypot(normal[k], normal[k + 1], normal[k + 2]) || 1;
    normal[k] /= l; normal[k + 1] /= l; normal[k + 2] /= l;
  }
  return normal;
}

// Reorder a mesh's triangles into square XZ cells so the renderer can skip
// cells outside the view (or shadow) frustum. Adds groups: [{start, count,
// min, max}] in index units, sorted so neighbouring cells sit together.
export function chunkMeshData(d, cell = 256) {
  const P = d.position, I = d.index;
  const nt = I.length / 3;
  const cells = new Map();
  for (let t = 0; t < nt; t++) {
    const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
    const cx = (P[a] + P[b] + P[c]) / 3, cz = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
    const key = Math.floor(cx / cell) * 65536 + Math.floor(cz / cell);
    let list = cells.get(key);
    if (!list) cells.set(key, (list = []));
    list.push(t);
  }
  const index = new (I.constructor)(I.length);
  const groups = [];
  let o = 0;
  for (const key of [...cells.keys()].sort((x, y) => x - y)) {
    const list = cells.get(key);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    const start = o;
    for (const t of list) {
      for (let k = 0; k < 3; k++) {
        const v = I[t * 3 + k];
        index[o++] = v;
        for (let q = 0; q < 3; q++) {
          const x = P[v * 3 + q];
          if (x < min[q]) min[q] = x;
          if (x > max[q]) max[q] = x;
        }
      }
    }
    groups.push({ start, count: o - start, min, max });
  }
  return { ...d, index, groups };
}
