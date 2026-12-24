// The Great Hen: a colossal caricature chicken, ~140 km tall, standing
// ~36 km beyond the end of the start straight. From the course you only see
// her two skinny legs rising out of the haze; her body fades into the sky.
// Every so often she shifts her weight and slowly lifts one foot.
//
// She is far beyond the far plane, so she is drawn scaled towards the
// camera: shrinking a model about the eye by 1/k and moving it k times
// closer looks identical from that eye. Each frame the distance is mapped
// to DRAW_DIST, keeping her inside the depth range and behind the terrain.
import { m4, TAU, clamp, lerp } from './math.js';

const I = m4.identity();
import { MeshBuilder } from './meshbuilder.js';
import { mulberry32 } from './noise.js';
import { buildChickenParts } from './models.js';

const RX = m4.rotX(-Math.PI / 2); // lathe axis (local z) -> up
const DRAW_DIST = 5200;

export const GREAT_HEN = {
  pos: [36000, 0, -4800], // between her feet, on the ground
  facing: Math.PI / 2 + 0.12, // yaw: faces back down the start straight (-X)
  scale: 66000, // chicken model units -> metres
  fade: [0.2, 0.36], // fades out from the thighs up (fractions of scale)
  opacity: 0.8,
};

const HEN = {
  body: [1.0, 0.74, 0.18], tail: [1.0, 0.4, 0.55], beak: [1.0, 0.5, 0.12], comb: 'single', combColor: [0.95, 0.15, 0.3],
  earlobe: [1, 0.95, 0.9], browColor: [0.85, 0.5, 0.2], fluffy: true,
  face: {
    eyes: [1.12, 1.12], pupil: 0.36, lids: [0.12, 0.12], lidTilt: -0.1, brow: -0.35, lashes: true,
    beakOpen: 0.45, tongue: true, headScale: 1.2, bodyScale: 1.15, neckLen: 0.9, combFlop: 0.25,
  },
};

function crown(b, M, r) {
  const gold = [1, 0.82, 0.3, 0.12];
  b.lathe(m4.multiply(M, RX), [[r, 0], [r * 1.05, r * 0.45]], 24, gold, { capStart: false, capEnd: false });
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * TAU;
    const p = [Math.cos(a) * r * 1.03, r * 0.4, Math.sin(a) * r * 1.03];
    b.cylinder(M, p, [p[0] * 0.9, r * 0.95, p[2] * 0.9], r * 0.16, 6, gold, { r2: r * 0.02 });
    const gem = [[1, 0.3, 0.55], [0.4, 0.8, 1], [0.6, 1, 0.6]][k % 3];
    b.ellipsoid(M, [p[0] * 0.9, r * 1.0, p[2] * 0.9], r * 0.09, r * 0.09, r * 0.09, [...gem, 0.6], { segs: 6, rings: 4 });
    b.ellipsoid(M, [Math.cos(a + 0.45) * r * 1.07, r * 0.22, Math.sin(a + 0.45) * r * 1.07], r * 0.07, r * 0.07, r * 0.04, [...gem, 0.6], { segs: 6, rings: 4 });
  }
}

const LEG = { stance: 0.27, hipY: 0.02, hipZ: 0.06, len: 0.47, r: 0.034 };
const LEG_COL = [0.98, 0.66, 0.18, 0];

// One straight, knee-less leg in model units: hip at the origin, toes on the
// ground at y = -len. Alternating bands of shade read as scales.
function straightLeg(b) {
  const { len, r } = LEG;
  const bands = 9;
  for (let k = 0; k < bands; k++) {
    const t0 = k / bands, t1 = (k + 1) / bands;
    const col = k % 2 ? LEG_COL : [0.93, 0.58, 0.14, 0];
    b.cylinder(I, [0, -len * t0, 0], [0, -len * t1, 0], lerp(r, r * 0.8, t0), 20, col, { r2: lerp(r, r * 0.8, t1), caps: k === 0 || k === bands - 1 });
  }
  // short toes curled under, the way a chicken holds a lifted foot (when
  // planted they are hidden in the haze below the horizon)
  const ank = [0, -len + 0.01, 0];
  b.ellipsoid(I, ank, r * 1.25, r * 1.1, r * 1.25, LEG_COL, { segs: 14, rings: 8 });
  for (const a of [-0.5, 0, 0.5]) {
    const mid = [Math.sin(a) * 0.05, -len - 0.03, -Math.cos(a) * 0.06];
    const tip = [Math.sin(a) * 0.06, -len - 0.08, -Math.cos(a) * 0.035];
    b.cylinder(I, ank, mid, r * 0.6, 10, LEG_COL, { r2: r * 0.5 });
    b.ellipsoid(I, mid, r * 0.5, r * 0.5, r * 0.5, LEG_COL, { segs: 8, rings: 5 });
    b.cylinder(I, mid, tip, r * 0.5, 10, LEG_COL, { r2: r * 0.2 });
  }
  b.cylinder(I, ank, [0, -len - 0.04, 0.04], r * 0.5, 8, LEG_COL, { r2: r * 0.2 });
}

// Returns mesh data for the body, head and each leg, plus the pivots (head,
// hips, feet) in body space and the true (unscaled) world transform.
export function buildGreatHen() {
  const G = GREAT_HEN;
  const body = new MeshBuilder();
  const head = new MeshBuilder();
  const parts = buildChickenParts(HEN, true, 7, 0);
  const S = G.scale;
  const standY = (LEG.len - LEG.hipY) * S; // toes on the ground
  const CM = m4.chain(m4.translation(0, standY, 0), m4.scaling(S, S, S));
  body.append(parts.body, CM);
  head.append(parts.head, CM);
  const hc = parts.headCentre;
  const pivot = [hc[0] * S, standY + hc[1] * S, hc[2] * S];
  const hr = 0.36 * HEN.face.headScale * 1.06 * S;
  crown(head, m4.chain(m4.translation(pivot[0], pivot[1] + hr * 0.78, pivot[2] + hr * 0.15), m4.rotX(-0.18), m4.rotZ(0.12)), hr * 0.5);
  const legs = [-1, 1].map((side) => {
    const lb = new MeshBuilder();
    const hip = [side * LEG.stance * S, standY + LEG.hipY * S, LEG.hipZ * S];
    const one = new MeshBuilder();
    straightLeg(one);
    lb.append(one.data(), m4.chain(m4.translation(...hip), m4.scaling(S, S, S)));
    return { mesh: lb.data(), hip, foot: [hip[0], 0, hip[2]] };
  });
  const base = m4.chain(m4.translation(...G.pos), m4.rotY(G.facing));
  return { body: body.data(), head: head.data(), legs, pivot, base };
}

// Animation. The head snaps to watch the camera like a real chicken (it is
// faded out up in the sky, but the free-look camera can find it). Every
// 5-14 s she leans onto one leg and slowly lifts and swings the other, the
// foot rising out of the haze before it is set back down.
const STEP_TIME = 5.5;

export class GreatHenAnimator {
  constructor(hen) {
    this.hen = hen;
    this.yaw = 0; this.pitch = 0; this.roll = 0;
    this.tYaw = 0; this.tPitch = 0.1; this.tRoll = 0;
    this.hold = 0;
    this.rng = mulberry32(99);
    this.pivotW = m4.transformPoint(hen.base, hen.pivot);
    this.idle = 4; // seconds until the first step
    this.step = null; // { leg, t, swing, out }
    this.bodyM = this.headM = hen.base;
    this.legM = [hen.base, hen.base];
    this.fade = [1e9, 2e9, 1, 0];
  }

  _stepPose(dt) {
    const r = this.rng;
    if (!this.step) {
      this.idle -= dt;
      if (this.idle <= 0) {
        // mostly forward steps, now and then a backward scrape
        // the leg mostly rises straight up into the (faded) hip; only a
        // slight swing, or the foot would sweep kilometres towards the track
        this.step = { leg: r() < 0.5 ? 0 : 1, t: 0, raise: 0.025 + r() * 0.025, swing: (r() - 0.35) * 0.12, out: 0.01 + r() * 0.03 };
      }
      return { leg: 0, lift: 0, lean: 0, swing: 0, out: 0, raise: 0 };
    }
    const st = this.step;
    st.t += dt / STEP_TIME;
    if (st.t >= 1) {
      this.step = null;
      this.idle = 5 + r() * 9;
      return { leg: 0, lift: 0, lean: 0, swing: 0, out: 0, raise: 0 };
    }
    const t = st.t;
    // lean over first, lift in the middle, settle back at the end
    const lean = Math.sin(Math.PI * t);
    const u = clamp((t - 0.15) / 0.7, 0, 1);
    const lift = 0.5 - 0.5 * Math.cos(TAU * u);
    return { leg: st.leg, lift, lean, swing: st.swing, out: st.out, raise: st.raise };
  }

  update(dt, camPos, time) {
    const r = this.rng;
    this.hold -= dt;
    if (this.hold <= 0) {
      // aim at the camera, in body space
      const P = this.pivotW;
      const dx = camPos[0] - P[0], dy = camPos[1] - P[1], dz = camPos[2] - P[2];
      const f = GREAT_HEN.facing;
      const lx = dx * Math.cos(f) - dz * Math.sin(f);
      const lz = dx * Math.sin(f) + dz * Math.cos(f);
      this.tYaw = clamp(Math.atan2(-lx, -lz), -0.75, 0.75) + (r() - 0.5) * 0.15;
      this.tPitch = clamp(Math.atan2(-dy, Math.hypot(lx, lz)), -0.1, 0.35);
      this.tRoll = r() < 0.4 ? (r() - 0.5) * 0.7 : 0;
      this.hold = 0.6 + r() * 2.2;
    }
    const k = 1 - Math.exp(-dt * 14);
    this.yaw += (this.tYaw - this.yaw) * k;
    this.pitch += (this.tPitch - this.pitch) * k;
    this.roll += (this.tRoll - this.roll) * k;

    const H = this.hen;
    const G = GREAT_HEN;
    const pose = this._stepPose(dt);
    const lifted = pose.leg, planted = 1 - pose.leg;
    const side = lifted === 0 ? -1 : 1;
    // Lean the whole figure over the planted foot (rotating about that foot
    // keeps it fixed), plus a slow idle sway. rotZ(+a) moves the hips
    // towards -x, so a positive angle leans onto the left (-x) leg.
    const pf = H.legs[planted].foot;
    const lean = side * 0.028 * pose.lean + 0.004 * Math.sin(time * 0.21);
    const figure = m4.chain(m4.translation(...pf), m4.rotZ(lean), m4.translation(-pf[0], -pf[1], -pf[2]));

    // pull everything in towards the camera (see the header)
    const dx = G.pos[0] - camPos[0], dz = G.pos[2] - camPos[2];
    const ks = Math.max(1, Math.hypot(dx, dz) / DRAW_DIST);
    const toEye = m4.chain(m4.translation(...camPos), m4.scaling(1 / ks, 1 / ks, 1 / ks), m4.translation(-camPos[0], -camPos[1], -camPos[2]));
    const W = m4.chain(toEye, H.base, figure);

    const br = 1 + 0.006 * Math.sin(time * 0.7);
    const hipY = H.legs[0].hip[1];
    this.bodyM = m4.chain(W, m4.translation(0, hipY, 0), m4.scaling(1, br, 1), m4.translation(0, -hipY, 0));
    const pv = H.pivot;
    const lift = (br - 1) * (pv[1] - hipY);
    this.headM = m4.chain(W, m4.translation(pv[0], pv[1] + lift, pv[2]), m4.rotY(this.yaw), m4.rotX(-this.pitch), m4.rotZ(this.roll), m4.translation(-pv[0], -pv[1], -pv[2]));
    for (let i = 0; i < 2; i++) {
      const hp = H.legs[i].hip;
      if (i === lifted && pose.lift > 0) {
        const s = i === 0 ? -1 : 1;
        this.legM[i] = m4.chain(W, m4.translation(hp[0], hp[1] + pose.raise * G.scale * pose.lift, hp[2]), m4.rotX(pose.swing * pose.lift), m4.rotZ(s * pose.out * pose.lift), m4.translation(-hp[0], -hp[1], -hp[2]));
      } else {
        this.legM[i] = W;
      }
    }
    const fy = (f) => camPos[1] + (f * G.scale - camPos[1]) / ks;
    this.fade = [fy(G.fade[0]), fy(G.fade[1]), G.opacity, 0];
  }
}
