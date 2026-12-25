import { CONFIG } from './config.js';
import { clamp, lerp, damp, wrapAngle, m4 } from './math.js';

export const ENGINE_OFFSET = 2.6; // lateral distance of each engine from the rig centre
export const CABLE_LENGTH = 10.5; // engines -> cockpit

// A racer is a pair of engine nacelles towing a small cockpit sled. Physics
// treats the engine pair as one hovering body; the cockpit is visual.
export class Racer {
  constructor(id, def, isPlayer = false) {
    this.id = id;
    this.def = def;
    this.name = def.name;
    this.isPlayer = isPlayer;
    this.skill = def.skill ?? 1;
    this.input = { throttle: 0, brake: 0, steer: 0, boost: false, repair: false };
    this.reset();
  }

  reset() {
    this.pos = [0, 0, 0];
    this.vel = [0, 0, 0];
    this.yaw = 0;
    this.yawRate = 0;
    this.speed = 0;
    this.trackIdx = 0;
    this.s = 0;
    this.lateral = 0;
    this.hw = 20;
    this.progress = 0;
    this.heat = 0;
    this.overheat = 0;
    this.damage = 0;
    this.destroyed = 0;
    this.boosting = false;
    this.grounded = true;
    this.airTime = 0;
    this.startBoost = 0;
    this.startPenalty = 0;
    this.lapsDone = 0;
    this.lapStart = 0;
    this.lapTimes = [];
    this.finished = false;
    this.finishTime = 0;
    this.place = 0;
    this.frozen = true;
    this.prevTarget = null;
    this.wallContact = 0;
    this.scrapeSpeed = 0;
    this.slopeF = 0;
    this.bankSlope = 0;
    this.trackHeading = 0;
    this.groundY = 0;
    this.topSpeedMul = 1;
    this.easy = false; // nephew mode: no damage or overheating, bouncy walls
    this.heatMul = 1; // boost heat-up rate (rubber banding eases it for trailing AI)
    this.wrongWay = 0;
    this.eggs = 0;
    this.eggCooldown = 0;
    this.spin = 0;
    this.eggChoke = 0;
    this.eggSplat = 0;
    this.padBoost = 0;
    this.onPad = false;
    this.events = [];
    for (const k in this.input) this.input[k] = typeof this.input[k] === 'boolean' ? false : 0;
    // visual state
    this.pitch = 0;
    this.roll = 0;
    this.cockpitSwing = 0;
    this.cockpitY = 0;
    this.cockpitIdx = -1;
    this.cockpitPos = [0, 0, 0];
    this.cockpitYaw = 0;
    this.cockpitPitch = 0;
    this.cockpitRoll = 0;
    this.wobble = Math.random() * 100;
    this.rigM = m4.identity();
    this.engineM = [m4.identity(), m4.identity()];
    this.cockpitM = m4.identity();
  }

  placeAt(track, s, lateral) {
    s = track.wrapS(s);
    const f = track.frameAt(s);
    const p = track.pointAt(s, lateral);
    this.pos = [p[0], p[1] + CONFIG.physics.hoverHeight - 0.45, p[2]];
    this.vel = [0, 0, 0];
    this.yaw = track.headingAt(s);
    this.trackIdx = f.idx;
    this.s = s;
    this.lateral = lateral;
    this.hw = f.hw;
    this.progress = s > track.length / 2 ? s - track.length : s;
    this.prevTarget = null;
    this.groundY = p[1];
    this.cockpitIdx = -1;
    this.cockpitY = p[1] + 1.4;
    this.cockpitSwing = 0;
    this.updateVisual(0, track, 0);
  }

  applyDamage(d) {
    if (this.destroyed > 0 || d <= 0 || this.easy) return;
    this.damage += d;
    if (this.damage >= 100) {
      this.damage = 100;
      this.destroyed = CONFIG.damage.respawnTime;
      this.boosting = false;
      this.events.push({ type: 'destroyed', pos: this.pos.slice() });
    }
  }

  respawn(track) {
    const s = this.s;
    const f = track.frameAt(s);
    const lat = clamp(this.lateral * 0.3, -f.hw * 0.4, f.hw * 0.4);
    const p = track.pointAt(s, lat);
    this.pos = [p[0], p[1] + CONFIG.physics.hoverHeight, p[2]];
    this.yaw = track.headingAt(s);
    const v = 30;
    this.vel = [Math.sin(this.yaw) * v, 0, -Math.cos(this.yaw) * v];
    this.speed = v;
    this.damage = 30;
    this.heat = 0;
    this.overheat = 0;
    this.destroyed = 0;
    this.prevTarget = null;
    this.cockpitIdx = -1;
    this.events.push({ type: 'respawn' });
  }

  _trackUpdate(track, q) {
    const prevS = this.s;
    this.trackIdx = q.idx;
    this.s = q.s;
    this.lateral = q.lateral;
    this.hw = q.hw;
    this.progress += track.deltaS(prevS, q.s);
    this.trackHeading = Math.atan2(q.tx, -q.tz);
  }

  step(dt, track) {
    const P = CONFIG.physics, H = CONFIG.heat, D = CONFIG.damage;
    const inp = this.input;

    if (this.destroyed > 0) {
      this.destroyed -= dt;
      const k = Math.exp(-2.5 * dt);
      this.vel[0] *= k; this.vel[2] *= k;
      this.pos[0] += this.vel[0] * dt; this.pos[2] += this.vel[2] * dt;
      const q = track.project(this.pos[0], this.pos[2], this.trackIdx);
      const lim = q.hw - P.wallInset;
      if (Math.abs(q.lateral) > lim) {
        const side = Math.sign(q.lateral), pen = Math.abs(q.lateral) - lim;
        this.pos[0] -= q.rx * side * pen; this.pos[2] -= q.rz * side * pen;
      }
      this._trackUpdate(track, q);
      this.pos[1] = damp(this.pos[1], q.surfaceY + 0.6, 6, dt);
      this.groundY = q.surfaceY;
      this.speed = Math.hypot(this.vel[0], this.vel[2]);
      if (this.destroyed <= 0) this.respawn(track);
      return;
    }

    if (this.frozen) {
      this.vel[0] = this.vel[2] = 0;
      this.speed = 0;
      const q = track.project(this.pos[0], this.pos[2], this.trackIdx);
      this._vertical(dt, q);
      return;
    }

    // --- steering: yaw rate limited by available grip at this speed
    const sp = this.speed;
    const absV = Math.abs(sp);
    const braking = inp.brake > 0.05 && sp > 15;
    const grip = P.grip * (braking ? P.brakeGripBonus : 1) * (this.grounded ? 1 : 0.45);
    const maxYaw = Math.min(P.maxYawRate, grip / Math.max(absV, 1)) * Math.min(1, absV / 4 + 0.15);
    const dir = sp < -0.5 ? -1 : 1;
    this.yawRate = damp(this.yawRate, inp.steer * maxYaw * dir, P.steerResponse, dt);
    this.yaw = wrapAngle(this.yaw + this.yawRate * dt);
    if (this.spin !== 0) {
      // knocked round by an egg or a collision: an extra decaying yaw the
      // pilot can't steer out of
      this.yaw = wrapAngle(this.yaw + this.spin * dt);
      this.spin *= Math.exp(-3.2 * dt);
      if (Math.abs(this.spin) < 0.02) this.spin = 0;
    }

    // --- velocity in the new heading frame (sideways component = slip)
    const fx = Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const rx = -fz, rz = fx;
    let vf = this.vel[0] * fx + this.vel[2] * fz;
    let vl = this.vel[0] * rx + this.vel[2] * rz;
    const keep = Math.exp(-P.lateralDamping * dt * (this.grounded ? 1 : 0.3));
    const lost = Math.abs(vl) * (1 - keep);
    vl *= keep;
    if (vf > 0) vf += lost * P.slipRecovery;

    // --- thrust
    let thrustMul = 1;
    if (this.overheat > 0) thrustMul *= 0.3;
    if (inp.repair && this.damage > 0) thrustMul *= D.repairThrust;
    if (this.startPenalty > 0) thrustMul *= 0.35;
    if (this.eggChoke > 0) {
      thrustMul *= 0.45;
      this.eggChoke -= dt;
    }
    const thr = Math.max(inp.throttle, this.startBoost > 0 ? 1 : 0);
    const pad = this.padBoost > 0;
    this.boosting = (inp.boost || this.startBoost > 0 || pad) && (this.overheat <= 0 || pad) && thr > 0.1 && vf > 3;
    const dmgMul = 1 - (this.damage / 100) * D.maxSpeedPenalty;
    let vmax = (this.boosting ? P.boostMaxSpeed : P.maxSpeed) * dmgMul * this.topSpeedMul;
    if (pad) vmax = Math.max(vmax, CONFIG.pads.maxSpeed * this.topSpeedMul);
    let a = 0;
    if (thr > 0 && vf > -2) {
      const x = clamp(vf / vmax, 0, 1);
      a += thr * (P.accel + (this.boosting ? P.boostAccel : 0) + (pad ? CONFIG.pads.accel : 0)) * (1 - x * x) * (pad ? Math.max(thrustMul, 0.8) : thrustMul);
    }
    if (vf > vmax) a -= (vf - vmax) * 0.9;
    if (inp.brake > 0) {
      if (vf > 0.5) a -= inp.brake * P.brakeDecel;
      else if (vf > -P.reverseSpeed) a -= inp.brake * P.reverseAccel;
    }
    a -= vf * P.coastDrag * (thr > 0 ? 0.15 : 1);
    if (this.grounded) a -= P.gravity * this.slopeF * 0.5;
    vf += a * dt;
    if (thr === 0 && inp.brake === 0 && Math.abs(vf) < 0.5) vf = 0;

    this.vel[0] = fx * vf + rx * vl;
    this.vel[2] = fz * vf + rz * vl;

    // --- heat / overheating
    if (this.padBoost > 0) this.padBoost -= dt;
    if (this.boosting && this.startBoost <= 0 && !pad && !this.easy) this.heat += H.boostRate * dt * this.heatMul;
    else this.heat -= H.coolRate * dt * (thr > 0 ? 0.75 : 1.4);
    if (this.overheat > 0) {
      this.overheat -= dt;
      this.heat -= dt * 0.25;
      if (this.overheat <= 0) this.overheat = 0;
    }
    if (this.heat >= 1 && this.overheat <= 0) {
      this.heat = 1;
      this.overheat = H.overheatTime;
      this.boosting = false;
      this.events.push({ type: 'overheat' });
    }
    this.heat = clamp(this.heat, 0, 1);
    if (this.startBoost > 0) this.startBoost -= dt;
    if (this.startPenalty > 0) this.startPenalty -= dt;
    if (inp.repair && this.damage > 0) this.damage = Math.max(0, this.damage - D.repairRate * dt);

    // --- integrate & collide with the course walls
    this.pos[0] += this.vel[0] * dt;
    this.pos[2] += this.vel[2] * dt;
    let q = track.project(this.pos[0], this.pos[2], this.trackIdx);
    const limit = q.hw - P.wallInset;
    this.wallContact = 0;
    this.scrapeSpeed = 0;
    if (Math.abs(q.lateral) > limit) {
      const side = Math.sign(q.lateral);
      const pen = Math.abs(q.lateral) - limit;
      this.pos[0] -= q.rx * side * pen;
      this.pos[2] -= q.rz * side * pen;
      const vn = (this.vel[0] * q.rx + this.vel[2] * q.rz) * side;
      if (vn > 0 && this.easy) {
        // nephew mode: boing! Spring straight back off with a little hop
        const N = CONFIG.nephew, push = vn * (1 + N.bounce) + N.pop;
        this.vel[0] -= q.rx * side * push;
        this.vel[2] -= q.rz * side * push;
        this.vel[1] += Math.min(10, vn * N.hop);
      } else if (vn > 0) {
        this.vel[0] -= q.rx * side * vn * 1.3;
        this.vel[2] -= q.rz * side * vn * 1.3;
        const fric = Math.max(0.55, 1 - vn * 0.008);
        this.vel[0] *= fric;
        this.vel[2] *= fric;
      }
      if (vn > 0) {
        // glance off: turn the nose along the wall
        const th = Math.atan2(q.tx, -q.tz);
        const tgt = Math.cos(wrapAngle(this.yaw - th)) >= 0 ? th : th + Math.PI;
        this.yaw = wrapAngle(this.yaw + wrapAngle(tgt - this.yaw) * Math.min(0.6, vn * 0.02));
        this.applyDamage(Math.max(0, vn - D.wallThreshold) * D.wallScale);
        if (vn > 3) {
          this.events.push({
            type: 'wall',
            impact: vn,
            pos: [this.pos[0] + q.rx * side * 3.4, this.pos[1] - 0.6, this.pos[2] + q.rz * side * 3.4],
            normal: [-q.rx * side, 0, -q.rz * side],
          });
        }
      }
      this.wallContact = side;
      const spd = Math.hypot(this.vel[0], this.vel[2]);
      if (spd > 15 && !this.easy) {
        const k = Math.exp(-0.45 * dt);
        this.vel[0] *= k;
        this.vel[2] *= k;
        this.applyDamage(D.scrapeRate * dt * (spd / 100));
        this.scrapeSpeed = spd;
      }
      q = track.project(this.pos[0], this.pos[2], q.idx);
    }
    this.speed = this.vel[0] * Math.sin(this.yaw) - this.vel[2] * Math.cos(this.yaw);
    this._trackUpdate(track, q);
    this._padCheck(track);

    const tH = Math.hypot(q.tx3, q.tz3) || 1;
    const along = fx * q.tx + fz * q.tz;
    this.slopeF = (q.ty3 / tH) * along;
    this.bankSlope = q.slope;

    // wrong-way detection
    if (along < -0.3 && Math.abs(this.speed) > 5) this.wrongWay += dt;
    else this.wrongWay = Math.max(0, this.wrongWay - dt * 2);

    this._vertical(dt, q);
  }

  // Speed-up strips: touching one (while on the ground) gives a burst of thrust.
  _padCheck(track) {
    let on = false;
    if (this.grounded && track.pads) {
      for (const p of track.pads) {
        let d = this.s - p.s0;
        if (d < 0) d += track.length;
        if (d <= p.len && Math.abs(this.lateral - p.lat) <= p.w / 2 + 1.5) {
          on = true;
          break;
        }
      }
    }
    if (on) {
      if (!this.onPad) this.events.push({ type: 'pad' });
      this.padBoost = CONFIG.pads.time;
    }
    this.onPad = on;
  }

  _vertical(dt, q) {
    const P = CONFIG.physics;
    const ground = q.surfaceY;
    const target = ground + P.hoverHeight;
    const gvy = this.prevTarget === null ? 0 : clamp((target - this.prevTarget) / dt, -90, 90);
    this.prevTarget = target;
    const h = this.pos[1] - target;
    let ay = -P.gravity;
    if (h < 0) ay += -P.hoverStiffness * h - P.hoverDamping * (this.vel[1] - gvy);
    else if (h < 0.6) ay += -P.hoverDamping * 0.4 * (this.vel[1] - gvy);
    this.vel[1] += ay * dt;
    this.pos[1] += this.vel[1] * dt;
    const floor = ground + 0.6;
    if (this.pos[1] < floor) {
      const impact = gvy - this.vel[1];
      this.pos[1] = floor;
      if (this.vel[1] < gvy) this.vel[1] = gvy;
      if (impact > 14 && this.airTime > 0.25) this.events.push({ type: 'land', impact });
    }
    this.grounded = this.pos[1] - target < 0.8;
    this.airTime = this.grounded ? 0 : this.airTime + dt;
    this.groundY = ground;
  }

  // Pose, cockpit trailing and model matrices. Called once per rendered frame.
  updateVisual(dt, track, time) {
    const fx = Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const rx = -fz, rz = fx;
    const v = this.speed;
    const lam = dt > 0 ? dt : 1;

    const targetPitch = this.grounded
      ? Math.atan(this.slopeF)
      : clamp(Math.atan2(this.vel[1], Math.max(Math.abs(v), 1)) * 0.6, -0.4, 0.4);
    this.pitch = dt > 0 ? damp(this.pitch, targetPitch, 8, dt) : targetPitch;
    const along = Math.cos(wrapAngle(this.yaw - this.trackHeading));
    const bankRoll = Math.atan(this.bankSlope) * along;
    const lean = clamp(-this.yawRate * Math.abs(v) * 0.006, -0.55, 0.55);
    this.roll = dt > 0 ? damp(this.roll, bankRoll + lean, 6, dt) : bankRoll;

    const destroyed = this.destroyed > 0;
    const shake = destroyed ? 0 : (this.damage / 100) * 0.05 + (this.boosting ? 0.02 : 0);
    this.wobble += lam * (4 + Math.abs(v) * 0.03);
    const bob = destroyed ? -0.8 : Math.sin(time * 2.1 + this.id) * 0.08;

    let M = m4.translation(this.pos[0], this.pos[1] + bob, this.pos[2]);
    M = m4.multiply(M, m4.rotY(-this.yaw));
    M = m4.multiply(M, m4.rotX(this.pitch + (destroyed ? -0.15 : 0)));
    M = m4.multiply(M, m4.rotZ(this.roll + (destroyed ? 0.35 : 0)));
    this.rigM = M;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const w = this.wobble + i * 1.7;
      const y = Math.sin(w * 1.3) * (0.05 + shake) + Math.sin(w * 3.1) * shake * 0.5;
      const r = Math.sin(w * 0.9) * (0.015 + shake * 0.6);
      this.engineM[i] = m4.chain(M, m4.translation(side * ENGINE_OFFSET, y, 0), m4.rotZ(r), m4.rotX(Math.sin(w * 0.7) * shake * 0.4));
    }

    // Cockpit trails on its cables and swings to the outside of turns.
    const swingT = clamp(-this.yawRate * v * 0.045, -4.5, 4.5);
    this.cockpitSwing = dt > 0 ? damp(this.cockpitSwing, swingT, 3, dt) : swingT;
    let cx = this.pos[0] - fx * CABLE_LENGTH + rx * this.cockpitSwing;
    let cz = this.pos[2] - fz * CABLE_LENGTH + rz * this.cockpitSwing;
    const qc = track.project(cx, cz, this.cockpitIdx >= 0 ? this.cockpitIdx : this.trackIdx, 12);
    this.cockpitIdx = qc.idx;
    const lim = qc.hw - 1.4;
    if (Math.abs(qc.lateral) > lim) {
      const pen = Math.abs(qc.lateral) - lim, side = Math.sign(qc.lateral);
      cx -= qc.rx * side * pen;
      cz -= qc.rz * side * pen;
    }
    const groundC = qc.surfaceY;
    const yT = this.grounded ? groundC + 1.35 : Math.max(groundC + 1.35, this.pos[1] - 1.2);
    this.cockpitY = dt > 0 ? damp(this.cockpitY, yT, 10, dt) : yT;
    this.cockpitY = Math.max(this.cockpitY, groundC + 0.8);
    const cy = this.cockpitY + (destroyed ? -0.5 : Math.sin(time * 2.7 + this.id * 2) * 0.06);
    this.cockpitPos = [cx, cy, cz];
    const dx = this.pos[0] - cx, dz = this.pos[2] - cz;
    this.cockpitYaw = Math.atan2(dx, -dz);
    this.cockpitPitch = clamp(Math.atan2(this.pos[1] - cy, Math.hypot(dx, dz)) * 0.6, -0.35, 0.35);
    const rollT = this.roll * 1.4 + clamp(-this.cockpitSwing * 0.06, -0.3, 0.3);
    this.cockpitRoll = dt > 0 ? damp(this.cockpitRoll, rollT, 5, dt) : rollT;
    this.cockpitM = m4.chain(
      m4.translation(cx, cy, cz),
      m4.rotY(-this.cockpitYaw),
      m4.rotX(this.cockpitPitch),
      m4.rotZ(this.cockpitRoll)
    );
  }

  // World-space point on the rig (local: +x right, +y up, -z forward).
  rigPoint(local) {
    return m4.transformPoint(this.rigM, local);
  }
}

// ---------------------------------------------------------------------------
// Procedural models. Original "skimmer" designs: three engine families.
// Model space: +X right, +Y up, -Z forward. Vertex alpha = emissive.

export { buildRacerModels } from './models.js';

// Local attachment points used for beams and effects.
export const RIG_POINTS = {
  nozzle: (side) => [side * ENGINE_OFFSET, 0, 3.35],
  tether: (side) => [side * (ENGINE_OFFSET - 1.0), 0.1, -1.2],
  cableEngine: (side) => [side * ENGINE_OFFSET, 0.35, 2.9],
  cableCockpit: (side) => [side * 0.55, 0.45, -1.45],
  intake: (side) => [side * ENGINE_OFFSET, 0, -3.8],
};
