// Egg on the "lens": a runny 2D-canvas goo simulation over the game view.
//
// A hit throws a splash of egg white (an irregular blob plus flung spatter)
// with the yolk in the middle. The white sags and drips run off its lower
// edge in a stop-start way, like goo on glass: each drip has a bulbous head
// that loses mass into the thinning streak it leaves behind, sticking and
// lurching on random "friction". The yolk breaks a moment later and runs too.
//
// Shapes are drawn as plain silhouettes into one mask per layer (white,
// yolk), then shaded: a darker offset under-edge for thickness, the tinted
// body, and a rim highlight (the mask minus itself shifted) for a wet gloss.
import { CONFIG } from './config.js';

const mkCanvas = () => {
  const c = document.createElement('canvas');
  return { c, x: c.getContext('2d') };
};
const rand = (a, b) => a + Math.random() * (b - a);

export class SplatOverlay {
  constructor(root, { res = 0.75 } = {}) {
    this.root = root;
    root.textContent = '';
    this.out = mkCanvas();
    root.appendChild(this.out.c);
    this.mask = [mkCanvas(), mkCanvas()]; // 0 white, 1 yolk
    // each splat is drawn solid here, then faded onto the masks in one go so
    // overlapping shapes don't stack up into blotches
    this.scratch = [mkCanvas(), mkCanvas()];
    this.tmp = mkCanvas();
    this.res = res;
    this.splats = [];
    this.W = 1; this.H = 1; // css px
    this.dirty = false;
    new ResizeObserver(([e]) => {
      this.W = Math.max(1, e.contentRect.width);
      this.H = Math.max(1, e.contentRect.height);
      const w = Math.max(1, Math.round(this.W * res)), h = Math.max(1, Math.round(this.H * res));
      for (const k of [this.out, this.tmp, ...this.mask, ...this.scratch]) { k.c.width = w; k.c.height = h; }
    }).observe(root);
  }

  get active() { return this.splats.length > 0; }

  hit() {
    const W = this.W, H = this.H;
    const base = Math.min(W, H * 1.7);
    const R = base * rand(0.12, 0.17);
    const cx = W * rand(0.18, 0.82), cy = H * rand(0.1, 0.45);
    const s = { cx, cy, R, life: 0, dur: CONFIG.eggs.splatTime, blobs: [], spatter: [], drips: [] };
    // egg white: a lumpy union of circles
    for (let i = 0; i < 9; i++) {
      const a = Math.random() * Math.PI * 2, d = R * rand(0, 0.55);
      s.blobs.push({ x: Math.cos(a) * d, y: Math.sin(a) * d * 0.85, r: R * rand(0.42, 0.72) });
    }
    // flung spatter: droplets along rays, some stretched into streaks
    for (let i = 0; i < 22; i++) {
      const a = Math.random() * Math.PI * 2, d = R * rand(1.05, 2.1);
      s.spatter.push({ a, d, r: R * rand(0.025, 0.075), len: Math.random() < 0.45 ? R * rand(0.1, 0.35) : 0 });
    }
    s.yolk = { x: R * rand(-0.18, 0.18), y: R * rand(-0.22, 0.05), r: R * rand(0.28, 0.34), vy: 0 };
    // drips off the lower half of the white
    const n = 8 + Math.floor(Math.random() * 6);
    for (let i = 0; i < n; i++) {
      const a = Math.PI * rand(0.1, 0.9);
      s.drips.push(this._drip(cx + Math.cos(a) * R * rand(0.55, 0.85), cy + Math.sin(a) * R * rand(0.55, 0.8), R * rand(0.06, 0.15), rand(0.9, 1.8), rand(0.03, 0.35), 0));
    }
    // some of the spatter dribbles too
    for (const p of s.spatter) {
      if (p.d > R * 1.7 || Math.random() > 0.45) continue;
      s.drips.push(this._drip(cx + Math.cos(p.a) * p.d, cy + Math.sin(p.a) * p.d, p.r * 1.5, rand(0.35, 0.8), rand(0.1, 0.5), 0));
    }
    // the yolk breaks and runs a moment later
    const yd = 1 + (Math.random() < 0.6 ? 1 : 0);
    for (let i = 0; i < yd; i++) s.drips.push(this._drip(0, 0, R * rand(0.1, 0.16), rand(0.9, 1.5), rand(0.35, 0.75), 1, i));
    this.splats.push(s);
    if (this.splats.length > 4) this.splats.shift();
  }

  _drip(x, y, w, m, delay, layer, yolkIdx = 0) {
    return { x0: x, y0: y, w0: w, m0: m, m, delay, layer, yolkIdx, d: 0, v: 0, seed: Math.random() * 100, trail: [], started: false };
  }

  update(dt) {
    if (!this.splats.length) {
      if (this.dirty) { this.out.x.clearRect(0, 0, this.out.c.width, this.out.c.height); this.dirty = false; }
      return;
    }
    const H = this.H;
    for (const s of this.splats) {
      s.life += dt;
      // the white sags and the yolk slides, stretching
      s.sag = H * 0.1 * Math.pow(Math.min(1, s.life / s.dur), 1.2);
      const Y = s.yolk;
      Y.vy += (H * 0.06 - Y.vy) * Math.min(1, dt * 1.5);
      Y.y += Y.vy * dt * (s.life > 0.3 ? 1 : 0);
      for (const d of s.drips) {
        if (s.life < d.delay || d.m <= 0) continue;
        if (!d.started) {
          d.started = true;
          if (d.layer === 1) { // from the bottom of the yolk, wherever it has got to
            d.x0 = s.cx + Y.x + (d.yolkIdx ? 0.45 : -0.15) * Y.r;
            d.y0 = s.cy + Y.y + Y.r * 0.8;
          }
          d.trail.push({ d: 0, x: 0, w: d.w0 });
        }
        // stop-start: a fixed random friction field along the path
        const st = 0.5 + 0.5 * Math.sin(d.d * 0.05 + d.seed) * Math.sin(d.d * 0.019 + d.seed * 1.7);
        const target = H * 0.7 * Math.pow(d.m, 1.3) * (0.15 + 1.35 * (1 - st) * (1 - st));
        d.v += (target - d.v) * Math.min(1, dt * 5);
        const step = d.v * dt;
        d.d += step;
        d.m -= step / (H * 0.55); // mass left in the streak
        const last = d.trail[d.trail.length - 1];
        if (d.d - last.d > 3) {
          const wk = 0.4 + 0.6 * Math.sqrt(Math.max(d.m, 0) / d.m0);
          d.trail.push({ d: d.d, x: Math.sin(d.d * 0.03 + d.seed) * d.w0 * 0.35, w: d.w0 * wk });
        }
      }
    }
    this.splats = this.splats.filter((s) => s.life < s.dur);
    this._draw();
  }

  _draw() {
    const k = this.res, H = this.H;
    const [mw, my] = this.scratch;
    for (const m of this.mask) m.x.clearRect(0, 0, m.c.width, m.c.height);
    const gloss = [];
    for (const s of this.splats) {
      for (const m of this.scratch) { m.x.setTransform(1, 0, 0, 1, 0, 0); m.x.clearRect(0, 0, m.c.width, m.c.height); m.x.setTransform(k, 0, 0, k, 0, 0); m.x.fillStyle = '#fff'; m.x.strokeStyle = '#fff'; }
      const t = s.life, fadeT = Math.min(0.9, s.dur * 0.35);
      const alpha = t > s.dur - fadeT ? (s.dur - t) / fadeT : 1;
      // impact pop
      const pop = t < 0.14 ? 0.7 + 0.38 * Math.sin((t / 0.14) * Math.PI * 0.62) : 1;
      const W_ = mw.x;
      const cx = s.cx, cy = s.cy + s.sag;
      // white body, stretching downwards as it sags
      const sy = 1 + 0.35 * Math.min(1, t / s.dur);
      for (const b of s.blobs) circle(W_, cx + b.x * pop, cy + b.y * pop * sy, b.r * pop);
      W_.lineCap = 'round';
      for (const p of s.spatter) {
        const d = p.d * pop, x = s.cx + Math.cos(p.a) * d, y = s.cy + Math.sin(p.a) * d + s.sag * 0.4;
        if (p.len) {
          W_.lineWidth = p.r * 1.6;
          W_.beginPath(); W_.moveTo(x - Math.cos(p.a) * p.len, y - Math.sin(p.a) * p.len); W_.lineTo(x, y); W_.stroke();
        }
        circle(W_, x, y, p.r);
      }
      // drips: tapered streak + bulb head
      for (const d of s.drips) {
        if (!d.started) continue;
        const ctx = d.layer ? my.x : W_;
        const tr = d.trail, thin = 1 - 0.45 * Math.min(1, t / s.dur);
        ctx.beginPath();
        for (let i = 0; i < tr.length; i++) ctx.lineTo(d.x0 + tr[i].x - tr[i].w * 0.5 * thin, d.y0 + tr[i].d);
        for (let i = tr.length - 1; i >= 0; i--) ctx.lineTo(d.x0 + tr[i].x + tr[i].w * 0.5 * thin, d.y0 + tr[i].d);
        ctx.closePath();
        ctx.fill();
        const hx = d.x0 + Math.sin(d.d * 0.03 + d.seed) * d.w0 * 0.35, hy = d.y0 + d.d;
        const hr = d.w0 * (0.35 + 0.5 * Math.sqrt(Math.max(d.m, 0) / d.m0));
        ellipse(ctx, hx, hy + hr * 0.3, hr, hr * (1.15 + Math.min(0.5, d.v / H)));
        if (alpha > 0.3) gloss.push([hx - hr * 0.35, hy, hr * 0.28, alpha * (d.layer ? 0.9 : 0.6)]);
      }
      // yolk
      const Y = s.yolk;
      const ys = 1 + 0.35 * Math.min(1, Y.y > 0 ? Y.y / (s.R * 2) : 0);
      ellipse(my.x, cx + Y.x * pop, s.cy + Y.y * pop + s.sag, Y.r * pop, Y.r * pop * ys);
      gloss.push([cx + Y.x - Y.r * 0.35, s.cy + Y.y + s.sag - Y.r * 0.35 * ys, Y.r * 0.3, alpha]);
      for (let i = 0; i < 2; i++) {
        this.mask[i].x.globalAlpha = alpha;
        this.mask[i].x.drawImage(this.scratch[i].c, 0, 0);
        this.mask[i].x.globalAlpha = 1;
      }
    }
    const o = this.out.x, w = this.out.c.width, h = this.out.c.height;
    o.globalAlpha = 1;
    o.clearRect(0, 0, w, h);
    this._layer(this.mask[0].c, 'rgba(120, 86, 30, 0.28)', 'rgba(255, 251, 238, 0.5)', 0.75);
    this._layer(this.mask[1].c, 'rgba(150, 60, 0, 0.45)', 'rgba(255, 168, 12, 0.94)', 0.9);
    // specular glints
    o.setTransform(k, 0, 0, k, 0, 0);
    for (const [x, y, r, a] of gloss) {
      o.globalAlpha = a;
      o.fillStyle = '#fff';
      ellipse(o, x, y, r, r * 0.7);
    }
    o.setTransform(1, 0, 0, 1, 0, 0);
    o.globalAlpha = 1;
    this.dirty = true;
  }

  // Shade one mask: offset dark under-edge, tinted body, rim highlight.
  _layer(mask, edge, body, hi) {
    const o = this.out.x, T = this.tmp.x, w = this.out.c.width, h = this.out.c.height;
    const off = Math.max(1, Math.round(3 * this.res));
    this._tint(mask, edge, off * 0.6, off);
    o.drawImage(this.tmp.c, 0, 0);
    this._tint(mask, body, 0, 0);
    o.drawImage(this.tmp.c, 0, 0);
    // rim highlight: the mask minus itself shifted down-right
    T.globalCompositeOperation = 'source-over';
    T.clearRect(0, 0, w, h);
    T.drawImage(mask, 0, 0);
    T.globalCompositeOperation = 'destination-out';
    T.drawImage(mask, off, off * 1.3);
    T.globalCompositeOperation = 'source-in';
    T.fillStyle = '#fff';
    T.fillRect(0, 0, w, h);
    T.globalCompositeOperation = 'source-over';
    o.globalAlpha = hi;
    o.drawImage(this.tmp.c, 0, 0);
    o.globalAlpha = 1;
  }

  _tint(mask, color, dx, dy) {
    const T = this.tmp.x, w = this.tmp.c.width, h = this.tmp.c.height;
    T.globalCompositeOperation = 'source-over';
    T.clearRect(0, 0, w, h);
    T.drawImage(mask, dx, dy);
    T.globalCompositeOperation = 'source-in';
    T.fillStyle = color;
    T.fillRect(0, 0, w, h);
    T.globalCompositeOperation = 'source-over';
  }
}

function circle(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0.1, r), 0, Math.PI * 2);
  ctx.fill();
}
function ellipse(ctx, x, y, rx, ry) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
  ctx.fill();
}
