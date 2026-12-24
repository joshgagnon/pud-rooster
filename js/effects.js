import { mulberry32 } from './noise.js';
import { lerp, clamp, m4 } from './math.js';
import { pushSprite, pushBeam } from './gl.js';
import { RIG_POINTS } from './vehicle.js';

// Simple struct-of-arrays particle pool.
class Pool {
  constructor(max) {
    this.max = max;
    this.n = 0;
    const F = () => new Float32Array(max);
    this.px = F(); this.py = F(); this.pz = F();
    this.vx = F(); this.vy = F(); this.vz = F();
    this.life = F(); this.maxLife = F();
    this.s0 = F(); this.s1 = F();
    this.c0 = new Float32Array(max * 4);
    this.c1 = new Float32Array(max * 4);
    this.drag = F(); this.grav = F();
    this.rot = F(); this.rotV = F();
  }

  spawn(x, y, z, vx, vy, vz, life, s0, s1, c0, c1, drag = 0, grav = 0, rot = 0, rotV = 0) {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.px[i] = x; this.py[i] = y; this.pz[i] = z;
    this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
    this.life[i] = life; this.maxLife[i] = life;
    this.s0[i] = s0; this.s1[i] = s1;
    this.c0.set(c0, i * 4);
    this.c1.set(c1, i * 4);
    this.drag[i] = drag; this.grav[i] = grav;
    this.rot[i] = rot; this.rotV[i] = rotV;
  }

  _move(from, to) {
    for (const k of ['px', 'py', 'pz', 'vx', 'vy', 'vz', 'life', 'maxLife', 's0', 's1', 'drag', 'grav', 'rot', 'rotV']) this[k][to] = this[k][from];
    this.c0.copyWithin(to * 4, from * 4, from * 4 + 4);
    this.c1.copyWithin(to * 4, from * 4, from * 4 + 4);
  }

  update(dt) {
    let i = 0;
    while (i < this.n) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.n--;
        if (i !== this.n) this._move(this.n, i);
        continue;
      }
      const d = Math.exp(-this.drag[i] * dt);
      this.vx[i] *= d; this.vy[i] *= d; this.vz[i] *= d;
      this.vy[i] -= this.grav[i] * dt;
      this.px[i] += this.vx[i] * dt;
      this.py[i] += this.vy[i] * dt;
      this.pz[i] += this.vz[i] * dt;
      this.rot[i] += this.rotV[i] * dt;
      i++;
    }
  }

  writeSprites(batch) {
    for (let i = 0; i < this.n; i++) {
      const t = 1 - this.life[i] / this.maxLife[i];
      const o = i * 4;
      pushSprite(
        batch, this.px[i], this.py[i], this.pz[i], lerp(this.s0[i], this.s1[i], t),
        lerp(this.c0[o], this.c1[o], t), lerp(this.c0[o + 1], this.c1[o + 1], t),
        lerp(this.c0[o + 2], this.c1[o + 2], t), lerp(this.c0[o + 3], this.c1[o + 3], t),
        this.rot[i]
      );
    }
  }

  writeStreaks(batch, stretch) {
    for (let i = 0; i < this.n; i++) {
      const t = 1 - this.life[i] / this.maxLife[i];
      const o = i * 4;
      const A = [this.px[i], this.py[i], this.pz[i]];
      const B = [A[0] - this.vx[i] * stretch, A[1] - this.vy[i] * stretch, A[2] - this.vz[i] * stretch];
      const w = lerp(this.s0[i], this.s1[i], t);
      pushBeam(batch, A, w, B, w * 0.5,
        lerp(this.c0[o], this.c1[o], t), lerp(this.c0[o + 1], this.c1[o + 1], t),
        lerp(this.c0[o + 2], this.c1[o + 2], t), lerp(this.c0[o + 3], this.c1[o + 3], t));
    }
  }
}

const DUST0 = [0.86, 0.72, 0.55, 0.42];
const DUST1 = [0.9, 0.78, 0.62, 0.0];

export class Effects {
  constructor() {
    this.rng = mulberry32(77);
    this.dust = new Pool(4000);
    this.smoke = new Pool(1500);
    this.fire = new Pool(2500);
    this.sparks = new Pool(1500);
    this.lines = []; // speed lines: {p, dir, len, life, max}
    this.acc = new Map();
  }

  reset() {
    this.dust.n = this.smoke.n = this.fire.n = this.sparks.n = 0;
    this.lines.length = 0;
    this.acc.clear();
  }

  _rate(key, perSecond, dt) {
    let a = (this.acc.get(key) || 0) + perSecond * dt;
    const n = Math.floor(a);
    a -= n;
    this.acc.set(key, a);
    return n;
  }

  explosion(p) {
    const R = this.rng;
    for (let i = 0; i < 60; i++) {
      const a = R() * Math.PI * 2, e = R() * 0.9, sp = 8 + R() * 28;
      this.fire.spawn(p[0], p[1], p[2], Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp * 0.8 + 4, Math.sin(a) * Math.cos(e) * sp,
        0.4 + R() * 0.6, 2.5 + R() * 2, 7 + R() * 5, [1.0, 0.65, 0.25, 1.0], [0.8, 0.2, 0.05, 0.0], 2.5, -3);
    }
    for (let i = 0; i < 40; i++) {
      const a = R() * Math.PI * 2, sp = 3 + R() * 10;
      this.smoke.spawn(p[0], p[1], p[2], Math.cos(a) * sp, 3 + R() * 8, Math.sin(a) * sp,
        2 + R() * 2.5, 3 + R() * 2, 12 + R() * 8, [0.18, 0.16, 0.15, 0.75], [0.35, 0.32, 0.3, 0.0], 1.2, -1.5, R() * 6, (R() - 0.5));
    }
    this.sparkBurst(p, [0, 1, 0], 70, [0, 0, 0]);
  }

  sparkBurst(p, normal, count, baseVel) {
    const R = this.rng;
    for (let i = 0; i < count; i++) {
      const sp = 8 + R() * 30;
      this.sparks.spawn(
        p[0], p[1], p[2],
        baseVel[0] * 0.6 + normal[0] * sp * R() + (R() - 0.5) * 22,
        baseVel[1] * 0.6 + 4 + R() * 14,
        baseVel[2] * 0.6 + normal[2] * sp * R() + (R() - 0.5) * 22,
        0.25 + R() * 0.45, 0.09, 0.05, [1.0, 0.85, 0.5, 1.0], [1.0, 0.4, 0.1, 0.0], 1.0, 28
      );
    }
  }

  // Yolk, albumen and shell shards. vel: carried velocity, n: amount scale.
  yolkBurst(p, normal, vel, n = 1) {
    const R = this.rng;
    const YOLK0 = [1.0, 0.72, 0.08, 0.95], YOLK1 = [0.95, 0.6, 0.05, 0.0];
    const WHITE0 = [1, 1, 0.95, 0.75], WHITE1 = [1, 1, 0.95, 0.0];
    for (let i = 0; i < 26 * n; i++) {
      const a = R() * Math.PI * 2, sp = 4 + R() * 16;
      const yolk = i % 3 === 0;
      this.dust.spawn(p[0], p[1], p[2],
        vel[0] * 0.4 + normal[0] * sp * 0.6 + Math.cos(a) * sp, vel[1] * 0.2 + normal[1] * sp * 0.5 + 2 + R() * 6, vel[2] * 0.4 + normal[2] * sp * 0.6 + Math.sin(a) * sp,
        0.5 + R() * 0.6, yolk ? 0.9 : 0.7, yolk ? 2.2 : 2.6, yolk ? YOLK0 : WHITE0, yolk ? YOLK1 : WHITE1, 2.2, 14, R() * 6, R() - 0.5);
    }
    for (let i = 0; i < 18 * n; i++) {
      const a = R() * Math.PI * 2, sp = 6 + R() * 18;
      this.sparks.spawn(p[0], p[1], p[2], vel[0] * 0.5 + Math.cos(a) * sp, 4 + R() * 10, vel[2] * 0.5 + Math.sin(a) * sp,
        0.4 + R() * 0.5, 0.12, 0.08, [1, 0.97, 0.9, 0.9], [0.9, 0.85, 0.75, 0.0], 0.8, 26);
    }
  }

  handleEvent(e, racer) {
    if (e.type === 'eggSplat') return this.yolkBurst(e.pos, e.normal, [e.vel[0] * 0.1, 0, e.vel[2] * 0.1], 0.7);
    if (e.type === 'eggHit') return this.yolkBurst(e.pos, [0, 1, 0], e.vel, 1.6);
    if (e.type === 'eggPickup') {
      const R = this.rng;
      for (let i = 0; i < (e.kind === 'carton' ? 40 : 18); i++) {
        const a = R() * Math.PI * 2, sp = 3 + R() * 8;
        this.fire.spawn(e.pos[0], e.pos[1], e.pos[2], Math.cos(a) * sp + e.racer.vel[0] * 0.8, 1 + R() * 6, Math.sin(a) * sp + e.racer.vel[2] * 0.8,
          0.35 + R() * 0.35, 0.8, 0.1, [1.0, 0.85, 0.35, 0.9], [1, 0.6, 0.2, 0], 2, 0);
      }
      return;
    }
    if (e.type === 'eggFire') {
      const R = this.rng;
      for (let i = 0; i < 6; i++) {
        this.dust.spawn(e.pos[0], e.pos[1], e.pos[2], racer.vel[0] * 0.85 + (R() - 0.5) * 4, 1 + R() * 2, racer.vel[2] * 0.85 + (R() - 0.5) * 4,
          0.35, 0.5, 1.8, [1, 1, 1, 0.5], [1, 1, 1, 0], 3, -1, R() * 6, R() - 0.5);
      }
      return;
    }
    if (e.type === 'wall') this.sparkBurst(e.pos, e.normal, Math.min(40, 6 + e.impact), racer.vel);
    else if (e.type === 'destroyed') this.explosion(e.pos);
    else if (e.type === 'bump') this.sparkBurst(e.pos, [0, 1, 0], Math.min(30, e.impact * 2), [0, 0, 0]);
    else if (e.type === 'land') {
      const R = this.rng;
      for (let i = 0; i < 20; i++) {
        const a = R() * Math.PI * 2;
        this.dust.spawn(racer.pos[0], racer.groundY + 0.5, racer.pos[2], Math.cos(a) * 14 + racer.vel[0] * 0.3, 2 + R() * 3, Math.sin(a) * 14 + racer.vel[2] * 0.3,
          1 + R(), 2, 9, DUST0, DUST1, 1.5, -0.5, R() * 6, R() - 0.5);
      }
    }
  }

  update(dt, racers, cam, playerSpeed) {
    const R = this.rng;
    for (const r of racers) {
      const fx = Math.sin(r.yaw), fz = -Math.cos(r.yaw);
      const speed = Math.abs(r.speed);
      if (r.destroyed > 0) {
        // smouldering wreck
        const n = this._rate(r.id + ':wreck', 30, dt);
        for (let i = 0; i < n; i++) {
          this.smoke.spawn(r.pos[0] + (R() - 0.5) * 3, r.pos[1], r.pos[2] + (R() - 0.5) * 3, (R() - 0.5) * 3, 5 + R() * 4, (R() - 0.5) * 3,
            2 + R(), 2, 9, [0.12, 0.11, 0.1, 0.7], [0.3, 0.28, 0.26, 0], 0.8, -1, R() * 6, R() - 0.5);
          this.fire.spawn(r.pos[0] + (R() - 0.5) * 3, r.pos[1], r.pos[2] + (R() - 0.5) * 3, 0, 4 + R() * 4, 0,
            0.3 + R() * 0.3, 1.5, 3.5, [1, 0.6, 0.2, 0.9], [0.7, 0.15, 0.05, 0], 1, -2);
        }
        continue;
      }
      for (let side = -1; side <= 1; side += 2) {
        const nozzle = r.rigPoint(RIG_POINTS.nozzle(side));
        // Dust thrown up from the ground below each engine.
        if (r.grounded && speed > 22) {
          const n = this._rate(r.id + ':d' + side, clamp(speed / 150, 0, 1.3) * 45, dt);
          for (let i = 0; i < n; i++) {
            // behind and under the engine, kicked outward
            const back = 1 + R() * 3;
            const ox = r.pos[0] - fx * back + -fz * side * 2.6 + (R() - 0.5) * 2;
            const oz = r.pos[2] - fz * back + fx * side * 2.6 + (R() - 0.5) * 2;
            const out = 3 + R() * 6;
            this.dust.spawn(ox, r.groundY + 0.4, oz,
              r.vel[0] * 0.35 + (-fz) * side * out, 1.5 + R() * 4, r.vel[2] * 0.35 + fx * side * out,
              0.7 + R() * 0.8, 1.2, 4 + speed / 35, DUST0, DUST1, 1.8, -0.6, R() * 6, (R() - 0.5) * 2);
          }
        }
        // Damage smoke and fire
        if (r.damage > 50) {
          const n = this._rate(r.id + ':s' + side, (r.damage - 40) * 0.5, dt);
          for (let i = 0; i < n; i++) {
            this.smoke.spawn(nozzle[0], nozzle[1] + 0.4, nozzle[2], r.vel[0] * 0.5 + (R() - 0.5) * 3, 2 + R() * 2, r.vel[2] * 0.5 + (R() - 0.5) * 3,
              0.8 + R() * 0.8, 0.8, 4, [0.15, 0.14, 0.13, 0.6], [0.3, 0.3, 0.3, 0.0], 2.5, -1, R() * 6, R() - 0.5);
          }
          if (r.damage > 78) {
            const m = this._rate(r.id + ':f' + side, 40, dt);
            for (let i = 0; i < m; i++) {
              this.fire.spawn(nozzle[0], nozzle[1] + 0.5, nozzle[2], r.vel[0] * 0.8, 2, r.vel[2] * 0.8, 0.15 + R() * 0.15, 0.8, 1.6, [1, 0.6, 0.2, 0.9], [0.8, 0.2, 0.05, 0], 2, -2);
            }
          }
        }
        // Venting steam when overheated
        if (r.overheat > 0) {
          const n = this._rate(r.id + ':o' + side, 35, dt);
          for (let i = 0; i < n; i++) {
            this.smoke.spawn(nozzle[0], nozzle[1] + 0.9, nozzle[2], r.vel[0] * 0.6 + (R() - 0.5) * 4, 6 + R() * 4, r.vel[2] * 0.6 + (R() - 0.5) * 4,
              0.6 + R() * 0.5, 0.8, 3.5, [0.95, 0.95, 0.95, 0.55], [1, 1, 1, 0], 2, -2, R() * 6, R() - 0.5);
          }
        }
      }
      // Grinding sparks
      if (r.wallContact && r.scrapeSpeed > 20) {
        const n = this._rate(r.id + ':scrape', 90, dt);
        const sideX = -fz * r.wallContact, sideZ = fx * r.wallContact;
        const p = [r.pos[0] + sideX * 3.4, r.pos[1] - 0.3, r.pos[2] + sideZ * 3.4];
        for (let i = 0; i < n; i++) {
          this.sparks.spawn(p[0], p[1], p[2], r.vel[0] * 0.7 - sideX * R() * 10 + (R() - 0.5) * 10, 3 + R() * 9, r.vel[2] * 0.7 - sideZ * R() * 10 + (R() - 0.5) * 10,
            0.2 + R() * 0.3, 0.08, 0.04, [1, 0.85, 0.5, 1], [1, 0.4, 0.1, 0], 1, 25);
        }
      }
    }

    // Speed lines streaming past the camera.
    if (cam && playerSpeed > 85) {
      const intensity = clamp((playerSpeed - 85) / 100, 0, 1);
      const n = this._rate('lines', 40 + intensity * 120, dt);
      const f = cam.forward;
      const up = [0, 1, 0];
      const right = [f[2] * up[1] - f[1] * up[2], f[0] * up[2] - f[2] * up[0], f[1] * up[0] - f[0] * up[1]];
      for (let i = 0; i < n; i++) {
        const a = R() * Math.PI * 2, rad = 5 + R() * 16, ahead = 25 + R() * 60;
        const p = [
          cam.pos[0] + f[0] * ahead + right[0] * Math.cos(a) * rad,
          cam.pos[1] + f[1] * ahead + Math.sin(a) * rad * 0.6,
          cam.pos[2] + f[2] * ahead + right[2] * Math.cos(a) * rad,
        ];
        this.lines.push({ p, dir: f.slice(), len: playerSpeed * 0.06, life: 0.35, max: 0.35, a: intensity });
      }
    }
    for (let i = this.lines.length - 1; i >= 0; i--) {
      this.lines[i].life -= dt;
      if (this.lines[i].life <= 0) this.lines.splice(i, 1);
    }

    this.dust.update(dt);
    this.smoke.update(dt);
    this.fire.update(dt);
    this.sparks.update(dt);
  }

  // Fill render batches: pooled particles + per-frame flames, tethers, cables.
  fill(B, racers, time, extras = {}) {
    const R = this.rng;
    this.dust.writeSprites(B.partAlpha);
    this.smoke.writeSprites(B.partAlpha);
    this.fire.writeSprites(B.partAdd);
    this.sparks.writeStreaks(B.beamAdd, 0.03);
    for (const l of this.lines) {
      const k = l.life / l.max;
      const a = Math.sin(k * Math.PI) * 0.14 * l.a;
      pushBeam(B.beamAdd, l.p, 0.035, [l.p[0] - l.dir[0] * l.len, l.p[1] - l.dir[1] * l.len, l.p[2] - l.dir[2] * l.len], 0.01, 1, 0.95, 0.85, a);
    }

    if (extras.eggs) {
      const E = extras.eggs;
      for (const g of E.eggs) {
        pushSprite(B.partAdd, g.pos[0], g.pos[1], g.pos[2], 1.8, 0.35, 0.3, 0.2, 0.6, 0);
        const sp = Math.hypot(g.vel[0], g.vel[1], g.vel[2]) || 1;
        const k = 0.05;
        pushBeam(B.beamAdd, g.pos, 0.45, [g.pos[0] - g.vel[0] * k, g.pos[1] - g.vel[1] * k, g.pos[2] - g.vel[2] * k], 0.05, 0.5, 0.45, 0.35, 0.35 * Math.min(1, sp / 80));
      }
      for (const p of E.pickups) {
        if (p.respawn > 0) continue;
        const pulse = 0.75 + 0.25 * Math.sin(time * 4 + p.phase);
        const carton = p.kind === 'carton';
        pushSprite(B.partAdd, p.pos[0], p.pos[1] + 0.4, p.pos[2], (carton ? 5.5 : 4.2) * pulse, 0.55, carton ? 0.32 : 0.42, 0.12, 0.55, 0);
      }
    }

    for (const r of racers) {
      const tc = r.def.colors.tether;
      if (r.destroyed > 0) continue;
      const thr = r.frozen ? r.input.throttle : Math.max(r.input.throttle, r.boosting ? 1 : 0);
      const back = m4.transformDir(r.rigM, [0, 0, 1]);
      for (let side = -1; side <= 1; side += 2) {
        const em = r.engineM[side < 0 ? 0 : 1];
        const nozzle = m4.transformPoint(em, [0, 0, 3.4]);
        const flick = 0.85 + 0.3 * R();
        const over = r.overheat > 0 ? 0.25 : 1;
        const len = (1.2 + thr * 2.6 + (r.boosting ? 4.5 : 0)) * flick * over;
        const col = r.boosting ? [0.55, 0.75, 1.0] : [1.0, 0.55, 0.2];
        const end = [nozzle[0] + back[0] * len, nozzle[1] + back[1] * len, nozzle[2] + back[2] * len];
        pushBeam(B.beamAdd, nozzle, 0.55 * over, end, 0.1, col[0], col[1], col[2], 0.9);
        const mid = [nozzle[0] + back[0] * len * 0.35, nozzle[1] + back[1] * len * 0.35, nozzle[2] + back[2] * len * 0.35];
        pushBeam(B.beamAdd, nozzle, 0.35, mid, 0.08, 1, 0.95, 0.85, 0.8 * over);
        pushSprite(B.partAdd, nozzle[0], nozzle[1], nozzle[2], (r.boosting ? 2.0 : 1.2) * flick, col[0], col[1], col[2], 0.4 * over);
        // Cables to the cockpit
        const ce = r.rigPoint(RIG_POINTS.cableEngine(side));
        const cc = m4.transformPoint(r.cockpitM, RIG_POINTS.cableCockpit(side));
        pushBeam(B.beamAlpha, ce, 0.06, cc, 0.05, 0.1, 0.1, 0.11, 0.95);
      }
      // Energy tether between the engines (two flickering strands)
      const tL = m4.transformPoint(r.engineM[0], [1.15, 0.1, -1.2]);
      const tR = m4.transformPoint(r.engineM[1], [-1.15, 0.1, -1.2]);
      for (let k = 0; k < 2; k++) {
        const j = (R() - 0.5) * 0.25;
        const mid = [(tL[0] + tR[0]) / 2, (tL[1] + tR[1]) / 2 + j, (tL[2] + tR[2]) / 2 + (R() - 0.5) * 0.2];
        const a = 0.55 + 0.35 * R();
        pushBeam(B.beamAdd, tL, 0.16, mid, 0.22, tc[0], tc[1], tc[2], a);
        pushBeam(B.beamAdd, mid, 0.22, tR, 0.16, tc[0], tc[1], tc[2], a);
      }
      pushSprite(B.partAdd, tL[0], tL[1], tL[2], 0.6, tc[0], tc[1], tc[2], 0.8);
      pushSprite(B.partAdd, tR[0], tR[1], tR[2], 0.6, tc[0], tc[1], tc[2], 0.8);
    }

    // Start lights on the gantry
    if (extras.startLights) {
      for (const L of extras.startLights) {
        pushSprite(B.partAdd, L.p[0], L.p[1], L.p[2], L.on ? 3.2 : 1.4, L.c[0], L.c[1], L.c[2], L.on ? 1.0 : 0.25);
      }
    }
  }
}
