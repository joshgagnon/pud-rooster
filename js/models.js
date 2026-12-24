import { m4, v3, TAU, clamp, lerp } from './math.js';
import { MeshBuilder } from './meshbuilder.js';
import { mulberry32 } from './noise.js';

// Procedural dessert ships and chicken pilots.
// Model space: +X right, +Y up, -Z forward. Vertex alpha = emissive amount.
// Each engine is authored as the LEFT engine; the right one is mirrored.
// hi = high detail: smoother surfaces plus decoration ("greebles").

const I = m4.identity();
const RX = m4.rotX(-Math.PI / 2); // lathe axis (local z) -> up; lathe ring y -> -z
const shade = (c, k) => [clamp(c[0] * k, 0, 1), clamp(c[1] * k, 0, 1), clamp(c[2] * k, 0, 1), c[3] ?? 0];
const glow = (c, e = 0.9) => [c[0], c[1], c[2], e];
const C4 = (c, e = 0) => [c[0], c[1], c[2], e];

const SPRINKLES = [
  [1, 0.3, 0.42, 0.12], [0.3, 0.7, 1, 0.12], [1, 0.85, 0.2, 0.12], [0.5, 0.92, 0.4, 0.12],
  [0.85, 0.45, 1, 0.12], [1, 1, 1, 0.06], [1, 0.55, 0.15, 0.12],
];

export const KITS = {
  eclair: {
    pastry: [0.87, 0.6, 0.3, 0], pastryDark: [0.66, 0.4, 0.18, 0], glaze: [0.27, 0.14, 0.07, 0],
    cream: [1, 0.96, 0.85, 0], core: [1.0, 0.78, 0.3], icing: [1, 1, 0.98, 0.04], silver: [0.85, 0.86, 0.9, 0.12],
    wafer: [0.92, 0.75, 0.45, 0], waferLine: [0.76, 0.55, 0.28, 0], choc: [0.3, 0.16, 0.08, 0], biscuit: [0.9, 0.7, 0.4, 0],
    berry: [0.8, 0.1, 0.25, 0],
  },
  cupcake: {
    liner: [0.92, 0.22, 0.32, 0], sponge: [0.95, 0.78, 0.5, 0], frosting: [1.0, 0.74, 0.82, 0], cherry: [0.82, 0.04, 0.1, 0],
    stem: [0.35, 0.42, 0.15, 0], cakeBase: [0.6, 0.38, 0.2, 0], core: [1.0, 0.3, 0.4], choc: [0.3, 0.16, 0.08, 0],
    candy1: [1, 1, 1, 0], candy2: [0.9, 0.1, 0.15, 0], pearl: [1, 0.95, 0.9, 0.06], candle: [0.45, 0.72, 1, 0],
  },
  macaron: {
    shells: [[1, 0.72, 0.8, 0], [0.7, 0.95, 0.8, 0], [0.8, 0.72, 1, 0], [1, 0.95, 0.6, 0], [0.75, 0.9, 0.55, 0]],
    fillings: [[1, 0.97, 0.9, 0], [0.55, 0.3, 0.2, 0], [1, 0.88, 0.94, 0]],
    stick: [0.85, 0.7, 0.5, 0], meringue: [1, 0.98, 0.95, 0], core: [1, 0.55, 0.85], biscuit: [0.95, 0.85, 0.62, 0],
    gold: [1, 0.8, 0.3, 0.4], pistachio: [0.55, 0.75, 0.35, 0], stripe: [0.6, 0.35, 0.2, 0],
  },
  churro: {
    fried: [0.86, 0.56, 0.25, 0], friedDark: [0.6, 0.35, 0.14, 0], choc: [0.2, 0.1, 0.05, 0], chocLine: [0.12, 0.06, 0.03, 0],
    sugar: [1, 1, 1, 0.06], cinnamon: [0.45, 0.22, 0.1, 0], core: [1.0, 0.55, 0.15],
  },
  cone: {
    wafer: [0.9, 0.7, 0.4, 0], waferDark: [0.72, 0.48, 0.22, 0], scoopA: [0.72, 0.95, 0.8, 0], scoopB: [1, 0.65, 0.75, 0],
    chip: [0.2, 0.1, 0.05, 0], cherry: [0.82, 0.04, 0.1, 0], stem: [0.35, 0.42, 0.15, 0], core: [0.6, 0.95, 1.0],
  },
  roll: {
    skin: [0.72, 0.45, 0.2, 0], sponge: [0.96, 0.84, 0.6, 0], spongeDark: [0.5, 0.3, 0.14, 0], cream: [1, 0.97, 0.9, 0],
    jam: [0.95, 0.15, 0.3], choc: [0.3, 0.16, 0.08, 0], milkChoc: [0.5, 0.3, 0.16, 0], berry: [0.9, 0.08, 0.15, 0],
    seed: [1, 0.9, 0.4, 0], leaf: [0.2, 0.6, 0.22, 0], sugar: [1, 1, 1, 0.04],
  },
  tart: {
    crust: [0.88, 0.64, 0.32, 0], crustDark: [0.7, 0.45, 0.2, 0], filling: [1.0, 0.85, 0.4, 0],
    blue: [0.2, 0.25, 0.6, 0], rasp: [0.85, 0.15, 0.3, 0], pearl: [1, 0.95, 0.85, 0.06], leaf: [0.2, 0.6, 0.22, 0],
  },
  teacup: {
    porcelain: [0.97, 0.96, 0.94, 0], band: [0.4, 0.6, 0.95, 0], gold: [1, 0.82, 0.35, 0.2], drink: [0.42, 0.22, 0.12, 0],
    dot: [0.95, 0.5, 0.6, 0], cube: [1, 1, 1, 0], mallow: [1, 0.85, 0.9, 0], spoon: [0.8, 0.82, 0.85, 0],
  },
  sundae: {
    glass: [0.8, 0.9, 0.96, 0.04], cream: [1, 0.98, 0.94, 0], scoops: [[1, 0.65, 0.75, 0], [0.72, 0.95, 0.8, 0], [1, 0.95, 0.75, 0]],
    wafer: [0.9, 0.7, 0.4, 0], cherry: [0.82, 0.04, 0.1, 0], choc: [0.25, 0.12, 0.06, 0], stem: [0.35, 0.42, 0.15, 0],
  },
};

function kit(name, overrides) {
  return { ...KITS[name], ...(overrides || {}) };
}

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// Placement helpers

// Frame with +Y along the normal, +Z along `hint` projected onto the tangent plane.
function frameFromNormal(p, n, hint = [0, 0, 1]) {
  let za = v3.sub(hint, v3.scale(n, v3.dot(hint, n)));
  if (v3.len(za) < 1e-3) za = v3.sub([1, 0, 0], v3.scale(n, n[0]));
  za = v3.norm(za);
  const x = v3.cross(n, za);
  return m4.fromBasis(x, n, za, p);
}

// Surface of a lathe (axis z) for placing decorations. Frames are returned
// already multiplied by `base`.
function surface(profile, { sx = 1, sy = 1, base = I, radiusFn = null, twist = 0 } = {}) {
  const H = profile.slice().sort((a, b) => a[1] - b[1]);
  const rAt = (z) => {
    if (z <= H[0][1]) return H[0][0];
    for (let i = 0; i < H.length - 1; i++) {
      if (z <= H[i + 1][1]) {
        const t = (z - H[i][1]) / (H[i + 1][1] - H[i][1] || 1);
        return lerp(H[i][0], H[i + 1][0], t);
      }
    }
    return H[H.length - 1][0];
  };
  return {
    rAt,
    at(th, z, lift = 0) {
      const k = radiusFn ? radiusFn(0, th - twist * z) : 1;
      const r = rAt(z) * k;
      const dr = ((rAt(z + 0.02) - rAt(z - 0.02)) / 0.04) * k;
      const p = [Math.cos(th) * r * sx, Math.sin(th) * r * sy, z];
      const n = v3.norm([Math.cos(th) / sx, Math.sin(th) / sy, -dr]);
      return m4.multiply(base, frameFromNormal(v3.addScaled(p, n, lift), n));
    },
    point(th, z, lift = 0) {
      return m4.transformPoint(this.at(th, z, lift), [0, 0, 0]);
    },
  };
}

function sphereAt(base, c, rx, ry, rz, th, ph, lift = 0) {
  const d = [Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th)];
  const n = v3.norm([d[0] / rx, d[1] / ry, d[2] / rz]);
  const p = [c[0] + d[0] * rx + n[0] * lift, c[1] + d[1] * ry + n[1] * lift, c[2] + d[2] * rz + n[2] * lift];
  return m4.multiply(base, frameFromNormal(p, n));
}

// ---------------------------------------------------------------------------
// Decorations (all placed in a local frame with +Y = surface normal)

function sprinkle(b, F, rng, s = 1) {
  const a = rng() * Math.PI, L = 0.14 * s, r = 0.024 * s;
  const dx = (Math.cos(a) * L) / 2, dz = (Math.sin(a) * L) / 2;
  b.cylinder(F, [-dx, r * 0.7, -dz], [dx, r * 0.7, dz], r, 4, SPRINKLES[Math.floor(rng() * SPRINKLES.length)]);
}

function pearl(b, F, r, c) {
  b.ellipsoid(F, [0, r * 0.45, 0], r, r, r, c, { segs: 6, rings: 4 });
}

function rosette(b, F, r, h, c, ridges = 7) {
  b.lathe(m4.multiply(F, RX), [[r, -0.03], [r * 1.05, h * 0.22], [r * 0.82, h * 0.5], [r * 0.48, h * 0.78], [0, h]], ridges * 2, c, {
    radiusFn: (j) => (j % 2 ? 0.72 : 1), twist: 5, capStart: false, capEnd: false,
  });
}

function berry(b, F, r, c, lumpy = true) {
  b.ellipsoid(F, [0, r * 0.7, 0], r, r * 1.1, r, c, {
    segs: 8, rings: 6, jitter: lumpy ? (x, y, z) => 1 + 0.08 * Math.sin(x * 13 + z * 11) * Math.cos(y * 12) : null,
  });
}

function strawberryHalf(b, F, s, K, rng) {
  b.lathe(m4.multiply(F, RX), [[0.17 * s, -0.02], [0.2 * s, 0.1 * s], [0.15 * s, 0.25 * s], [0.0, 0.36 * s]], 10, K.berry, { capStart: true, capEnd: false });
  for (let i = 0; i < 9; i++) {
    const a = rng() * TAU, h = 0.05 + rng() * 0.22;
    const rr = (0.2 - h * 0.55) * s + 0.005;
    b.box(F, Math.cos(a) * rr, h * s, Math.sin(a) * rr, 0.025, 0.012, 0.025, K.seed);
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.4;
    b.ellipsoid(F, [Math.cos(a) * 0.17 * s, 0.02, Math.sin(a) * 0.17 * s], 0.11 * s, 0.02, 0.05 * s, K.leaf, { segs: 6, rings: 3 });
  }
}

function candle(b, F, color) {
  for (let k = 0; k < 4; k++) b.cylinder(F, [0, k * 0.14, 0], [0, (k + 1) * 0.14, 0], 0.055, 8, k % 2 ? [1, 1, 1, 0] : C4(color));
  b.cylinder(F, [0, 0.56, 0], [0, 0.64, 0], 0.012, 4, [0.1, 0.08, 0.06, 0]);
  b.ellipsoid(F, [0, 0.72, 0], 0.045, 0.1, 0.045, [1.0, 0.72, 0.25, 1.0], { segs: 6, rings: 4 });
}

function drip(b, S, th0, dth, z, n, r, c) {
  for (let k = 0; k < n; k++) {
    const rr = r * (1 - (k / n) * 0.35) + (k === n - 1 ? r * 0.35 : 0);
    b.ellipsoid(S.at(th0 + dth * k, z, -rr * 0.15), [0, 0, 0], rr, rr * 0.5, rr, c, { segs: 6, rings: 4 });
  }
}

// Raised grid lines on both faces of a 'zy' fin polygon.
function waferGrid(b, M, poly, t, color, step = 0.3) {
  const span = (axis, c) => {
    const hits = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], q = poly[(i + 1) % poly.length];
      if ((c - a[axis]) * (c - q[axis]) <= 0 && a[axis] !== q[axis]) {
        hits.push(lerp(a[1 - axis], q[1 - axis], (c - a[axis]) / (q[axis] - a[axis])));
      }
    }
    return hits.length >= 2 ? [Math.min(...hits), Math.max(...hits)] : null;
  };
  const zs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const [z0, z1, y0, y1] = [Math.min(...zs), Math.max(...zs), Math.min(...ys), Math.max(...ys)];
  for (const x of [-t / 2 - 0.01, t / 2 + 0.01]) {
    for (let z = z0 + step * 0.5; z < z1; z += step) {
      const s = span(0, z);
      if (s && s[1] - s[0] > 0.12) b.box(M, x, (s[0] + s[1]) / 2, z, 0.025, s[1] - s[0] - 0.05, 0.035, color);
    }
    for (let y = y0 + step * 0.5; y < y1; y += step) {
      const s = span(1, y);
      if (s && s[1] - s[0] > 0.12) b.box(M, x, y, (s[0] + s[1]) / 2, 0.025, 0.035, s[1] - s[0] - 0.05, color);
    }
  }
}

function stripedStick(b, M, a, c, r, n, c1, c2, segs = 6) {
  for (let k = 0; k < n; k++) {
    b.cylinder(M, v3.lerp(a, c, k / n), v3.lerp(a, c, (k + 1) / n), r, segs, k % 2 ? c2 : c1, { caps: k === 0 || k === n - 1 });
  }
}

// Gumdrop on the inboard side that anchors the energy tether.
function emitter(b, M, tether, hi, rng) {
  b.ellipsoid(M, [0.98, 0.1, -1.2], 0.2, 0.24, 0.22, glow(tether, 0.55), { segs: hi ? 12 : 8, rings: hi ? 7 : 5 });
  if (hi) {
    for (let i = 0; i < 14; i++) {
      const th = rng() * TAU, ph = 0.3 + rng() * 2.2;
      b.box(sphereAt(M, [0.98, 0.1, -1.2], 0.2, 0.24, 0.22, th, ph, 0.005), 0, 0, 0, 0.035, 0.035, 0.035, [1, 1, 1, 0.1]);
    }
  }
}

// ---------------------------------------------------------------------------
// Engine designs

function eclair(b, M, hi, rng, K) {
  const segs = hi ? 32 : 16, sy = 0.82;
  const prof = [[0, -4.15], [0.42, -4.0], [0.7, -3.65], [0.87, -3.15], [0.95, -2.4], [0.97, -0.6], [0.96, 1.2], [0.92, 2.35], [0.83, 2.95], [0.72, 3.28]];
  const top = (j) => Math.sin(((j + 0.5) / segs) * TAU);
  b.lathe(M, prof, segs, (i, j) => {
    if (typeof i !== 'number') return K.pastry;
    const s = top(j);
    if (s > 0.28 && i >= 1 && i <= 7) return K.glaze;
    return s < -0.55 ? K.pastryDark : K.pastry;
  }, { sy, capStart: false, capEnd: false });
  b.disc(M, 0.72, 0.46, 3.28, segs, K.cream, 1, { sy });
  b.disc(M, 0.46, 0, 3.28, segs, glow(K.core), 1, { sy });
  const topFin = [[1.0, 0.62], [3.0, 0.62], [3.3, 1.95], [2.45, 1.95]];
  b.fin(M, topFin, 0.14, K.wafer, 'zy');
  b.fin(M, [[1.4, -0.66], [3.0, -0.66], [3.2, -1.4], [2.55, -1.4]], 0.12, K.choc, 'zy');
  b.cylinder(M, [-0.8, -0.05, 0.5], [-1.78, -0.12, 2.05], 0.1, hi ? 8 : 6, K.choc);
  b.cylinder(M, [-1.78, -0.12, 2.05], [-2.0, -0.13, 2.4], 0.085, hi ? 8 : 6, K.biscuit);
  if (!hi) return;
  const S = surface(prof, { sy, base: M });
  const edge = Math.asin(0.28);
  // icing zig-zag
  const pts = [];
  for (let k = 0; k <= 26; k++) pts.push(S.point(Math.PI / 2 + (k % 2 ? 0.55 : -0.55), -3.05 + k * 0.22, 0.03));
  b.tube(I, pts, 0.028, 5, K.icing);
  // silver dragées along both glaze edges
  for (let z = -3.3; z <= 2.6; z += 0.28) {
    pearl(b, S.at(edge, z), 0.05, K.silver);
    pearl(b, S.at(Math.PI - edge, z), 0.05, K.silver);
  }
  // piped cream with raspberries along the spine
  for (const z of [-2.35, -0.95, 0.45, 1.85]) {
    rosette(b, S.at(Math.PI / 2, z, -0.02), 0.19, 0.3, K.cream);
    berry(b, S.at(Math.PI / 2, z, 0.24), 0.08, K.berry);
  }
  // glaze drips
  for (let k = 0; k < 9; k++) {
    const z = -3.0 + rng() * 5.4;
    const right = rng() < 0.5;
    drip(b, S, right ? edge : Math.PI - edge, right ? -0.09 : 0.09, z, 2 + Math.floor(rng() * 3), 0.06, K.glaze);
  }
  // chocolate shavings on the glaze
  for (let k = 0; k < 18; k++) {
    const F = S.at(edge + 0.2 + rng() * (Math.PI - 2 * edge - 0.4), -3 + rng() * 5.4, 0.012);
    b.box(m4.multiply(F, m4.rotY(rng() * Math.PI)), 0, 0, 0, 0.14, 0.018, 0.05, shade(K.glaze, 0.7));
  }
  waferGrid(b, M, topFin, 0.14, K.waferLine, 0.28);
}

function cupcake(b, M, hi, rng, K) {
  const segs = hi ? 48 : 24;
  const pleat = (j) => (j % 2 ? 0.94 : 1);
  const liner = [[1.03, -0.95], [0.99, 0.4], [0.93, 1.9], [0.87, 3.0], [0.85, 3.28]];
  b.lathe(M, liner, segs, (i, j) => (j % 2 ? shade(K.liner, 0.8) : K.liner), { radiusFn: pleat, capStart: false, capEnd: false });
  b.lathe(M, [[1.0, -0.9], [1.1, -1.05], [1.07, -1.3]], segs, K.sponge, { capStart: false, capEnd: false });
  const fr = [[0, -3.56], [0.18, -3.48], [0.38, -3.25], [0.42, -3.1], [0.6, -2.85], [0.62, -2.7], [0.8, -2.4], [0.8, -2.2], [0.94, -1.95], [0.92, -1.75], [1.08, -1.5], [1.07, -1.3]];
  const ridge = (j, a) => 1 - 0.07 * (0.5 + 0.5 * Math.cos(a * 8));
  b.lathe(M, fr, segs, K.frosting, { radiusFn: ridge, twist: 1.6, capStart: false, capEnd: false });
  b.ellipsoid(M, [0, 0.1, -3.78], 0.3, 0.28, 0.3, K.cherry, { segs: hi ? 14 : 8, rings: hi ? 8 : 5 });
  b.tube(M, [[0, 0.36, -3.78], [0, 0.6, -3.88], [0, 0.76, -4.1]], 0.03, 5, K.stem);
  b.disc(M, 0.85, 0.48, 3.28, segs, K.cakeBase, 1, { radiusFn: pleat });
  b.disc(M, 0.48, 0, 3.28, segs, glow(K.core), 1, { radiusFn: pleat });
  const topFin = [[0.4, 0.75], [2.9, 0.7], [3.25, 1.9], [2.3, 1.95]];
  b.fin(M, topFin, 0.14, K.choc, 'zy');
  b.fin(M, [[1.4, -0.7], [2.9, -0.7], [3.1, -1.35], [2.5, -1.35]], 0.12, K.choc, 'zy');
  stripedStick(b, M, [-0.85, -0.05, 0.3], [-2.0, -0.12, 2.3], 0.09, 7, K.candy1, K.candy2, hi ? 8 : 6);
  if (!hi) return;
  const S = surface(fr, { base: M });
  for (let k = 0; k < 150; k++) sprinkle(b, S.at(rng() * TAU, -3.35 + rng() * 1.95, -0.02), rng);
  candle(b, S.at(Math.PI / 2, -2.05, -0.03), K.candle);
  const L = surface(liner, { base: M });
  for (let k = 0; k < 20; k++) pearl(b, S.at((k / 20) * TAU, -1.38, -0.01), 0.055, K.pearl);
  b.lathe(M, [[1.06, -0.98], [1.07, -0.92], [1.05, -0.88]], segs, shade(K.liner, 0.7), { radiusFn: pleat, capStart: false, capEnd: false });
  void L;
  waferGrid(b, M, topFin, 0.14, shade(K.choc, 0.7), 0.3);
}

function macaron(b, M, hi, rng, K) {
  const segs = hi ? 32 : 16;
  b.cylinder(M, [0, 0, -4.7], [0, 0, 3.0], 0.07, 6, K.stick);
  b.cylinder(M, [0, 0, -4.7], [0, 0, -5.05], 0.07, 6, K.stick, { r2: 0.005 });
  const shells = [];
  const shell = (z0, dir, c) => {
    const p = [[0.08, z0 + dir * 0.5], [0.55, z0 + dir * 0.48], [0.84, z0 + dir * 0.39], [0.95, z0 + dir * 0.27], [0.97, z0 + dir * 0.15]];
    b.lathe(M, p, segs, c, { capStart: false, capEnd: false });
    b.lathe(M, [[0.97, z0 + dir * 0.15], [1.0, z0 + dir * 0.08], [0.93, z0 + dir * 0.03]], segs, shade(c, 0.9), {
      capStart: false, capEnd: false, radiusFn: hi ? (j) => 1 + 0.045 * Math.sin(j * 2.7) * Math.cos(j * 1.3) : null,
    });
    shells.push({ p, c });
  };
  const n = 5, L = 1.28, start = -3.55;
  const fills = [];
  for (let k = 0; k < n; k++) {
    const zc = start + L * (k + 0.5);
    const c = K.shells[k % K.shells.length];
    shell(zc - 0.12, -1, c);
    shell(zc + 0.12, 1, c);
    const f = [[0.93, zc - 0.15], [0.96, zc], [0.93, zc + 0.15]];
    b.lathe(M, f, segs, K.fillings[k % K.fillings.length], { capStart: false, capEnd: false });
    fills.push(f);
  }
  const nose = [[0.62, -3.58], [0.56, -3.8], [0.4, -4.0], [0.2, -4.2], [0, -4.42]];
  b.lathe(M, nose, segs, K.meringue, { radiusFn: (j, a) => 1 - 0.12 * (0.5 + 0.5 * Math.cos(a * 8)), twist: 2.5, capStart: false, capEnd: false });
  b.lathe(M, [[0.5, 2.86], [0.62, 3.05], [0.58, 3.28]], segs, K.meringue, { capStart: false, capEnd: false });
  b.disc(M, 0.58, 0, 3.28, segs, glow(K.core), 1);
  const topFin = [[1.0, 0.85], [2.6, 0.85], [3.0, 2.0], [2.2, 2.0]];
  b.fin(M, topFin, 0.12, K.biscuit, 'zy');
  stripedStick(b, M, [-0.8, -0.1, 0.0], [-2.05, -0.2, 2.1], 0.1, 9, K.biscuit, K.stripe, hi ? 8 : 6);
  if (!hi) return;
  // gold leaf and sprinkles on the shells
  for (const s of shells) {
    const S = surface(s.p, { base: M });
    const zs = s.p.map((q) => q[1]);
    const za = Math.min(...zs), zb = Math.max(...zs);
    for (let k = 0; k < 5; k++) {
      const F = S.at(rng() * TAU, lerp(za, zb, 0.2 + rng() * 0.6), 0.008);
      b.box(m4.multiply(F, m4.rotY(rng() * 3)), 0, 0, 0, 0.09 + rng() * 0.06, 0.008, 0.06, K.gold);
    }
  }
  // crushed pistachio on the filling
  for (const f of fills) {
    const S = surface(f, { base: M });
    for (let k = 0; k < 16; k++) {
      const F = S.at(rng() * TAU, lerp(f[0][1], f[2][1], 0.3 + rng() * 0.4), 0.0);
      b.box(m4.multiply(F, m4.rotY(rng() * 3)), 0, 0.01, 0, 0.05, 0.035, 0.04, K.pistachio);
    }
  }
  waferGrid(b, M, topFin, 0.12, shade(K.biscuit, 0.82), 0.26);
}

function churro(b, M, hi, rng, K) {
  const segs = hi ? 48 : 16, twist = 0.3;
  const star = (j, a) => 0.8 + 0.2 * (0.5 + 0.5 * Math.cos(a * 8));
  const prof = [[0, -4.25], [0.45, -4.05], [0.78, -3.65], [0.95, -3.05], [0.97, -1.7], [0.98, -1.0], [0.96, 1.5], [0.9, 2.8], [0.86, 3.28]];
  b.lathe(M, prof, segs, (i, j) => {
    if (typeof i !== 'number') return K.fried;
    if (i <= 3) return K.choc;
    if (i === 4 && j % 3 === 0) return K.choc;
    return K.fried;
  }, { radiusFn: star, twist, capStart: false, capEnd: false });
  b.disc(M, 0.86, 0.42, 3.28, segs, K.friedDark, 1, { radiusFn: star, twist });
  b.disc(M, 0.42, 0, 3.28, segs, glow(K.core), 1, { radiusFn: star, twist });
  const topFin = [[0.9, 0.7], [3.0, 0.7], [3.3, 1.95], [2.4, 1.95]];
  b.fin(M, topFin, 0.16, K.choc, 'zy');
  b.fin(M, [[1.4, -0.7], [3.0, -0.7], [3.2, -1.4], [2.55, -1.4]], 0.12, K.choc, 'zy');
  b.lathe(m4.multiply(M, m4.chain(m4.translation(-1.45, -0.08, 1.3), m4.rotY(-0.72))), [[0.0, -0.9], [0.1, -0.8], [0.12, 0.9], [0.0, 1.0]], hi ? 16 : 8, K.fried, {
    radiusFn: (j, a) => 0.8 + 0.2 * (0.5 + 0.5 * Math.cos(a * 6)), capStart: false, capEnd: false,
  });
  if (!hi) return;
  const S = surface(prof, { base: M, radiusFn: star, twist });
  for (let k = 0; k < 220; k++) {
    const F = S.at(rng() * TAU, -1.55 + rng() * 4.6, 0.012);
    b.box(m4.multiply(F, m4.rotY(rng() * 3)), 0, 0, 0, 0.04, 0.03, 0.04, K.sugar);
  }
  for (let k = 0; k < 60; k++) {
    const F = S.at(rng() * TAU, -1.55 + rng() * 4.6, 0.006);
    b.box(F, 0, 0, 0, 0.03, 0.012, 0.03, K.cinnamon);
  }
  // chocolate drips trailing back from the dip line
  for (let k = 0; k < 12; k++) {
    const F = S.at(rng() * TAU, -1.62, -0.01);
    const len = 0.15 + rng() * 0.3;
    b.ellipsoid(F, [0, 0, len * 0.7], 0.07, 0.045, len, K.choc, { segs: 6, rings: 4 });
  }
  // chocolate drizzle over the fried section
  const pts = [];
  for (let k = 0; k <= 20; k++) pts.push(S.point(Math.PI / 2 + (k % 2 ? 0.6 : -0.6), -1.3 + k * 0.2, 0.03));
  b.tube(I, pts, 0.03, 5, K.choc);
  waferGrid(b, M, topFin, 0.16, K.chocLine, 0.33);
}

function cone(b, M, hi, rng, K) {
  const segs = hi ? 32 : 16, rings = hi ? 12 : 7, twist = 0.55;
  const coneProf = [];
  for (let k = 0; k <= rings; k++) {
    const t = k / rings;
    coneProf.push([0.98 * t, -4.4 + t * 3.5]);
  }
  b.lathe(M, coneProf, segs, (i, j) => ((i + j) % 2 ? K.wafer : K.waferDark), { twist, capStart: false, capEnd: false });
  b.lathe(M, [[0.95, -0.98], [1.07, -0.92], [1.06, -0.78], [0.94, -0.74]], segs, K.waferDark, { capStart: false, capEnd: false });
  const lumpy = (x, y, z) => 1 + 0.04 * Math.sin(x * 9 + y * 7) * Math.cos(z * 8 + x * 3);
  const A = { c: [0, 0.02, -0.02], rx: 1.1, ry: 1.02, rz: 0.95 };
  const B = { c: [0, 0.0, 1.72], rx: 1.02, ry: 0.96, rz: 0.95 };
  b.ellipsoid(M, A.c, A.rx, A.ry, A.rz, K.scoopA, { segs: hi ? 24 : 12, rings: hi ? 14 : 8, jitter: lumpy });
  b.ellipsoid(M, B.c, B.rx, B.ry, B.rz, K.scoopB, { segs: hi ? 24 : 12, rings: hi ? 14 : 8, jitter: lumpy });
  b.cylinder(M, [0, 0, 2.4], [0, 0, 3.3], 0.42, segs, K.wafer, { caps: false });
  b.disc(M, 0.42, 0.3, 3.3, segs, K.waferDark, 1);
  b.disc(M, 0.3, 0, 3.3, segs, glow(K.core), 1);
  const fan = [[1.4, 0.85], [2.4, 0.9], [3.2, 2.1], [1.8, 2.3]];
  b.fin(M, fan, 0.1, K.wafer, 'zy');
  stripedStick(b, M, [-0.9, 0.1, -0.2], [-2.05, -0.05, 1.0], 0.09, 6, K.wafer, K.waferDark, hi ? 8 : 6);
  if (!hi) return;
  // raised waffle lattice
  const S = surface(coneProf, { base: M });
  for (let k = 2; k < rings; k += 1) {
    const z = coneProf[k][1], r = coneProf[k][0] + 0.012;
    b.lathe(M, [[r, z - 0.018], [r, z + 0.018]], segs, K.waferDark, { twist, capStart: false, capEnd: false });
  }
  for (let j = 0; j < segs; j += 2) {
    const pts = [];
    for (let k = 1; k <= rings; k++) {
      const z = coneProf[k][1];
      pts.push(S.point((j / segs) * TAU + twist * z, z, 0.012));
    }
    b.tube(I, pts, 0.018, 4, K.waferDark, { caps: false });
  }
  // chocolate chips in the front scoop, sprinkles on the back scoop
  for (let k = 0; k < 34; k++) {
    const F = sphereAt(M, A.c, A.rx, A.ry, A.rz, rng() * TAU, 0.25 + rng() * 2.6, -0.02);
    b.lathe(m4.multiply(F, RX), [[0.065, 0], [0.0, 0.09]], 5, K.chip, { capStart: true, capEnd: false });
  }
  for (let k = 0; k < 110; k++) sprinkle(b, sphereAt(M, B.c, B.rx, B.ry, B.rz, rng() * TAU, 0.2 + rng() * 2.4, -0.01), rng);
  // melting drips down the front scoop
  for (let k = 0; k < 7; k++) {
    const th = rng() * TAU;
    for (let q = 0; q < 3; q++) {
      const rr = 0.09 - q * 0.015;
      b.ellipsoid(sphereAt(M, A.c, A.rx, A.ry, A.rz, th, Math.PI / 2 + 0.2 + q * 0.16, -rr * 0.2), [0, 0, 0], rr, rr * 0.5, rr, K.scoopA, { segs: 6, rings: 4 });
    }
  }
  // cherry on top
  const top = sphereAt(M, B.c, B.rx, B.ry, B.rz, 0, 0.15, 0.1);
  b.ellipsoid(top, [0, 0.12, 0], 0.22, 0.2, 0.22, K.cherry, { segs: 12, rings: 7 });
  b.tube(top, [[0, 0.3, 0], [0, 0.5, 0.08], [0, 0.62, 0.25]], 0.025, 5, K.stem);
}

function roll(b, M, hi, rng, K) {
  const segs = hi ? 32 : 18;
  const hull = [[0.92, -3.9], [0.99, -3.75], [1.0, -3.4], [1.0, 2.85], [0.98, 3.15], [0.92, 3.28]];
  b.lathe(M, hull, segs, (i, j) => (Math.sin(((j + 0.5) / segs) * TAU) > -0.2 ? K.skin : shade(K.skin, 0.82)), { capStart: false, capEnd: false });
  b.disc(M, 0.92, 0, -3.9, segs, K.sponge, -1);
  b.disc(M, 0.92, 0, 3.28, segs, K.spongeDark, 1);
  const spiral = (z, facing, color, turns = 3) => {
    const pts = [];
    const n = hi ? 90 : 48;
    for (let k = 0; k <= n; k++) {
      const t = k / n, a = t * turns * TAU, r = 0.07 + 0.8 * t;
      pts.push([Math.cos(a) * r, Math.sin(a) * r, z + facing * 0.012]);
    }
    b.tube(M, pts, hi ? 0.05 : 0.055, hi ? 5 : 4, color);
  };
  spiral(-3.9, -1, K.cream);
  spiral(3.28, 1, glow(K.jam, 0.95));
  const topFin = [[0.8, 0.8], [2.8, 0.8], [3.1, 2.0], [2.2, 2.0]];
  b.fin(M, topFin, 0.14, K.choc, 'zy');
  b.fin(M, [[1.4, -0.8], [2.9, -0.8], [3.1, -1.45], [2.5, -1.45]], 0.12, K.choc, 'zy');
  b.cylinder(M, [-0.85, 0, 0.3], [-2.0, -0.1, 2.0], 0.11, 6, K.milkChoc);
  if (!hi) return;
  const S = surface(hull, { base: M });
  for (const z of [-2.5, -0.7, 1.1]) {
    strawberryHalf(b, S.at(Math.PI / 2, z, -0.03), 1.3, K, rng);
  }
  for (const z of [-1.6, 0.2, 2.0]) rosette(b, S.at(Math.PI / 2, z, -0.02), 0.2, 0.32, K.cream);
  for (let k = 0; k < 6; k++) {
    const F = S.at(Math.PI / 2 + (k % 2 ? 0.45 : -0.45), -2.6 + k * 0.75, 0.01);
    b.ellipsoid(m4.multiply(F, m4.rotY(0.6)), [0, 0.02, 0], 0.16, 0.02, 0.07, K.leaf, { segs: 6, rings: 3 });
  }
  for (let k = 0; k < 140; k++) {
    const F = S.at(0.2 + rng() * (Math.PI - 0.4), -3.6 + rng() * 6.6, 0.004);
    b.box(F, 0, 0, 0, 0.035, 0.01, 0.035, K.sugar);
  }
  waferGrid(b, M, topFin, 0.14, shade(K.choc, 0.65), 0.34);
}

const ENGINES = { eclair, cupcake, macaron, churro, cone, roll };

// ---------------------------------------------------------------------------
// Cockpits (open bowls; the pilot sits at the origin, facing -Z)

function tart(b, hi, rng, K) {
  const segs = hi ? 56 : 28, o = { sy: 1.5 };
  const flute = (j) => (j % 2 ? 0.955 : 1);
  b.disc(RX, 0.74, 0, -0.45, segs, K.crustDark, -1, { ...o, radiusFn: flute });
  b.lathe(RX, [[0.74, -0.45], [0.88, -0.38], [1.0, 0.12], [1.04, 0.3]], segs, K.crust, { ...o, radiusFn: flute, capStart: false, capEnd: false });
  b.lathe(RX, [[1.04, 0.3], [0.9, 0.36]], segs, shade(K.crust, 1.08), { ...o, radiusFn: flute, capStart: false, capEnd: false, ref: [0, 0, -0.7] });
  b.lathe(RX, [[0.9, 0.36], [0.86, 0.16]], segs, K.crust, { ...o, radiusFn: flute, capStart: false, capEnd: false, invert: true });
  b.disc(RX, 0.86, 0, 0.16, segs, K.filling, 1, { ...o, radiusFn: flute });
  if (!hi) return;
  for (let k = 0; k < 18; k++) {
    const a = rng() * TAU, r = 0.56 + rng() * 0.24;
    const p = [Math.cos(a) * r, 0.16, Math.sin(a) * r * 1.5];
    const F = m4.translation(p[0], p[1], p[2]);
    if (rng() < 0.5) berry(b, F, 0.075, K.blue, false);
    else berry(b, F, 0.085, K.rasp, true);
  }
  for (let k = 0; k < 4; k++) {
    const a = rng() * TAU;
    b.ellipsoid(m4.multiply(m4.translation(Math.cos(a) * 0.7, 0.19, Math.sin(a) * 1.05), m4.rotY(a)), [0, 0, 0], 0.13, 0.02, 0.06, K.leaf, { segs: 6, rings: 3 });
  }
  for (let k = 0; k < 28; k++) {
    const a = (k / 28) * TAU;
    pearl(b, m4.translation(Math.cos(a) * 0.97, 0.33, Math.sin(a) * 0.97 * 1.5), 0.045, K.pearl);
  }
}

function teacup(b, hi, rng, K) {
  const segs = hi ? 40 : 20, o = { sy: 1.4 };
  b.ellipsoid(I, [0, -0.52, 0], 1.45, 0.1, 1.45 * 1.4, (i) => (i === 3 ? K.band : K.porcelain), { segs, rings: 6 });
  const cup = [[0.6, -0.45], [0.8, -0.38], [0.98, -0.08], [1.06, 0.24], [1.08, 0.42]];
  b.lathe(RX, cup, segs, (i) => (i === 2 ? K.band : K.porcelain), { ...o, capStart: false, capEnd: false });
  b.lathe(RX, [[1.08, 0.42], [1.0, 0.45]], segs, K.gold, { ...o, capStart: false, capEnd: false, ref: [0, 0, -0.6] });
  b.lathe(RX, [[1.0, 0.45], [0.95, 0.22]], segs, K.porcelain, { ...o, capStart: false, capEnd: false, invert: true });
  b.disc(RX, 0.95, 0, 0.22, segs, K.drink, 1, o);
  b.disc(RX, 0.6, 0, -0.45, segs, K.porcelain, -1, o);
  const handle = [];
  for (let k = 0; k <= 10; k++) {
    const a = -Math.PI / 2 + (k / 10) * Math.PI;
    handle.push([0, 0.03 + Math.sin(a) * 0.3, 1.42 + Math.cos(a) * 0.38]);
  }
  b.tube(I, handle, 0.075, hi ? 8 : 6, K.porcelain);
  if (!hi) return;
  const S = surface(cup, { sy: 1.4, base: RX });
  for (let k = 0; k < 26; k++) {
    const F = S.at((k / 13) * Math.PI + (k % 2) * 0.24, k % 2 ? 0.05 : 0.3, 0.004);
    b.ellipsoid(F, [0, 0, 0], 0.06, 0.008, 0.06, K.dot, { segs: 8, rings: 2 });
  }
  for (let k = 0; k < 3; k++) {
    const a = 0.6 + k * 0.5;
    b.box(m4.multiply(m4.translation(Math.cos(a) * 1.2, -0.36, -Math.sin(a) * 1.2 * 1.3), m4.rotY(rng())), 0, 0, 0, 0.16, 0.16, 0.16, K.cube);
  }
  b.tube(I, [[0.35, 0.2, -0.6], [0.75, 0.7, -1.05]], 0.03, 6, K.spoon);
  b.ellipsoid(I, [0.3, 0.17, -0.55], 0.12, 0.04, 0.16, K.spoon, { segs: 8, rings: 4 });
  for (let k = 0; k < 7; k++) {
    const a = rng() * TAU, r = 0.55 + rng() * 0.3;
    b.cylinder(I, [Math.cos(a) * r, 0.21, Math.sin(a) * r * 1.4], [Math.cos(a) * r, 0.3, Math.sin(a) * r * 1.4], 0.07, 8, k % 2 ? K.mallow : K.cube);
  }
}

function sundae(b, hi, rng, K) {
  const segs = hi ? 40 : 20, o = { sy: 1.45 };
  b.lathe(RX, [[0.45, -0.3], [0.8, -0.2], [1.0, 0.05], [1.08, 0.35]], segs, K.glass, { ...o, capStart: false, capEnd: false });
  b.lathe(RX, [[1.08, 0.35], [1.02, 0.38]], segs, K.glass, { ...o, capStart: false, capEnd: false, ref: [0, 0, -0.6] });
  b.lathe(RX, [[1.02, 0.38], [0.96, 0.2]], segs, K.glass, { ...o, capStart: false, capEnd: false, invert: true });
  b.disc(RX, 0.96, 0, 0.2, segs, K.cream, 1, o);
  b.lathe(RX, [[0.45, -0.3], [0.14, -0.36], [0.12, -0.44], [0.75, -0.52], [0.78, -0.58]], segs, K.glass, { ...o, capStart: false, capEnd: false });
  b.disc(RX, 0.78, 0, -0.58, segs, K.glass, -1, o);
  const scoopAt = [-0.9, 0.9, -2.6, 2.6, 0];
  scoopAt.forEach((a, k) => {
    const p = [Math.sin(a) * 0.72, 0.3, -Math.cos(a) * 0.72 * 1.45];
    b.ellipsoid(I, p, 0.32, 0.27, 0.32, K.scoops[k % K.scoops.length], {
      segs: hi ? 14 : 9, rings: hi ? 8 : 5, jitter: (x, y, z) => 1 + 0.06 * Math.sin(x * 9 + z * 7),
    });
  });
  if (!hi) return;
  b.box(m4.multiply(m4.translation(-0.6, 0.6, 0.6), m4.rotZ(0.35)), 0, 0, 0, 0.12, 0.7, 0.32, K.wafer);
  for (let k = 0; k < 5; k++) b.box(m4.multiply(m4.translation(-0.6, 0.6, 0.6), m4.rotZ(0.35)), 0.065, -0.28 + k * 0.14, 0, 0.01, 0.02, 0.3, shade(K.wafer, 0.8));
  b.ellipsoid(I, [0, 0.62, -1.06], 0.14, 0.13, 0.14, K.cherry, { segs: 10, rings: 6 });
  b.tube(I, [[0, 0.74, -1.06], [0, 0.9, -1.0], [0, 1.0, -0.85]], 0.02, 5, K.stem);
  for (let k = 0; k < 70; k++) {
    const s = scoopAt[k % scoopAt.length];
    const c = [Math.sin(s) * 0.72, 0.3, -Math.cos(s) * 0.72 * 1.45];
    sprinkle(b, sphereAt(I, c, 0.32, 0.27, 0.32, rng() * TAU, rng() * 1.4, -0.005), rng, 0.8);
  }
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * TAU + rng() * 0.3;
    for (let q = 0; q < 3; q++) {
      const r = 1.09 - q * 0.02, y = 0.34 - q * 0.11;
      b.ellipsoid(I, [Math.cos(a) * r, y, Math.sin(a) * r * 1.45], 0.06 - q * 0.01, 0.06, 0.06 - q * 0.01, K.choc, { segs: 6, rings: 4 });
    }
  }
}

const COCKPITS = { tart, teacup, sundae };

// ---------------------------------------------------------------------------
// Chicken pilots

// Caricature chickens: a small bean body on a skinny S-curved neck, a big
// head with huge googly eyes, heavy lids, chunky brows and an oversized
// beak. B.face sets the expression:
//   eyes [l, r] eye size multipliers      pupils [[x, y], [x, y]] gaze (rad)
//   pupil  pupil size (fraction of eye)    lids [l, r] 0 open .. 1 shut
//   lidTilt  + = angry slant, - = droopy   brow  + = scowl, - = raised
//   beakOpen 0..1   tongue   lashes   headTilt (rad)   headTurn (rad)
//   headScale  bodyScale  neckLen  combFlop (rad, comb flops sideways)
const FACE = {
  eyes: [1, 1], pupils: [[0, 0], [0, 0]], pupil: 0.32, lids: [0.2, 0.2], lidTilt: 0, brow: 0,
  beakOpen: 0.15, tongue: false, lashes: false, headTilt: 0, headTurn: 0,
  headScale: 1, bodyScale: 1, neckLen: 1, combFlop: 0.35,
};

// Pass headBuilder to get the head (and everything on it) as a separate mesh
// that can be turned about the returned head centre.
function chicken(b, B, hi, rng, { levers = true, goggles = true, headBuilder = null } = {}) {
  const F = { ...FACE, ...(B.face || {}) };
  const segs = hi ? 16 : 10, rings = hi ? 10 : 7;
  const body = C4(B.body), alt = C4(B.pattern || B.body);
  const bodyCol = B.barred ? (i) => (typeof i === 'number' && i % 2 ? alt : body) : body;
  const fluff = B.fluffy ? (x, y, z) => 1 + 0.1 * Math.sin(x * 11 + z * 7) * Math.cos(y * 9 + x * 4) : null;
  const tail = C4(B.tail || B.body);
  const comb = C4(B.combColor);
  const beak = C4(B.beak);
  const big = B.rooster ? 1.35 : 1;

  // --- body: a squat bean, a little pot-bellied
  const bs = F.bodyScale;
  b.ellipsoid(I, [0, 0.26 * bs, 0.12], 0.4 * bs, 0.38 * bs, 0.46 * bs, bodyCol, { segs, rings, jitter: fluff });
  b.ellipsoid(I, [0, 0.2 * bs, -0.12 * bs], 0.3 * bs, 0.26 * bs, 0.24 * bs, bodyCol, { segs, rings, jitter: fluff }); // belly

  // --- neck: skinny S-curve up to an oversized head
  const nl = F.neckLen;
  const neckBase = [0, 0.48 * bs, -0.02];
  const headC = [Math.sin(F.headTilt) * 0.12, neckBase[1] + 0.72 * nl, -0.26];
  const neckPts = [];
  for (let k = 0; k <= 6; k++) {
    const t = k / 6;
    neckPts.push([
      headC[0] * t * t,
      lerp(neckBase[1], headC[1] - 0.2, t),
      lerp(neckBase[2], headC[2] + 0.05, t) + Math.sin(t * Math.PI) * 0.12 * nl,
    ]);
  }
  b.tube(I, neckPts, 0.085, hi ? 8 : 6, bodyCol);
  if (B.fluffy) b.ellipsoid(I, [0, neckBase[1] + 0.05, -0.02], 0.2, 0.14, 0.2, bodyCol, { segs: 8, rings: 5, jitter: fluff }); // ruff

  // --- head (all face parts are placed in head space so tilts carry them)
  const hr = 0.36 * F.headScale * (B.fluffy ? 1.06 : 1);
  const hb = headBuilder || b;
  const H = m4.chain(m4.translation(...headC), m4.rotY(F.headTurn), m4.rotZ(F.headTilt));
  const hp = (x, y, z) => [x * hr, y * hr, z * hr]; // head-relative, in head radii
  hb.ellipsoid(H, [0, 0, 0], hr, hr * 1.1, hr * 1.02, bodyCol, { segs, rings, jitter: fluff });

  // eyes: big googly spheres set close on the front of the face
  const eyeR = (s) => 0.44 * hr * F.eyes[s < 0 ? 0 : 1];
  for (const s of [-1, 1]) {
    const i = s < 0 ? 0 : 1;
    const er = eyeR(s);
    const ec = hp(s * 0.4, 0.22, -0.72);
    hb.ellipsoid(H, ec, er, er * 1.08, er, [1, 1, 0.97, 0.12], { segs: hi ? 14 : 10, rings: hi ? 10 : 7 });
    // pupil on the surface, aimed by the gaze angles
    const [gx, gy] = F.pupils[i];
    const dir = v3.norm([Math.sin(gx), Math.sin(gy), -Math.cos(gx) * Math.cos(gy)]);
    const pr = er * F.pupil;
    const pc = v3.addScaled(ec, dir, er - pr * 0.35);
    hb.ellipsoid(m4.multiply(H, frameFromNormal(pc, dir)), [0, 0, 0], pr, pr, pr * 0.5, [0.04, 0.03, 0.05, 0], { segs: hi ? 10 : 7, rings: hi ? 6 : 4 });
    if (hi) hb.ellipsoid(H, v3.addScaled(v3.addScaled(pc, dir, pr * 0.3), [s * 0.3, 0.6, 0], pr * 0.45), pr * 0.28, pr * 0.28, pr * 0.2, [1, 1, 1, 0.4], { segs: 5, rings: 3 });
    // upper lid: a flattened shell of feathers sliding down over the eye
    const lid = F.lids[i];
    if (lid > 0.02) {
      const L = m4.chain(H, m4.translation(...ec), m4.rotZ(s * F.lidTilt), m4.translation(0, er * (1.02 - lid * 1.1), -er * 0.05));
      hb.ellipsoid(L, [0, 0, 0], er * 1.1, er * 0.62, er * 1.1, body, { segs: hi ? 12 : 8, rings: hi ? 6 : 4 });
      if (F.lashes && hi) {
        for (let k = -1; k <= 1; k++) {
          const lx = er * 0.55 * k * s, ly = -er * 0.35, lz = -er * 0.85;
          hb.cylinder(L, [lx, ly, lz], [lx * 1.4 + s * er * 0.25, ly + er * 0.45, lz - er * 0.15], er * 0.06, 4, [0.08, 0.05, 0.08, 0], { r2: er * 0.02 });
        }
      }
    }
    // chunky brow
    const browC = shade(B.browColor ? C4(B.browColor) : (B.barred ? alt : shade(body, 0.55)), 1);
    const by = 0.22 * hr + er * 1.18 + 0.03;
    const BM = m4.chain(H, m4.translation(s * 0.4 * hr, by, -0.72 * hr - er * 0.35), m4.rotZ(s * F.brow * 0.7));
    hb.box(BM, 0, 0, 0, er * 1.5, er * 0.32, er * 0.5, browC);
  }

  // beak: big, hooked, can hang open
  const bl = 0.62 * hr * (B.beakLen || 1);
  const beakBase = hp(0, -0.12, -0.86);
  const upper = m4.chain(H, m4.translation(...beakBase), m4.rotX(-0.12));
  hb.lathe(upper, [[0.26 * hr, 0.05], [0.24 * hr, -bl * 0.3], [0.15 * hr, -bl * 0.75], [0.0, -bl]], hi ? 12 : 8, beak, { sy: 0.62, capStart: true, capEnd: false });
  hb.ellipsoid(upper, [0, -0.07 * hr, -bl * 0.95], 0.07 * hr, 0.12 * hr, 0.08 * hr, shade(beak, 0.9), { segs: 6, rings: 4 }); // hook
  const open = F.beakOpen * 0.7;
  const lower = m4.chain(H, m4.translation(beakBase[0], beakBase[1] - 0.1 * hr, beakBase[2] + 0.04 * hr), m4.rotX(-0.2 - open));
  hb.lathe(lower, [[0.2 * hr, 0.04], [0.17 * hr, -bl * 0.35], [0.0, -bl * 0.72]], hi ? 10 : 7, shade(beak, 0.85), { sy: 0.45, capStart: true, capEnd: false });
  if (F.beakOpen > 0.15) {
    // mouth and tongue showing through the gap
    hb.ellipsoid(H, hp(0, -0.24, -0.92), 0.17 * hr, 0.12 * hr * (0.5 + F.beakOpen), 0.2 * hr, [0.5, 0.08, 0.14, 0], { segs: 8, rings: 5 });
    if (F.tongue) hb.ellipsoid(m4.chain(lower, m4.rotX(0.15)), [0, 0.02 * hr, -bl * 0.75], 0.1 * hr, 0.04 * hr, 0.2 * hr, [1, 0.45, 0.6, 0], { segs: 8, rings: 4 });
  }

  // comb: oversized lobes that flop over to one side
  const CM = m4.chain(H, m4.translation(0, hr * 0.92, -hr * 0.1), m4.rotZ(F.combFlop * (B.rooster ? 1 : 0.7)));
  if (B.comb === 'single') {
    const n = hi ? 6 : 4;
    for (let k = 0; k < n; k++) {
      const t = k / (n - 1);
      const r = (0.07 + 0.06 * Math.sin(t * Math.PI)) * big * F.headScale;
      hb.ellipsoid(CM, [0, r * 0.7, -hr * 0.55 + t * hr * 1.15], 0.035 * F.headScale, r * 1.35, r * 0.8, comb, { segs: 7, rings: 5 });
    }
  } else if (B.comb === 'walnut') {
    hb.ellipsoid(CM, [0, 0.02, -hr * 0.35], 0.1, 0.07, 0.1, comb, { segs: 8, rings: 5, jitter: (x, y, z) => 1 + 0.18 * Math.sin(x * 20 + z * 17) });
  } else if (B.comb === 'v') {
    for (const s of [-1, 1]) hb.cylinder(CM, [s * 0.03, 0, -hr * 0.4], [s * 0.12, 0.15, -hr * 0.55], 0.04, 5, comb, { r2: 0.01 });
  }

  // wattles: long and dangly
  for (const s of [-1, 1]) {
    hb.ellipsoid(H, hp(s * 0.1, -0.62 - (big - 1) * 0.2, -0.78), 0.06 * F.headScale, 0.14 * big * F.headScale, 0.06 * F.headScale, comb, { segs: 7, rings: 5 });
    hb.ellipsoid(H, hp(s * 0.95, -0.05, 0.05), 0.03, 0.07, 0.05, C4(B.earlobe || B.combColor), { segs: 6, rings: 3 });
  }

  // racing goggles pushed up on the forehead
  if (goggles) {
    const gy = hr * 0.62;
    hb.lathe(m4.chain(H, m4.translation(0, gy, 0), RX, m4.rotX(0.2)), [[hr * 0.86, -0.04], [hr * 0.86, 0.04]], hi ? 16 : 10, [0.28, 0.12, 0.3, 0], { sy: 1.05, capStart: false, capEnd: false });
    for (const s of [-1, 1]) {
      const p = [s * 0.17 * F.headScale, gy + 0.04, -hr * 0.72];
      hb.cylinder(H, p, [p[0], p[1] + 0.06, p[2] - 0.06], 0.09 * F.headScale, hi ? 12 : 8, [0.95, 0.75, 0.3, 0.08], { caps: false });
      hb.disc(m4.chain(H, m4.translation(p[0], p[1] + 0.06, p[2] - 0.06), m4.rotX(0.75)), 0.08 * F.headScale, 0, 0, hi ? 12 : 8, [0.5, 0.85, 1.0, 0.35], -1);
    }
  }

  // crests
  if (B.crestStyle === 'pompom') {
    const c = [0, hr * 0.85, hr * 0.05];
    if (hi) {
      for (let k = 0; k < 56; k++) {
        const th = rng() * TAU, ph = rng() * 1.6;
        const d = [Math.sin(ph) * Math.cos(th), Math.cos(ph) * 0.9 + 0.1, Math.sin(ph) * Math.sin(th) - 0.25];
        const n = v3.norm(d);
        hb.ellipsoid(m4.multiply(H, frameFromNormal(v3.addScaled(c, n, hr * 0.5), n)), [0, 0, 0], 0.05, 0.26, 0.05, C4(B.crest), { segs: 5, rings: 4 });
      }
    } else {
      hb.ellipsoid(H, c, hr * 0.95, hr * 0.8, hr * 0.95, C4(B.crest), { segs: 10, rings: 7, jitter: (x, y, z) => 1 + 0.14 * Math.sin(x * 13 + y * 11 + z * 9) });
    }
  } else if (B.crestStyle === 'puff') {
    hb.ellipsoid(H, [0, hr * 0.85, hr * 0.15], hr * 0.7, hr * 0.55, hr * 0.75, C4(B.crest), { segs, rings, jitter: (x, y, z) => 1 + 0.16 * Math.sin(x * 15 + y * 9 + z * 12) });
  }

  // scrawny wings reaching for the controls
  for (const s of [-1, 1]) {
    const W = m4.chain(m4.translation(s * 0.38 * bs, 0.34 * bs, 0.02), m4.rotZ(s * 0.25), m4.rotX(0.35));
    b.ellipsoid(W, [0, 0, -0.08], 0.08, 0.24, 0.34, bodyCol, { segs: hi ? 10 : 7, rings: hi ? 6 : 4, jitter: fluff });
    if (hi) {
      for (let k = 0; k < 3; k++) {
        b.ellipsoid(m4.chain(W, m4.translation(0, -0.16 + k * 0.05, -0.38 - k * 0.03), m4.rotX(-0.4)), [0, 0, 0], 0.035, 0.035, 0.12, B.barred && k % 2 ? alt : body, { segs: 5, rings: 3 });
      }
    }
  }

  // tail: spiky fan
  const tn = B.rooster ? (hi ? 6 : 4) : (hi ? 4 : 3);
  for (let k = 0; k < tn; k++) {
    const t = tn === 1 ? 0.5 : k / (tn - 1);
    const fan = (t - 0.5) * 1.2;
    const len = (B.rooster ? 0.95 : 0.5) * (0.85 + 0.3 * Math.sin(t * Math.PI));
    const p0 = [Math.sin(fan) * 0.1, 0.42 * bs, 0.48 * bs];
    const p1 = [Math.sin(fan) * len * 0.5, p0[1] + len * 0.75, p0[2] + len * 0.35];
    const p2 = [Math.sin(fan) * len * 0.75, p0[1] + len * 0.95, p0[2] + len * 0.75];
    const col = B.barred && k % 2 ? alt : k % 2 ? shade(tail, 1.25) : tail;
    b.cylinder(I, p0, p1, 0.07, 5, col, { r2: 0.05, caps: true });
    b.cylinder(I, p1, p2, 0.05, 5, col, { r2: 0.005, caps: true });
  }

  // controls: two candy-cane levers
  if (hi && levers) {
    for (const s of [-1, 1]) {
      stripedStick(b, I, [s * 0.32, 0.12, -0.5], [s * 0.36, 0.62, -0.62], 0.035, 5, [1, 1, 1, 0], [0.9, 0.1, 0.15, 0], 6);
      b.ellipsoid(I, [s * 0.36, 0.66, -0.63], 0.06, 0.06, 0.06, [0.9, 0.1, 0.15, 0.1], { segs: 6, rings: 4 });
    }
  }
  return headC;
}

// ---------------------------------------------------------------------------

export function buildRacerModels(def, hi = false) {
  const seed = hashString(def.name);
  const buildEngine = (side) => {
    const b = new MeshBuilder();
    const rng = mulberry32(seed); // same seed both sides -> symmetric decoration
    const M = side > 0 ? m4.scaling(-1, 1, 1) : I;
    const make = ENGINES[def.ship] || eclair;
    make(b, M, hi, rng, kit(def.ship, def.kit));
    emitter(b, M, def.colors.tether, hi, rng);
    return b.data();
  };
  const cb = new MeshBuilder();
  const crng = mulberry32(seed ^ 0x9e3779b9);
  (COCKPITS[def.cockpit] || tart)(cb, hi, crng, kit(def.cockpit, def.cockpitKit));
  // candy-cane cable hooks at the front of the bowl
  for (const s of [-1, 1]) {
    stripedStick(cb, I, [s * 0.55, 0.2, -1.2], [s * 0.55, 0.45, -1.45], 0.045, 4, [1, 1, 1, 0], [0.9, 0.1, 0.15, 0], hi ? 6 : 4);
  }
  chicken(cb, def.breed, hi, crng);
  return { engineL: buildEngine(-1), engineR: buildEngine(1), cockpit: cb.data() };
}

// --- Reuse for scenery -------------------------------------------------------

// One dessert engine shape (left-hand version) as mesh data, for giant props.
export function buildDessertShape(name, hi = true, seed = 7, kitOverrides) {
  const b = new MeshBuilder();
  (ENGINES[name] || eclair)(b, I, hi, mulberry32(seed), kit(name, kitOverrides));
  return b.data();
}

// A standing chicken with its head as a separate mesh, for animated giants.
// legSegs = 0 leaves the legs off (the caller builds its own).
export function buildChickenParts(breed, hi = true, seed = 3, legSegs = 6, stance = 1) {
  const b = new MeshBuilder(), hb = new MeshBuilder();
  const headCentre = chicken(b, breed, hi, mulberry32(seed), { levers: false, goggles: false, headBuilder: hb });
  if (legSegs > 0) standingLegs(b, legSegs, stance);
  return { body: b.data(), head: hb.data(), headCentre };
}

// A chicken (pilot pose, ~1.4 m tall, facing -Z) as mesh data.
export function buildChicken(breed, hi = true, seed = 3, opts = { levers: false, goggles: false }) {
  const b = new MeshBuilder();
  chicken(b, breed, hi, mulberry32(seed), opts);
  standingLegs(b);
  return b.data();
}

function standingLegs(b, segs = 6, stance = 1) {
  // skinny knobbly legs and oversized feet so it can stand
  const leg = [0.98, 0.66, 0.18, 0];
  for (const sx of [-0.16 * stance, 0.16 * stance]) {
    const knee = [sx * 1.15, -0.2, 0.0];
    b.cylinder(I, [sx, 0.02, 0.1], knee, 0.035, segs, leg);
    b.ellipsoid(I, knee, 0.05, 0.05, 0.05, leg, { segs, rings: Math.max(4, segs >> 1) });
    b.cylinder(I, knee, [sx, -0.42, 0.06], 0.03, segs, leg);
    for (const a of [-0.55, 0, 0.55]) b.cylinder(I, [sx, -0.42, 0.06], [sx + Math.sin(a) * 0.3, -0.45, 0.06 - Math.cos(a) * 0.32], 0.035, Math.max(5, segs >> 1), leg, { r2: 0.02 });
    b.cylinder(I, [sx, -0.42, 0.06], [sx, -0.45, 0.24], 0.03, Math.max(4, segs >> 1), leg);
  }
}
