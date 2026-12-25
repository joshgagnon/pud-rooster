import { CONFIG } from './config.js';
import { clamp, lerp, damp, wrapAngle, smoothstep } from './math.js';
import { mulberry32 } from './noise.js';
import { CABLE_LENGTH } from './vehicle.js';

// A smoothed line through the course that cuts corners within the walls.
export class RacingLine {
  constructor(track, margin = CONFIG.ai.margin) {
    this.track = track;
    const N = track.N;
    const off = new Float32Array(N);
    const px = (i) => track.px[i] + track.rx[i] * off[i];
    const pz = (i) => track.pz[i] + track.rz[i] * off[i];
    const passes = [[30, 60], [16, 80], [8, 100], [4, 120], [2, 120], [1, 80]];
    for (const [k, iters] of passes) {
      for (let it = 0; it < iters; it++) {
        for (let i = 0; i < N; i++) {
          const a = (i - k + N) % N, b = (i + k) % N;
          const mx = (px(a) + px(b)) * 0.5, mz = (pz(a) + pz(b)) * 0.5;
          const target = (mx - track.px[i]) * track.rx[i] + (mz - track.pz[i]) * track.rz[i];
          const lim = track.hw[i] - margin;
          off[i] = clamp(lerp(off[i], target, 0.5), -lim, lim);
        }
      }
    }
    this.offset = off;

    // Signed curvature of the line itself.
    const curv = new Float32Array(N);
    const k = 4;
    for (let i = 0; i < N; i++) {
      const a = (i - k + N) % N, b = (i + k) % N;
      const ax = px(i) - px(a), az = pz(i) - pz(a);
      const bx = px(b) - px(i), bz = pz(b) - pz(i);
      const la = Math.hypot(ax, az) || 1, lb = Math.hypot(bx, bz) || 1;
      const ang = Math.atan2((ax * bz - az * bx) / (la * lb), (ax * bx + az * bz) / (la * lb));
      curv[i] = ang / ((la + lb) * 0.5);
    }
    // light smoothing
    const sm = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      let s = 0;
      for (let d = -3; d <= 3; d++) s += curv[(i + d + N) % N];
      sm[i] = s / 7;
    }
    this.curv = sm;

    // How much the racing line matters at each sample, 0..1. Sweeps gentler
    // than ~900 m radius never limit speed (grip ~80 m/s^2 against ~200 m/s),
    // so there pilots are free to run their own lanes; the line takes over
    // from ~320 m before a corner that matters until ~80 m after it.
    const raw = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const kc = Math.abs(track.curv[i]);
      raw[i] = clamp((kc - 1 / 900) / (1 / 420 - 1 / 900), 0, 1);
    }
    const ahead = Math.round(320 / track.spacing), behind = Math.round(80 / track.spacing);
    const need = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      let m = 0;
      for (let d = -behind; d <= ahead; d++) {
        // ramp in with distance so the move to the outside starts gently
        const w = d > 0 ? 1 - (d / ahead) * 0.5 : 1;
        m = Math.max(m, raw[(i + d + N) % N] * w);
      }
      need[i] = m;
    }
    // smooth so lane changes are gradual
    const ns = new Float32Array(N), R = Math.round(40 / track.spacing);
    for (let i = 0; i < N; i++) {
      let a = 0;
      for (let d = -R; d <= R; d++) a += need[(i + d + N) % N];
      ns[i] = a / (2 * R + 1);
    }
    this.need = ns;
  }

  _sample(arr, s) {
    const T = this.track;
    const u = T.wrapS(s) / T.spacing;
    const i = Math.floor(u) % T.N;
    return lerp(arr[i], arr[(i + 1) % T.N], u - Math.floor(u));
  }

  offsetAt(s) { return this._sample(this.offset, s); }
  needAt(s) { return this._sample(this.need, s); }
  curvatureAt(s) { return this._sample(this.curv, s); }
}

// Rubber banding (CONFIG.rubberBand). How far a racer is behind (+) or ahead
// (-) of a reference, as -1..1: zero inside the dead zone, easing in to the
// full effect over `range` beyond it.
export function rubberGap(racer, ref) {
  const RB = CONFIG.rubberBand;
  if (!RB.enabled || !ref || racer === ref) return 0;
  const gap = ref.progress - racer.progress; // > 0: racer is behind
  const t = clamp((Math.abs(gap) - RB.deadZone) / RB.range, 0, 1);
  return Math.sign(gap) * t * t * (3 - 2 * t);
}

// Top-speed scaling for an AI, keeping it near the player.
export function rubberBandFactor(racer, player) {
  const RB = CONFIG.rubberBand;
  const t = rubberGap(racer, player);
  return 1 + (t > 0 ? t * RB.maxBoost : t * RB.maxSlow);
}

// Driving personality. Each AI def may override any of these (config.js).
export const DEFAULT_PERSONALITY = {
  style: 'Balanced',
  lineFollow: 1, // how closely the ideal racing line is followed (0 = centre of the road)
  lane: null, // cruising lane on open sweeps, as a fraction of half-width (+ = right); null = random
  lineMin: 0.15, // how much of the racing line is kept even where it barely matters
  inside: 0, // extra metres towards the inside of corners (negative = runs wide)
  laneBias: 0, // constant lateral preference (metres, + = right)
  wander: 1.6, // lateral drift amplitude (metres)
  wanderRate: 0.22, // drift speed
  lineSwap: 0, // chance per second of hopping to a new lane offset
  corner: 1, // cornering speed multiplier (grip it dares to use)
  braking: 1, // braking-distance confidence (higher = brakes later)
  look: 1, // look-ahead multiplier (lower = twitchier)
  boostHeat: 0.82, // heat it is willing to boost up to
  boostCurve: 0.35, // max steering while still boosting
  avoidWidth: 7.5, // how wide a berth it gives cars ahead
  bump: 0, // 0..1: willingness to stay on line and lean on cars instead of avoiding
  eggReaction: 1, // multiplier on the time to line up a throw
  eggRange: 120, // furthest target it throws at
  eggHoard: 1, // eggs it keeps in reserve for close-range shots
  eggBurst: 1, // throws in quick succession once it commits
  pickupReach: 9, // metres it will detour for an egg pickup
  padReach: 1, // multiplier on detours for speed strips
};

export class AIDriver {
  constructor(racer, track, line, seed = 1) {
    this.r = racer;
    this.track = track;
    this.line = line;
    this.rng = mulberry32(seed);
    this.skill = racer.skill;
    this.p = { ...DEFAULT_PERSONALITY, ...(racer.def.personality || {}) };
    this.phase = this.rng() * 100;
    this.laneBias = this.p.laneBias + (this.rng() - 0.5) * 2;
    this.lane = this.p.lane ?? (this.rng() * 2 - 1) * 0.5;
    this.swapOffset = 0;
    this.gridLat = null;
    this.runDist = 1e9; // distance since leaving the grid
    this.mergeDist = 380 + this.rng() * 320;
    this.burstLeft = 0;
    this.avoid = 0;
    this.boostLock = 0;
    this.revTimer = 0;
    this.aimTimer = 0;
    this.eggs = null; // EggSystem, so the AI can aim for pickups
    this.attractLat = 0;
    this.attractW = 0;
    this.aimTarget = null;
    this.aimErr = 0;
  }

  // Egg throwing: once a racer sits in front of us, wait a skill-based
  // reaction time, then throw. Returns true when this frame's throw is wanted.
  wantsToThrow(dt, eggs) {
    const r = this.r;
    if (!eggs.canFire(r)) {
      this.aimTarget = null;
      return false;
    }
    const P = this.p;
    const t = eggs.targetAhead(r, P.eggRange);
    if (t !== this.aimTarget) {
      this.aimTarget = t;
      this.burstLeft = 0;
      this.aimTimer = (0.25 + (1 - this.skill) * 4 + this.rng() * 0.6) * P.eggReaction;
    }
    if (!t) return false;
    this.aimTimer -= dt;
    if (this.aimTimer > 0) return false;
    // eggs held in reserve only go at close targets
    const d = Math.hypot(t.pos[0] - r.pos[0], t.pos[2] - r.pos[2]);
    if (r.eggs <= P.eggHoard && d > 70) return false;
    if (this.burstLeft <= 0) this.burstLeft = Math.max(1, Math.round(P.eggBurst));
    this.burstLeft--;
    this.aimTimer = this.burstLeft > 0 ? 0.3 : (0.35 + this.rng() * 0.5) * P.eggReaction;
    const spread = CONFIG.eggs.aiAimError * (1 + (1 - this.skill) * 12);
    this.aimErr = (this.rng() * 2 - 1) * spread;
    return true;
  }

  update(dt, racers, player) {
    const r = this.r, T = this.track, P = CONFIG.physics, A = CONFIG.ai;
    const inp = r.input;
    r.topSpeedMul = (0.9 + 0.1 * this.skill) * rubberBandFactor(r, player) * (CONFIG.nephew.on ? CONFIG.nephew.aiSpeed : 1);
    // trailing AI can lean on the boost harder
    r.heatMul = 1 - Math.max(0, rubberGap(r, player)) * CONFIG.rubberBand.heatRelief;

    if (r.frozen) {
      // On the grid: remember our slot so we leave it in our own lane.
      this.gridLat = r.lateral;
      this.runDist = 0;
      // Rev the engines on the grid.
      this.revTimer -= dt;
      if (this.revTimer <= 0) {
        this.revTimer = 0.25 + this.rng() * 0.6;
        inp.throttle = this.rng() < 0.5 ? 0.3 + this.rng() * 0.7 : 0;
      }
      inp.steer = 0; inp.brake = 0; inp.boost = false;
      return;
    }
    if (r.destroyed > 0) {
      inp.throttle = 0; inp.brake = 0; inp.boost = false; inp.steer = 0;
      return;
    }

    const v = Math.max(r.speed, 0);
    this.runDist = (this.runDist ?? 1e9) + v * dt;
    const s = r.s;

    const Pp = this.p;
    // Lane choice: personal drift and lane hops + avoid cars just ahead.
    this.phase += dt * Pp.wanderRate;
    if (Pp.lineSwap > 0 && this.rng() < Pp.lineSwap * dt) this.swapOffset = (this.rng() * 2 - 1) * r.hw * 0.45;
    this.swapOffset *= Math.exp(-0.15 * dt);
    const wander = Math.sin(this.phase) * Pp.wander + Math.sin(this.phase * 2.7 + 1.3) * Pp.wander * 0.35 + this.laneBias + this.swapOffset;
    let avoidT = 0;
    let blocked = false;
    for (const o of racers) {
      if (o === r || o.destroyed > 0) continue;
      const ds = T.deltaS(s, o.s);
      // cars up to ~14 m behind still count: their engines sit beside our
      // cockpit, so give them room too (but don't brake for them)
      if (ds < -14 || ds > 55) continue;
      // a rival's footprint runs back to its cockpit, CABLE_LENGTH behind
      // its rig (and swung out on turns): steer and brake for whichever is closer
      const dlRig = o.lateral - r.lateral;
      const dlPit = dlRig + (o.cockpitSwing || 0);
      const dl = ds > 2 && Math.abs(dlPit) < Math.abs(dlRig) ? dlPit : dlRig;
      const berth = Pp.avoidWidth;
      if (Math.abs(dl) < berth) {
        const w = (1 - Math.max(ds, 0) / 55) * (1 - Pp.bump * 0.8) * (ds < -6 ? 0.6 : 1);
        // Move to whichever side has more room.
        let dirAway = dl > 0 ? -1 : 1;
        const roomL = r.hw + r.lateral, roomR = r.hw - r.lateral;
        if (Math.abs(dl) < 2) dirAway = roomR > roomL ? 1 : -1;
        avoidT += dirAway * (berth - Math.abs(dl)) * w * 1.1;
        if (ds > 0 && ds < 16 + CABLE_LENGTH && o.speed < r.speed - 1 && Math.abs(dl) < 5.5) blocked = true;
      }
    }
    this.avoid = damp(this.avoid, avoidT, 3, dt);

    // Pure pursuit towards a point on the racing line ahead.
    const look = (A.lookAheadBase + v * A.lookAheadSpeed) * Pp.look;
    const ts = s + look;
    const fr = T.frameAt(ts);
    const maxLat = fr.hw - 5;
    // Detour for speed strips and egg pickups close to the planned line.
    const kAhead = this.line.curvatureAt(ts);
    // Racing line where the corners demand it, our own lane where they don't.
    const lineW = Math.max(this.line.needAt(ts), Pp.lineMin);
    let planLat = lerp(this.lane * fr.hw * 0.75, this.line.offsetAt(ts) * Pp.lineFollow, lineW) + wander + Pp.inside * clamp(kAhead * 250, -1, 1);
    // Off the start, hold the grid lane and merge onto our own line over the
    // first few hundred metres (each pilot at its own pace), instead of the
    // whole field swerving onto the racing line together.
    if (this.runDist < this.mergeDist) {
      const k = smoothstep(80, this.mergeDist, this.runDist);
      planLat = lerp(this.gridLat ?? r.lateral, planLat, k);
    }
    let attract = null, bestCost = Infinity, attractDs = 1e9;
    const consider = (sItem, latItem, reach, gain, minDs, claimable = false) => {
      const ds = T.deltaS(s, sItem);
      if (ds < minDs || ds > 170) return;
      if (claimable) {
        // skip pickups that a rival in front is about to drive through
        for (const o of racers) {
          if (o === r || o.destroyed > 0) continue;
          const dso = T.deltaS(o.s, sItem);
          if (dso > 0 && dso < ds && Math.abs(o.lateral - latItem) < 5) return;
        }
      }
      const dl = Math.abs(latItem - planLat);
      // only detour where the course is fairly straight
      if (dl > reach * clamp(1.4 - Math.abs(this.line.curvatureAt(sItem)) * 300, 0, 1)) return;
      const cost = dl / gain;
      if (cost < bestCost) { bestCost = cost; attract = latItem; attractDs = ds; }
    };
    for (const p of T.pads || []) consider(p.s0, p.lat, (8 + 10 * this.skill) * Pp.padReach, 1.6, -p.len * 0.8);
    if (this.eggs && r.eggs < CONFIG.eggs.max - 1) {
      for (const p of this.eggs.pickups) if (p.respawn <= 0) consider(p.s, p.lat, Pp.pickupReach, 1, 8, true);
    }
    if (attract !== null) this.attractLat = this.attractW < 0.05 ? attract : damp(this.attractLat, attract, 3, dt);
    this.attractW = damp(this.attractW, attract === null ? 0 : attractDs < 60 ? 1 : 0.9, 2.5, dt);
    const lat = clamp(lerp(planLat, this.attractLat, this.attractW) + this.avoid, -maxLat, maxLat);
    const tp = T.pointAt(ts, lat);
    const desired = Math.atan2(tp[0] - r.pos[0], -(tp[2] - r.pos[2]));
    const err = wrapAngle(desired - r.yaw);
    const kNow = this.line.curvatureAt(s + v * 0.12);
    const maxYaw = Math.min(P.maxYawRate, P.grip / Math.max(v, 1));
    const ff = (kNow * v) / Math.max(maxYaw, 1e-3);
    inp.steer = clamp(err * A.steerGain + ff * 0.35 - r.yawRate * 0.12, -1, 1);
    // Wall safety: if our sideways drift will carry us into a wall, steer away early.
    const f0 = T.frameAt(s);
    const vlat = r.vel[0] * f0.rx + r.vel[2] * f0.rz;
    const pred = r.lateral + vlat * 0.75;
    const wallLim = r.hw - 5.5;
    if (Math.abs(pred) > wallLim) inp.steer = clamp(inp.steer - Math.sign(pred) * (Math.abs(pred) - wallLim) * 0.14, -1, 1);

    // Speed planning: slowest corner within braking distance.
    const gripUse = P.grip * (0.74 + 0.16 * this.skill) * Pp.corner;
    const brake = P.brakeDecel * A.brakingEfficiency * Pp.braking;
    let target = P.boostMaxSpeed;
    for (let d = 0; d <= 440; d += 10) {
      const kk = Math.abs(this.line.curvatureAt(s + d));
      if (kk < 1e-4) continue;
      const vc = Math.sqrt(gripUse / kk);
      const va = Math.sqrt(vc * vc + 2 * brake * d);
      if (va < target) target = va;
    }
    if (blocked) target = Math.min(target, v - 2);

    inp.throttle = v < target - 1 ? 1 : v < target + 2 ? 0.35 : 0;
    inp.brake = v > target + 4 ? clamp((v - target) / 15, 0.2, 1) : 0;

    // Boost on straights while heat allows.
    this.boostLock -= dt;
    if (r.boosting && r.heat > Pp.boostHeat - 0.02 - (1 - this.skill) * 2) this.boostLock = 2 + this.rng() * 2;
    inp.boost =
      this.boostLock <= 0 &&
      r.overheat <= 0 &&
      v > 50 &&
      target > v + 15 &&
      Math.abs(inp.steer) < Pp.boostCurve &&
      r.heat < Pp.boostHeat;

    inp.repair = r.damage > 55 && Math.abs(kNow) < 0.003 && !inp.boost;
  }
}
