import { SplatOverlay } from './splat.js';
import { CONFIG } from './config.js';

const $ = (id) => document.getElementById(id);

export function formatTime(t) {
  if (!Number.isFinite(t) || t < 0) return '--:--.--';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`;
}

const ordinal = (n) => (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');
const rgb = (c) => `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;

// DOM writes only when the value changed: every write invalidates style,
// and the HUD updates each frame.
function txt(el, v) {
  v = String(v);
  if (el._t !== v) { el._t = v; el.textContent = v; }
}
function sty(el, prop, v) {
  const k = '_s' + prop;
  if (el[k] !== v) { el[k] = v; el.style[prop] = v; }
}

export class Hud {
  constructor(track, racers, player) {
    this.track = track;
    this.racers = racers;
    this.player = player;
    this.el = {
      root: $('hud'), pos: $('hud-pos'), posSuf: $('hud-pos-suf'), posOf: $('hud-pos-of'),
      lap: $('hud-lap'), laps: $('hud-laps'), time: $('hud-time'), lapTime: $('hud-laptime'), best: $('hud-best'),
      speed: $('hud-speed'), heat: $('hud-heat'), hull: $('hud-hull'), heatBar: $('bar-heat'), hullBar: $('bar-hull'),
      boost: $('hud-boost'), standings: $('hud-standings'), count: $('hud-count'), msg: $('hud-msg'),
      warn: $('hud-warn'), help: $('hud-help'), results: $('results'), resultsBody: $('results-body'),
      pause: $('pause'), fps: $('hud-fps'), cam: $('hud-cam'), minimap: $('minimap'),
      detail: $('hud-detail'), weather: $('hud-weather'), eggs: $('hud-eggs'), eggCount: $('hud-egg-count'), eggIcons: $('hud-egg-icons'), splat: $('splat'),
    };
    this.eggShown = -1;
    this.splat = new SplatOverlay(this.el.splat, { res: document.documentElement.classList.contains('touch') ? 0.45 : 0.55 });
    this.lastSplat = 0;
    for (let i = 0; i < CONFIG.eggs.max; i++) this.el.eggIcons.appendChild(document.createElement('i'));
    this.el.laps.textContent = CONFIG.laps;
    this.el.posOf.textContent = '/' + racers.length;
    this.msgTimer = 0;
    this.lastCount = null;
    this._buildStandings();
    this._buildMinimap();
    this.helpTimer = 12;
    this.fpsAcc = 0;
    this.fpsFrames = 0;
    this.fpsWorst = 0;
    this.stats = null; // renderer stats, set by main
    this.cpuMs = 0; // smoothed JS time per frame, set by main
    let saved = null;
    try { saved = localStorage.getItem('pud.fps'); } catch (e) { /* storage may be blocked */ }
    this.showFps = saved === null ? true : saved === '1';
    // no keyboard on touch devices: hidden unless ?fps is in the URL
    if (document.documentElement.classList.contains('touch')) this.showFps = new URLSearchParams(location.search).has('fps');
    this.el.fps.style.display = this.showFps ? 'block' : 'none';
    this.pickups = null; // egg pickups for the minimap, set by main
  }

  setWeather(name) {
    this.el.weather.textContent = name.toUpperCase();
  }

  setDetail(hi) {
    this.el.detail.textContent = hi ? 'DETAIL HIGH' : 'DETAIL STD';
    this.el.detail.classList.toggle('hi', hi);
  }

  _updateEggs(dt) {
    const n = this.player.eggs || 0;
    if (n !== this.eggShown) {
      if (n > this.eggShown && this.eggShown >= 0) {
        this.el.eggs.classList.remove('bump');
        void this.el.eggs.offsetWidth;
        this.el.eggs.classList.add('bump');
      }
      this.eggShown = n;
      this.el.eggCount.textContent = n;
      [...this.el.eggIcons.children].forEach((e, i) => e.classList.toggle('empty', i >= n));
    }
    // a fresh hit resets the player's eggSplat timer: throw a new splat
    const sp = this.player.eggSplat || 0;
    if (sp > this.lastSplat + 0.05) this.splat.hit();
    this.lastSplat = sp;
    this.splat.update(dt);
  }

  _buildStandings() {
    this.rows = new Map();
    this.el.standings.innerHTML = '';
    for (const r of this.racers) {
      const row = document.createElement('div');
      row.className = 'srow' + (r.isPlayer ? ' me' : '');
      row.innerHTML = `<span class="sp"></span><span class="sw" style="background:${rgb(r.def.colors.tether)}"></span><span class="sn">${r.name}</span><span class="sg"></span>`;
      this.el.standings.appendChild(row);
      this.rows.set(r, row);
    }
  }

  _buildMinimap() {
    const T = this.track;
    const cv = this.el.minimap;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = document.documentElement.classList.contains('touch') ? 112 : 210;
    cv.width = size * dpr;
    cv.height = size * dpr;
    cv.style.width = size + 'px';
    cv.style.height = size + 'px';
    const b = T.bounds;
    const pad = 16;
    const sc = Math.min((size - pad * 2) / (b.maxX - b.minX), (size - pad * 2) / (b.maxZ - b.minZ));
    const ox = (size - (b.maxX - b.minX) * sc) / 2, oz = (size - (b.maxZ - b.minZ) * sc) / 2;
    this.map = { sc, dpr, toX: (x) => (ox + (x - b.minX) * sc) * dpr, toY: (z) => (oz + (z - b.minZ) * sc) * dpr };
    const bg = document.createElement('canvas');
    bg.width = cv.width;
    bg.height = cv.height;
    const g = bg.getContext('2d');
    const path = () => {
      g.beginPath();
      for (let i = 0; i <= T.N; i += 3) {
        const k = i % T.N;
        const x = this.map.toX(T.px[k]), y = this.map.toY(T.pz[k]);
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.closePath();
    };
    g.lineJoin = 'round';
    g.strokeStyle = 'rgba(46,14,52,0.55)';
    g.lineWidth = 9 * dpr;
    path(); g.stroke();
    g.strokeStyle = 'rgba(255,240,250,0.9)';
    g.lineWidth = 4 * dpr;
    path(); g.stroke();
    // canyon sections tinted
    g.strokeStyle = 'rgba(255,111,174,0.95)';
    g.lineWidth = 4 * dpr;
    g.beginPath();
    let drawing = false;
    for (let i = 0; i < T.N; i += 3) {
      const x = this.map.toX(T.px[i]), y = this.map.toY(T.pz[i]);
      if (T.canyon[i] > 0.7) {
        if (!drawing) { g.moveTo(x, y); drawing = true; } else g.lineTo(x, y);
      } else drawing = false;
    }
    g.stroke();
    // start line
    const f = T.frameAt(0);
    g.strokeStyle = '#fff';
    g.lineWidth = 2 * dpr;
    g.beginPath();
    g.moveTo(this.map.toX(f.cx - f.rx * 30), this.map.toY(f.cz - f.rz * 30));
    g.lineTo(this.map.toX(f.cx + f.rx * 30), this.map.toY(f.cz + f.rz * 30));
    g.stroke();
    this.mapBg = bg;
    this.mapCtx = cv.getContext('2d');
  }

  _drawMinimap() {
    const g = this.mapCtx, m = this.map;
    g.clearRect(0, 0, g.canvas.width, g.canvas.height);
    g.drawImage(this.mapBg, 0, 0);
    if (this.pickups) {
      for (const p of this.pickups) {
        if (p.respawn > 0) continue;
        g.fillStyle = p.kind === 'carton' ? '#ffc44d' : '#fff2cf';
        g.beginPath();
        g.arc(m.toX(p.pos[0]), m.toY(p.pos[2]), (p.kind === 'carton' ? 2.6 : 1.8) * m.dpr, 0, Math.PI * 2);
        g.fill();
      }
    }
    const list = this.racers.slice().sort((a, b) => (a.isPlayer ? 1 : 0) - (b.isPlayer ? 1 : 0));
    for (const r of list) {
      const x = m.toX(r.pos[0]), y = m.toY(r.pos[2]);
      const rad = (r.isPlayer ? 5.5 : 4) * m.dpr;
      g.beginPath();
      g.arc(x, y, rad, 0, Math.PI * 2);
      g.fillStyle = r.destroyed > 0 ? '#555' : rgb(r.def.colors.tether);
      g.fill();
      g.lineWidth = (r.isPlayer ? 2.5 : 1.5) * m.dpr;
      g.strokeStyle = r.isPlayer ? '#fff' : 'rgba(0,0,0,0.7)';
      g.stroke();
    }
  }

  flash(text, seconds = 1.6, cls = '') {
    this.el.msg.textContent = text;
    this.el.msg.className = 'show ' + cls;
    this.msgTimer = seconds;
  }

  setCountdown(raceTime) {
    let text = '';
    let cls = '';
    if (raceTime < 0) {
      const n = Math.ceil(-raceTime);
      if (n <= 3) text = String(n);
    } else if (raceTime < 1.0) {
      text = 'GO!';
      cls = 'go';
    }
    if (text !== this.lastCount) {
      this.lastCount = text;
      this.el.count.textContent = text;
      this.el.count.className = text ? 'show ' + cls : '';
      // restart the pop animation
      void this.el.count.offsetWidth;
      if (text) this.el.count.classList.add('pop');
    }
  }

  update(dt, race, cameraMode) {
    const p = this.player;
    const L = this.track.length;
    txt(this.el.pos, p.place);
    txt(this.el.posSuf, ordinal(p.place));
    txt(this.el.lap, race.currentLap(p));
    const t = Math.max(0, race.time);
    txt(this.el.time, formatTime(p.finished ? p.finishTime : t));
    txt(this.el.lapTime, formatTime(p.finished ? p.lapTimes[p.lapTimes.length - 1] : Math.max(0, race.time - p.lapStart)));
    const best = p.lapTimes.length ? Math.min(...p.lapTimes) : NaN;
    txt(this.el.best, formatTime(best));
    txt(this.el.speed, Math.round(Math.abs(p.speed) * 3.6));
    sty(this.el.heat, 'width', (p.heat * 100).toFixed(1) + '%');
    sty(this.el.hull, 'width', (100 - p.damage).toFixed(1) + '%');
    this.el.heatBar.classList.toggle('hot', p.heat > 0.75 || p.overheat > 0);
    this.el.heatBar.classList.toggle('vent', p.overheat > 0);
    this.el.hullBar.classList.toggle('low', p.damage > 65);
    this.el.boost.classList.toggle('on', p.boosting);
    txt(this.el.cam, cameraMode === 'chase' ? 'CHASE' : 'COCKPIT');

    // standings with gaps to the player
    const st = race.standings;
    st.forEach((r, i) => {
      const row = this.rows.get(r);
      sty(row, 'transform', `translateY(${i * 24}px)`);
      txt(row.children[0], i + 1);
      let gap = '';
      if (r !== p) {
        if (r.finished) gap = 'FIN';
        else {
          const dProg = r.progress - p.progress;
          const sec = dProg / Math.max(40, Math.abs(p.speed));
          gap = (sec >= 0 ? '+' : '−') + Math.abs(sec).toFixed(1);
        }
      } else if (r.finished) gap = 'FIN';
      txt(row.children[3], gap);
      row.classList.toggle('dead', r.destroyed > 0);
    });

    // warnings
    let warn = '';
    if (p.destroyed > 0) warn = 'ENGINES DESTROYED';
    else if (p.wrongWay > 1.0) warn = 'WRONG WAY';
    else if (p.overheat > 0) warn = 'OVERHEAT — VENTING';
    else if (p.damage > 75) warn = 'HULL CRITICAL — HOLD R TO REPAIR';
    txt(this.el.warn, warn);
    if (this.el.warn.className !== (warn ? 'show' : '')) this.el.warn.className = warn ? 'show' : '';

    if (this.msgTimer > 0) {
      this.msgTimer -= dt;
      if (this.msgTimer <= 0) this.el.msg.className = '';
    }
    if (this.helpTimer > 0) {
      this.helpTimer -= dt;
      if (this.helpTimer <= 0) this.el.help.classList.add('hide');
    }

    this._drawMinimap();
    this._updateEggs(dt);
    void L;
  }

  // Real frame time (independent of pause), called once per frame.
  frameStats(frameDt) {
    this.fpsAcc += frameDt;
    this.fpsFrames++;
    this.fpsWorst = Math.max(this.fpsWorst, frameDt);
    if (this.fpsAcc >= 0.5) {
      if (this.showFps) {
        const fps = this.fpsFrames / this.fpsAcc;
        const ms = (this.fpsAcc / this.fpsFrames) * 1000;
        const worst = this.fpsWorst * 1000;
        const st = this.stats;
        const tris = st ? (st.tris >= 1e6 ? (st.tris / 1e6).toFixed(2) + 'M' : Math.round(st.tris / 1e3) + 'k') : '-';
        this.el.fps.innerHTML = `<b class="${fps < 50 ? 'bad' : ''}">${Math.round(fps)}</b> fps · ${ms.toFixed(1)} ms · cpu ${this.cpuMs.toFixed(1)} · worst ${worst.toFixed(1)} · ${tris} tris · ${st ? st.draws : '-'} draws`;
      }
      this.fpsAcc = 0;
      this.fpsFrames = 0;
      this.fpsWorst = 0;
    }
  }

  toggleFps() {
    this.showFps = !this.showFps;
    this.el.fps.style.display = this.showFps ? 'block' : 'none';
    try { localStorage.setItem('pud.fps', this.showFps ? '1' : '0'); } catch (e) { /* ignore */ }
  }

  showResults(race) {
    const rows = race.standings.map((r, i) => {
      const best = r.lapTimes.length ? Math.min(...r.lapTimes) : NaN;
      const time = r.finished ? formatTime(r.finishTime) : `Lap ${race.currentLap(r)}`;
      return `<tr class="${r.isPlayer ? 'me' : ''}"><td>${i + 1}</td><td><span class="sw" style="background:${rgb(r.def.colors.tether)}"></span>${r.name}</td><td>${time}</td><td>${formatTime(best)}</td><td>${r.eggHits || 0}</td></tr>`;
    });
    this.el.resultsBody.innerHTML = rows.join('');
    const p = this.player;
    $('results-title').textContent = p.place === 1 ? 'VICTORY' : `FINISHED ${p.place}${ordinal(p.place).toUpperCase()}`;
    this.el.results.classList.add('show');
  }

  hideResults() {
    this.el.results.classList.remove('show');
  }

  setPaused(on) {
    this.el.pause.classList.toggle('show', on);
  }

  reset() {
    this.splat.splats.length = 0;
    this.lastSplat = 0;
    this.hideResults();
    this.lastCount = null;
    this.msgTimer = 0;
    this.el.msg.className = '';
    this.eggShown = -1;
  }
}
