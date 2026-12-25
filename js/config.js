// Central tuning knobs. Distances are metres, speeds m/s, times seconds.

export const CONFIG = {
  laps: 3,
  countdown: 3,
  physicsStep: 1 / 120,

  physics: {
    gravity: 34,
    hoverHeight: 2.1,
    hoverStiffness: 75,
    hoverDamping: 13,
    maxSpeed: 150, // ~540 km/h
    boostMaxSpeed: 200, // ~720 km/h
    accel: 46,
    boostAccel: 38,
    brakeDecel: 80,
    reverseAccel: 22,
    reverseSpeed: 20,
    coastDrag: 0.22,
    grip: 92, // max lateral acceleration
    brakeGripBonus: 1.3, // braking while turning tightens the line
    maxYawRate: 2.2,
    lateralDamping: 5.0,
    slipRecovery: 0.55, // fraction of scrubbed sideways speed returned to forward speed
    wallInset: 3.3, // rig half-width used against the track walls
    steerResponse: 10,
  },

  heat: {
    boostRate: 0.3, // heat per second while boosting (0..1)
    coolRate: 0.2,
    overheatTime: 2.5,
  },

  damage: {
    wallThreshold: 7, // impact speed (m/s) before damage starts
    wallScale: 0.8,
    scrapeRate: 3, // per second while grinding a wall at 100 m/s
    repairRate: 12, // per second while holding repair
    repairThrust: 0.55,
    respawnTime: 2.4,
    racerScale: 0.22, // racer-vs-racer: rigs touch often at their true size, so keep it light
    maxSpeedPenalty: 0.22, // top speed lost at 100% damage
  },

  start: {
    perfectWindow: 0.45, // throttle pressed this close before GO = boost start
    earlyBefore: 1.2, // throttle held since before this = flooded engines
    boostTime: 1.6,
    penaltyTime: 1.0,
  },

  ai: {
    lookAheadBase: 14,
    lookAheadSpeed: 0.36,
    brakingEfficiency: 0.8,
    steerGain: 3.0,
    margin: 6.0, // how close to the walls the racing line may go
  },

  // Nephew mode: super easy. Toggle it on the title card (N) or pause menu.
  // `on` is runtime state, set by main.js (never during the attract demo).
  nephew: {
    on: false,
    aiSpeed: 0.8, // AI top-speed multiplier
    assist: 0.85, // hands-off steering follows the racing line this much
    assistMix: 0.45, // ... and still helps this much while you steer
    bounce: 0.95, // wall restitution (normal mode: 0.3, and it scrapes)
    pop: 7, // extra m/s off every wall hit so you never stick
    hop: 0.14, // vertical bounce per m/s of impact
    splat: 0.45, // egg splats clear this much faster
    playerBoost: 0.15, // catch-up top-speed bonus when behind the leader
  },

  // Keeps the pack together. Everything ramps in beyond a dead zone either
  // side of the player, so close racing stays honest.
  rubberBand: {
    enabled: true,
    deadZone: 60, // metres of progress around the player with no effect
    range: 450, // gap beyond the dead zone at which the full effect applies
    maxBoost: 0.12, // top-speed bonus for AI far behind the player
    maxSlow: 0.07, // top-speed penalty for AI far ahead
    heatRelief: 0.45, // AI far behind heat up this much slower when boosting
    playerBoost: 0.05, // top-speed bonus for the player far behind the leader
    eggLuck: 0.6, // chance of a bonus egg from a pickup for whoever is last (less further up)
  },

  pads: {
    time: 1.4, // seconds of push after leaving a speed strip
    accel: 60, // extra thrust (m/s^2) while active
    maxSpeed: 215, // top speed while active (~775 km/h); no heat
  },

  eggs: {
    rows: [0.07, 0.2, 0.36, 0.52, 0.66, 0.8, 0.93], // fallback pickup rows (fractions of the lap) for tracks without eggRows
    perRow: 6, // items across the track; one per row is a carton of six
    pickupRadius: 4.8,
    respawn: 2.5, // seconds until a collected pickup returns
    max: 12, // eggs a racer can carry
    cooldown: 0.28, // seconds between throws
    speed: 105, // m/s on top of the thrower's forward speed
    loft: 3,
    gravity: 7,
    life: 2.6,
    homingRange: 110,
    homingCone: 0.97, // cos of the half-angle the egg will curve towards
    homingRate: 0.5, // rad/s
    hitRadius: 3.8,
    damage: 7,
    knock: 9, // m/s shove along the egg's path
    slow: 0.8, // speed multiplier on impact
    spin: 1.1, // yaw rate kick (rad/s, decays)
    choke: 1.1, // seconds of reduced thrust (yolk in the intakes)
    splatTime: 3.4, // seconds of egg running down the player's screen
    aiRange: 120,
    aiAimError: 0.035, // rad of random aim error for the best AI; worse pilots throw wider
  },

  camera: {
    chaseDistance: 19,
    chaseHeight: 4.8,
    baseFov: 66,
    speedFov: 22,
    cockpitFov: 78,
  },
};

const c = (r, g, b) => [r, g, b];

// Comb/wattle reds and beak yellows shared by most breeds.
const RED = c(0.86, 0.1, 0.1), BEAK = c(0.95, 0.7, 0.2);

// Every pilot is a chicken; every ship is a dessert.
//  ship: eclair | cupcake | macaron | churro | cone | roll  (engine pair)
//  cockpit: tart | teacup | sundae
//  breed: how the chicken pilot is built (see models.js chicken()).
export const PLAYER_DEF = {
  name: 'You',
  title: 'Rhode Island Red',
  ship: 'eclair',
  cockpit: 'tart',
  breed: { body: c(0.62, 0.2, 0.08), tail: c(0.12, 0.08, 0.06), beak: BEAK, comb: 'single', combColor: RED, rooster: true,
    face: { lids: [0.38, 0.38], lidTilt: 0.35, brow: 0.5, pupils: [[0.12, -0.05], [-0.12, -0.05]], beakOpen: 0.25, headScale: 1.05 } },
  colors: { tether: c(0.35, 0.75, 1.0), egg: c(0.85, 0.6, 0.4) },
};

export const AI_DEFS = [
  {
    name: 'Clucky Velvetfeather',
    title: 'Silkie',
    ship: 'cupcake',
    cockpit: 'teacup',
    skill: 0.97,
    // Smooth operator: textbook lines, never wastes a speed strip, polite with eggs.
    personality: { style: 'Smooth Operator', lane: -0.15, lineMin: 0.3, wander: 0.5, wanderRate: 0.12, padReach: 1.4, eggReaction: 1.6, eggHoard: 2, avoidWidth: 8.5, boostHeat: 0.7 },
    breed: { body: c(0.98, 0.97, 0.95), crest: c(1, 0.98, 0.96), crestStyle: 'pompom', fluffy: true, beak: c(0.35, 0.4, 0.55), comb: 'walnut', combColor: c(0.3, 0.12, 0.25), earlobe: c(0.3, 0.6, 0.8), eye: c(0.05, 0.04, 0.05),
      face: { lids: [0.58, 0.58], lidTilt: -0.15, brow: -0.25, pupils: [[0.25, 0.12], [0.25, 0.12]], beakOpen: 0, headTilt: 0.12, neckLen: 0.85 } },
    colors: { tether: c(1.0, 0.45, 0.65), egg: c(0.96, 0.92, 0.82) },
  },
  {
    name: 'Henrietta Thunderwing',
    title: 'Leghorn',
    ship: 'macaron',
    cockpit: 'sundae',
    skill: 0.95,
    // Speed demon: brakes late, runs wide, boosts into the red, ignores eggs on the road.
    personality: { style: 'Speed Demon', lane: 0.55, corner: 1.06, braking: 1.15, inside: -6, laneBias: 2, boostHeat: 0.96, boostCurve: 0.55, pickupReach: 3, look: 1.15, eggRange: 90 },
    breed: { body: c(0.97, 0.96, 0.93), beak: c(1, 0.82, 0.25), comb: 'single', combColor: RED, earlobe: c(0.96, 0.96, 0.92), beakLen: 1.2,
      face: { eyes: [1.18, 1.18], pupil: 0.17, lids: [0, 0], brow: -0.45, beakOpen: 0.75, neckLen: 1.3, combFlop: 0.9, headTilt: -0.08 } },
    colors: { tether: c(0.85, 0.5, 1.0), egg: c(0.98, 0.97, 0.94) },
  },
  {
    name: 'Peep Bantamweight',
    title: 'Golden Bantam',
    ship: 'churro',
    cockpit: 'tart',
    skill: 0.93,
    // Scrapper: dives up the inside, leans on rivals, throws at anything close.
    personality: { style: 'Scrapper', lane: -0.5, inside: 7, lineFollow: 0.8, avoidWidth: 5, bump: 0.7, eggReaction: 0.5, eggRange: 70, eggHoard: 0, eggBurst: 2, look: 0.9 },
    breed: { body: c(0.95, 0.62, 0.18), pattern: c(0.55, 0.25, 0.08), barred: true, tail: c(0.2, 0.1, 0.06), beak: BEAK, comb: 'single', combColor: RED, rooster: true,
      face: { eyes: [0.78, 1.15], lids: [0.55, 0.08], lidTilt: 0.5, brow: 0.7, beakOpen: 0.35, headScale: 1.15, bodyScale: 0.85, neckLen: 0.7, pupils: [[0.05, 0], [-0.1, 0.05]] } },
    colors: { tether: c(1.0, 0.7, 0.25), egg: c(0.9, 0.78, 0.6) },
  },
  {
    name: 'Dame Butterbuff',
    title: 'Buff Orpington',
    ship: 'cone',
    cockpit: 'sundae',
    skill: 0.91,
    // Egg hoarder: sweeps up every pickup, brakes early, unloads a whole carton at once.
    personality: { style: 'Egg Hoarder', lane: -0.75, lineMin: 0.05, pickupReach: 22, padReach: 0.6, corner: 0.95, braking: 0.9, laneBias: -3, eggHoard: 5, eggBurst: 4, eggRange: 140, eggReaction: 0.8 },
    breed: { body: c(1.0, 0.8, 0.48), fluffy: true, beak: c(1.0, 0.62, 0.62), comb: 'single', combColor: RED,
      face: { bodyScale: 1.35, headScale: 0.85, lids: [0.45, 0.45], lidTilt: -0.25, brow: -0.1, pupils: [[-0.4, 0], [-0.4, 0]], lashes: true, beakOpen: 0.1, neckLen: 0.8 } },
    colors: { tether: c(0.45, 1.0, 0.8), egg: c(0.85, 0.65, 0.45) },
  },
  {
    name: 'Pepper Plymouth',
    title: 'Barred Rock',
    ship: 'roll',
    cockpit: 'teacup',
    skill: 0.89,
    // Wildcard: weaves all over the road, hops lanes, throws on a whim.
    personality: { style: 'Wildcard', lane: 0.2, lineMin: 0.05, wander: 5, wanderRate: 0.5, lineSwap: 0.25, lineFollow: 0.6, padReach: 1.6, eggReaction: 0.7, eggBurst: 2, boostHeat: 0.9 },
    breed: { body: c(0.92, 0.92, 0.9), pattern: c(0.13, 0.13, 0.15), barred: true, beak: BEAK, comb: 'single', combColor: RED, crestStyle: 'puff', crest: c(0.2, 0.2, 0.22),
      face: { eyes: [1.25, 0.75], pupils: [[0.4, 0.25], [-0.35, -0.2]], pupil: 0.3, lids: [0, 0.3], lidTilt: -0.2, brow: -0.3, beakOpen: 0.6, tongue: true, headTilt: -0.28, neckLen: 1.1 } },
    colors: { tether: c(1.0, 0.3, 0.3), egg: c(0.8, 0.55, 0.38) },
  },
];

// Player starts 4th on the grid (0-based slot).
export const PLAYER_GRID_SLOT = 3;
