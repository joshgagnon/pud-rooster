import { clamp, lerp, smoothstep } from './math.js';

// Original course: Sugarcoop Valley — a dessert landscape farmed by chickens.
// Control points: [x, z, y, width, canyon]. canyon 0 = open ground, 1 = deep
// layer-cake gorge. World axes: +x east, -z north, +y up. Start on point 0.
// Features are placed by "at": control-point index + fraction along the next segment.
//  pads:  speed-up strips {at, len, lat, w}  (lat = centre offset, w = width, metres)
//  jumps: kicker ramps {at, ramp, h}  (rises h metres over `ramp` metres, then a sheer lip)
export const SUGARCOOP_VALLEY = {
  name: 'Sugarcoop Valley',
  points: [
    [0, 0, 0, 66, 0.0], // 0 start / finish, heading east
    [520, 10, 2, 66, 0.0],
    [980, -10, 4, 60, 0.0],
    [1360, -130, 8, 52, 0.1], // 3 long left sweeper
    [1600, -400, 12, 46, 0.2],
    [1680, -720, 16, 38, 0.6], // 5 gorge entry
    [1600, -980, 14, 24, 1.0], // 6 CHOKE: Layer Cake Gorge
    [1700, -1230, 14, 30, 1.0],
    [1630, -1490, 20, 40, 0.9],
    [1420, -1650, 30, 50, 0.5], // 9 climb out onto the plateau
    [1140, -1690, 34, 60, 0.15],
    [800, -1690, 22, 64, 0.0], // 11 landing zone below the Egg Drop
    [450, -1720, 14, 58, 0.0],
    [210, -1920, 10, 50, 0.2], // 13 into the hairpin
    [-60, -2010, 8, 46, 0.3],
    [-290, -1880, 6, 46, 0.2],
    [-320, -1620, 4, 52, 0.0], // 16 hairpin exit
    [-540, -1430, 6, 64, 0.0], // 17 Sprinkle Dunes esses (wide open)
    [-520, -1180, 8, 64, 0.0],
    [-740, -980, 10, 58, 0.1],
    [-790, -720, 14, 28, 0.6], // 20 CHOKE: Waffle Gate
    [-720, -480, 18, 46, 0.3],
    [-580, -300, 26, 58, 0.0], // 22 crest: Coop Hop
    [-420, -120, 8, 64, 0.0],
    [-220, -10, 2, 66, 0.0],
  ],
  pads: [
    { at: 0.55, len: 48, lat: 0, w: 22 }, // start straight, centre
    { at: 2.3, len: 40, lat: -16, w: 16 }, // inside of the sweeper
    { at: 4.45, len: 36, lat: 10, w: 12 }, // last chance before the gorge
    { at: 10.05, len: 40, lat: 0, w: 26 }, // run-up to the Egg Drop
    { at: 12.3, len: 40, lat: 15, w: 16 },
    { at: 17.55, len: 36, lat: -18, w: 14 }, // dunes: outside line
    { at: 18.5, len: 36, lat: 18, w: 14 },
    { at: 21.6, len: 40, lat: 0, w: 22 }, // run-up to the Coop Hop
  ],
  jumps: [
    { at: 10.5, ramp: 42, h: 4.2 }, // Egg Drop
    { at: 22.15, ramp: 36, h: 3.4 }, // Coop Hop
  ],
  // Road surface by section (shader ids): 0 sugar cookie, 1 chocolate bar,
  // 2 wafer, 3 meringue, 4 strawberry fondant, 5 crispy rice, 6 caramel glass.
  surfaces: [
    { at: 0, type: 0 },
    { at: 2.6, type: 1 },
    { at: 4.9, type: 2 },
    { at: 9.1, type: 3 },
    { at: 11.6, type: 4 },
    { at: 16.5, type: 5 },
    { at: 19.55, type: 6 },
    { at: 21.3, type: 0 },
  ],
  // rows of egg pickups across the track
  eggRows: [0.3, 1.25, 3.55, 7.45, 9.6, 11.7, 13.4, 16.4, 18.85, 23.6],
};

// Kept for reference; the game now races Sugarcoop Valley.
export const SALTGLASS_CANYON = {
  name: 'Saltglass Canyon',
  points: [
    [0, 0, 0, 46, 0.0], [420, 0, 2, 44, 0.0], [760, -30, 6, 40, 0.1], [1000, -150, 10, 38, 0.2],
    [1130, -360, 14, 34, 0.5], [1130, -590, 12, 30, 1.0], [1010, -780, 8, 28, 1.0], [1070, -980, 14, 28, 1.0],
    [950, -1150, 20, 30, 1.0], [770, -1200, 26, 32, 0.9], [570, -1110, 4, 36, 0.4], [380, -1170, 2, 36, 0.2],
    [170, -1370, 4, 34, 0.4], [-50, -1420, 6, 34, 0.5], [-190, -1290, 4, 34, 0.4], [-160, -1090, 0, 36, 0.2],
    [-310, -940, 4, 36, 0.1], [-285, -770, 8, 36, 0.1], [-460, -600, 6, 36, 0.2], [-530, -370, 8, 36, 0.3],
    [-500, -150, 17, 38, 0.2], [-400, -20, 7, 40, 0.0], [-230, 5, 2, 44, 0.0],
  ],
  pads: [],
  jumps: [],
};

// Centripetal Catmull-Rom (Barry-Goldman), avoids cusps with uneven spacing.
function catmullRom(p0, p1, p2, p3, t) {
  const d = (a, b) => Math.pow(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), 0.5) || 1e-4;
  const t0 = 0;
  const t1 = t0 + d(p0, p1);
  const t2 = t1 + d(p1, p2);
  const t3 = t2 + d(p2, p3);
  const tt = lerp(t1, t2, t);
  const out = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const a1 = ((t1 - tt) / (t1 - t0)) * p0[k] + ((tt - t0) / (t1 - t0)) * p1[k];
    const a2 = ((t2 - tt) / (t2 - t1)) * p1[k] + ((tt - t1) / (t2 - t1)) * p2[k];
    const a3 = ((t3 - tt) / (t3 - t2)) * p2[k] + ((tt - t2) / (t3 - t2)) * p3[k];
    const b1 = ((t2 - tt) / (t2 - t0)) * a1 + ((tt - t0) / (t2 - t0)) * a2;
    const b2 = ((t3 - tt) / (t3 - t1)) * a2 + ((tt - t1) / (t3 - t1)) * a3;
    out[k] = ((t2 - tt) / (t2 - t1)) * b1 + ((tt - t1) / (t2 - t1)) * b2;
  }
  return out;
}

function circularBlur(src, radius, passes = 1) {
  const n = src.length;
  let a = Float32Array.from(src);
  let b = new Float32Array(n);
  const w = radius * 2 + 1;
  for (let p = 0; p < passes; p++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += a[((k % n) + n) % n];
    for (let i = 0; i < n; i++) {
      b[i] = sum / w;
      sum += a[(i + radius + 1) % n] - a[((i - radius) % n + n) % n];
    }
    [a, b] = [b, a];
  }
  return a;
}

export class Track {
  constructor(def, spacing = 3) {
    this.name = def.name;
    const pts = def.points.map((p) => ({ pos: [p[0], p[2], p[1]], w: p[3], c: p[4] }));
    const n = pts.length;

    // Dense spline evaluation.
    const SUB = 96;
    const dense = [];
    for (let i = 0; i < n; i++) {
      const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n], d = pts[(i + 2) % n];
      for (let k = 0; k < SUB; k++) {
        const t = k / SUB;
        const e = smoothstep(0, 1, t);
        dense.push({ p: catmullRom(a.pos, b.pos, c.pos, d.pos, t), w: lerp(b.w, c.w, e), c: lerp(b.c, c.c, e) });
      }
    }
    const m = dense.length;
    this._SUB = SUB;
    const cum = new Float64Array(m + 1);
    for (let i = 0; i < m; i++) {
      const p = dense[i].p, q = dense[(i + 1) % m].p;
      cum[i + 1] = cum[i] + Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    }
    const L = cum[m];
    // arc length of a control-point parameter (index + fraction)
    const sOf = (at) => {
      const u = (((at % n) + n) % n) * SUB;
      const i0 = Math.floor(u), f = u - i0;
      return lerp(cum[i0], cum[Math.min(i0 + 1, m)], f);
    };
    const N = Math.round(L / spacing);
    this.N = N;
    this.length = L;
    this.spacing = L / N;

    const F = () => new Float32Array(N);
    this.px = F(); this.py = F(); this.pz = F();
    this.tx3 = F(); this.ty3 = F(); this.tz3 = F();
    this.thx = F(); this.thz = F(); // horizontal tangent
    this.rx = F(); this.rz = F(); // horizontal right
    this.hw = F(); // half width
    this.canyon = F();
    this.curv = F(); // signed horizontal curvature, + = turning right
    this.slope = F(); // bank: surface rises by slope per metre to the right

    // Uniform arc-length resample.
    let j = 0;
    const hwRaw = F(), cRaw = F();
    for (let i = 0; i < N; i++) {
      const s = i * this.spacing;
      while (j < m - 1 && cum[j + 1] < s) j++;
      const f = (s - cum[j]) / (cum[j + 1] - cum[j]);
      const A = dense[j], B = dense[(j + 1) % m];
      this.px[i] = lerp(A.p[0], B.p[0], f);
      this.py[i] = lerp(A.p[1], B.p[1], f);
      this.pz[i] = lerp(A.p[2], B.p[2], f);
      hwRaw[i] = lerp(A.w, B.w, f) * 0.5;
      cRaw[i] = clamp(lerp(A.c, B.c, f), 0, 1);
    }
    this.hw.set(circularBlur(hwRaw, 6, 2));
    this.canyon.set(circularBlur(cRaw, 10, 2));

    // Jumps: a kicker added on top of the smooth height profile. The ramp
    // eases up to h, then drops away over a few metres so racers fly off.
    this.jumps = (def.jumps || []).map((j) => {
      const lip = sOf(j.at);
      return { s0: lip - j.ramp, lip, h: j.h, land: lip + 6 };
    });
    for (const j of this.jumps) {
      for (let i = 0; i < N; i++) {
        const s = i * this.spacing;
        let d = s - j.s0;
        if (d < -L / 2) d += L;
        if (d > L / 2) d -= L;
        const ramp = j.lip - j.s0;
        let off = 0;
        if (d >= 0 && d <= ramp) {
          const t = d / ramp;
          off = j.h * t * t * (1.6 - 0.6 * t); // eases in, steepest near the lip
        } else if (d > ramp && d < ramp + 6) {
          off = j.h * (1 - smoothstep(0, 1, (d - ramp) / 6));
        }
        this.py[i] += off;
      }
    }
    this.eggRows = (def.eggRows || []).map((at) => this.wrapS(sOf(at)));
    this.surface = new Uint8Array(N);
    const surf = (this.surfaces = (def.surfaces || [{ at: 0, type: 0 }]).map((q) => ({ s: sOf(q.at), type: q.type })).sort((a, b) => a.s - b.s));
    for (let i = 0; i < N; i++) {
      const s = i * this.spacing;
      let t = surf[surf.length - 1].type;
      for (const q of surf) if (q.s <= s) t = q.type;
      this.surface[i] = t;
    }
    this.pads = (def.pads || []).map((p) => {
      const s0 = this.wrapS(sOf(p.at));
      return { s0, s1: s0 + p.len, len: p.len, lat: p.lat, w: p.w };
    });

    for (let i = 0; i < N; i++) {
      const a = (i - 1 + N) % N, b = (i + 1) % N;
      const dx = this.px[b] - this.px[a], dy = this.py[b] - this.py[a], dz = this.pz[b] - this.pz[a];
      const l3 = Math.hypot(dx, dy, dz) || 1;
      this.tx3[i] = dx / l3; this.ty3[i] = dy / l3; this.tz3[i] = dz / l3;
      const lh = Math.hypot(dx, dz) || 1;
      this.thx[i] = dx / lh; this.thz[i] = dz / lh;
      this.rx[i] = -dz / lh; this.rz[i] = dx / lh;
    }

    const k = 3;
    const curvRaw = F();
    for (let i = 0; i < N; i++) {
      const a = (i - k + N) % N, b = (i + k) % N;
      const cr = this.thx[a] * this.thz[b] - this.thz[a] * this.thx[b];
      const dt = this.thx[a] * this.thx[b] + this.thz[a] * this.thz[b];
      curvRaw[i] = Math.atan2(cr, dt) / (2 * k * this.spacing);
    }
    this.curv.set(circularBlur(curvRaw, 3, 1));

    // Auto-banking: the outside of each turn is raised.
    const bankRaw = F();
    for (let i = 0; i < N; i++) bankRaw[i] = clamp(-this.curv[i] * 30, -0.2, 0.2);
    this.slope.set(circularBlur(bankRaw, 14, 2));

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < N; i++) {
      minX = Math.min(minX, this.px[i]); maxX = Math.max(maxX, this.px[i]);
      minZ = Math.min(minZ, this.pz[i]); maxZ = Math.max(maxZ, this.pz[i]);
    }
    this.bounds = { minX, maxX, minZ, maxZ };
  }

  wrapS(s) {
    const L = this.length;
    return ((s % L) + L) % L;
  }

  // Signed shortest distance from a to b along the loop.
  deltaS(a, b) {
    let d = b - a;
    const L = this.length;
    if (d > L / 2) d -= L;
    else if (d < -L / 2) d += L;
    return d;
  }

  _segT(a, b, x, z) {
    const ex = this.px[b] - this.px[a], ez = this.pz[b] - this.pz[a];
    return ((x - this.px[a]) * ex + (z - this.pz[a]) * ez) / (ex * ex + ez * ez || 1);
  }

  // Interpolated frame between samples a and a+1.
  _frame(a, b, t) {
    const out = {
      idx: a,
      cx: lerp(this.px[a], this.px[b], t),
      cy: lerp(this.py[a], this.py[b], t),
      cz: lerp(this.pz[a], this.pz[b], t),
      hw: lerp(this.hw[a], this.hw[b], t),
      c: lerp(this.canyon[a], this.canyon[b], t),
      slope: lerp(this.slope[a], this.slope[b], t),
      curv: lerp(this.curv[a], this.curv[b], t),
      tx3: lerp(this.tx3[a], this.tx3[b], t),
      ty3: lerp(this.ty3[a], this.ty3[b], t),
      tz3: lerp(this.tz3[a], this.tz3[b], t),
    };
    let tx = lerp(this.thx[a], this.thx[b], t), tz = lerp(this.thz[a], this.thz[b], t);
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    out.tx = tx; out.tz = tz;
    out.rx = -tz; out.rz = tx;
    let s = (a + t) * this.spacing;
    if (s >= this.length) s -= this.length;
    out.s = s;
    return out;
  }

  // Nearest point on the centreline to (x, z). hint = sample index to search around.
  project(x, z, hint = -1, range = 10) {
    const N = this.N;
    let best = 0, bestD = Infinity;
    const scan = (i) => {
      const dx = this.px[i] - x, dz = this.pz[i] - z;
      const d = dx * dx + dz * dz;
      if (d < bestD) { bestD = d; best = i; }
    };
    if (hint >= 0) {
      for (let k = -range; k <= range; k++) scan((((hint + k) % N) + N) % N);
      const lim = this.hw[best] + 60;
      if (bestD > lim * lim) {
        bestD = Infinity;
        for (let i = 0; i < N; i++) scan(i);
      }
    } else {
      for (let i = 0; i < N; i++) scan(i);
    }
    let a = best, b = (best + 1) % N;
    let t = this._segT(a, b, x, z);
    if (t < 0) {
      b = a;
      a = (best - 1 + N) % N;
      t = this._segT(a, b, x, z);
    }
    t = clamp(t, 0, 1);
    const f = this._frame(a, b, t);
    f.lateral = (x - f.cx) * f.rx + (z - f.cz) * f.rz;
    f.surfaceY = f.cy + clamp(f.lateral, -f.hw, f.hw) * f.slope;
    return f;
  }

  frameAt(s) {
    s = this.wrapS(s);
    const u = s / this.spacing;
    const a = Math.floor(u) % this.N;
    return this._frame(a, (a + 1) % this.N, u - Math.floor(u));
  }

  pointAt(s, lateral = 0) {
    const f = this.frameAt(s);
    return [f.cx + f.rx * lateral, f.cy + lateral * f.slope, f.cz + f.rz * lateral];
  }

  headingAt(s) {
    const f = this.frameAt(s);
    return Math.atan2(f.tx, -f.tz);
  }
}
