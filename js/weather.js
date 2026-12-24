import { clamp, lerp, v3 } from './math.js';
import { mulberry32 } from './noise.js';
import { pushSprite, pushBeam } from './gl.js';

// Weather presets, cycled with F. Each preset sets the lighting/fog/sky
// targets (blended over a couple of seconds), shader wetness and sugar
// dusting, and a precipitation field that wraps around the camera.

const lin = (r, g, b, k = 1) => [Math.pow(r, 2.2) * k, Math.pow(g, 2.2) * k, Math.pow(b, 2.2) * k];

export const WEATHER = [
  {
    name: 'Sunny',
    sunDir: v3.norm([-0.55, 0.5, 0.66]), sunColor: [2.6, 2.45, 2.25],
    skyColor: lin(0.74, 0.76, 0.9, 1.05), groundColor: lin(0.95, 0.78, 0.82, 0.8),
    fogColor: lin(0.98, 0.86, 0.92), fogDensity: 0.00032, zenith: [0.38, 0.6, 0.95],
    cloud: 0.75, wet: 0, snow: 0, precip: null,
  },
  {
    name: 'Sprinkle Shower',
    sunDir: v3.norm([-0.45, 0.62, 0.6]), sunColor: [1.7, 1.55, 1.45],
    skyColor: lin(0.7, 0.7, 0.82, 1.05), groundColor: lin(0.7, 0.62, 0.72, 0.8),
    fogColor: lin(0.78, 0.74, 0.82), fogDensity: 0.0007, zenith: [0.5, 0.52, 0.66],
    cloud: 1.0, wet: 0.8, snow: 0, precip: 'sprinkles',
  },
  {
    name: 'Powdered Sugar Snow',
    sunDir: v3.norm([-0.5, 0.42, 0.7]), sunColor: [1.9, 1.85, 1.9],
    skyColor: lin(0.8, 0.82, 0.9, 1.15), groundColor: lin(0.8, 0.76, 0.74, 0.9),
    fogColor: lin(0.92, 0.92, 0.95), fogDensity: 0.0011, zenith: [0.68, 0.72, 0.82],
    cloud: 1.0, wet: 0.1, snow: 1, precip: 'sugar',
  },
  {
    name: 'Cotton Candy Fog',
    sunDir: v3.norm([-0.6, 0.35, 0.7]), sunColor: [2.2, 1.7, 1.9],
    skyColor: lin(0.9, 0.72, 0.86, 1.1), groundColor: lin(0.85, 0.66, 0.78, 0.85),
    fogColor: lin(0.98, 0.76, 0.88), fogDensity: 0.0024, zenith: [0.9, 0.7, 0.9],
    cloud: 0.6, wet: 0, snow: 0, precip: 'fluff',
  },
  {
    name: 'Caramel Sunset',
    sunDir: v3.norm([-0.8, 0.14, 0.58]), sunColor: [3.2, 1.75, 0.85],
    skyColor: lin(0.72, 0.55, 0.6, 1.0), groundColor: lin(0.6, 0.38, 0.28, 0.85),
    fogColor: lin(1.0, 0.66, 0.45), fogDensity: 0.00055, zenith: [0.32, 0.3, 0.62],
    cloud: 0.85, wet: 0, snow: 0, precip: null,
  },
  {
    name: 'Chocolate Rain',
    sunDir: v3.norm([-0.4, 0.7, 0.55]), sunColor: [1.1, 0.95, 0.85],
    skyColor: lin(0.55, 0.5, 0.52, 1.0), groundColor: lin(0.42, 0.32, 0.26, 0.8),
    fogColor: lin(0.55, 0.45, 0.4), fogDensity: 0.0012, zenith: [0.34, 0.3, 0.32],
    cloud: 1.0, wet: 1.0, snow: 0, precip: 'chocolate',
  },
];

const KEYS = ['sunColor', 'skyColor', 'groundColor', 'fogColor', 'zenith', 'sunDir'];
const SCALARS = ['fogDensity', 'cloud', 'wet', 'snow'];
const SPRINKLES = [[1, 0.3, 0.42], [0.3, 0.7, 1], [1, 0.86, 0.2], [0.45, 0.9, 0.4], [0.82, 0.45, 1], [1, 1, 1]];

export class Weather {
  constructor() {
    let saved = 0;
    try { saved = parseInt(localStorage.getItem('pud.weather') || '0', 10) || 0; } catch (e) { /* storage blocked */ }
    this.index = clamp(saved, 0, WEATHER.length - 1);
    this.cur = this._copy(WEATHER[this.index]);
    this.blend = 1;
    this.from = null;
    this.precipAmt = WEATHER[this.index].precip ? 1 : 0;
    this.precip = WEATHER[this.index].precip;
    this.rng = mulberry32(5150);
    this.N = 2600;
    this.box = 70;
    this.p = new Float32Array(this.N * 3);
    this.seed = new Float32Array(this.N);
    for (let i = 0; i < this.N; i++) {
      this.p[i * 3] = (this.rng() - 0.5) * this.box * 2;
      this.p[i * 3 + 1] = (this.rng() - 0.5) * this.box * 2;
      this.p[i * 3 + 2] = (this.rng() - 0.5) * this.box * 2;
      this.seed[i] = this.rng();
    }
  }

  get name() {
    return WEATHER[this.index].name;
  }

  _copy(w) {
    const o = {};
    for (const k of KEYS) o[k] = w[k].slice();
    for (const k of SCALARS) o[k] = w[k];
    return o;
  }

  cycle() {
    this.from = this._copy(this.cur);
    this.index = (this.index + 1) % WEATHER.length;
    this.blend = 0;
    try { localStorage.setItem('pud.weather', String(this.index)); } catch (e) { /* ignore */ }
    return this.name;
  }

  // Blend towards the active preset and write into the renderer's env.
  update(dt, env) {
    const T = WEATHER[this.index];
    if (this.blend < 1 && this.from) {
      this.blend = Math.min(1, this.blend + dt / 2.5);
      const k = this.blend * this.blend * (3 - 2 * this.blend);
      for (const key of KEYS) for (let i = 0; i < 3; i++) this.cur[key][i] = lerp(this.from[key][i], T[key][i], k);
      for (const key of SCALARS) this.cur[key] = lerp(this.from[key], T[key], k);
      this.cur.sunDir = v3.norm(this.cur.sunDir);
    }
    // precipitation fades out, swaps type, then fades in
    if (this.precip !== T.precip) {
      this.precipAmt = Math.max(0, this.precipAmt - dt * 1.5);
      if (this.precipAmt === 0) this.precip = T.precip;
    } else if (this.precip) this.precipAmt = Math.min(1, this.precipAmt + dt * 0.8);
    env.sunDir = this.cur.sunDir;
    env.sunColor = this.cur.sunColor;
    env.skyColor = this.cur.skyColor;
    env.groundColor = this.cur.groundColor;
    env.fogColor = this.cur.fogColor;
    env.fogDensity = this.cur.fogDensity;
    env.zenith = this.cur.zenith;
    env.cloud = this.cur.cloud;
    env.wet = this.cur.wet;
    env.snow = this.cur.snow;
  }

  // Move the camera-wrapped precipitation field and push it into the batches.
  fill(B, cam, camVel, dt) {
    const type = this.precip;
    if (!type || this.precipAmt <= 0) return;
    const n = Math.floor(this.N * this.precipAmt * (type === 'fluff' ? 0.35 : type === 'sugar' ? 0.8 : 1));
    const box = this.box, size = box * 2;
    const fall = type === 'sugar' ? 5 : type === 'fluff' ? 1.2 : type === 'sprinkles' ? 26 : 34;
    const P = this.p;
    const cx = cam[0], cy = cam[1], cz = cam[2];
    const wrap = (v) => v - Math.floor((v + box) / size) * size;
    const t = performance.now() * 0.001;
    for (let i = 0; i < n; i++) {
      const sd = this.seed[i];
      let vx = 2.5, vy = -fall * (0.8 + 0.4 * sd), vz = 1.0;
      if (type === 'sugar' || type === 'fluff') {
        vx += Math.sin(t * 0.9 + sd * 40) * 1.6;
        vz += Math.cos(t * 0.7 + sd * 30) * 1.6;
      }
      // particles live in world space; wrapping around the camera keeps the
      // field infinite while still letting the rig rush through it
      const ox = wrap(P[i * 3] + vx * dt - cx), oy = wrap(P[i * 3 + 1] + vy * dt - cy), oz = wrap(P[i * 3 + 2] + vz * dt - cz);
      const x = cx + ox, y = cy + oy, z = cz + oz;
      P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z;
      const d2 = ox * ox + oy * oy + oz * oz;
      const fade = clamp(1.4 - Math.sqrt(d2) / box, 0, 1) * this.precipAmt;
      if (fade <= 0.01) continue;
      if (type === 'sugar') {
        pushSprite(B.partAlpha, x, y, z, 0.11 + sd * 0.1, 1, 1, 1, 0.85 * fade, sd * 6);
      } else if (type === 'fluff') {
        const c = sd < 0.5 ? [1, 0.75, 0.88] : [0.8, 0.88, 1];
        pushSprite(B.partAlpha, x, y, z, 0.6 + sd * 0.9, c[0], c[1], c[2], 0.5 * fade, sd * 6);
      } else {
        // streaks stretched along velocity relative to the moving camera
        const rx = vx - camVel[0], ry = vy - camVel[1], rz = vz - camVel[2];
        const sp = Math.hypot(rx, ry, rz) || 1;
        const len = Math.min(type === 'sprinkles' ? 0.7 : 1.8, sp * 0.02);
        const B2 = [x - (rx / sp) * len, y - (ry / sp) * len, z - (rz / sp) * len];
        if (type === 'sprinkles') {
          const c = SPRINKLES[Math.floor(sd * SPRINKLES.length) % SPRINKLES.length];
          pushBeam(B.beamAlpha, [x, y, z], 0.1, B2, 0.1, c[0], c[1], c[2], fade);
        } else {
          pushBeam(B.beamAlpha, [x, y, z], 0.035, B2, 0.02, 0.32, 0.17, 0.08, 0.7 * fade);
        }
      }
    }
  }
}
