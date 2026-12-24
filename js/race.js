import { CONFIG } from './config.js';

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
    this.events.length = 0;
    this.gridOrder.forEach((r, k) => {
      r.reset();
      const row = Math.floor(k / 2), col = k % 2;
      const s = -(16 + row * 15 + col * 7);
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
    for (const r of this.racers) r.step(dt, this.track);
    this._collide();
  }

  _collide() {
    const R = CONFIG.physics.radius * 2;
    const rs = this.racers;
    for (let i = 0; i < rs.length; i++) {
      const a = rs[i];
      if (a.destroyed > 0) continue;
      for (let j = i + 1; j < rs.length; j++) {
        const b = rs[j];
        if (b.destroyed > 0) continue;
        if (Math.abs(a.pos[1] - b.pos[1]) > 3) continue;
        const dx = b.pos[0] - a.pos[0], dz = b.pos[2] - a.pos[2];
        const d2 = dx * dx + dz * dz;
        if (d2 >= R * R || d2 < 1e-6) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d, nz = dz / d;
        const push = (R - d) / 2;
        a.pos[0] -= nx * push; a.pos[2] -= nz * push;
        b.pos[0] += nx * push; b.pos[2] += nz * push;
        const rel = (b.vel[0] - a.vel[0]) * nx + (b.vel[2] - a.vel[2]) * nz;
        if (rel < 0) {
          const jImp = (-(1 + 0.35) * rel) / 2;
          a.vel[0] -= nx * jImp; a.vel[2] -= nz * jImp;
          b.vel[0] += nx * jImp; b.vel[2] += nz * jImp;
          const dmg = Math.max(0, -rel - 4) * CONFIG.damage.racerScale;
          a.applyDamage(dmg);
          b.applyDamage(dmg);
          if (-rel > 4) {
            const p = [(a.pos[0] + b.pos[0]) / 2, (a.pos[1] + b.pos[1]) / 2, (a.pos[2] + b.pos[2]) / 2];
            this.events.push({ type: 'bump', pos: p, impact: -rel, a, b });
          }
        }
      }
    }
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
