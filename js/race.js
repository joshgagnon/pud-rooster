import { CONFIG } from './config.js';
import { ENGINE_OFFSET, CABLE_LENGTH } from './vehicle.js';

// Racer-vs-racer collision shapes, in the ground plane. Each rig is two
// engine capsules (a segment along the heading plus a radius, matching the
// nacelle models) and the cockpit trailing on its cables as a circle.
const ENG_FRONT = 3.3; // capsule segment, metres ahead of / behind the rig centre
const ENG_BACK = 2.4;
const ENG_R = 1.05;
const PIT_R = 1.35;
const INERTIA = 24; // yaw inertia per unit mass (m^2): heavy enough not to spin like a top
const MAX_SPIN_KICK = 0.9; // rad/s one contact can add
const PIT_MASS = 0.45; // the cockpit is light next to the engines
const PIT_SHARE = 0.3; // fraction of a cockpit's push-out passed through the cables to its rig
const RESTITUTION = 0.35;
const RUB_HARD = 12; // closing speed that still counts as a hit while already touching
const BROAD = 2 * (CABLE_LENGTH + ENG_FRONT + 6); // rig centres further apart than this can't touch

// Owns race flow: grid, countdown, physics stepping, laps and standings.
export class Race {
  constructor(track, racers, gridOrder) {
    this.track = track;
    this.racers = racers;
    this.gridOrder = gridOrder; // racers in starting order
    this.events = [];
    this.reset();
  }

  reset() {
    this.time = -CONFIG.countdown;
    this.state = 'countdown';
    this.finishOrder = [];
    this._touching = new Map(); // racer pair -> sim time of their last contact
    this.simTime = 0;
    this.events.length = 0;
    this.gridOrder.forEach((r, k) => {
      r.reset();
      const row = Math.floor(k / 2), col = k % 2;
      // rows far enough apart that no nose starts inside the cockpit ahead
      const s = -(16 + row * 19 + col * 7);
      r.placeAt(this.track, s, col ? 7 : -7);
      r.progress = s;
      r.frozen = true;
      r.lapStart = 0;
    });
    this.standings = this.gridOrder.slice();
    this.standings.forEach((r, i) => (r.place = i + 1));
  }

  start() {
    this.state = 'racing';
    for (const r of this.racers) r.frozen = false;
    this.events.push({ type: 'go' });
  }

  // Fixed-step physics for every racer plus racer-vs-racer contacts.
  stepPhysics(dt) {
    this.simTime += dt;
    for (const r of this.racers) r.step(dt, this.track);
    this._collide();
  }

  // Shapes for one racer: [engine L, engine R, cockpit] as {ax, az, bx, bz, r}.
  _shapes(r, out) {
    const fx = Math.sin(r.yaw), fz = -Math.cos(r.yaw);
    const rx = -fz, rz = fx;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const cx = r.pos[0] + rx * side * ENGINE_OFFSET, cz = r.pos[2] + rz * side * ENGINE_OFFSET;
      const s = out[i];
      s.ax = cx + fx * ENG_FRONT; s.az = cz + fz * ENG_FRONT;
      s.bx = cx - fx * ENG_BACK; s.bz = cz - fz * ENG_BACK;
      s.r = ENG_R;
    }
    const sw = r.cockpitSwing || 0;
    const p = out[2];
    p.ax = p.bx = r.pos[0] - fx * CABLE_LENGTH + rx * sw;
    p.az = p.bz = r.pos[2] - fz * CABLE_LENGTH + rz * sw;
    p.r = PIT_R;
    return out;
  }

  _collide() {
    const rs = this.racers;
    const mk = () => [0, 1, 2].map(() => ({ ax: 0, az: 0, bx: 0, bz: 0, r: 0 }));
    this._sa = this._sa || mk();
    this._sb = this._sb || mk();
    const cp = this._cp || (this._cp = { ax: 0, az: 0, bx: 0, bz: 0 });
    for (let i = 0; i < rs.length; i++) {
      const A = rs[i];
      if (A.destroyed > 0) continue;
      for (let j = i + 1; j < rs.length; j++) {
        const B = rs[j];
        if (B.destroyed > 0) continue;
        if (Math.abs(A.pos[1] - B.pos[1]) > 3) continue; // one of them is airborne over the other
        const ddx = B.pos[0] - A.pos[0], ddz = B.pos[2] - A.pos[2];
        if (ddx * ddx + ddz * ddz > BROAD * BROAD) continue;
        let worst = 0, worstPos = null;
        const key = A.id * 64 + B.id;
        // contacts flicker as pushes separate them, so "already touching"
        // means touched within the last moment
        const wasTouching = this.simTime - (this._touching.get(key) ?? -1e9) < 0.35;
        let touching = false;
        // shapes are rebuilt per contact so earlier pushes are seen by later tests
        for (let si = 0; si < 3; si++) {
          for (let sj = 0; sj < 3; sj++) {
            const sa = this._shapes(A, this._sa)[si], sb = this._shapes(B, this._sb)[sj];
            closestSegSeg(sa, sb, cp);
            let nx = cp.bx - cp.ax, nz = cp.bz - cp.az;
            const d2 = nx * nx + nz * nz, rr = sa.r + sb.r;
            if (d2 >= rr * rr) continue;
            let d = Math.sqrt(d2);
            if (d < 1e-4) { nx = ddx; nz = ddz; d = Math.hypot(nx, nz) || 1; nx /= d; nz /= d; d = 0; } else { nx /= d; nz /= d; }
            const pen = rr - d;
            const cx = cp.ax + nx * (sa.r - pen / 2), cz = cp.az + nz * (sa.r - pen / 2);
            touching = true;
            const impact = this._contact(A, si === 2, B, sj === 2, nx, nz, pen, cx, cz, wasTouching);
            if (impact > worst) { worst = impact; worstPos = [cx, (A.pos[1] + B.pos[1]) / 2, cz]; }
          }
        }
        if (touching) this._touching.set(key, this.simTime);
        // rubbing along together is not a fresh bump every physics step
        if (worst > 4) this.events.push({ type: 'bump', pos: worstPos, impact: worst, a: A, b: B });
      }
    }
  }

  // Resolve one contact between A and B along n (A -> B). Engines belong to
  // the rig, a rigid body that takes a proper impulse at the contact point
  // (so a clipped engine tip spins it). A cockpit is a light sled on cables:
  // it swings out of the way, and a fresh hit gives its rig one shove. It
  // takes no per-step impulse, so a fast nose can't re-hit it every step.
  // Returns the closing speed of a real hit (0 for a rub), for sparks/shake.
  _contact(A, aPit, B, bPit, nx, nz, pen, cx, cz, rubbing = false) {
    // --- push apart, the lighter cockpit giving way more
    const wA = aPit ? 1 / PIT_MASS : 1, wB = bPit ? 1 / PIT_MASS : 1;
    const pa = (pen * wA) / (wA + wB), pb = pen - pa;
    nudge(A, aPit, -nx * pa, -nz * pa);
    nudge(B, bPit, nx * pb, nz * pb);
    const ra = [cx - A.pos[0], cz - A.pos[2]], rb = [cx - B.pos[0], cz - B.pos[2]];
    const va = pointVel(A, aPit, ra), vb = pointVel(B, bPit, rb);
    const vrel = (vb[0] - va[0]) * nx + (vb[1] - va[1]) * nz;
    if (vrel >= 0) return 0;
    const closing = -vrel;
    if (aPit || bPit) {
      if (rubbing) return 0;
      // one-off: the cockpit is knocked aside and tugs its rig; the hitter
      // loses a little speed
      pitKick(A, aPit, -nx, -nz, closing);
      pitKick(B, bPit, nx, nz, closing);
      const base = Math.max(0, closing - 6) * CONFIG.damage.racerScale;
      A.applyDamage(base * (aPit ? 1.4 : 0.4));
      B.applyDamage(base * (bPit ? 1.4 : 0.4));
      return closing;
    }
    // --- engine on engine: impulse at the contact point
    // perp(r) . n: how much a push along n at r turns the rig
    const ta = -ra[1] * nx + ra[0] * nz, tb = -rb[1] * nx + rb[0] * nz;
    const kA = 1 + (ta * ta) / INERTIA, kB = 1 + (tb * tb) / INERTIA;
    const jImp = ((1 + RESTITUTION) * closing) / (kA + kB);
    shove(A, -jImp, nx, nz, ta);
    shove(B, jImp, nx, nz, tb);
    // --- damage, unless it is a sustained rub that never became a real hit
    if (rubbing && closing < RUB_HARD) return 0;
    const base = Math.max(0, closing - 6) * CONFIG.damage.racerScale;
    A.applyDamage(base);
    B.applyDamage(base);
    return closing;
  }

  // Lap counting and standings, once per frame.
  update(dt) {
    this.time += dt;
    if (this.state === 'countdown' && this.time >= 0) this.start();
    if (this.state === 'countdown') return;

    const L = this.track.length;
    for (const r of this.racers) {
      if (r.finished) continue;
      const done = Math.max(0, Math.floor(r.progress / L));
      if (done > r.lapsDone) {
        r.lapTimes.push(this.time - r.lapStart);
        r.lapStart = this.time;
        r.lapsDone = done;
        if (done >= CONFIG.laps) {
          r.finished = true;
          r.finishTime = this.time;
          this.finishOrder.push(r);
          this.events.push({ type: 'finish', racer: r, place: this.finishOrder.length });
        } else {
          this.events.push({ type: 'lap', racer: r, lap: done + 1 });
        }
      }
    }

    this.standings = this.racers.slice().sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });
    this.standings.forEach((r, i) => (r.place = i + 1));

    if (this.state === 'racing' && this.racers.every((r) => r.finished)) this.state = 'done';
  }

  currentLap(r) {
    return Math.min(CONFIG.laps, Math.max(1, Math.floor(r.progress / this.track.length) + 1));
  }
}

// Velocity of a contact point: rig velocity plus its yaw (steering + spin).
// A point at world offset r from the rig centre moves at w * (-r.z, r.x).
function pointVel(r, pit, off) {
  if (pit) return [r.vel[0], r.vel[2]];
  const w = r.yawRate + (r.spin || 0);
  return [r.vel[0] - w * off[1], r.vel[2] + w * off[0]];
}

// Positional correction: an engine moves the rig; a cockpit mostly swings
// sideways on its cables, dragging its rig a little.
function nudge(r, pit, dx, dz) {
  if (!pit) { r.pos[0] += dx; r.pos[2] += dz; return; }
  const rx = Math.cos(r.yaw), rz = Math.sin(r.yaw);
  r.cockpitSwing = clampSwing((r.cockpitSwing || 0) + dx * rx + dz * rz);
  r.pos[0] += dx * PIT_SHARE; r.pos[2] += dz * PIT_SHARE;
}

// Apply impulse j along n (per unit rig mass) to a rig. t = perp(r) . n at
// the contact.
function shove(r, j, nx, nz, t) {
  r.vel[0] += nx * j; r.vel[2] += nz * j;
  r.spin = (r.spin || 0) + Math.max(-MAX_SPIN_KICK, Math.min(MAX_SPIN_KICK, (t * j) / INERTIA));
}

// A fresh cockpit contact, seen from one side (n points away from the other
// racer). The cockpit's owner is tugged along n and its sled swings; the
// racer that hit it loses a little speed.
function pitKick(r, pit, nx, nz, closing) {
  if (pit) {
    r.vel[0] += nx * closing * 0.18; r.vel[2] += nz * closing * 0.18;
    const rx = Math.cos(r.yaw), rz = Math.sin(r.yaw);
    r.cockpitSwing = clampSwing((r.cockpitSwing || 0) + (nx * rx + nz * rz) * closing * 0.08);
  } else {
    r.vel[0] += nx * closing * 0.12; r.vel[2] += nz * closing * 0.12;
  }
}

const clampSwing = (s) => Math.max(-6, Math.min(6, s));

// Closest points between segments a (ax,az)-(bx,bz) of s1 and of s2, into
// out.{ax,az} (on s1) and out.{bx,bz} (on s2). Ericson, Real-Time Collision
// Detection 5.1.9, in 2D.
function closestSegSeg(s1, s2, out) {
  const d1x = s1.bx - s1.ax, d1z = s1.bz - s1.az;
  const d2x = s2.bx - s2.ax, d2z = s2.bz - s2.az;
  const rx = s1.ax - s2.ax, rz = s1.az - s2.az;
  const a = d1x * d1x + d1z * d1z, e = d2x * d2x + d2z * d2z, f = d2x * rx + d2z * rz;
  let s, t;
  if (a <= 1e-9 && e <= 1e-9) { s = t = 0; }
  else if (a <= 1e-9) { s = 0; t = clamp01(f / e); }
  else {
    const c = d1x * rx + d1z * rz;
    if (e <= 1e-9) { t = 0; s = clamp01(-c / a); }
    else {
      const b = d1x * d2x + d1z * d2z, den = a * e - b * b;
      s = den > 1e-9 ? clamp01((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp01(-c / a); }
      else if (t > 1) { t = 1; s = clamp01((b - c) / a); }
    }
  }
  out.ax = s1.ax + d1x * s; out.az = s1.az + d1z * s;
  out.bx = s2.ax + d2x * t; out.bz = s2.az + d2z * t;
}
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
