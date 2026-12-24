// Attract mode: before you start, an all-AI race runs behind the title card
// and this director films it like TV coverage. It alternates between
// chasing a racer (preferring whoever has company) and trackside shots
// that pick a spot ahead of the action and pan as the pack flies past.
import { clamp } from './math.js';

const rand = (a, b) => a + Math.random() * (b - a);

export class DemoDirector {
  constructor(track, racers) {
    this.track = track;
    this.racers = racers;
    this.reset();
  }

  reset() {
    this.shot = null;
    this.count = 0;
  }

  // A racer worth watching: one with others close by, ahead of stragglers.
  _pick(exclude = null) {
    let best = null, bestScore = -Infinity;
    for (const r of this.racers) {
      if (r === exclude || r.destroyed > 0 || r.finished) continue;
      let company = 0;
      for (const o of this.racers) if (o !== r && Math.abs(o.progress - r.progress) < 90) company++;
      const score = company * 2 - r.place * 0.4 + Math.random() * 2.5;
      if (score > bestScore) { bestScore = score; best = r; }
    }
    return best || this.racers[0];
  }

  _next(camera, raceTime) {
    const prev = this.shot;
    this.count++;
    // the grid and the launch are always shot from behind a racer
    const trackside = raceTime > 4 && this.count % 2 === 0;
    const racer = this._pick(prev && prev.racer);
    if (trackside && racer.speed > 30) {
      const T = this.track;
      const s = racer.s + clamp(racer.speed * 2.6, 140, 520);
      const f = T.frameAt(s);
      const side = Math.random() < 0.5 ? -1 : 1;
      const lat = side * (f.hw - rand(2, 5));
      const p = T.pointAt(s, lat);
      this.shot = { type: 'trackside', racer, s, pos: [p[0], p[1] + rand(4, 10), p[2]], t: 0, max: 7 };
    } else {
      this.shot = { type: 'chase', racer, t: 0, max: rand(6, 9) };
    }
    camera.snap = true;
  }

  update(dt, camera, raceTime) {
    camera.mode = 'chase';
    let sh = this.shot;
    if (!sh || sh.t > sh.max || sh.racer.destroyed > 0 || (sh.type === 'trackside' && this.track.deltaS(sh.s, sh.racer.s) > 70)) {
      this._next(camera, raceTime);
      sh = this.shot;
    }
    sh.t += dt;
    // the chase camera keeps its own smoothing state either way
    camera.update(dt, sh.racer, this.track, raceTime);
    camera.snap = false;
    if (sh.type === 'trackside') {
      const r = sh.racer;
      const tgt = [r.pos[0], r.pos[1] + 1.5, r.pos[2]];
      const d = Math.hypot(tgt[0] - sh.pos[0], tgt[1] - sh.pos[1], tgt[2] - sh.pos[2]);
      camera.pos = sh.pos.slice();
      camera.target = tgt;
      // zoom to keep the rig a similar size in frame as it approaches
      camera.fov = clamp((2 * Math.atan(16 / Math.max(d, 1)) * 180) / Math.PI, 14, 75);
      camera.forward = [(tgt[0] - sh.pos[0]) / d, (tgt[1] - sh.pos[1]) / d, (tgt[2] - sh.pos[2]) / d];
    }
  }
}
