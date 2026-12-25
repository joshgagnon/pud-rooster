import { CONFIG } from './config.js';
import { clamp, lerp, m4, v3, TAU } from './math.js';
import { mulberry32 } from './noise.js';
import { MeshBuilder } from './meshbuilder.js';

// Egg combat: pickups on the track (a single egg or a carton of six) and egg
// projectiles fired forward at other racers. Hits splatter yolk, knock the
// target sideways and choke its engines for a moment.

const EGG_PROFILE = (L) => {
  // [radius, z] along an egg's long axis; blunt end at +z.
  const out = [];
  const n = 9;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = t * Math.PI;
    const z = -Math.cos(a) * L * 0.5;
    const r = Math.sin(a) * L * 0.36 * (1 + 0.12 * (z / (L * 0.5)));
    out.push([Math.max(0, r), z]);
  }
  return out;
};

export function buildEggMesh(color, L = 1.1, segs = 12) {
  const b = new MeshBuilder();
  const c = [color[0], color[1], color[2], 0];
  b.lathe(m4.identity(), EGG_PROFILE(L), segs, (i, j) => (i === 'start' || i === 'end' ? c : (j + i) % 5 === 0 ? [c[0] * 0.93, c[1] * 0.93, c[2] * 0.93, 0] : c), { capStart: false, capEnd: false });
  return b.data();
}

// Golden egg on a little straw nest (single-egg pickup).
export function buildNestMesh() {
  const b = new MeshBuilder();
  const I = m4.identity();
  const RX = m4.rotX(-Math.PI / 2);
  const rng = mulberry32(99);
  const straw = [0.9, 0.72, 0.32, 0], strawD = [0.7, 0.52, 0.2, 0];
  b.lathe(RX, [[0.55, -0.2], [0.95, -0.05], [1.1, 0.25], [0.95, 0.35], [0.7, 0.15]], 14, (i, j) => (j % 2 ? straw : strawD), {
    capStart: true, capEnd: true, radiusFn: (j) => 1 + 0.08 * Math.sin(j * 2.3),
  });
  for (let k = 0; k < 26; k++) {
    const a = rng() * TAU, r = 0.85 + rng() * 0.3;
    const p = [Math.cos(a) * r, 0.15 + rng() * 0.2, Math.sin(a) * r];
    const d = [-Math.sin(a + 0.6), (rng() - 0.5) * 0.3, Math.cos(a + 0.6)];
    b.cylinder(I, v3.addScaled(p, d, -0.35), v3.addScaled(p, d, 0.35), 0.03, 4, rng() < 0.5 ? straw : strawD);
  }
  const gold = [1.0, 0.78, 0.25, 0.35];
  b.lathe(m4.chain(m4.translation(0, 0.85, 0), m4.rotX(-Math.PI / 2)), EGG_PROFILE(1.3), 16, gold, { capStart: false, capEnd: false });
  return b.data();
}

// Open egg carton holding six eggs (carton pickup).
export function buildCartonMesh() {
  const b = new MeshBuilder();
  const I = m4.identity();
  const card = [0.78, 0.66, 0.5, 0], cardD = [0.62, 0.5, 0.36, 0], label = [0.95, 0.35, 0.3, 0];
  b.box(I, 0, 0.25, 0, 2.6, 0.5, 1.35, card);
  // cup ridges along the sides
  for (let k = 0; k < 3; k++) {
    for (const z of [-0.69, 0.69]) b.box(I, -0.87 + k * 0.87, 0.22, z, 0.6, 0.36, 0.04, cardD);
  }
  // open lid hinged at the back, tilted back
  const lid = m4.chain(m4.translation(0, 0.5, 0.68), m4.rotX(-1.9), m4.translation(0, 0, -0.68));
  b.box(lid, 0, 0.12, 0, 2.6, 0.24, 1.35, card);
  b.box(lid, 0, 0.25, 0, 1.4, 0.02, 0.7, label);
  b.box(lid, 0, 0.26, 0, 0.5, 0.02, 0.3, [1, 0.95, 0.85, 0]);
  const egg = [0.98, 0.94, 0.86, 0];
  const eggTop = EGG_PROFILE(0.78);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 2; j++) {
      b.lathe(m4.chain(m4.translation(-0.87 + i * 0.87, 0.55, -0.33 + j * 0.66), m4.rotX(-Math.PI / 2)), eggTop, 10, egg, { capStart: false, capEnd: false });
    }
  }
  return b.data();
}

export class EggSystem {
  constructor(track, racers) {
    this.track = track;
    this.racers = racers;
    this.rng = mulberry32(2024);
    this.events = [];
    this.eggs = []; // projectiles
    this.pickups = this._layoutPickups();
  }

  _layoutPickups() {
    const T = this.track, E = CONFIG.eggs;
    const list = [];
    const rows = T.eggRows && T.eggRows.length ? T.eggRows : E.rows.map((f) => f * T.length);
    rows.forEach((s0, row) => {
      const s = T.wrapS(s0);
      const f = T.frameAt(s);
      const usable = f.hw - 6;
      const n = E.perRow;
      for (let k = 0; k < n; k++) {
        const lat = lerp(-usable, usable, (k + 0.5) / n);
        const p = T.pointAt(s, lat);
        list.push({
          s, lat, pos: [p[0], p[1] + 2.4, p[2]],
          kind: k === (row * 2 + 1) % n ? 'carton' : 'egg',
          respawn: 0,
          phase: this.rng() * TAU,
        });
      }
    });
    return list;
  }

  reset() {
    this.eggs.length = 0;
    this.events.length = 0;
    for (const p of this.pickups) p.respawn = 0;
    for (const r of this.racers) {
      r.eggs = 0;
      r.eggCooldown = 0;
      r.eggSplat = 0;
    }
  }

  canFire(r) {
    return r.eggs > 0 && r.eggCooldown <= 0 && r.destroyed <= 0 && !r.frozen;
  }

  // aimErr: yaw offset in radians (AI throws are a little wild).
  fire(r, aimErr = 0) {
    if (!this.canFire(r)) return false;
    const E = CONFIG.eggs;
    r.eggs--;
    r.eggCooldown = E.cooldown;
    const fx = Math.sin(r.yaw + aimErr), fz = -Math.cos(r.yaw + aimErr);
    // launched from the front of the rig, between the engines
    const p = [r.pos[0] + fx * 5.5, r.pos[1] + 1.0, r.pos[2] + fz * 5.5];
    const fwd = Math.max(0, r.vel[0] * fx + r.vel[2] * fz);
    const v = [fx * (fwd + E.speed), E.loft, fz * (fwd + E.speed)];
    this.eggs.push({ pos: p, prev: p.slice(), vel: v, owner: r, life: E.life, idx: r.trackIdx, spin: this.rng() * TAU, spinRate: 9 + this.rng() * 6 });
    this.events.push({ type: 'eggFire', racer: r, pos: p });
    return true;
  }

  // Best target ahead for an AI (or for an aim assist). Returns racer or null.
  targetAhead(r, maxDist = CONFIG.eggs.aiRange, cone = 0.992) {
    const fx = Math.sin(r.yaw), fz = -Math.cos(r.yaw);
    let best = null, bestD = maxDist;
    for (const o of this.racers) {
      if (o === r || o.destroyed > 0 || o.finished) continue;
      const dx = o.pos[0] - r.pos[0], dz = o.pos[2] - r.pos[2];
      const d = Math.hypot(dx, dz);
      if (d < 20 || d > bestD) continue;
      if ((dx * fx + dz * fz) / d < cone) continue;
      if (Math.abs(o.pos[1] - r.pos[1]) > 8) continue;
      best = o;
      bestD = d;
    }
    return best;
  }

  update(dt, raceActive) {
    const E = CONFIG.eggs, T = this.track;
    for (const r of this.racers) {
      if (r.eggCooldown > 0) r.eggCooldown -= dt;
      if (r.eggSplat > 0) r.eggSplat = Math.max(0, r.eggSplat - dt);
    }

    // --- pickups
    for (const p of this.pickups) {
      if (p.respawn > 0) {
        p.respawn -= dt;
        continue;
      }
      if (!raceActive) continue;
      for (const r of this.racers) {
        if (r.destroyed > 0) continue;
        const dx = r.pos[0] - p.pos[0], dz = r.pos[2] - p.pos[2];
        if (dx * dx + dz * dz > E.pickupRadius * E.pickupRadius || Math.abs(r.pos[1] - p.pos[1]) > 5) continue;
        if (r.eggs >= E.max) continue;
        let add = p.kind === 'carton' ? 6 : 1;
        // rubber banding: the further back you are, the luckier the pickups
        const RB = CONFIG.rubberBand, n = this.racers.length;
        if (RB.enabled && n > 1 && r.place > 1) {
          const back = (r.place - 1) / (n - 1); // 0 leader .. 1 last
          if (this.rng() < RB.eggLuck * back * back) add += p.kind === 'carton' ? 2 : 1;
        }
        r.eggs = Math.min(E.max, r.eggs + add);
        p.respawn = E.respawn;
        this.events.push({ type: 'eggPickup', racer: r, kind: p.kind, pos: p.pos.slice() });
        break;
      }
    }

    // --- projectiles
    for (let i = this.eggs.length - 1; i >= 0; i--) {
      const g = this.eggs[i];
      g.life -= dt;
      g.spin += g.spinRate * dt;
      const sp = Math.hypot(g.vel[0], g.vel[2]);

      // gentle homing on whoever sits in front of the egg
      let tgt = null, tBest = E.homingRange;
      for (const o of this.racers) {
        if (o === g.owner || o.destroyed > 0) continue;
        const dx = o.pos[0] - g.pos[0], dz = o.pos[2] - g.pos[2];
        const d = Math.hypot(dx, dz);
        if (d > tBest || d < 0.1) continue;
        if ((dx * g.vel[0] + dz * g.vel[2]) / (d * sp) < E.homingCone) continue;
        tgt = o;
        tBest = d;
      }
      if (tgt) {
        const dx = tgt.pos[0] - g.pos[0], dz = tgt.pos[2] - g.pos[2], dy = tgt.pos[1] + 0.3 - g.pos[1];
        const d = Math.hypot(dx, dz);
        const want = Math.atan2(dx, -dz), have = Math.atan2(g.vel[0], -g.vel[2]);
        let da = want - have;
        while (da > Math.PI) da -= TAU;
        while (da < -Math.PI) da += TAU;
        const turn = clamp(da, -E.homingRate * dt, E.homingRate * dt);
        const a = have + turn;
        g.vel[0] = Math.sin(a) * sp;
        g.vel[2] = -Math.cos(a) * sp;
        g.vel[1] = lerp(g.vel[1], (dy / Math.max(d, 1)) * sp, 1 - Math.exp(-3 * dt));
      } else {
        g.vel[1] -= E.gravity * dt;
      }

      g.prev[0] = g.pos[0]; g.prev[1] = g.pos[1]; g.prev[2] = g.pos[2];
      g.pos[0] += g.vel[0] * dt;
      g.pos[1] += g.vel[1] * dt;
      g.pos[2] += g.vel[2] * dt;

      // racer hits (swept, against the rig centre and the trailing cockpit)
      let hit = null;
      for (const o of this.racers) {
        if (o === g.owner || o.destroyed > 0) continue;
        if (segDist2(g.prev, g.pos, o.pos) < E.hitRadius * E.hitRadius || segDist2(g.prev, g.pos, o.cockpitPos) < 2.4 * 2.4) {
          hit = o;
          break;
        }
      }
      if (hit) {
        this._hit(g, hit);
        this.eggs.splice(i, 1);
        continue;
      }

      const q = T.project(g.pos[0], g.pos[2], g.idx);
      g.idx = q.idx;
      const ground = q.surfaceY;
      const wall = Math.abs(q.lateral) > q.hw + 1.5;
      if (g.pos[1] < ground + 0.3 || wall || g.life <= 0) {
        const pos = g.pos.slice();
        if (g.pos[1] < ground + 0.3) pos[1] = ground + 0.3;
        this.events.push({ type: 'eggSplat', pos, normal: wall ? [-q.rx * Math.sign(q.lateral), 0, -q.rz * Math.sign(q.lateral)] : [0, 1, 0], vel: g.vel.slice(), owner: g.owner });
        this.eggs.splice(i, 1);
      }
    }
  }

  _hit(g, o) {
    const E = CONFIG.eggs;
    o.applyDamage(E.damage);
    // shove along the egg's travel and spin the rig away from it
    const sp = Math.hypot(g.vel[0], g.vel[2]) || 1;
    const nx = g.vel[0] / sp, nz = g.vel[2] / sp;
    o.vel[0] += nx * E.knock;
    o.vel[2] += nz * E.knock;
    o.vel[0] *= E.slow;
    o.vel[2] *= E.slow;
    const rx = Math.cos(o.yaw), rz = Math.sin(o.yaw); // racer's right
    const side = Math.sign(nx * rx + nz * rz) || (this.rng() < 0.5 ? -1 : 1);
    o.spin = side * E.spin;
    o.eggChoke = E.choke;
    if (o.isPlayer) o.eggSplat = E.splatTime * (o.easy ? CONFIG.nephew.splat : 1);
    this.events.push({ type: 'eggHit', from: g.owner, to: o, pos: g.pos.slice(), vel: o.vel.slice() });
  }

  // Draw items for the object pass.
  draws(meshes, time, out) {
    for (const p of this.pickups) {
      if (p.respawn > 0) continue;
      const bob = Math.sin(time * 2.2 + p.phase) * 0.35;
      const m = m4.chain(m4.translation(p.pos[0], p.pos[1] + bob, p.pos[2]), m4.rotY(time * 1.6 + p.phase), m4.scaling(1.25, 1.25, 1.25));
      out.push({ mesh: p.kind === 'carton' ? meshes.carton : meshes.nest, model: m, kind: 'object', spec: 0.4, emissive: 3 });
    }
    for (const g of this.eggs) {
      const yaw = Math.atan2(g.vel[0], -g.vel[2]);
      const m = m4.chain(m4.translation(g.pos[0], g.pos[1], g.pos[2]), m4.rotY(-yaw), m4.rotX(g.spin));
      out.push({ mesh: meshes.egg[g.owner.id] || meshes.egg[0], model: m, kind: 'object', spec: 0.5, emissive: 3 });
    }
  }
}

function segDist2(a, b, p) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const apx = p[0] - a[0], apy = p[1] - a[1], apz = p[2] - a[2];
  const L = abx * abx + aby * aby + abz * abz;
  const t = L > 1e-9 ? clamp((apx * abx + apy * aby + apz * abz) / L, 0, 1) : 0;
  const dx = apx - abx * t, dy = apy - aby * t, dz = apz - abz * t;
  return dx * dx + dy * dy + dz * dz;
}
