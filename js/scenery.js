import { clamp, lerp, smoothstep, m4, v3, TAU } from './math.js';
import { MeshBuilder } from './meshbuilder.js';
import { Terrain, FROST } from './terrain.js';
import { buildChicken } from './models.js';

// Sugarcoop Valley scenery: candy forests, giant desserts, a chicken farm and
// landmarks. Everything here uses the object shader (vertex alpha = emissive)
// and is built as plain mesh data.

const RX = m4.rotX(-Math.PI / 2); // lathe axis (local z) -> up
const C = (r, g, b, e = 0) => [r, g, b, e];
const shade = (c, k) => [clamp(c[0] * k, 0, 1), clamp(c[1] * k, 0, 1), clamp(c[2] * k, 0, 1), c[3] ?? 0];

const CANDY = [C(1, 0.32, 0.45), C(0.35, 0.72, 1), C(1, 0.82, 0.2), C(0.5, 0.9, 0.45), C(0.78, 0.45, 1), C(1, 0.55, 0.2)];
const SPRINKLE = [C(1, 0.3, 0.42, 0.1), C(0.3, 0.7, 1, 0.1), C(1, 0.86, 0.2, 0.1), C(0.45, 0.9, 0.4, 0.1), C(0.82, 0.45, 1, 0.1), C(1, 1, 1, 0.05)];
const WHITE = C(0.98, 0.97, 0.95);
const RED = C(0.88, 0.1, 0.16);
const STRAW = C(0.92, 0.75, 0.35), STRAW_D = C(0.72, 0.52, 0.22);
const BARN_RED = C(0.68, 0.12, 0.1), TRIM = C(0.96, 0.94, 0.9), WOOD = C(0.55, 0.38, 0.22), ROOF = C(0.32, 0.22, 0.2);
const WAFER = C(0.92, 0.72, 0.42), WAFER_D = C(0.72, 0.5, 0.25);
const pick = (arr, rng) => arr[Math.floor(rng() * arr.length) % arr.length];
const place = (x, y, z, rotY = 0, s = 1) => m4.chain(m4.translation(x, y, z), m4.rotY(rotY), m4.scaling(s, s, s));

// ---------------------------------------------------------------------------
// Individual props, built around a local origin on the ground, +Y up.

function lollipop(b, M, rng) {
  const H = 7 + rng() * 5, R = 2.2 + rng() * 1.6;
  b.cylinder(M, [0, -1, 0], [0, H, 0], 0.22, 8, WHITE);
  const c1 = pick(CANDY, rng), c2 = rng() < 0.5 ? WHITE : pick(CANDY, rng);
  const disc = m4.chain(M, m4.translation(0, H + R * 0.85, 0));
  const rings = [];
  const prof = [];
  for (let k = 0; k <= 5; k++) prof.push([(k / 5) * R, -0.35 - 0.1 * Math.sin((k / 5) * Math.PI)]);
  prof.push([R, 0.35]);
  for (let k = 4; k >= 0; k--) prof.push([(k / 5) * R, 0.35 + 0.1 * Math.sin((k / 5) * Math.PI)]);
  void rings;
  b.lathe(disc, prof, 24, (i, j) => {
    if (typeof i !== 'number') return c1;
    const ring = i <= 5 ? i : 11 - i;
    return (j + ring * 3) % 8 < 4 ? glowy(c1) : glowy(c2);
  }, { capStart: false, capEnd: false });
  b.torus(disc, R + 0.08, 0.2, 24, 6, shade(c1, 0.85));
}

const glowy = (c) => [c[0], c[1], c[2], 0.08];

function candyCane(b, M, rng, H = 9 + rng() * 6) {
  const Rh = 1.6 + rng() * 0.6, r = 0.42;
  const pts = [];
  for (let y = -1; y < H; y += 0.9) pts.push([0, y, 0]);
  for (let k = 0; k <= 10; k++) {
    const t = (k / 10) * Math.PI;
    pts.push([Rh - Rh * Math.cos(t), H + Rh * Math.sin(t), 0]);
  }
  pts.push([2 * Rh, H - 1.2, 0]);
  const alt = rng() < 0.3 ? C(0.25, 0.7, 0.35) : RED;
  for (let i = 0; i < pts.length - 1; i++) b.cylinder(M, pts[i], pts[i + 1], r, 8, i % 2 ? WHITE : alt, { caps: i === 0 || i === pts.length - 2 });
}

function gumdrop(b, M, rng) {
  const c = pick(CANDY, rng);
  const s = 1.2 + rng() * 1.6;
  b.lathe(m4.chain(M, m4.scaling(s, s, s), RX), [[1.25, -0.2], [1.25, 0.15], [1.15, 0.9], [0.85, 1.55], [0.45, 1.85], [0, 1.95]], 12, (i, j) => ((i + j) % 3 ? [c[0], c[1], c[2], 0.06] : [Math.min(1, c[0] * 1.15), Math.min(1, c[1] * 1.15), Math.min(1, c[2] * 1.15), 0.12]), { capStart: false, capEnd: true });
}

function cottonCandyTree(b, M, rng) {
  const H = 5 + rng() * 4;
  b.lathe(m4.chain(M, RX), [[0.9, -0.5], [0.12, H]], 10, (i, j) => (j % 2 ? WHITE : C(0.6, 0.8, 1)), { capStart: true, capEnd: false });
  const pinks = [C(1, 0.72, 0.85), C(0.75, 0.85, 1), C(1, 0.82, 0.9), C(0.85, 0.78, 1)];
  const c = pick(pinks, rng);
  const R = 3.5 + rng() * 2.5;
  const lumpy = (x, y, z) => 1 + 0.12 * Math.sin(x * 6 + z * 5) * Math.cos(y * 7 + x * 3);
  b.ellipsoid(M, [0, H + R * 0.7, 0], R, R * 0.85, R, c, { segs: 12, rings: 8, jitter: lumpy });
  for (let k = 0; k < 3; k++) {
    const a = rng() * TAU, rr = R * (0.45 + rng() * 0.25);
    b.ellipsoid(M, [Math.cos(a) * R * 0.7, H + R * (0.5 + rng() * 0.6), Math.sin(a) * R * 0.7], rr, rr * 0.85, rr, c, { segs: 9, rings: 6, jitter: lumpy });
  }
}

function cookie(b, M, rng) {
  const R = 2 + rng() * 4.5, t = R * 0.22;
  const dough = rng() < 0.75 ? C(0.86, 0.64, 0.38) : C(0.36, 0.2, 0.11);
  const chip = dough[0] > 0.5 ? C(0.25, 0.13, 0.07) : C(0.97, 0.95, 0.9);
  const tilt = m4.chain(M, m4.rotX((rng() - 0.5) * 0.5), m4.rotZ((rng() - 0.5) * 0.5));
  b.lathe(m4.chain(tilt, RX), [[R * 0.92, -t * 0.3], [R, t * 0.25], [R * 0.95, t * 0.75], [R * 0.6, t * 1.0], [0, t * 1.05]], 14, (i, j) => (j % 3 ? dough : shade(dough, 0.9)), {
    capStart: true, capEnd: false, radiusFn: (j) => 1 + 0.05 * Math.sin(j * 2.7),
  });
  for (let k = 0; k < 6 + R * 1.5; k++) {
    const a = rng() * TAU, rr = Math.sqrt(rng()) * R * 0.8;
    b.box(tilt, Math.cos(a) * rr, t * (0.95 - (rr / R) * 0.3), Math.sin(a) * rr, R * 0.12, R * 0.08, R * 0.12, chip);
  }
}

function sugarCube(b, M, rng) {
  const s = 1.2 + rng() * 2;
  b.box(m4.chain(M, m4.rotY(rng() * 3), m4.rotX((rng() - 0.5) * 0.3)), 0, s * 0.4, 0, s, s, s, C(1, 1, 1, 0.05));
}

export function giantCupcake(b, M, rng, s = 1) {
  const L = m4.chain(M, m4.scaling(s, s, s), RX);
  const liner = pick([C(0.92, 0.22, 0.32), C(0.3, 0.6, 0.95), C(0.98, 0.8, 0.3), C(0.55, 0.85, 0.5), C(0.85, 0.5, 0.95)], rng);
  const pleat = (j) => (j % 2 ? 0.94 : 1);
  b.lathe(L, [[0.8, -0.2], [0.82, 0], [1.0, 1.3], [1.04, 1.4]], 32, (i, j) => (j % 2 ? shade(liner, 0.8) : liner), { radiusFn: pleat, capStart: true, capEnd: false });
  b.lathe(L, [[1.04, 1.4], [1.12, 1.5], [1.08, 1.62]], 32, C(0.95, 0.78, 0.5), { capStart: false, capEnd: false });
  const fr = pick([FROST.strawberry, FROST.vanilla, FROST.ube, FROST.mint, FROST.lemon, FROST.blueberry], rng);
  const frost = [fr[0], fr[1], fr[2], 0];
  const prof = [[1.08, 1.6], [1.06, 1.85], [0.92, 2.0], [0.94, 2.2], [0.75, 2.4], [0.76, 2.6], [0.56, 2.8], [0.55, 3.0], [0.32, 3.2], [0.18, 3.38], [0, 3.45]];
  b.lathe(L, prof, 32, frost, { radiusFn: (j, a) => 1 - 0.07 * (0.5 + 0.5 * Math.cos(a * 8)), twist: 1.6, capStart: false, capEnd: false });
  b.ellipsoid(m4.chain(M, m4.scaling(s, s, s)), [0, 3.62, 0], 0.26, 0.24, 0.26, RED, { segs: 10, rings: 6 });
  b.tube(m4.chain(M, m4.scaling(s, s, s)), [[0, 3.82, 0], [0.05, 4.05, 0.08], [0.15, 4.2, 0.2]], 0.03, 5, C(0.35, 0.42, 0.15));
  // sprinkles on the frosting
  for (let k = 0; k < 60; k++) {
    const a = rng() * TAU, zz = 1.9 + rng() * 1.3;
    let rr = 0;
    for (let q = 0; q < prof.length - 1; q++) if (zz >= prof[q][1] && zz <= prof[q + 1][1]) rr = lerp(prof[q][0], prof[q + 1][0], (zz - prof[q][1]) / (prof[q + 1][1] - prof[q][1]));
    const p = [Math.cos(a) * rr * s * 0.97, zz * s, Math.sin(a) * rr * s * 0.97];
    b.box(m4.chain(M, m4.translation(p[0], p[1], p[2]), m4.rotY(rng() * 3)), 0, 0, 0, 0.14 * s, 0.05 * s, 0.05 * s, pick(SPRINKLE, rng));
  }
}

export function giantCone(b, M, rng, s = 1) {
  const S = m4.chain(M, m4.scaling(s, s, s));
  const prof = [];
  for (let k = 0; k <= 8; k++) prof.push([0.05 + (k / 8) * 0.95, -0.5 + (k / 8) * 3.2]);
  b.lathe(m4.chain(S, RX), prof, 16, (i, j) => ((i + j) % 2 ? WAFER : WAFER_D), { twist: 0.6, capStart: true, capEnd: false });
  b.lathe(m4.chain(S, RX), [[1.0, 2.7], [1.1, 2.75], [1.1, 2.95], [0.95, 3.0]], 16, WAFER_D, { capStart: false, capEnd: false });
  const flavours = [C(1, 0.65, 0.75), C(0.72, 0.95, 0.8), C(1, 0.95, 0.75), C(0.45, 0.28, 0.18), C(0.8, 0.75, 1)];
  const n = 1 + Math.floor(rng() * 3);
  let y = 3.3;
  const lumpy = (x, yy, z) => 1 + 0.05 * Math.sin(x * 9 + yy * 7) * Math.cos(z * 8);
  for (let k = 0; k < n; k++) {
    const r = 1.15 - k * 0.12;
    b.ellipsoid(S, [0, y, 0], r, r * 0.9, r, pick(flavours, rng), { segs: 16, rings: 10, jitter: lumpy });
    y += r * 1.45;
  }
  b.ellipsoid(S, [0, y - 0.3, 0], 0.24, 0.22, 0.24, RED, { segs: 10, rings: 6 });
}

export function macaronStack(b, M, rng, s = 1) {
  const S = m4.chain(M, m4.scaling(s, s, s));
  const shells = [C(1, 0.72, 0.8), C(0.7, 0.95, 0.8), C(0.8, 0.72, 1), C(1, 0.95, 0.6), C(0.75, 0.9, 0.55), C(0.6, 0.42, 0.3)];
  let y = 0;
  const n = 2 + Math.floor(rng() * 3);
  for (let k = 0; k < n; k++) {
    const c = pick(shells, rng);
    const R = 1.6 - k * 0.12;
    const L = m4.chain(S, m4.translation(0, y, 0), RX);
    b.lathe(L, [[R * 0.95, 0], [R, 0.1], [R * 0.98, 0.3]], 20, shade(c, 0.9), { capStart: true, capEnd: false, radiusFn: (j) => 1 + 0.04 * Math.sin(j * 2.3) });
    b.lathe(L, [[R * 0.97, 0.3], [R * 0.92, 0.42], [R * 0.95, 0.55]], 20, C(1, 0.96, 0.9), { capStart: false, capEnd: false });
    b.lathe(L, [[R * 0.98, 0.55], [R, 0.75], [R * 0.85, 1.0], [R * 0.45, 1.15], [0, 1.18]], 20, c, { capStart: false, capEnd: false });
    y += 1.2;
  }
}

export function donut(b, M, rng, s = 1, standing = false) {
  const R = 1.0 * s, r = 0.45 * s;
  const dough = C(0.88, 0.6, 0.3);
  const fr = pick([FROST.strawberry, FROST.ube, FROST.vanilla, FROST.mint, FROST.blueberry], rng);
  const icing = [fr[0], fr[1], fr[2], 0];
  const T = standing ? m4.chain(M, m4.translation(0, R + r - 0.1 * s, 0)) : m4.chain(M, m4.translation(0, r * 0.75, 0), RX);
  const sides = 12;
  b.torus(T, R, r, 24, sides, (i, j) => (Math.sin(((j + 0.5) / sides) * TAU) > -0.15 + 0.2 * Math.sin(i * 1.7) ? icing : dough));
  for (let k = 0; k < 45; k++) {
    const a = rng() * TAU, bb = rng() * Math.PI * 0.75 + 0.2;
    const rr = R + Math.cos(bb) * r * 1.02;
    const p = [Math.cos(a) * rr, Math.sin(a) * rr, Math.sin(bb) * r * 1.02];
    const q = m4.transformPoint(T, p);
    b.box(m4.chain(m4.translation(q[0], q[1], q[2]), m4.rotY(rng() * 3), m4.rotX(rng() * 3)), 0, 0, 0, 0.16 * s, 0.05 * s, 0.05 * s, pick(SPRINKLE, rng));
  }
}

function hayBale(b, M, rng) {
  const L = m4.chain(M, m4.translation(0, 1.2, 0), m4.rotY(rng() * TAU));
  b.cylinder(L, [-1.1, 0, 0], [1.1, 0, 0], 1.2, 12, (i) => STRAW);
  for (const x of [-0.5, 0.5]) b.cylinder(L, [x - 0.04, 0, 0], [x + 0.04, 0, 0], 1.22, 12, STRAW_D, { caps: false });
}

function barn(b, M, rng) {
  const W = 16, D = 22, H = 9, R = 6;
  b.box(M, 0, H / 2 - 1, 0, W, H + 2, D, BARN_RED);
  // gable roof
  const P = (x, y, z) => m4.transformPoint(M, [x, y, z]);
  const ref = P(0, H, 0);
  for (const sgn of [-1, 1]) {
    b.quad(P(sgn * (W / 2 + 0.8), H - 0.6, -D / 2 - 0.8), P(0, H + R, -D / 2 - 0.8), P(0, H + R, D / 2 + 0.8), P(sgn * (W / 2 + 0.8), H - 0.6, D / 2 + 0.8), ROOF, ref);
    b.quad(P(sgn * (W / 2 + 0.8), H - 0.9, -D / 2 - 0.8), P(0, H + R - 0.3, -D / 2 - 0.8), P(0, H + R - 0.3, D / 2 + 0.8), P(sgn * (W / 2 + 0.8), H - 0.9, D / 2 + 0.8), ROOF, P(0, H + R + 5, 0));
  }
  for (const zf of [-1, 1]) {
    b.tri(P(-W / 2, H, zf * D / 2), P(W / 2, H, zf * D / 2), P(0, H + R - 0.2, zf * D / 2), BARN_RED, ref);
    const z = zf * (D / 2 + 0.06);
    b.box(M, 0, 3.2, z, 6.4, 6.4, 0.12, TRIM);
    b.box(M, 0, 3.2, z + zf * 0.06, 5.6, 5.6, 0.12, BARN_RED);
    for (const s of [-1, 1]) b.box(m4.chain(M, m4.translation(0, 3.2, z + zf * 0.14), m4.rotZ(s * 0.78)), 0, 0, 0, 7.6, 0.45, 0.1, TRIM);
    b.box(M, 0, H + 1.5, z, 2.2, 2.2, 0.12, TRIM);
    b.box(M, 0, H + 1.5, z + zf * 0.06, 1.6, 1.6, 0.12, C(0.15, 0.1, 0.08));
  }
  for (const s of [-1, 1]) for (const zz of [-D / 2, D / 2]) b.box(M, s * W / 2, H / 2 - 1, zz, 0.5, H + 2, 0.5, TRIM);
  // weathervane rooster silhouette
  b.box(M, 0, H + R + 1.5, 0, 0.15, 3, 0.15, C(0.2, 0.2, 0.22));
  b.box(M, 0, H + R + 2.6, 0, 0.1, 0.9, 1.5, C(0.2, 0.2, 0.22));
  void rng;
}

function silo(b, M, rng) {
  const H = 18 + rng() * 8, R = 3.6;
  const metal = C(0.78, 0.8, 0.84), band = C(0.6, 0.62, 0.66);
  b.lathe(m4.chain(M, RX), [[R, -1], [R, H]], 16, (i, j) => metal, { capStart: false, capEnd: false });
  for (let y = 2; y < H; y += 3) b.lathe(m4.chain(M, RX), [[R + 0.08, y], [R + 0.08, y + 0.3]], 16, band, { capStart: false, capEnd: false });
  b.lathe(m4.chain(M, RX), [[R + 0.2, H], [R * 0.9, H + 1.6], [R * 0.5, H + 2.8], [0, H + 3.3]], 16, RED, { capStart: true, capEnd: false });
}

function coop(b, M, rng) {
  const W = 5, D = 7, H = 3.2;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(M, sx * (W / 2 - 0.3), 0.6, sz * (D / 2 - 0.3), 0.3, 2, 0.3, WOOD);
  b.box(M, 0, 1.4 + H / 2, 0, W, H, D, pick([C(0.95, 0.9, 0.75), C(0.62, 0.8, 0.9), C(0.95, 0.75, 0.75), C(0.75, 0.88, 0.65)], rng));
  const P = (x, y, z) => m4.transformPoint(M, [x, y, z]);
  const top = 1.4 + H;
  const ref = P(0, top, 0);
  for (const sg of [-1, 1]) b.quad(P(sg * (W / 2 + 0.5), top - 0.3, -D / 2 - 0.4), P(0, top + 2, -D / 2 - 0.4), P(0, top + 2, D / 2 + 0.4), P(sg * (W / 2 + 0.5), top - 0.3, D / 2 + 0.4), BARN_RED, ref);
  for (const zf of [-1, 1]) b.tri(P(-W / 2, top, zf * D / 2), P(W / 2, top, zf * D / 2), P(0, top + 1.8, zf * D / 2), TRIM, ref);
  b.box(M, 0, 2.2, -D / 2 - 0.05, 1.2, 1.4, 0.1, C(0.15, 0.1, 0.08));
  // ramp
  b.box(m4.chain(M, m4.translation(0, 0.8, -D / 2 - 1.6), m4.rotX(-0.45)), 0, 0, 0, 1.1, 0.12, 3.6, WOOD);
}

function windmill(b, M, rng) {
  const H = 22;
  b.lathe(m4.chain(M, RX), [[3.2, -1], [2.0, H], [0, H + 0.1]], 10, (i, j) => (j % 2 ? C(0.95, 0.93, 0.88) : C(0.9, 0.87, 0.8)), { capStart: false, capEnd: false });
  b.lathe(m4.chain(M, m4.translation(0, H, 0), RX), [[2.4, 0], [2.0, 1.8], [0, 3.2]], 10, BARN_RED, { capStart: true, capEnd: false });
  const hub = m4.chain(M, m4.translation(0, H - 1, -2.6), m4.rotZ(rng() * TAU));
  b.cylinder(M, [0, H - 1, -1.8], [0, H - 1, -2.8], 0.5, 8, WOOD);
  for (let k = 0; k < 4; k++) {
    const arm = m4.chain(hub, m4.rotZ((k * Math.PI) / 2));
    b.box(arm, 0, 6, 0, 0.35, 12, 0.3, WOOD);
    b.box(arm, 0.9, 7.2, 0.05, 1.6, 9, 0.1, C(0.98, 0.94, 0.88));
  }
}

function fenceRun(b, pts, rng) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], c = pts[i + 1];
    b.box(m4.translation(a[0], a[1] + 0.8, a[2]), 0, 0, 0, 0.3, 2.0, 0.3, TRIM);
    const len = Math.hypot(c[0] - a[0], c[2] - a[2]);
    if (len > 8) continue;
    const ang = Math.atan2(c[0] - a[0], c[2] - a[2]);
    for (const h of [0.6, 1.4]) {
      const M = m4.chain(m4.translation((a[0] + c[0]) / 2, (a[1] + c[1]) / 2 + h, (a[2] + c[2]) / 2), m4.rotY(ang), m4.rotX(-Math.atan2(c[1] - a[1], len)));
      b.box(M, 0, 0, 0, 0.12, 0.25, len, TRIM);
    }
  }
  void rng;
}

function eggNest(b, M, rng, s = 1) {
  const S = m4.chain(M, m4.scaling(s, s, s));
  b.torus(m4.chain(S, m4.translation(0, 0.5, 0), RX), 2.4, 0.9, 18, 8, (i, j) => ((i * 3 + j) % 4 ? STRAW : STRAW_D));
  for (let k = 0; k < 18; k++) {
    const a = rng() * TAU, r = 2.2 + rng() * 0.8;
    const p = [Math.cos(a) * r, 0.6 + rng() * 0.8, Math.sin(a) * r];
    const d = [-Math.sin(a + 0.5), (rng() - 0.5) * 0.4, Math.cos(a + 0.5)];
    b.cylinder(S, v3.addScaled(p, d, -0.9), v3.addScaled(p, d, 0.9), 0.06, 4, rng() < 0.5 ? STRAW : STRAW_D);
  }
  const shells = [C(0.98, 0.95, 0.88), C(0.85, 0.62, 0.42), C(0.75, 0.88, 0.82), C(0.95, 0.85, 0.7)];
  const n = 2 + Math.floor(rng() * 3);
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU + rng() * 0.5, r = n === 1 ? 0 : 0.9;
    const prof = [];
    for (let i = 0; i <= 8; i++) {
      const t = (i / 8) * Math.PI, z = -Math.cos(t) * 1.15;
      prof.push([Math.sin(t) * 0.82 * (1 + 0.12 * (z / 1.15)), z]);
    }
    const E = m4.chain(S, m4.translation(Math.cos(a) * r, 1.3, Math.sin(a) * r), m4.rotZ((rng() - 0.5) * 0.8), m4.rotX(-Math.PI / 2 + (rng() - 0.5) * 0.6));
    b.lathe(E, prof, 12, pick(shells, rng), { capStart: false, capEnd: false });
  }
}

// ---------------------------------------------------------------------------
// Placement

function makePlacer(track, terrain, rng) {
  const cakes = terrain.cakes;
  return ({ minE = 30, maxE = 600, maxSlope = 6, canyonOk = false, clear = 0 } = {}) => {
    for (let tries = 0; tries < 60; tries++) {
      const s = rng() * track.length;
      const f = track.frameAt(s);
      if (!canyonOk && f.c > 0.4) continue;
      const side = rng() < 0.5 ? -1 : 1;
      const E = Terrain.wallExtent(f.c);
      const e = minE + Math.pow(rng(), 1.6) * (maxE - minE);
      const lat = side * (f.hw + E + e);
      const x = f.cx + f.rx * lat, z = f.cz + f.rz * lat;
      const q = track.project(x, z, f.idx, 40);
      if (Math.abs(q.lateral) - q.hw - Terrain.wallExtent(q.c) < minE * 0.8) continue;
      if (q.c > 0.4 && !canyonOk) continue;
      let inCake = false;
      for (const k of cakes) if (Math.hypot(x - k.x, z - k.z) < k.tiers[0][0] + 12 + clear) inCake = true;
      if (inCake) continue;
      const y = terrain.sampleGrid(x, z);
      const yn = Math.min(terrain.sampleGrid(x + 6, z), terrain.sampleGrid(x - 6, z), terrain.sampleGrid(x, z + 6), terrain.sampleGrid(x, z - 6));
      if (y - yn > maxSlope) continue;
      return { x, y: Math.min(y, yn), z, s, side, e, f, face: Math.atan2(-f.rx * side, -f.rz * side) };
    }
    return null;
  };
}

// Breeds for the giant grazing chickens.
const FLOCK = [
  { body: [0.97, 0.96, 0.93], beak: [1, 0.82, 0.25], comb: 'single', combColor: [0.86, 0.1, 0.1] },
  { body: [0.55, 0.16, 0.06], tail: [0.12, 0.08, 0.06], beak: [0.95, 0.7, 0.2], comb: 'single', combColor: [0.86, 0.1, 0.1], rooster: true },
  { body: [0.92, 0.72, 0.4], fluffy: true, beak: [0.95, 0.78, 0.5], comb: 'single', combColor: [0.86, 0.1, 0.1] },
  { body: [0.92, 0.92, 0.9], pattern: [0.13, 0.13, 0.15], barred: true, beak: [0.95, 0.7, 0.2], comb: 'single', combColor: [0.86, 0.1, 0.1] },
  { body: [0.15, 0.15, 0.18], beak: [0.3, 0.3, 0.32], comb: 'single', combColor: [0.86, 0.1, 0.1], tail: [0.1, 0.25, 0.2], rooster: true },
];

export function buildScenery(track, terrain, noise, rng) {
  const b = new MeshBuilder();
  const at = makePlacer(track, terrain, rng);
  const zone = (x, z) => noise.n2(x * 0.0024 + 40, z * 0.0024 - 9); // < 0 farmland, > 0 candy forest

  // --- candy forest
  const forest = [[lollipop, 150], [candyCane, 90], [gumdrop, 200], [cottonCandyTree, 110]];
  for (const [fn, count] of forest) {
    let n = 0, guard = 0;
    while (n < count && guard++ < count * 6) {
      const p = at({ minE: 10, maxE: 520 });
      if (!p) continue;
      if (zone(p.x, p.z) < -0.15 && rng() < 0.85) continue;
      fn(b, place(p.x, p.y, p.z, rng() * TAU, fn === gumdrop ? 1.4 : 1), rng);
      n++;
    }
  }
  // --- cookies and sugar cubes scattered close to the course
  for (let n = 0; n < 170; n++) {
    const p = at({ minE: 4, maxE: 120 });
    if (p) (rng() < 0.8 ? cookie : sugarCube)(b, place(p.x, p.y, p.z, rng() * TAU), rng);
  }
  // --- giant desserts
  const giants = [[giantCupcake, 14, 7, 13], [giantCone, 12, 6, 11], [macaronStack, 10, 4, 7], [donut, 14, 7, 12]];
  for (const [fn, count, s0, s1] of giants) {
    for (let n = 0; n < count; n++) {
      const p = at({ minE: 40, maxE: 700, clear: 20 });
      if (!p) continue;
      const s = lerp(s0, s1, rng());
      if (fn === donut) donut(b, place(p.x, p.y - 0.5, p.z, rng() * TAU), rng, s, rng() < 0.45);
      else fn(b, place(p.x, p.y - 0.4, p.z, rng() * TAU), rng, s);
    }
  }

  // --- farmland: barns, silos, coops, hay, windmills, fences, flock
  const farms = [];
  for (let n = 0; n < 60 && farms.length < 7; n++) {
    const p = at({ minE: 45, maxE: 260, maxSlope: 3 });
    if (!p || zone(p.x, p.z) > 0.05) continue;
    if (farms.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 260)) continue;
    farms.push(p);
    barn(b, place(p.x, p.y, p.z, p.face + (rng() - 0.5) * 0.4), rng);
    const fwd = [Math.sin(p.face), Math.cos(p.face)];
    const rt = [fwd[1], -fwd[0]];
    const off = (u, v) => [p.x + rt[0] * u + fwd[0] * v, p.z + rt[1] * u + fwd[1] * v];
    const [sx, sz] = off(16, 4);
    silo(b, place(sx, terrain.sampleGrid(sx, sz), sz), rng);
    if (rng() < 0.6) {
      const [s2x, s2z] = off(24, 6);
      silo(b, place(s2x, terrain.sampleGrid(s2x, s2z), s2z), rng);
    }
    for (let k = 0; k < 3; k++) {
      const [cx, cz] = off(-18 - k * 9, -10 + rng() * 8);
      coop(b, place(cx, terrain.sampleGrid(cx, cz), cz, p.face + rng() - 0.5), rng);
    }
    for (let k = 0; k < 12; k++) {
      const [hx, hz] = off((rng() - 0.5) * 70, -20 - rng() * 40);
      hayBale(b, place(hx, terrain.sampleGrid(hx, hz) - 0.2, hz), rng);
    }
    if (rng() < 0.6) {
      const [wx, wz] = off(-30, 30);
      windmill(b, place(wx, terrain.sampleGrid(wx, wz), wz, p.face), rng);
    }
  }
  // fences along open straights
  for (let s = 0; s < track.length; s += 3) {
    const f = track.frameAt(s);
    if (f.c > 0.15 || Math.abs(f.curv) > 1 / 500) continue;
    if (zone(f.cx, f.cz) > 0.1) continue;
    if (s > 30 && s < 500) continue; // the start straight has its own dressing
    for (const side of [-1, 1]) {
      const pts = [];
      for (let k = 0; k < 40; k++) {
        const ff = track.frameAt(s + k * 4);
        const lat = side * (ff.hw + Terrain.wallExtent(ff.c) + 7);
        const x = ff.cx + ff.rx * lat, z = ff.cz + ff.rz * lat;
        pts.push([x, terrain.sampleGrid(x, z), z]);
      }
      fenceRun(b, pts, rng);
    }
    s += 600 + rng() * 600;
  }

  // giant grazing chickens (6-11 m tall) around the farms and fields
  const flockMeshes = FLOCK.map((br, i) => buildChicken(br, false, 11 + i));
  for (let n = 0; n < 30; n++) {
    const p = at({ minE: 25, maxE: 380, maxSlope: 4, clear: 6 });
    if (!p) continue;
    const s = 4.5 + rng() * 3.5;
    const peck = rng() < 0.35 ? 0.5 : 0;
    const M = m4.chain(m4.translation(p.x, p.y + 0.45 * s, p.z), m4.rotY(rng() * TAU), m4.rotX(-peck), m4.scaling(s, s, s));
    b.append(flockMeshes[n % flockMeshes.length], M);
  }
  // egg nests
  for (let n = 0; n < 10; n++) {
    const p = at({ minE: 20, maxE: 300, maxSlope: 3 });
    if (p) eggNest(b, place(p.x, p.y, p.z, rng() * TAU, 2.5 + rng() * 2), rng, 1);
  }

  buildLandmarks(b, track, terrain, rng);
  return b.data();
}

// ---------------------------------------------------------------------------
// Landmarks: the rooster on the Great Cake, candles, gorge donuts, gates, jumps.

function buildLandmarks(b, track, terrain, rng) {
  const great = terrain.cakes[0];
  const topTier = great.tiers[great.tiers.length - 1];
  const topY = topTier[1];
  // The colossal rooster, ~60 m tall, looking down the start straight.
  const rooster = buildChicken({ body: [0.55, 0.16, 0.06], tail: [0.1, 0.32, 0.22], beak: [0.95, 0.7, 0.2], comb: 'single', combColor: [0.9, 0.1, 0.1], rooster: true }, true, 99, { levers: false, goggles: true });
  const S = 38;
  b.append(rooster, m4.chain(m4.translation(great.x, topY + 0.45 * S - 1, great.z), m4.rotY(Math.PI * 0.85), m4.scaling(S, S, S)));
  // candles around each tier
  great.tiers.forEach(([r, h], ti) => {
    const n = 10 + ti * 2;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU + ti * 0.3;
      const rr = r - 9;
      const x = great.x + Math.cos(a) * rr, z = great.z + Math.sin(a) * rr;
      const col = CANDY[(k + ti) % CANDY.length];
      const H = 16 + (k % 3) * 3;
      for (let q = 0; q < 6; q++) b.cylinder(m4.identity(), [x, h + (q * H) / 6, z], [x, h + ((q + 1) * H) / 6, z], 1.4, 10, q % 2 ? WHITE : col, { caps: q === 5 });
      b.ellipsoid(m4.identity(), [x, h + H + 2.4, z], 1.0, 2.6, 1.0, C(1, 0.7, 0.25, 1.0), { segs: 8, rings: 5 });
    }
  });
  // candles on the other infield cakes too
  for (const cake of terrain.cakes.slice(1, 6)) {
    const [r, h] = cake.tiers[cake.tiers.length - 1];
    const n = 5 + Math.floor(rng() * 4);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU;
      const x = cake.x + Math.cos(a) * r * 0.55, z = cake.z + Math.sin(a) * r * 0.55;
      const col = CANDY[k % CANDY.length];
      for (let q = 0; q < 5; q++) b.cylinder(m4.identity(), [x, h + q * 3, z], [x, h + (q + 1) * 3, z], 1.1, 8, q % 2 ? WHITE : col, { caps: q === 4 });
      b.ellipsoid(m4.identity(), [x, h + 17.2, z], 0.8, 2.0, 0.8, C(1, 0.7, 0.25, 1.0), { segs: 8, rings: 5 });
    }
  }

  // Giant donut arches spanning the Layer Cake Gorge.
  const spots = [];
  for (let s = 0; s < track.length; s += 6) {
    const f = track.frameAt(s);
    if (f.c > 0.95 && Math.abs(f.curv) < 1 / 220) spots.push(s);
  }
  const chosen = [];
  for (const s of spots) {
    if (chosen.every((o) => Math.abs(track.deltaS(o, s)) > 200)) chosen.push(s);
    if (chosen.length >= 3) break;
  }
  for (const s of chosen) {
    const f = track.frameAt(s);
    const R = f.hw + 22, r = 7;
    const M = m4.fromBasis([f.rx, 0, f.rz], [0, 1, 0], [-f.tx, 0, -f.tz], [f.cx, f.cy + 10, f.cz]);
    const fr = pick([FROST.strawberry, FROST.ube, FROST.vanilla, FROST.mint], rng);
    const icing = [fr[0], fr[1], fr[2], 0];
    const dough = C(0.88, 0.6, 0.3);
    b.torus(M, R, r, 40, 12, (i, j) => (Math.sin(((j + 0.5) / 12) * TAU) > -0.2 + 0.25 * Math.sin(i * 1.3) ? icing : dough));
    for (let k = 0; k < 160; k++) {
      const a = rng() * Math.PI * 1.1 - 0.05, bb = rng() * Math.PI * 0.8 + 0.15;
      const rr = R + Math.cos(bb) * r * 1.02;
      const q = m4.transformPoint(M, [Math.cos(a) * rr, Math.sin(a) * rr, Math.sin(bb) * r * 1.02]);
      b.box(m4.chain(m4.translation(q[0], q[1], q[2]), m4.rotY(rng() * 3), m4.rotX(rng() * 3)), 0, 0, 0, 1.4, 0.45, 0.45, pick(SPRINKLE, rng));
    }
  }

  // Waffle Gate: the narrowest choke on open ground, framed by giant cones.
  let gateS = 0, gateHw = 1e9;
  for (let s = 0; s < track.length; s += 6) {
    const f = track.frameAt(s);
    if (f.c > 0.3 && f.c < 0.8 && f.hw < gateHw && s > track.length * 0.6) { gateHw = f.hw; gateS = s; }
  }
  {
    const f = track.frameAt(gateS);
    const M = m4.fromBasis([f.rx, 0, f.rz], [0, 1, 0], [-f.tx, 0, -f.tz], [f.cx, f.cy, f.cz]);
    for (const side of [-1, 1]) {
      const P = m4.chain(M, m4.translation(side * (f.hw + 5), -2, 0));
      const prof = [];
      for (let k = 0; k <= 8; k++) prof.push([5 - (k / 8) * 4.6, (k / 8) * 30]);
      b.lathe(m4.chain(P, RX), prof, 16, (i, j) => ((i + j) % 2 ? WAFER : WAFER_D), { twist: 0.5, capStart: true, capEnd: true });
      b.ellipsoid(P, [0, 2, 0], 6.2, 3.2, 6.2, C(1, 0.65, 0.75), { segs: 14, rings: 8 });
    }
    // wafer beam with sugar-glass lights
    b.box(M, 0, 26, 0, (f.hw + 5) * 2, 3.4, 3.4, WAFER);
    for (let x = -f.hw - 3; x <= f.hw + 3; x += 2.4) {
      b.box(M, x, 26, -1.75, 0.18, 3.0, 0.12, WAFER_D);
      b.box(M, x + 1.2, 24.1, -1.8, 0.9, 0.5, 0.2, C(1, 0.45, 0.7, 1.0));
    }
  }

  // Jumps: egg pillars and a striped banner at each lip.
  for (const j of track.jumps) {
    const f = track.frameAt(j.lip);
    const M = m4.fromBasis([f.rx, 0, f.rz], [0, 1, 0], [-f.tx, 0, -f.tz], [f.cx, f.cy, f.cz]);
    for (const side of [-1, 1]) {
      const prof = [];
      for (let i = 0; i <= 10; i++) {
        const t = (i / 10) * Math.PI, z = -Math.cos(t) * 9;
        prof.push([Math.sin(t) * 6.2 * (1 - 0.12 * (z / 9)), z]);
      }
      b.lathe(m4.chain(M, m4.translation(side * (f.hw + 6), 8, 0), RX), prof, 16, side < 0 ? C(0.98, 0.95, 0.88) : C(0.86, 0.62, 0.42), { capStart: false, capEnd: false });
    }
    const span = (f.hw + 6) * 2;
    const n = Math.floor(span / 2.4);
    for (let k = 0; k < n; k++) {
      const x = -span / 2 + (k + 0.5) * (span / n);
      b.box(M, x, 18.5, 0, span / n, 2.6, 0.8, k % 2 ? C(1, 0.78, 0.25, 0.3) : C(0.3, 0.15, 0.07));
    }
    b.box(M, 0, 16.9, -0.5, span - 2, 0.3, 0.3, C(1, 0.55, 0.2, 1.0));
    // warning chevrons on the run-up
    for (const ds of [-80, -50]) {
      const ff = track.frameAt(j.lip + ds);
      for (const side of [-1, 1]) {
        const MM = m4.fromBasis([ff.rx, 0, ff.rz], [0, 1, 0], [-ff.tx, 0, -ff.tz], [ff.cx + ff.rx * side * (ff.hw + 3), ff.cy + side * ff.hw * ff.slope, ff.cz + ff.rz * side * (ff.hw + 3)]);
        b.box(MM, 0, 2.2, 0, 0.3, 4.4, 0.3, WHITE);
        b.box(MM, 0, 4.6, 0, 0.25, 1.8, 3.2, C(1, 0.78, 0.25, 0.6));
        b.box(MM, -side * 0.15, 4.6, 0, 0.1, 0.5, 2.6, C(0.3, 0.15, 0.07));
      }
    }
  }
}
