import { clamp, lerp, smoothstep, m4, v3, TAU } from './math.js';
import { mulberry32 } from './noise.js';
import { MeshBuilder, gridMeshData } from './meshbuilder.js';
import { Terrain, FROST, packFrost } from './terrain.js';
import { buildScenery } from './scenery.js';
import { buildChicken } from './models.js';
import { PLAYER_DEF } from './config.js';

// Builds all static geometry as plain typed-array data (no GL here), so it
// can be generated and checked headless.
export function buildWorld(track, terrain, noise) {
  const rng = mulberry32(4242);
  terrain.generate();
  const out = {};
  out.terrain = terrain.buildMeshData();
  out.walls = buildWalls(track, terrain, noise);
  out.track = buildTrackRibbon(track);

  out.scenery = buildScenery(track, terrain, noise, rng);

  const props = new MeshBuilder();
  const startArea = buildStartArea(props, track, terrain, rng);
  buildCourseMarkers(props, track, rng);
  buildCornerBoards(props, track);
  out.props = props.data();
  out.startLights = startArea.lights;
  return out;
}

// ---------------------------------------------------------------------------
// Walls: per side, a profile swept along the track from the driving edge up
// to the surrounding terrain. Low berms in the open, sheer cliffs in canyons.
function buildWalls(track, terrain, noise) {
  const K = 16;
  const rows = track.N + 1;
  const sides = [];
  for (const side of [-1, 1]) {
    const tops = new Float32Array(track.N);
    for (let i = 0; i < track.N; i++) {
      const hw = track.hw[i], E = Terrain.wallExtent(track.canyon[i]);
      const ox = track.px[i] + track.rx[i] * side * (hw + E);
      const oz = track.pz[i] + track.rz[i] * side * (hw + E);
      tops[i] = terrain.heightAt(ox, oz);
    }
    const data = gridMeshData(
      rows,
      K,
      (r, k, v) => {
        const i = r % track.N;
        const cx = track.px[i], cy = track.py[i], cz = track.pz[i];
        const rx = track.rx[i], rz = track.rz[i];
        const hw = track.hw[i], c = track.canyon[i], slope = track.slope[i];
        const E = Terrain.wallExtent(c);
        const yEdge = cy + side * hw * slope;
        const top = tops[i];
        let e, y, ao;
        if (k === K - 1) {
          // Sink the outer lip under the terrain so the seam is hidden.
          e = E + 9;
          y = terrain.heightAt(cx + rx * side * (hw + e), cz + rz * side * (hw + e)) - 4;
          ao = 1;
        } else if (k === 0) {
          e = 0;
          y = yEdge;
          ao = lerp(0.85, 0.42, c);
        } else {
          const u = k / (K - 2);
          e = E * Math.pow(u, 1.35);
          const yb = u < 0.25 ? yEdge + 2.4 * Math.sin((u / 0.25) * Math.PI * 0.5) : lerp(yEdge + 2.4, top, smoothstep(0.25, 1, u));
          const cs = 1 - Math.pow(1 - Math.min(u / 0.6, 1), 2.4);
          const yc = yEdge + (top - yEdge) * cs;
          y = lerp(yb, yc, c);
          const wx = cx + rx * side * (hw + e), wz = cz + rz * side * (hw + e);
          const above = y - yEdge;
          const amp = smoothstep(2, 10, above) * (0.6 + 3.4 * c);
          if (u < 0.96) e += amp * noise.n3(wx * 0.045, y * 0.06, wz * 0.045);
          y += c * 2.5 * noise.n3(wx * 0.08 + 5.3, y * 0.08, wz * 0.08) * smoothstep(3, 12, above);
          ao = lerp(0.9, 0.42 + 0.58 * smoothstep(0, 0.7, u), c);
        }
        e = Math.max(e, 0);
        const lat = side * (hw + e);
        v.p[0] = cx + rx * lat;
        v.p[1] = y;
        v.p[2] = cz + rz * lat;
        // Frosting: gorge rims drip down the cake cliffs; open-ground berms
        // are piped cream in alternating flavours.
        let fw = 0, fc = FROST.vanilla;
        if (c > 0.3) {
          const drip = terrain.dripAt(v.p[0], v.p[2]);
          fw = smoothstep(top - drip - 4, top - drip, y) * smoothstep(0.3, 0.55, c);
          fc = terrain.flavourAt(v.p[0], v.p[2]);
        }
        if (c < 0.6 && k > 0 && k < K - 1) {
          const u = k / (K - 2);
          const berm = (1 - smoothstep(0.18, 0.34, u)) * smoothstep(0.02, 0.06, u) * (1 - smoothstep(0.3, 0.6, c));
          if (berm > fw) {
            fw = berm;
            const block = Math.floor((r * track.spacing) / 24);
            fc = block % 2 ? FROST.strawberry : FROST.vanilla;
          }
        }
        v.c[0] = fc[0]; v.c[1] = fc[1]; v.c[2] = fc[2];
        v.c[3] = packFrost(ao, fw);
      },
      { flip: side < 0 }
    );
    sides.push(data);
  }
  return sides;
}

// ---------------------------------------------------------------------------
function buildTrackRibbon(track) {
  const cols = 11;
  return gridMeshData(
    track.N + 1,
    cols,
    (r, k, v) => {
      const i = r % track.N;
      const hw = track.hw[i];
      const lat = lerp(-hw, hw, k / (cols - 1));
      v.p[0] = track.px[i] + track.rx[i] * lat;
      v.p[1] = track.py[i] + lat * track.slope[i];
      v.p[2] = track.pz[i] + track.rz[i] * lat;
      const c = track.canyon[i];
      const ao = 1 - c * 0.32 * (1 - 0.5 * Math.abs(lat) / hw) - c * 0.12 * smoothstep(0.6, 1, Math.abs(lat) / hw);
      v.c[0] = hw; v.c[1] = c; v.c[2] = ao; v.c[3] = 0;
      v.uv[0] = lat;
      v.uv[1] = r * track.spacing; // the last row reaches track.length
    },
    { uv: true }
  );
}

function frameBasis(f) {
  // right, up, back for a track frame
  return { right: [f.rx, 0, f.rz], up: [0, 1, 0], back: [-f.tx, 0, -f.tz], fwd: [f.tx, 0, f.tz] };
}

// ---------------------------------------------------------------------------
// Props (object shader: vertex alpha = emissive).
const CONCRETE = [1.0, 0.86, 0.8, 0]; // vanilla wafer
const DARK = [0.5, 0.14, 0.34, 0]; // raspberry liquorice
const METAL = [0.96, 0.62, 0.74, 0]; // strawberry candy

function trackMatrix(track, s, lat, yOffset = 0) {
  const f = track.frameAt(s);
  const B = frameBasis(f);
  const p = [f.cx + f.rx * lat, f.cy + lat * f.slope + yOffset, f.cz + f.rz * lat];
  return { M: m4.fromBasis(B.right, B.up, B.back, p), f, p };
}

function buildStartArea(b, track, terrain, rng) {
  const lights = [];
  // --- Start / finish gantry at s = 0
  {
    const { M, f } = trackMatrix(track, 0, 0);
    const w = f.hw + 3;
    for (const side of [-1, 1]) {
      b.box(M, side * w, 9, 0, 2.6, 22, 2.6, METAL);
      b.box(M, side * w, 0.5, 0, 4, 1.5, 4, CONCRETE);
      for (let k = 0; k < 6; k++) b.box(M, side * (w + 1.35), 3 + k * 3, 0, 0.12, 1.2, 1.6, [1.0, 0.45, 0.7, 0.9]);
      for (let k = 0; k < 11; k++) b.box(M, side * w, 0.5 + k * 2, 0, 2.7, 1.0, 2.7, k % 2 ? [0.98, 0.97, 0.95, 0] : [0.88, 0.1, 0.16, 0]);
    }
    b.box(M, 0, 17.5, 0, w * 2 + 2.6, 3.2, 2.2, DARK);
    b.box(M, 0, 15.8, 0, w * 2, 0.25, 1.2, [1.0, 0.5, 0.75, 1.0]);
    // checker band on both faces
    const sq = 1.6;
    const n = Math.floor((w * 2) / sq);
    for (let i = 0; i < n; i++) {
      for (let row = 0; row < 2; row++) {
        const x = -w + (i + 0.5) * sq;
        const col = (i + row) % 2 ? [0.95, 0.95, 0.92, 0.15] : [0.06, 0.06, 0.07, 0];
        for (const zf of [-1.15, 1.15]) b.box(M, x, 17.5 - sq / 2 + row * sq, zf, sq, sq, 0.08, col);
      }
    }
    // start light housings facing the grid (+Z local = behind the line)
    for (let i = 0; i < 3; i++) {
      const x = (i - 1) * 3.2;
      b.box(M, x, 21, 0.6, 2.4, 2.4, 1.0, DARK);
      lights.push(m4.transformPoint(M, [x, 21, 1.25]));
    }
  }

  // --- Grandstands along the start straight
  grandstand(b, track, terrain, 150, 150, -1, rng);
  grandstand(b, track, terrain, -120, 110, -1, rng);
  grandstand(b, track, terrain, 120, 120, 1, rng);

  // --- Coop Tower: a striped silo with a red cone roof and a rooster on top
  {
    const { f } = trackMatrix(track, -40, 0);
    const lat = f.hw + 40;
    const x = f.cx + f.rx * lat, z = f.cz + f.rz * lat;
    const y = Math.max(f.cy, terrain.sampleGrid(x, z)) - 2;
    const M = m4.translation(x, y, z);
    const R = m4.multiply(M, m4.rotX(-Math.PI / 2)); // lathe axis Z -> up
    b.lathe(R, [[6, 0], [5.4, 4], [5.0, 30], [8.5, 31], [9, 34], [9, 37], [8.5, 38]], 16, (i, j) => (i === 4 ? [0.55, 0.85, 1.0, 0.85] : i === 3 || i === 5 ? DARK : j % 2 ? [0.98, 0.96, 0.92, 0] : [1.0, 0.62, 0.72, 0]));
    b.lathe(R, [[9.6, 38], [5, 43], [0, 47]], 16, [0.82, 0.12, 0.12, 0]);
    b.box(M, 0, 49, 0, 0.3, 4, 0.3, [0.3, 0.3, 0.32, 0]);
    b.append(buildChicken(PLAYER_DEF.breed, true, 5, { levers: false, goggles: true }), m4.chain(m4.translation(x, y + 51 + 0.45 * 3.2, z), m4.rotY(Math.atan2(-f.rx, -f.rz)), m4.scaling(3.2, 3.2, 3.2)));
  }

  // --- Candy-cane banner poles along the straight
  const bannerCols = [[1.0, 0.55, 0.7], [0.55, 0.9, 0.75], [1.0, 0.85, 0.4], [0.7, 0.7, 1.0], [1.0, 0.65, 0.4]];
  let bi = 0;
  for (let s = -200; s <= 420; s += 34) {
    for (const side of [-1, 1]) {
      const { M, f } = trackMatrix(track, s, 0);
      const lat = side * (f.hw + 5);
      for (let k = 0; k < 7; k++) b.box(M, lat, 1 + k * 2, 0, 0.5, 2, 0.5, k % 2 ? [0.98, 0.97, 0.95, 0] : [0.88, 0.1, 0.16, 0]);
      const c = bannerCols[bi++ % bannerCols.length];
      b.box(M, lat, 10.5, 1.5, 0.12, 6, 2.8, [c[0], c[1], c[2], 0.05]);
    }
  }
  return { lights };
}

function grandstand(b, track, terrain, sCenter, length, side, rng) {
  const f = track.frameAt(sCenter);
  const lat = side * (f.hw + 19);
  const fwd = [f.tx, 0, f.tz];
  const out = [f.rx * side, 0, f.rz * side];
  const X = side > 0 ? fwd : [-fwd[0], 0, -fwd[2]];
  const steps = 7, depth = 2.6, rise = 1.5;
  // Base height: highest ground under the footprint.
  let base = f.cy;
  for (let a = -0.5; a <= 0.5; a += 0.25) {
    for (let d = 0; d <= steps * depth; d += depth * 2) {
      const ff = track.frameAt(sCenter + a * length);
      const l = side * (ff.hw + 19 + d);
      base = Math.max(base, terrain.sampleGrid(ff.cx + ff.rx * l, ff.cz + ff.rz * l));
    }
  }
  const origin = [f.cx + f.rx * lat, base + 0.2, f.cz + f.rz * lat];
  const M = m4.fromBasis(X, [0, 1, 0], out, origin);
  const totalD = steps * depth;
  b.box(M, 0, -5, totalD / 2, length, 10, totalD + 1, CONCRETE);
  for (let k = 0; k < steps; k++) {
    b.box(M, 0, ((k + 1) * rise) / 2, k * depth + depth / 2, length, (k + 1) * rise, depth, k % 2 ? CONCRETE : [0.5, 0.3, 0.18, 0]);
    // crowd of chickens
    for (let x = -length / 2 + 0.8; x < length / 2 - 0.8; x += 1.15) {
      if (rng() < 0.18) continue;
      const hue = rng();
      const col = hue < 0.4 ? [0.97, 0.96, 0.92, 0] : hue < 0.65 ? [0.6, 0.22, 0.08, 0] : hue < 0.8 ? [0.92, 0.72, 0.4, 0] : hue < 0.9 ? [0.15, 0.15, 0.17, 0] : [0.75, 0.75, 0.72, 0];
      const px = x + (rng() - 0.5) * 0.3, pz = k * depth + depth * 0.55 + (rng() - 0.5) * 0.5, py = (k + 1) * rise;
      b.box(M, px, py + 0.35, pz, 0.6, 0.6, 0.7, col); // body
      b.box(M, px, py + 0.85, pz - 0.2, 0.36, 0.42, 0.36, col); // head
      b.box(M, px, py + 1.12, pz - 0.2, 0.08, 0.16, 0.26, [0.88, 0.1, 0.1, 0]); // comb
      b.box(M, px, py + 0.82, pz - 0.44, 0.12, 0.1, 0.16, [1, 0.75, 0.2, 0]); // beak
      b.box(M, px, py + 0.6, pz + 0.42, 0.4, 0.4, 0.2, col); // tail
    }
  }
  const roofY = steps * rise + 7;
  b.box(M, 0, roofY / 2, totalD + 0.4, length, roofY, 0.8, CONCRETE);
  for (let x = -length / 2; x <= length / 2 + 0.1; x += 20) b.box(M, x, roofY / 2, -0.6, 0.5, roofY, 0.5, METAL);
  const segs = Math.ceil(length / 8);
  for (let i = 0; i < segs; i++) {
    const x = -length / 2 + (i + 0.5) * (length / segs);
    const col = i % 2 ? [0.98, 0.95, 0.9, 0] : side > 0 ? [0.55, 0.9, 0.75, 0] : [1.0, 0.6, 0.72, 0];
    b.box(M, x, roofY + 0.3, totalD / 2 - 0.4, length / segs, 0.4, totalD + 2.4, col);
  }
}

function buildCourseMarkers(b, track) {
  // Glowing lollipop posts through the open sections.
  const cols = [[1, 0.35, 0.6], [0.35, 0.9, 0.75], [1, 0.8, 0.3], [0.6, 0.6, 1]];
  let n = 0;
  for (let i = 0; i < track.N; i += 14) {
    if (track.canyon[i] > 0.45) continue;
    const s = i * track.spacing;
    for (const side of [-1, 1]) {
      const { M, f } = trackMatrix(track, s, 0);
      const lat = side * (f.hw + 1.0);
      const y = lat * f.slope;
      b.box(M, lat, y + 1.1, 0, 0.22, 2.4, 0.22, [0.98, 0.97, 0.95, 0]);
      const c = cols[n++ % cols.length];
      b.ellipsoid(M, [lat, y + 2.75, 0], 0.55, 0.55, 0.55, [c[0], c[1], c[2], 1.0], { segs: 8, rings: 5 });
    }
  }
}

function buildCornerBoards(b, track) {
  // Chevron boards on the outside of the sharpest corners.
  const N = track.N;
  for (let i = 0; i < N; i++) {
    const k = Math.abs(track.curv[i]);
    if (k < 1 / 95) continue;
    let isPeak = true;
    for (let d = -25; d <= 25; d++) if (Math.abs(track.curv[(i + d + N) % N]) > k) { isPeak = false; break; }
    if (!isPeak) continue;
    const outer = track.curv[i] > 0 ? -1 : 1;
    for (const ds of [-30, 0, 30]) {
      const s = i * track.spacing + ds;
      const { M, f } = trackMatrix(track, s, 0);
      const E = Terrain.wallExtent(f.c);
      const lat = outer * (f.hw + (f.c > 0.6 ? 2.0 : 3.5));
      const y = lat * f.slope + 2.4 + (f.c > 0.6 ? 0 : 1.5);
      // board faces inward (towards the track centre)
      for (let j = 0; j < 4; j++) {
        b.box(M, lat, y, (j - 1.5) * 2.0, 0.2, 2.2, 1.0, j % 2 ? [0.98, 0.97, 0.95, 0.2] : [0.9, 0.12, 0.3, 0.6]);
      }
      b.box(M, lat + outer * 0.2, y - 2.0, 0, 0.3, 2.2, 0.3, METAL);
      void E;
    }
  }
}
