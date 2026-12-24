import { clamp, lerp, smoothstep } from './math.js';

// Heightfield dessert-land around the track. Near the course the ground is
// pulled to the track's height (or raised into a layer-cake plateau in gorge
// sections) and sunk below the track ribbon and wall meshes so they sit
// cleanly on top. Giant layer cakes stand in for mesas; their tops (and the
// gorge rims) carry frosting, written per vertex as colour + weight.

// Frosting flavours.
export const FROST = {
  vanilla: [1.0, 0.96, 0.88],
  strawberry: [1.0, 0.68, 0.76],
  ube: [0.82, 0.68, 1.0],
  mint: [0.68, 0.94, 0.8],
  lemon: [1.0, 0.92, 0.52],
  blueberry: [0.62, 0.62, 0.96],
  peach: [1.0, 0.78, 0.64],
};
const FLAVOURS = Object.values(FROST);

// Vertex alpha for terrain-shader meshes: plain AO in [0, 1], or, when the
// vertex carries frosting, 2 + round(weight * 63) + AO (decoded in the shader).
export function packFrost(ao, w) {
  if (w <= 0.004) return Math.min(ao, 1);
  return 2 + Math.round(clamp(w, 0, 1) * 63) + Math.min(ao, 0.999);
}
export class Terrain {
  constructor(track, noise, { margin = 1300, cell = 8 } = {}) {
    this.track = track;
    this.noise = noise;
    this.cell = cell;
    const b = track.bounds;
    this.trackBounds = b;
    this.minX = Math.floor((b.minX - margin) / cell) * cell;
    this.minZ = Math.floor((b.minZ - margin) / cell) * cell;
    this.nx = Math.ceil((b.maxX + margin - this.minX) / cell) + 1;
    this.nz = Math.ceil((b.maxZ + margin - this.minZ) / cell) + 1;
    this.heights = null;
    this.frost = null; // per-vertex [r, g, b, w]
    // Giant layer cakes (world positions picked to sit clear of the course).
    // tiers: [radius, top height] from the bottom up.
    const F = FROST;
    this.cakes = [
      { x: 690, z: -930, tiers: [[150, 70], [100, 118], [56, 156]], frost: F.strawberry }, // the Great Cake (rooster on top)
      { x: 1180, z: -1180, tiers: [[80, 62], [48, 96]], frost: F.ube },
      { x: 240, z: -1360, tiers: [[72, 58]], frost: F.mint },
      { x: -110, z: -1010, tiers: [[66, 74], [38, 104]], frost: F.lemon },
      { x: -40, z: -1790, tiers: [[56, 52]], frost: F.vanilla }, // inside the hairpin
      { x: 1100, z: -520, tiers: [[58, 48]], frost: F.blueberry },
      { x: 2250, z: -1000, tiers: [[170, 120], [110, 175]], frost: F.vanilla },
      { x: -1450, z: -1200, tiers: [[190, 110], [120, 160]], frost: F.ube },
      { x: 700, z: -2520, tiers: [[160, 100]], frost: F.strawberry },
      { x: 950, z: 560, tiers: [[140, 90], [80, 135]], frost: F.peach },
      { x: -1000, z: 420, tiers: [[120, 95]], frost: F.mint },
    ];
    // keep "mesas" for code that only needs a centre and radius
    this.mesas = this.cakes.map((c) => ({ x: c.x, z: c.z, r: c.tiers[0][0], h: c.tiers[c.tiers.length - 1][1] }));
    this._fw = 0;
    this._fc = FROST.vanilla;
    this._stamp();
  }

  // For every grid cell near the course, remember the nearest track sample.
  _stamp() {
    const { nx, nz, cell, minX, minZ, track } = this;
    const R = 480, rc = Math.ceil(R / cell);
    const idx = new Int32Array(nx * nz).fill(-1);
    const dist = new Float32Array(nx * nz).fill(1e12);
    for (let i = 0; i < track.N; i += 2) {
      const sx = track.px[i], sz = track.pz[i];
      const gx = Math.round((sx - minX) / cell), gz = Math.round((sz - minZ) / cell);
      const z0 = Math.max(0, gz - rc), z1 = Math.min(nz - 1, gz + rc);
      const x0 = Math.max(0, gx - rc), x1 = Math.min(nx - 1, gx + rc);
      for (let z = z0; z <= z1; z++) {
        const dz = minZ + z * cell - sz;
        const dz2 = dz * dz;
        if (dz2 > R * R) continue;
        const row = z * nx;
        for (let x = x0; x <= x1; x++) {
          const dx = minX + x * cell - sx;
          const d = dx * dx + dz2;
          if (d < dist[row + x]) {
            dist[row + x] = d;
            idx[row + x] = i;
          }
        }
      }
    }
    for (let k = 0; k < idx.length; k++) if (dist[k] > R * R) idx[k] = -1;
    this.stampIdx = idx;
  }

  hintAt(x, z) {
    const gx = clamp(Math.round((x - this.minX) / this.cell), 0, this.nx - 1);
    const gz = clamp(Math.round((z - this.minZ) / this.cell), 0, this.nz - 1);
    return this.stampIdx[gz * this.nx + gx];
  }

  // Frosting flavour that varies slowly across the land (gorge rims, buttes).
  flavourAt(x, z) {
    const n = this.noise.n2(x * 0.0021 + 17.3, z * 0.0021 - 4.1) * 0.5 + 0.5;
    return FLAVOURS[Math.floor(clamp(n, 0, 0.999) * FLAVOURS.length)];
  }

  // Drip length (m) below a frosted edge, varying around it.
  dripAt(x, z) {
    const n = this.noise.n2(x * 0.11, z * 0.11);
    return 1.5 + 11 * smoothstep(0.15, 0.75, n) + 3 * smoothstep(0.5, 0.9, this.noise.n2(x * 0.37, z * 0.37));
  }

  // Natural ground, ignoring the course. Sets this._fw/_fc (frosting).
  base(x, z) {
    const n = this.noise;
    this._fw = 0;
    let h = n.fbm2(x * 0.0011, z * 0.0011, 4) * 30;
    // Sugar dunes
    const warp = n.n2(x * 0.0013, z * 0.0013) * 1.8;
    const d = 1 - Math.abs(n.n2(x * 0.0042 + warp, z * 0.003 - warp));
    h += d * d * 13;
    h += n.n2(x * 0.018, z * 0.018) * 1.4;
    // Scattered cake buttes with frosted tops
    const m = n.fbm2(x * 0.0017 + 31.7, z * 0.0017 - 12.1, 3);
    const mesa = smoothstep(0.3, 0.335, m);
    if (mesa > 0) {
      const top = 70 + Math.floor((m - 0.3) * 12) * 14;
      const hm = lerp(h, Math.max(h, top), mesa);
      if (hm > top - this.dripAt(x, z) && hm > h + 4) {
        this._fw = 1;
        this._fc = this.flavourAt(x, z);
      }
      h = hm;
    }
    // Giant layer cakes: sheer round tiers, frosting + drips at each tier top
    for (const C of this.cakes) {
      const r = Math.hypot(x - C.x, z - C.z);
      const R0 = C.tiers[0][0];
      if (r > R0 + 30) continue;
      const wob = 1 + 0.012 * n.n2(Math.atan2(z - C.z, x - C.x) * 3.0, R0);
      for (const [tr, th] of C.tiers) {
        const f = smoothstep(tr * wob + 5, tr * wob - 1, r);
        if (f <= 0) continue;
        const top = th + 1.2 * smoothstep(tr - 4, tr - 12, r) * (0.5 + 0.5 * Math.sin(r * 0.5)); // piped ring at the rim
        const hh = lerp(h, Math.max(h, top), f);
        if (hh >= th - this.dripAt(x, z) * 1.3) {
          this._fw = 1;
          this._fc = C.frost;
        } else if (hh > h + 1) this._fw = 0;
        h = Math.max(h, hh);
      }
    }
    // Whipped-cream mountains close off the horizon
    const b = this.trackBounds;
    const dx = Math.max(0, b.minX - x, x - b.maxX);
    const dz = Math.max(0, b.minZ - z, z - b.maxZ);
    const dEdge = Math.hypot(dx, dz);
    const mtn = smoothstep(450, 1250, dEdge);
    if (mtn > 0) {
      // soft swirled dollops rather than jagged ridges
      const sw = n.fbm2(x * 0.0019 + Math.sin(z * 0.0013) * 1.5, z * 0.0019, 4);
      h += mtn * (80 + 200 * smoothstep(-0.2, 0.7, sw) + 40 * n.ridge2(x * 0.0011, z * 0.0011, 3));
    }
    return h;
  }

  // Wall extent from the track edge, shared with the wall builder.
  static wallExtent(canyon) {
    return lerp(16, 34, canyon);
  }

  heightAt(x, z) {
    let h = this.base(x, z);
    const hint = this.hintAt(x, z);
    if (hint < 0) return h;
    const baseFw = this._fw;
    const q = this.track.project(x, z, hint, 6);
    const d = Math.abs(q.lateral);
    const e = d - q.hw; // distance beyond the driving edge
    const c = q.c;
    const E = Terrain.wallExtent(c);
    const tyEdge = q.cy + clamp(q.lateral, -q.hw, q.hw) * q.slope;
    const dn = this.noise.fbm2(x * 0.01, z * 0.01, 3);
    const canyonTop = q.cy + 62 + 24 * this.noise.n2(q.s * 0.004, 7.7) + 7 * dn;
    const nearTarget = lerp(tyEdge + 1.0 + 3 * dn, canyonTop, c);
    const infl = 1 - smoothstep(E + 8, E + 8 + lerp(170, 380, c), e);
    const nat = lerp(h, nearTarget, infl);
    const low = 1 - smoothstep(E - 10, E - 3, e);
    const lowered = Math.min(nat, tyEdge - 4);
    const out = lerp(nat, lowered, low);
    // frosting on the gorge plateau rim; course influence wipes other frosting
    this._fw = baseFw * (1 - infl);
    if (c > 0.35 && out > canyonTop - 6 - this.dripAt(x, z)) {
      this._fw = Math.max(this._fw, smoothstep(0.35, 0.6, c));
      this._fc = this.flavourAt(x, z);
    }
    return out;
  }

  // Frosting colour + weight at a point (call after heightAt for that point).
  frostSample() {
    return [this._fc[0], this._fc[1], this._fc[2], this._fw];
  }

  // Gorge rim height used by the wall builder for frosting.
  canyonTopAt(q, x, z) {
    const dn = this.noise.fbm2(x * 0.01, z * 0.01, 3);
    return q.cy + 62 + 24 * this.noise.n2(q.s * 0.004, 7.7) + 7 * dn;
  }

  generate() {
    const { nx, nz, cell, minX, minZ } = this;
    const H = new Float32Array(nx * nz);
    const FR = new Float32Array(nx * nz * 4);
    for (let z = 0; z < nz; z++) {
      const wz = minZ + z * cell;
      for (let x = 0; x < nx; x++) {
        const k = z * nx + x;
        H[k] = this.heightAt(minX + x * cell, wz);
        if (this._fw > 0) {
          FR[k * 4] = this._fc[0]; FR[k * 4 + 1] = this._fc[1]; FR[k * 4 + 2] = this._fc[2]; FR[k * 4 + 3] = this._fw;
        }
      }
    }
    this.heights = H;
    this.frost = FR;
    return H;
  }

  sampleGrid(x, z) {
    // Bilinear lookup into the generated grid (used for cheap placement queries).
    const fx = clamp((x - this.minX) / this.cell, 0, this.nx - 1.001);
    const fz = clamp((z - this.minZ) / this.cell, 0, this.nz - 1.001);
    const ix = Math.floor(fx), iz = Math.floor(fz);
    const tx = fx - ix, tz = fz - iz;
    const H = this.heights, nx = this.nx;
    const a = H[iz * nx + ix], b = H[iz * nx + ix + 1];
    const c = H[(iz + 1) * nx + ix], d = H[(iz + 1) * nx + ix + 1];
    return lerp(lerp(a, b, tx), lerp(c, d, tx), tz);
  }

  // Static, crack-free LOD. The grid is cut into 4x4-cell blocks; each block
  // is drawn with a step of 1, 2 or 4 cells, chosen from its distance to the
  // course (the camera never leaves it) and from how far the coarser surface
  // would stray from the real heights, so cake tiers and gorge rims stay
  // sharp. Edge vertices shared with a coarser neighbour are snapped onto
  // the coarse edge, so no gaps open between blocks. Normals keep the full
  // resolution, so lighting detail survives the decimation.
  _lodIndex(opts = {}) {
    const { nx, nz, cell, minX, minZ, heights: H } = this;
    const near = opts.near ?? 170, slope = opts.slope ?? 0.0035, floor = opts.floor ?? 0.2;
    const BS = 4;
    const bnx = Math.ceil((nx - 1) / BS), bnz = Math.ceil((nz - 1) / BS);
    // course samples for the distance test
    const T = this.track, pts = [];
    for (let i = 0; i < T.N; i += 6) pts.push([T.px[i], 0, T.pz[i]]);
    const step = new Uint8Array(bnx * bnz);
    const errOf = (x0, z0, s) => {
      let e = 0;
      for (let z = z0; z < z0 + BS; z += s) {
        for (let x = x0; x < x0 + BS; x += s) {
          const a = H[z * nx + x], b = H[z * nx + x + s], c = H[(z + s) * nx + x], d = H[(z + s) * nx + x + s];
          for (let j = 0; j <= s; j++) {
            for (let i = 0; i <= s; i++) {
              const u = i / s, v = j / s;
              // matches the a-d-b / b-d-e triangle split
              const approx = u + v <= 1 ? a + (b - a) * u + (c - a) * v : e0(b, c, d, u, v);
              const err = Math.abs(H[(z + j) * nx + x + i] - approx);
              if (err > e) e = err;
            }
          }
        }
      }
      return e;
    };
    const e0 = (b, c, d, u, v) => d + (c - d) * (1 - u) + (b - d) * (1 - v);
    let tris = 0;
    for (let bz = 0; bz < bnz; bz++) {
      for (let bx = 0; bx < bnx; bx++) {
        const x0 = bx * BS, z0 = bz * BS;
        let st = 1;
        if (x0 + BS <= nx - 1 && z0 + BS <= nz - 1) {
          const cx = minX + (x0 + BS / 2) * cell, cz = minZ + (z0 + BS / 2) * cell;
          let d2 = Infinity;
          for (const p of pts) {
            const dx = p[0] - cx, dz = p[2] - cz;
            const q = dx * dx + dz * dz;
            if (q < d2) d2 = q;
          }
          const dist = Math.sqrt(d2) - BS * cell * 0.71;
          if (dist > near) {
            const tol = floor + (dist - near) * slope;
            if (errOf(x0, z0, 4) <= tol) st = 4;
            else if (errOf(x0, z0, 2) <= tol) st = 2;
          }
        }
        step[bz * bnx + bx] = st;
        tris += 2 * (BS / st) * (BS / st);
      }
    }
    // snap edges shared with a coarser neighbour
    const H2 = H.slice();
    const stepAt = (bx, bz) => (bx < 0 || bz < 0 || bx >= bnx || bz >= bnz ? 1 : step[bz * bnx + bx]);
    for (let bz = 0; bz < bnz; bz++) {
      for (let bx = 0; bx < bnx; bx++) {
        const own = stepAt(bx, bz);
        const x0 = bx * BS, z0 = bz * BS;
        // left edge (x = x0) and top edge (z = z0); right/bottom are handled by the neighbour
        const sl = Math.max(own, bx > 0 ? stepAt(bx - 1, bz) : own);
        if (sl > 1 && z0 + BS <= nz - 1) {
          for (let j = 1; j < BS; j++) {
            if (j % sl === 0) continue;
            const ja = Math.floor(j / sl) * sl, jb = ja + sl;
            const t = (j - ja) / sl;
            H2[(z0 + j) * nx + x0] = H[(z0 + ja) * nx + x0] * (1 - t) + H[(z0 + jb) * nx + x0] * t;
          }
        }
        const st = Math.max(own, bz > 0 ? stepAt(bx, bz - 1) : own);
        if (st > 1 && x0 + BS <= nx - 1) {
          for (let i = 1; i < BS; i++) {
            if (i % st === 0) continue;
            const ia = Math.floor(i / st) * st, ib = ia + st;
            const t = (i - ia) / st;
            H2[z0 * nx + x0 + i] = H[z0 * nx + x0 + ia] * (1 - t) + H[z0 * nx + x0 + ib] * t;
          }
        }
      }
    }
    const index = new Uint32Array(tris * 3);
    let o = 0;
    for (let bz = 0; bz < bnz; bz++) {
      for (let bx = 0; bx < bnx; bx++) {
        const st = step[bz * bnx + bx];
        const x0 = bx * BS, z0 = bz * BS;
        const x1 = Math.min(x0 + BS, nx - 1), z1 = Math.min(z0 + BS, nz - 1);
        for (let z = z0; z < z1; z += st) {
          for (let x = x0; x < x1; x += st) {
            const a = z * nx + x, b = a + st, d = a + st * nx, e = d + st;
            // Wound counter-clockwise when viewed from above.
            index[o++] = a; index[o++] = d; index[o++] = b;
            index[o++] = b; index[o++] = d; index[o++] = e;
          }
        }
      }
    }
    this.lodStats = { blocks: bnx * bnz, tris: o / 3, full: (nx - 1) * (nz - 1) * 2 };
    return { index: index.subarray(0, o), heights: H2 };
  }

  buildMeshData() {
    if (!this.heights) this.generate();
    const { nx, nz, cell, minX, minZ, heights: H } = this;
    const count = nx * nz;
    const position = new Float32Array(count * 3);
    const normal = new Float32Array(count * 3);
    const color = new Float32Array(count * 4);
    const at = (x, z) => H[clamp(z, 0, nz - 1) * nx + clamp(x, 0, nx - 1)];
    for (let z = 0; z < nz; z++) {
      for (let x = 0; x < nx; x++) {
        const k = z * nx + x;
        const h = H[k];
        position[k * 3] = minX + x * cell;
        position[k * 3 + 1] = h;
        position[k * 3 + 2] = minZ + z * cell;
        const hl = at(x - 1, z), hr = at(x + 1, z), hu = at(x, z - 1), hd = at(x, z + 1);
        let n0 = hl - hr, n1 = 2 * cell, n2 = hu - hd;
        const l = Math.hypot(n0, n1, n2);
        normal[k * 3] = n0 / l;
        normal[k * 3 + 1] = n1 / l;
        normal[k * 3 + 2] = n2 / l;
        // Cheap cavity AO: darker where the surroundings are higher.
        const avg = (at(x - 3, z) + at(x + 3, z) + at(x, z - 3) + at(x, z + 3) + at(x - 6, z) + at(x + 6, z) + at(x, z - 6) + at(x, z + 6)) / 8;
        const ao = 1 - clamp((avg - h) * 0.018, 0, 0.45);
        const FR = this.frost;
        const w = FR[k * 4 + 3];
        color[k * 4] = w > 0 ? FR[k * 4] : 1;
        color[k * 4 + 1] = w > 0 ? FR[k * 4 + 1] : 1;
        color[k * 4 + 2] = w > 0 ? FR[k * 4 + 2] : 1;
        color[k * 4 + 3] = packFrost(ao, w);
      }
    }
    const { index, heights: H2 } = this._lodIndex();
    for (let k = 0; k < count; k++) position[k * 3 + 1] = H2[k];
    return { position, normal, color, index };
  }
}
