import { CONFIG, PLAYER_DEF, AI_DEFS, PLAYER_GRID_SLOT } from './config.js';
import { approach, clamp, m4 } from './math.js';
import { createNoise } from './noise.js';
import { createContext, Mesh } from './gl.js';
import { chunkMeshData } from './meshbuilder.js';
import { Track, SUGARCOOP_VALLEY } from './track.js';
import { Terrain } from './terrain.js';
import { buildWorld } from './world.js';
import { buildGreatHen, GreatHenAnimator } from './giant.js';
import { Racer, buildRacerModels } from './vehicle.js';
import { RacingLine, AIDriver, rubberGap } from './ai.js';
import { Race } from './race.js';
import { Renderer } from './renderer.js';
import { Effects } from './effects.js';
import { GameCamera } from './camera.js';
import { Hud } from './hud.js';
import { Input } from './input.js';
import { Weather } from './weather.js';
import { TouchControls } from './touch.js';
import { DemoDirector } from './demo.js';
import { EggSystem, buildEggMesh, buildNestMesh, buildCartonMesh } from './eggs.js';

// Touch layout for phones and tablets (?mobile forces it on, ?desktop off).
const params = new URLSearchParams(location.search);
const TOUCH = params.has('mobile') || (!params.has('desktop') &&
  (matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && matchMedia('(hover: none)').matches)));
if (TOUCH) document.documentElement.classList.add('touch');

// Phones get a lighter profile: shorter view (hidden by a little extra haze),
// smaller shadows, sparser props and a lower render resolution.
const MOBILE = {
  viewDist: 4200, // m
  minFog: 0.00075, // fog density floor, so the view limit fades out rather than pops
  propDist: 0.6, // scenery/prop draw distance multiplier
  shadowSize: 512,
  shadowExtent: 170,
  dprCap: 1.5,
  renderScale: 0.7, // starting point for dynamic resolution
  minScale: 0.5,
};

const canvas = document.getElementById('game');
const loading = document.getElementById('loading');
const loadingStatus = document.getElementById('loading-status');

// Yield so the status text paints; falls back to a timer when the tab is
// hidden (requestAnimationFrame does not fire in background tabs).
const nextFrame = () => new Promise((r) => {
  let done = false;
  const go = () => { if (!done) { done = true; setTimeout(r, 0); } };
  requestAnimationFrame(go);
  setTimeout(go, 60);
});
const setStatus = async (t) => {
  loadingStatus.textContent = t;
  await nextFrame();
};

function fail(err) {
  console.error(err);
  loading.classList.add('error');
  loadingStatus.textContent = String(err && err.message ? err.message : err);
}

async function boot() {
  const gl = createContext(canvas);

  await setStatus('Surveying Sugarcoop Valley…');
  const track = new Track(SUGARCOOP_VALLEY);
  const noise = createNoise(7);
  const terrain = new Terrain(track, noise);

  await setStatus('Stacking layer cakes and piping the frosting…');
  const worldData = buildWorld(track, terrain, noise);

  await setStatus('Baking the ships and waking the chickens…');
  const renderer = new Renderer(gl, TOUCH
    ? { shadowSize: MOBILE.shadowSize, shadowExtent: MOBILE.shadowExtent, viewDist: MOBILE.viewDist }
    : { shadowSize: 2048 });
  const propDist = TOUCH ? MOBILE.propDist : 1;
  const weather = new Weather();
  weather.update(0, renderer.env);
  let lastCamPos = null;
  const I = m4.identity();
  // Static world meshes are split into 256 m cells for frustum culling.
  const chunked = (d, cell = 256) => new Mesh(gl, chunkMeshData(d, cell));
  const staticDraws = [
    { mesh: chunked(worldData.terrain), model: I, kind: 'terrain', castShadow: false },
    ...worldData.walls.map((w) => ({ mesh: chunked(w, 192), model: I, kind: 'terrain' })),
    { mesh: chunked(worldData.track, 192), model: I, kind: 'track', castShadow: false },
    // small props vanish into sub-pixel noise long before the fog takes them
    { mesh: chunked(worldData.scenery, 192), model: I, kind: 'object', spec: 0.25, emissive: 3.5, maxDist: 1500 * propDist },
    { mesh: chunked(worldData.props, 192), model: I, kind: 'object', spec: 0.15, emissive: 3.5, maxDist: 1700 * propDist },
  ];
  // The Great Hen: colossal legs on the horizon (drawn in the distant pass).
  const greatHen = buildGreatHen();
  const henAnim = new GreatHenAnimator(greatHen);
  const henDraws = [
    { mesh: new Mesh(gl, greatHen.body), model: greatHen.base, spec: 0.15, emissive: 0, fogAmt: 1.0, fade: null },
    { mesh: new Mesh(gl, greatHen.head), model: greatHen.base, spec: 0.15, emissive: 0, fogAmt: 1.0, fade: null },
    ...greatHen.legs.map((l) => ({ mesh: new Mesh(gl, l.mesh), model: greatHen.base, spec: 0.15, emissive: 0, fogAmt: 1.0, fade: null })),
  ];

  // Racers
  const player = new Racer(0, PLAYER_DEF, true);
  const ais = AI_DEFS.map((d, i) => new Racer(i + 1, d));
  const racers = [player, ...ais];
  const grid = ais.slice();
  grid.splice(PLAYER_GRID_SLOT, 0, player);
  // Every racer gets a standard and a high-detail mesh set; G swaps them.
  const racerDraws = racers.map((r) => {
    const sets = [false, true].map((hi) => {
      const m = buildRacerModels(r.def, hi);
      return { engineL: new Mesh(gl, m.engineL), engineR: new Mesh(gl, m.engineR), cockpit: new Mesh(gl, m.cockpit) };
    });
    const items = {
      engineL: { mesh: sets[0].engineL, model: r.engineM[0], kind: 'object', spec: 0.45, emissive: 4 },
      engineR: { mesh: sets[0].engineR, model: r.engineM[1], kind: 'object', spec: 0.45, emissive: 4 },
      cockpit: { mesh: sets[0].cockpit, model: r.cockpitM, kind: 'object', spec: 0.45, emissive: 4 },
    };
    return { r, items, sets };
  });
  let hiDetail = false;
  try { hiDetail = localStorage.getItem('pud.detail') === 'hi'; } catch (e) { /* storage blocked */ }
  function applyDetail() {
    for (const d of racerDraws) {
      const set = d.sets[hiDetail ? 1 : 0];
      d.items.engineL.mesh = set.engineL;
      d.items.engineR.mesh = set.engineR;
      d.items.cockpit.mesh = set.cockpit;
    }
  }
  applyDetail();

  const eggs = new EggSystem(track, racers);

  const eggMeshes = {
    egg: racers.map((r) => new Mesh(gl, buildEggMesh(r.def.colors.egg))),
    nest: new Mesh(gl, buildNestMesh()),
    carton: new Mesh(gl, buildCartonMesh()),
  };

  const line = new RacingLine(track);
  const drivers = new Map(ais.map((r, i) => [r, new AIDriver(r, track, line, 1000 + i * 17)]));
  const autopilot = new AIDriver(player, track, line, 4242);
  for (const d of drivers.values()) d.eggs = eggs;
  autopilot.eggs = eggs;
  const race = new Race(track, racers, grid);
  const effects = new Effects();
  const camera = new GameCamera();
  const hud = new Hud(track, racers, player);
  hud.stats = renderer.stats = { draws: 0, tris: 0 };
  hud.pickups = eggs.pickups;
  hud.setDetail(hiDetail);
  hud.setWeather(weather.name);
  const input = new Input();
  const touch = TOUCH ? new TouchControls(document.getElementById('touch'), input) : null;
  input.touch = touch;

  const trackFeatures = { pads: track.pads, jumps: track.jumps, surfaces: track.surfaces };
  const startLights = worldData.startLights.map((p) => ({ p, on: false, c: [1, 0.6, 0.1] }));

  // --- state
  let paused = false;
  let autopilotOn = new URLSearchParams(location.search).has('autopilot');
  let steerState = 0;
  let lastThrottleDown = false;
  let throttlePressTime = -Infinity;
  let resultsShown = false;
  let time = 0;
  // Attract mode: until you start, an all-AI demo race runs behind the title
  // card, filmed by the DemoDirector. On touch, starting also asks for
  // fullscreen. The game holds still while a phone is upright.
  let demo = true;
  const director = new DemoDirector(track, racers);

  // Nephew mode (super easy): chosen on the title card or the pause menu and
  // remembered. It only takes effect in a real race, never the demo.
  let nephew = false;
  try { nephew = localStorage.getItem('pud.nephew') === '1'; } catch (e) { /* storage blocked */ }
  let lastBoing = -Infinity;
  function applyNephew() {
    const on = nephew && !demo;
    CONFIG.nephew.on = on;
    player.easy = on;
    if (on) { player.heat = 0; player.overheat = 0; }
    document.documentElement.classList.toggle('nephew', nephew);
    for (const el of document.querySelectorAll('.nephew-state')) el.textContent = nephew ? 'ON' : 'OFF';
  }
  function toggleNephew() {
    nephew = !nephew;
    try { localStorage.setItem('pud.nephew', nephew ? '1' : '0'); } catch (e) { /* ignore */ }
    applyNephew();
    if (!demo) hud.flash(nephew ? 'NEPHEW MODE ON' : 'NEPHEW MODE OFF', 1.4, nephew ? 'good' : '');
  }
  for (const id of ['nephew-toggle', 'btn-nephew']) {
    document.getElementById(id).addEventListener('click', (e) => {
      e.stopPropagation(); // don't also start the race from the title card
      toggleNephew();
    });
  }
  applyNephew();
  const portrait = () => TOUCH && cssH > cssW;
  let acc = 0;

  function restart() {
    race.reset();
    eggs.reset();
    for (const r of racers) r.eggHits = 0;
    effects.reset();
    hud.reset();
    camera.snap = true;
    steerState = 0;
    lastThrottleDown = false;
    throttlePressTime = -Infinity;
    resultsShown = false;
    paused = false;
    hud.setPaused(false);
    for (const r of racers) r.updateVisual(0, track, time);
  }

  // Canvas size is tracked by a ResizeObserver. Reading clientWidth every
  // frame forced a synchronous layout (the HUD writes to the DOM each frame),
  // which cost more main-thread time than the whole game.
  let cssW = canvas.clientWidth, cssH = canvas.clientHeight;
  // Touch devices start at a lower pixel ratio and adapt it to the frame rate.
  const dprCap = TOUCH ? MOBILE.dprCap : 1.5;
  let renderScale = TOUCH ? MOBILE.renderScale : 1;
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap) * renderScale;
    const w = Math.max(1, Math.floor(cssW * dpr)), h = Math.max(1, Math.floor(cssH * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    renderer.resize(w, h);
  }
  new ResizeObserver((entries) => {
    const r = entries[entries.length - 1].contentRect;
    cssW = r.width;
    cssH = r.height;
    resize();
  }).observe(canvas);
  window.addEventListener('resize', resize); // devicePixelRatio changes
  resize();

  // Dynamic resolution (touch only): drop the render scale when frames run
  // long, creep back up after a long calm spell. Every resize reallocates the
  // canvas (itself a hitch), so a scale that had to be dropped from is never
  // returned to: no see-sawing.
  let dynT = 0, dynN = 0, dynCalm = 0, dynCeil = 1;
  function dynamicResolution(rawDt) {
    if (!TOUCH || paused || rawDt > 0.25) return;
    dynT += rawDt;
    dynN++;
    if (dynT < 1) return;
    const avg = dynT / dynN;
    dynT = dynN = 0;
    if (avg > 1 / 48 && renderScale > MOBILE.minScale) {
      dynCeil = renderScale - 0.01;
      renderScale = Math.max(MOBILE.minScale, renderScale - 0.1);
      dynCalm = 0;
      resize();
    } else if (avg < 1 / 57) {
      if (++dynCalm >= 12 && renderScale + 0.05 < dynCeil) {
        renderScale = renderScale + 0.05;
        dynCalm = 0;
        resize();
      }
    } else dynCalm = 0;
  }

  function startRace() {
    if (!demo) return;
    demo = false;
    document.documentElement.classList.remove('demo');
    restart();
    applyNephew();
    if (!TOUCH) return;
    const el = document.documentElement;
    const fs = el.requestFullscreen || el.webkitRequestFullscreen;
    if (fs && !document.fullscreenElement) {
      Promise.resolve(fs.call(el, { navigationUI: 'hide' }))
        .then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape'))
        .catch(() => {});
    }
    if (touch) touch.recalibrate();
  }
  document.documentElement.classList.add('demo');
  document.getElementById('title').addEventListener('click', startRace);
  window.addEventListener('keydown', (e) => {
    if (!demo || e.repeat) return;
    if (e.code === 'KeyN') { toggleNephew(); return; }
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') {
      e.preventDefault();
      startRace();
    }
  });
  // Tappable overlay buttons (they work with a mouse too).
  document.getElementById('btn-resume').addEventListener('click', () => {
    paused = false;
    hud.setPaused(false);
  });
  document.getElementById('btn-restart').addEventListener('click', () => restart());
  document.getElementById('btn-again').addEventListener('click', () => restart());

  function playerControl(dt) {
    const s = input.state;
    const p = player.input;
    if (demo || player.finished || autopilotOn) {
      autopilot.update(dt, racers, null);
      if (!player.finished && autopilot.wantsToThrow(dt, eggs)) eggs.fire(player);
      return;
    }
    // Nephew mode: the autopilot works out where it would steer, and that
    // steers for you when your hands are off and helps when they are on.
    let aiSteer = null;
    if (nephew) {
      autopilot.update(dt, racers, null);
      aiSteer = p.steer;
    }
    // Your own rig at full spec (the autopilot scales these), plus a little
    // catch-up when you are well behind the leader.
    const catchUp = nephew ? CONFIG.nephew.playerBoost : CONFIG.rubberBand.playerBoost;
    player.topSpeedMul = 1 + Math.max(0, rubberGap(player, race.standings[0])) * catchUp;
    player.heatMul = 1;
    // Keyboard steering ramps in; returning to centre is quicker.
    if (s.analog) steerState = s.steer;
    else {
      const rate = s.steer === 0 || Math.sign(s.steer) !== Math.sign(steerState) ? 9 : 4.5;
      steerState = approach(steerState, s.steer, rate * dt);
    }
    p.steer = steerState;
    if (aiSteer !== null) {
      const N = CONFIG.nephew;
      p.steer = Math.abs(steerState) < 0.05 ? aiSteer * N.assist : clamp(steerState + aiSteer * N.assistMix, -1, 1);
    }
    // Auto-gas: full throttle unless braking. On the grid the BOOST (or GAS)
    // button stands in for the throttle, so a boost start is still possible.
    // (nephew mode always has auto-gas too)
    if (s.autoGas || nephew) {
      if (race.state === 'countdown') p.throttle = s.throttle || s.boost ? 1 : 0;
      else p.throttle = s.brake > 0 ? s.throttle : 1;
    } else p.throttle = s.throttle;
    p.brake = s.brake;
    p.boost = s.boost;
    p.repair = s.repair;
    if (input.wasPressed('fire') && race.state !== 'countdown') eggs.fire(player);

    // Launch timing during the countdown.
    if (race.state === 'countdown') {
      const down = p.throttle > 0.5;
      if (down && !lastThrottleDown) throttlePressTime = race.time;
      lastThrottleDown = down;
    }
  }

  function onGo() {
    const S = CONFIG.start;
    if (lastThrottleDown) {
      if (throttlePressTime >= -S.perfectWindow) {
        player.startBoost = S.boostTime;
        hud.flash('PERFECT START!', 1.6, 'good');
      } else if (throttlePressTime < -S.earlyBefore) {
        player.startPenalty = S.penaltyTime;
        hud.flash('ENGINES FLOODED', 1.4, 'bad');
      }
    }
    for (const r of ais) {
      const roll = drivers.get(r).rng();
      if (roll < (r.skill - 0.86) * 3) r.startBoost = S.boostTime * (0.6 + 0.4 * roll);
    }
  }

  function handleEvents() {
    for (const e of race.events) {
      if (e.type === 'go') onGo();
      else if (e.type === 'lap' && e.racer === player) {
        const lt = player.lapTimes[player.lapTimes.length - 1];
        const best = Math.min(...player.lapTimes);
        hud.flash(e.lap === CONFIG.laps ? 'FINAL LAP' : `LAP ${e.lap}`, 1.8, lt <= best ? 'good' : '');
      } else if (e.type === 'finish' && e.racer === player) {
        hud.flash(e.place === 1 ? 'YOU WIN!' : `FINISHED ${e.place}${['st', 'nd', 'rd'][e.place - 1] || 'th'}`, 3, 'good');
      } else if (e.type === 'bump') {
        effects.handleEvent(e, e.a);
        if (e.a === player || e.b === player) camera.kick(Math.min(0.8, e.impact * 0.04));
      }
    }
    race.events.length = 0;
    for (const e of eggs.events) {
      effects.handleEvent(e, e.racer || e.to || e.owner);
      if (e.type === 'eggHit') {
        e.from.eggHits = (e.from.eggHits || 0) + 1;
        if (e.to === player) {
          camera.kick(0.7);
          hud.flash(`EGGED BY ${e.from.name.split(' ')[0].toUpperCase()}!`, 1.6, 'bad');
          if (touch) touch.buzz(60);
        } else if (e.from === player) {
          hud.flash(`EGGED ${e.to.name.split(' ')[0].toUpperCase()}!`, 1.4, 'good');
        }
      } else if (e.type === 'eggPickup' && e.racer === player) {
        hud.flash(e.kind === 'carton' ? 'CARTON! +6 EGGS' : '+1 EGG', 1.0, 'good');
      }
    }
    eggs.events.length = 0;
    for (const r of racers) {
      for (const e of r.events) {
        effects.handleEvent(e, r);
        if (r === player) {
          if (e.type === 'wall') {
            camera.kick(Math.min(1, e.impact * 0.03));
            if (player.easy && e.impact > 9 && time - lastBoing > 1.2) {
              lastBoing = time;
              hud.flash(['BOING!', 'BOINK!', 'SPROING!', 'BOING BOING!'][Math.floor(Math.random() * 4)], 0.8, 'good');
            }
          }
          else if (e.type === 'land') camera.kick(Math.min(0.6, e.impact * 0.02));
          else if (e.type === 'destroyed') camera.kick(1.5);
          else if (e.type === 'overheat') hud.flash('OVERHEAT', 1.2, 'bad');
        }
      }
      r.events.length = 0;
    }
  }

  function updateStartLights() {
    const t = race.time;
    startLights.forEach((L, i) => {
      if (t < 0) {
        const lit = Math.floor(t + CONFIG.countdown) >= i; // one more lamp each second
        L.on = lit;
        L.c = [1.0, 0.25, 0.08];
      } else {
        L.on = t < 4;
        L.c = [0.3, 1.0, 0.35];
      }
    });
  }

  let last = performance.now();
  function frame(now) {
    const cpu0 = performance.now();
    const rawDt = (now - last) / 1000;
    const dt = Math.min(rawDt, 0.05);
    last = now;
    hud.frameStats(rawDt);
    dynamicResolution(rawDt);
    input.poll();

    if (input.wasPressed('camera')) camera.toggle();
    camera.zoomBy(input.takeWheel());
    if (input.wasPressed('zoomReset')) camera.resetZoom();
    if (input.wasPressed('fps')) hud.toggleFps();
    if (input.wasPressed('weather')) {
      const name = weather.cycle();
      hud.setWeather(name);
      hud.flash(name.toUpperCase(), 1.6);
    }
    if (input.wasPressed('detail')) {
      hiDetail = !hiDetail;
      applyDetail();
      hud.setDetail(hiDetail);
      hud.flash(hiDetail ? 'SHIP DETAIL: HIGH' : 'SHIP DETAIL: STANDARD', 1.2);
      try { localStorage.setItem('pud.detail', hiDetail ? 'hi' : 'std'); } catch (e) { /* ignore */ }
    }
    if (input.wasPressed('pause') && !resultsShown && !demo) {
      paused = !paused;
      hud.setPaused(paused);
    }
    if (input.wasPressed('restart') && (paused || resultsShown || race.state !== 'countdown')) {
      if (paused || resultsShown) restart();
    }

    const frozen = paused || portrait();
    if (touch) {
      touch.setVisible(!paused && !resultsShown && !demo);
      touch.setEggs(player.eggs);
    }
    if (!frozen) {
      time += dt;
      playerControl(dt);
      for (const [r, d] of drivers) {
        d.update(dt, racers, player);
        if (race.state !== 'countdown' && d.wantsToThrow(dt, eggs)) eggs.fire(r, d.aimErr);
      }
      acc += dt;
      const h = CONFIG.physicsStep;
      let steps = 0;
      while (acc >= h && steps < 8) {
        race.stepPhysics(h);
        acc -= h;
        steps++;
      }
      if (steps === 8) acc = 0;
      race.update(dt);
      eggs.update(dt, race.state !== 'countdown');
      handleEvents();
      for (const r of racers) r.updateVisual(dt, track, time);
      effects.update(dt, racers, camera, player.speed);
      // the demo just goes round again a few seconds after someone wins
      if (demo && race.finishOrder.length && race.time - race.finishOrder[0].finishTime > 6) {
        restart();
        director.reset();
      }
      if (!demo && player.finished && !resultsShown && race.time - player.finishTime > 2.5) {
        resultsShown = true;
        hud.showResults(race);
      }
    }

    const [mdx, mdy] = input.takeMouse();
    if (demo) director.update(frozen ? 0 : dt, camera, race.time);
    else {
      camera.look(mdx, mdy, input.looking, dt);
      camera.update(frozen ? 0 : dt, player, track, race.time);
    }
    updateStartLights();
    hud.setCountdown(race.time);
    hud.update(frozen ? 0 : dt, race, camera.mode);

    // --- render
    renderer.time = time;
    renderer.setCamera(camera.pos, camera.target, camera.fov);
    const f = camera.forward;
    renderer.updateShadow([player.pos[0] + f[0] * 110, player.pos[1], player.pos[2] + f[2] * 110]);
    const cockpitView = camera.mode === 'cockpit';
    const opaque = staticDraws.slice();
    henAnim.update(frozen ? 0 : dt, camera.pos, time);
    henDraws[0].model = henAnim.bodyM;
    henDraws[1].model = henAnim.headM;
    henDraws[2].model = henAnim.legM[0];
    henDraws[3].model = henAnim.legM[1];
    for (const d of henDraws) d.fade = henAnim.fade;
    // lost in thick weather: skip rather than draw a flat fog-coloured cut-out
    const henHidden = renderer.env.fogDensity > 0.0015;
    for (const { r, items } of racerDraws) {
      items.engineL.model = r.engineM[0];
      items.engineR.model = r.engineM[1];
      items.cockpit.model = r.cockpitM;
      items.cockpit.hidden = cockpitView && r === player;
      opaque.push(items.engineL, items.engineR, items.cockpit);
    }
    eggs.draws(eggMeshes, time, opaque);
    effects.fill(renderer.batches, racers, time, { startLights, eggs });
    const camVel = lastCamPos && dt > 0 ? [(camera.pos[0] - lastCamPos[0]) / dt, (camera.pos[1] - lastCamPos[1]) / dt, (camera.pos[2] - lastCamPos[2]) / dt] : [0, 0, 0];
    lastCamPos = camera.pos.slice();
    weather.update(dt, renderer.env);
    if (TOUCH) renderer.env.fogDensity = Math.max(renderer.env.fogDensity, MOBILE.minFog);
    weather.fill(renderer.batches, camera.pos, camVel, frozen ? 0 : dt);
    renderer.render({ opaque, distant: henHidden ? null : henDraws, trackLength: track.length, trackFeatures });

    input.endFrame();
    hud.cpuMs = hud.cpuMs * 0.95 + (performance.now() - cpu0) * 0.05;
    requestAnimationFrame(frame);
  }

  restart();
  loading.classList.add('done');
  document.getElementById('hud').classList.remove('hidden');
  requestAnimationFrame((t) => {
    last = t;
    frame(t);
  });

  // Handy for poking at things from the console.
  window.pud = { track, racers, player, race, camera, renderer, eggs, weather, hud, effects, staticDraws, henAnim, director, startRace, toggleNephew, touch, input, renderScale: () => renderScale, CONFIG, restart, autopilot: (on = true) => (autopilotOn = on) };
}

boot().catch(fail);
