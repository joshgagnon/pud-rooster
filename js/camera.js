import { CONFIG } from './config.js';
import { clamp, lerp, damp, dampAngle, easeInOut, v3 } from './math.js';

// Zoom limits: chase boom multiplier, cockpit field-of-view multiplier.
const ZOOM = { chase: [0.62, 2.5], cockpit: [0.45, 1.2] };

function loadZoom() {
  try { return JSON.parse(localStorage.getItem('pud.zoom')) || {}; } catch (e) { return {}; }
}
function saveZoom(z) {
  try { localStorage.setItem('pud.zoom', JSON.stringify(z)); } catch (e) { /* ignore */ }
}

export class GameCamera {
  constructor() {
    this.mode = 'chase'; // 'chase' | 'cockpit'
    this.pos = [0, 10, 0];
    this.target = [0, 0, 0];
    this.forward = [0, 0, -1];
    this.fov = CONFIG.camera.baseFov;
    this.yaw = 0;
    this.rigY = 0;
    this.shake = 0;
    this.shakeT = 0;
    this.snap = true;
    // Free look (right mouse drag). Springs back when released.
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.looking = false;
    // Wheel zoom, kept separately per view: chase scales the boom, cockpit
    // scales the field of view. Eased towards the target, saved between visits.
    const saved = loadZoom();
    this.zoomT = { chase: saved.chase ?? 1, cockpit: saved.cockpit ?? 1 };
    this.zoom = { ...this.zoomT };
  }

  // Wheel pixels: scrolling down/towards you zooms out.
  zoomBy(px) {
    if (!px) return;
    const m = this.mode, Z = ZOOM[m];
    this.zoomT[m] = clamp(this.zoomT[m] * Math.exp(px * 0.0012), Z[0], Z[1]);
    saveZoom(this.zoomT);
  }

  resetZoom() {
    this.zoomT[this.mode] = 1;
    saveZoom(this.zoomT);
  }

  look(dx, dy, held, dt) {
    this.looking = held;
    if (held) {
      this.lookYaw += dx * 0.006;
      this.lookPitch = clamp(this.lookPitch - dy * 0.005, -0.35, 1.2);
      // keep yaw in (-pi, pi] so the spring-back takes the short way round
      this.lookYaw = Math.atan2(Math.sin(this.lookYaw), Math.cos(this.lookYaw));
    } else {
      this.lookYaw = damp(this.lookYaw, 0, 4, dt);
      this.lookPitch = damp(this.lookPitch, 0, 4, dt);
    }
  }

  toggle() {
    this.mode = this.mode === 'chase' ? 'cockpit' : 'chase';
    this.snap = true;
  }

  kick(amount) {
    this.shake = Math.min(1.5, this.shake + amount);
  }

  update(dt, racer, track, raceTime) {
    const C = CONFIG.camera;
    for (const m of ['chase', 'cockpit']) this.zoom[m] = this.snap ? this.zoomT[m] : damp(this.zoom[m], this.zoomT[m], 10, dt);
    const speed = Math.max(0, racer.speed);
    const speedK = clamp(speed / 200, 0, 1.2);
    if (this.snap) {
      this.yaw = racer.yaw;
      this.rigY = racer.pos[1];
    }
    this.shakeT += dt;
    this.shake = Math.max(0, this.shake - dt * 2.2);
    const rumble = speedK * speedK * 0.05 + (racer.boosting ? 0.04 : 0) + this.shake * 0.5;
    const sx = Math.sin(this.shakeT * 37.1) * rumble + Math.sin(this.shakeT * 23.3) * rumble * 0.5;
    const sy = Math.sin(this.shakeT * 41.7) * rumble * 0.7;

    if (this.mode === 'cockpit') {
      const cp = racer.cockpitPos;
      const engines = [racer.pos[0], racer.pos[1] + 0.7, racer.pos[2]];
      const dir = v3.norm(v3.sub(engines, cp));
      this.pos = [cp[0] - dir[0] * 0.4 + sx * 0.3, cp[1] + 1.15 + sy * 0.3, cp[2] - dir[2] * 0.4];
      const la = racer.yaw + this.lookYaw;
      const fx = Math.sin(la), fz = -Math.cos(la);
      const cpitch = Math.cos(this.lookPitch * 0.8), spitch = Math.sin(this.lookPitch * 0.8);
      this.target = [this.pos[0] + fx * 40 * cpitch, this.pos[1] - 0.95 + 40 * spitch, this.pos[2] + fz * 40 * cpitch];
      const fovT = (C.cockpitFov + speedK * C.speedFov * 0.8 + (racer.boosting ? 6 : 0)) * this.zoom.cockpit;
      this.fov = this.snap ? fovT : damp(this.fov, fovT, 3, dt);
    } else {
      // Follow the heading, softened so slides and wall hits read clearly.
      this.yaw = this.snap ? racer.yaw : dampAngle(this.yaw, racer.yaw, 4.5, dt);
      this.rigY = this.snap ? racer.pos[1] : damp(this.rigY, racer.pos[1], 7, dt);
      const zc = this.zoom.chase;
      let orbit = 0, dist = (C.chaseDistance + speed * 0.012) * zc, height = C.chaseHeight * (zc < 1 ? 0.6 + 0.4 * zc : zc * zc * 0.55 + 0.45 * zc);
      // Countdown intro: swing in from the front quarter to behind the rig.
      if (raceTime < 0) {
        const k = easeInOut(clamp((raceTime + CONFIG.countdown + 0.6) / (CONFIG.countdown * 0.9), 0, 1));
        orbit = lerp(2.5, 0, k);
        dist = lerp(20, dist, k);
        height = lerp(3.2, height, k);
      }
      const a = this.yaw + orbit + this.lookYaw;
      const fx = Math.sin(a), fz = -Math.cos(a);
      const rx = -fz, rz = fx;
      // pitch the boom up/down around the rig
      const el = Math.atan2(height, dist) + this.lookPitch;
      const boom = Math.hypot(height, dist);
      const hd = Math.cos(el) * boom;
      height = Math.sin(el) * boom;
      let px = racer.pos[0] - fx * hd + rx * sx;
      let pz = racer.pos[2] - fz * hd + rz * sx;
      let py = this.rigY + height + sy;
      // Keep the camera inside the course and above the ground.
      const q = track.project(px, pz, racer.trackIdx, 16);
      const lim = q.hw - 0.8;
      if (Math.abs(q.lateral) > lim) {
        const pen = Math.abs(q.lateral) - lim, side = Math.sign(q.lateral);
        px -= q.rx * side * pen;
        pz -= q.rz * side * pen;
      }
      py = Math.max(py, q.surfaceY + 1.6);
      this.pos = [px, py, pz];
      const rf = [Math.sin(racer.yaw), -Math.cos(racer.yaw)];
      // when free-looking, aim at the rig itself rather than ahead of it
      const lookK = clamp(Math.abs(this.lookYaw) * 2 + Math.abs(this.lookPitch), 0, 1);
      const look = (raceTime < 0 ? 4 : 10) * (1 - lookK);
      this.target = [racer.pos[0] + rf[0] * look, this.rigY + 1.0, racer.pos[2] + rf[1] * look];
      const fovT = C.baseFov + speedK * C.speedFov + (racer.boosting ? 6 : 0);
      this.fov = this.snap ? fovT : damp(this.fov, fovT, 3, dt);
    }
    this.forward = v3.norm(v3.sub(this.target, this.pos));
    this.snap = false;
  }
}
