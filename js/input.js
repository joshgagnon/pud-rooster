// Keyboard, mouse, gamepad and (on touch devices) the overlay in touch.js.
// poll() once per frame, then read .state.
// Edge-triggered actions: wasPressed('camera' | 'pause' | 'restart').
const BLOCK = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);

const ACTIONS = {
  camera: ['KeyC', 'KeyV'],
  zoomReset: ['Mouse1'],
  pause: ['Escape', 'KeyP'],
  restart: ['Enter'],
  fps: ['Backquote'],
  detail: ['KeyG'],
  fire: ['KeyE', 'Mouse0'],
  weather: ['KeyF'],
};

export class Input {
  constructor() {
    this.down = new Set();
    this.pressed = new Set();
    this.padPrev = {};
    this.state = { throttle: 0, brake: 0, steer: 0, boost: false, repair: false, analog: false, autoGas: false };
    this.touch = null; // TouchControls, attached by main on touch devices
    window.addEventListener('keydown', (e) => {
      if (BLOCK.has(e.code)) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => {
      this.down.clear();
      this.rmb = false;
    });
    // Right mouse button drag: free-look camera.
    this.rmb = false;
    this.mouseDX = 0;
    this.mouseDY = 0;
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    // Mouse wheel: camera zoom (ctrl+wheel stays the browser's page zoom).
    this.wheel = 0;
    window.addEventListener('wheel', (e) => {
      if (e.ctrlKey) return;
      e.preventDefault();
      // normalise line/page deltas to pixels
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      this.wheel += e.deltaY * k;
    }, { passive: false });
    window.addEventListener('mousedown', (e) => {
      if (e.button === 1) {
        e.preventDefault(); // no autoscroll
        this.pressed.add('Mouse1');
      }
      if (e.button === 2) this.rmb = true;
      // left click throws an egg, except on UI buttons and taps from touch
      const onUi = e.target && e.target.closest && e.target.closest('button');
      if (e.button === 0 && !onUi && !e.sourceCapabilities?.firesTouchEvents && !this.touch) this.pressed.add('Mouse0');
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 2) this.rmb = false;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.rmb) return;
      if (!(e.buttons & 2)) { this.rmb = false; return; }
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
  }

  poll() {
    const k = (c) => this.down.has(c);
    let throttle = k('KeyW') || k('ArrowUp') ? 1 : 0;
    let brake = k('KeyS') || k('ArrowDown') ? 1 : 0;
    let steer = (k('KeyD') || k('ArrowRight') ? 1 : 0) - (k('KeyA') || k('ArrowLeft') ? 1 : 0);
    let boost = k('Space') || k('ShiftLeft') || k('ShiftRight');
    let repair = k('KeyR');
    let analog = false;

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp || !gp.connected) continue;
      const ax = gp.axes[0] || 0;
      if (Math.abs(ax) > 0.12) {
        steer = Math.sign(ax) * Math.pow((Math.abs(ax) - 0.12) / 0.88, 1.4);
        analog = true;
      }
      const b = (i) => gp.buttons[i] || { pressed: false, value: 0 };
      throttle = Math.max(throttle, b(7).value, b(0).pressed ? 1 : 0);
      brake = Math.max(brake, b(6).value);
      boost = boost || b(5).pressed || b(1).pressed;
      repair = repair || b(12).pressed;
      const edge = (i, action) => {
        const now = b(i).pressed;
        if (now && !this.padPrev[i]) this.pressed.add('pad:' + action);
        this.padPrev[i] = now;
      };
      edge(3, 'camera');
      edge(9, 'pause');
      edge(8, 'restart');
      edge(4, 'fire');
      edge(2, 'fire');
      break;
    }
    let autoGas = false;
    const T = this.touch;
    if (T && T.enabled) {
      const h = T.held;
      if (h.has('gas')) throttle = 1;
      if (h.has('brake')) brake = 1;
      if (h.has('boost')) boost = true;
      if (h.has('repair')) repair = true;
      if (T.steering) {
        steer = T.steer;
        analog = true;
      }
      autoGas = T.autoGas;
    }
    this.state.autoGas = autoGas;
    this.state.throttle = throttle;
    this.state.brake = brake;
    this.state.steer = steer;
    this.state.boost = boost;
    this.state.repair = repair;
    this.state.analog = analog;
  }

  wasPressed(action) {
    for (const code of ACTIONS[action] || []) if (this.pressed.has(code)) return true;
    return this.pressed.has('pad:' + action) || this.pressed.has('touch:' + action);
  }

  // Free-look input from either the right mouse button or a touch drag.
  get looking() {
    return this.rmb || !!(this.touch && this.touch.look);
  }

  // Mouse movement since the last call (pixels), while the right button is held.
  takeMouse() {
    const d = [this.mouseDX, this.mouseDY];
    this.mouseDX = this.mouseDY = 0;
    if (this.touch) {
      const t = this.touch.takeLook();
      d[0] += t[0];
      d[1] += t[1];
    }
    return d;
  }

  // Wheel movement since the last call (pixels; + = towards the user / zoom out).
  takeWheel() {
    const w = this.wheel;
    this.wheel = 0;
    return w;
  }

  endFrame() {
    this.pressed.clear();
  }
}
