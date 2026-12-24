// Touch overlay for phones and tablets in landscape.
//
//   left thumb   floating steering stick: touch anywhere in the left zone,
//                drag sideways (or switch to tilt steering)
//   right thumb  BOOST / BRAKE / EGG (+ GAS when auto-gas is off). A thumb
//                can slide from one button to another without lifting.
//   elsewhere    drag to look around
//   top bar      pause, camera, weather, tilt, auto-gas
//
// The overlay only writes to plain fields; Input.poll() merges them into the
// shared input state, and edge actions go through Input.pressed.

const STICK_RANGE = 64; // px of drag for full lock
const STICK_DEAD = 5;
const TILT_RANGE = 22; // degrees of roll for full lock
const TILT_DEAD = 1.5;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function store(key, value) {
  try { localStorage.setItem(key, value); } catch (e) { /* private mode */ }
}
function load(key, def) {
  try { const v = localStorage.getItem(key); return v === null ? def : v; } catch (e) { return def; }
}

export class TouchControls {
  constructor(root, input) {
    this.root = root;
    this.input = input;
    this.steer = 0;
    this.steering = false; // a finger (or tilt) is steering
    this.held = new Set(); // buttons under a finger: gas, brake, boost, egg, repair
    this.autoGas = load('pud.autogas', '1') === '1';
    this.tilt = false;
    this.tiltZero = null;
    this.tiltAngle = 0;
    this.look = false;
    this.lookDX = 0;
    this.lookDY = 0;
    this.enabled = true;
    this._ptr = new Map(); // pointerId -> { kind: 'steer'|'btn'|'look', x0, x, y, btn }
    this._eggs = -1;
    this._build();
    this._bind();
    this._applyGas();
  }

  _build() {
    this.root.innerHTML = `
      <div class="t-zone t-steer" data-zone="steer"><div class="t-hint">STEER</div></div>
      <div class="t-stick"><div class="t-knob"></div></div>
      <div class="t-cluster">
        <button class="t-btn t-egg" data-btn="egg"><span class="t-eggicon"></span><b class="t-eggn">0</b></button>
        <button class="t-btn t-repair" data-btn="repair">FIX</button>
        <button class="t-btn t-brake" data-btn="brake">BRAKE</button>
        <button class="t-btn t-boost" data-btn="boost">BOOST</button>
        <button class="t-btn t-gas" data-btn="gas">GAS</button>
      </div>
      <div class="t-top">
        <button class="t-small" data-act="pause" aria-label="Pause">❚❚</button>
        <button class="t-small" data-act="camera" aria-label="Camera">CAM</button>
        <button class="t-small" data-act="weather" aria-label="Weather">SKY</button>
        <button class="t-small t-tilt" data-act="tilt" aria-label="Tilt steering">TILT</button>
        <button class="t-small t-auto" data-act="autogas" aria-label="Auto accelerate">AUTO</button>
      </div>`;
    this.stick = this.root.querySelector('.t-stick');
    this.knob = this.root.querySelector('.t-knob');
    this.eggN = this.root.querySelector('.t-eggn');
    this.eggBtn = this.root.querySelector('.t-egg');
    this.btnEls = [...this.root.querySelectorAll('[data-btn]')];
  }

  _bind() {
    const R = this.root;
    const opts = { passive: false };
    R.addEventListener('pointerdown', (e) => this._down(e), opts);
    R.addEventListener('pointermove', (e) => this._move(e), opts);
    R.addEventListener('pointerup', (e) => this._up(e), opts);
    R.addEventListener('pointercancel', (e) => this._up(e), opts);
    R.addEventListener('lostpointercapture', (e) => this._up(e), opts);
    // no long-press menus, text selection, double-tap zoom or scrolling
    for (const ev of ['contextmenu', 'selectstart', 'dblclick']) R.addEventListener(ev, (e) => e.preventDefault());
    R.addEventListener('touchstart', (e) => e.preventDefault(), opts);
    R.addEventListener('touchmove', (e) => e.preventDefault(), opts);
    window.addEventListener('deviceorientation', (e) => this._orient(e));
    window.addEventListener('blur', () => this.releaseAll());
  }

  _down(e) {
    if (!this.enabled) return;
    e.preventDefault();
    const t = e.target.closest('[data-act],[data-btn],[data-zone]');
    try { this.root.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
    if (t && t.dataset.act) {
      this._action(t.dataset.act, t);
      this._ptr.set(e.pointerId, { kind: 'none' });
      return;
    }
    if (t && t.dataset.btn) {
      this._ptr.set(e.pointerId, { kind: 'btn', btn: t.dataset.btn });
      if (t.dataset.btn === 'egg') this.input.pressed.add('touch:fire');
      this._refreshHeld();
      this.buzz(8);
      return;
    }
    if (t && t.dataset.zone === 'steer' && !this.tilt) {
      if ([...this._ptr.values()].some((p) => p.kind === 'steer')) return;
      this._ptr.set(e.pointerId, { kind: 'steer', x0: e.clientX, y0: e.clientY, x: e.clientX });
      this.stick.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      this.stick.classList.add('on');
      this.knob.style.transform = '';
      this.steering = true;
      return;
    }
    // anywhere else: free look
    if (![...this._ptr.values()].some((p) => p.kind === 'look')) {
      this._ptr.set(e.pointerId, { kind: 'look', x: e.clientX, y: e.clientY });
      this.look = true;
    }
  }

  _move(e) {
    const p = this._ptr.get(e.pointerId);
    if (!p) return;
    e.preventDefault();
    if (p.kind === 'steer') {
      const dx = clamp(e.clientX - p.x0, -STICK_RANGE, STICK_RANGE);
      const a = Math.max(0, Math.abs(dx) - STICK_DEAD) / (STICK_RANGE - STICK_DEAD);
      this.steer = Math.sign(dx) * Math.pow(a, 1.25);
      this.knob.style.transform = `translateX(${dx}px)`;
    } else if (p.kind === 'btn') {
      // slide between buttons
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const b = el && el.closest && el.closest('[data-btn]');
      const next = b ? b.dataset.btn : null;
      if (next && next !== p.btn) {
        p.btn = next;
        if (next === 'egg') this.input.pressed.add('touch:fire');
        this._refreshHeld();
        this.buzz(5);
      }
    } else if (p.kind === 'look') {
      this.lookDX += (e.clientX - p.x) * 1.4;
      this.lookDY += (e.clientY - p.y) * 1.4;
      p.x = e.clientX;
      p.y = e.clientY;
    }
  }

  _up(e) {
    const p = this._ptr.get(e.pointerId);
    if (!p) return;
    this._ptr.delete(e.pointerId);
    if (p.kind === 'steer') {
      this.steer = 0;
      this.steering = this.tilt;
      this.stick.classList.remove('on');
    } else if (p.kind === 'btn') this._refreshHeld();
    else if (p.kind === 'look') this.look = false;
  }

  releaseAll() {
    this._ptr.clear();
    this.held.clear();
    this.steer = 0;
    this.steering = this.tilt;
    this.look = false;
    this.stick.classList.remove('on');
    this._refreshHeld();
  }

  _refreshHeld() {
    this.held.clear();
    for (const p of this._ptr.values()) if (p.kind === 'btn') this.held.add(p.btn);
    for (const el of this.btnEls) el.classList.toggle('down', this.held.has(el.dataset.btn));
  }

  _action(act, el) {
    this.buzz(6);
    if (act === 'autogas') {
      this.autoGas = !this.autoGas;
      store('pud.autogas', this.autoGas ? '1' : '0');
      this._applyGas();
    } else if (act === 'tilt') this._toggleTilt(el);
    else this.input.pressed.add('touch:' + act);
  }

  _applyGas() {
    this.root.classList.toggle('autogas', this.autoGas);
    this.root.querySelector('.t-auto').classList.toggle('lit', this.autoGas);
  }

  async _toggleTilt(el) {
    if (!this.tilt) {
      // iOS asks for permission, and only from inside a tap
      const DOE = window.DeviceOrientationEvent;
      if (DOE && typeof DOE.requestPermission === 'function') {
        try {
          if ((await DOE.requestPermission()) !== 'granted') return;
        } catch (err) { return; }
      }
      this.tilt = true;
      this.tiltZero = null; // calibrate on the next reading
      this.steering = true;
    } else {
      this.tilt = false;
      this.steer = 0;
      this.steering = false;
    }
    el.classList.toggle('lit', this.tilt);
    this.root.classList.toggle('tilting', this.tilt);
  }

  // Roll of a landscape device, in degrees: beta is the side-to-side tilt
  // once the screen is turned on its side.
  _orient(e) {
    if (e.beta === null) return;
    const ang = (screen.orientation && screen.orientation.angle) ?? window.orientation ?? 90;
    const roll = ang === 90 ? e.beta : ang === -90 || ang === 270 ? -e.beta : e.gamma;
    this.tiltAngle = roll;
    if (!this.tilt) return;
    if (this.tiltZero === null) this.tiltZero = roll;
    const d = roll - this.tiltZero;
    const a = Math.max(0, Math.abs(d) - TILT_DEAD) / (TILT_RANGE - TILT_DEAD);
    this.steer = Math.sign(d) * Math.min(1, Math.pow(a, 1.2));
  }

  // Recentre tilt on the current hold (called at race start).
  recalibrate() {
    this.tiltZero = this.tilt ? this.tiltAngle : null;
  }

  setEggs(n) {
    if (n === this._eggs) return;
    this._eggs = n;
    this.eggN.textContent = n;
    this.eggBtn.classList.toggle('empty', n === 0);
  }

  setVisible(on) {
    if (this.enabled === on) return;
    this.enabled = on;
    this.root.classList.toggle('off', !on);
    if (!on) this.releaseAll();
  }

  takeLook() {
    const d = [this.lookDX, this.lookDY];
    this.lookDX = this.lookDY = 0;
    return d;
  }

  buzz(ms) {
    if (navigator.vibrate) {
      try { navigator.vibrate(ms); } catch (e) { /* ignore */ }
    }
  }
}
