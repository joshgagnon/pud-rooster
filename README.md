# Pud Rooster

A twin-engine hover racer in pure JavaScript and raw WebGL2. The pilots are chickens and the ships are desserts. There are no libraries, no build step and no asset files: the terrain, models, track and effects are all generated in code at load.

The page opens straight onto **Sugarcoop Valley** and starts a 3-lap race against 5 AI pilots. The course is a 7.6 km loop of cookie dunes, layer-cake gorges and frosted buttes, with speed strips, two jumps and egg pickups.

## Run

ES modules have to be served over HTTP, not opened from `file://`:

```sh
npm start              # = python3 tools/serve.py 8080 (no-cache static server)
# or: npx serve .
```

Then open http://localhost:8080.

## Mobile

Phones and tablets get a landscape touch layout automatically. `?mobile` forces it on a desktop browser, and `?desktop` forces it off.

- **Tap to race.** The race holds on a start card until you tap, which also asks for fullscreen and a landscape lock where the browser allows them. Turned upright, the game freezes behind a "turn your phone sideways" prompt.
- **Left thumb:** a floating steering stick. Touch anywhere in the left zone and drag sideways. **TILT** in the top bar switches to tilt steering; iOS asks for motion permission the first time, and tilt recentres at each race start.
- **Right thumb:** BOOST, BRAKE, EGG (shows your count) and FIX. Slide your thumb between buttons without lifting. **AUTO** (on by default) gives full throttle unless you brake. Turn it off to get a GAS pedal. On the grid, hold BOOST to launch, which keeps the perfect-start timing.
- **Drag the middle** of the screen to look around. **❚❚ / CAM / SKY** in the top bar are pause, camera and weather.
- The HUD is compact and respects notch safe areas. Phones get a 1024 shadow map, and the render resolution adapts to keep the frame rate up. The FPS counter is hidden unless `?fps` is in the URL.
- `manifest.webmanifest` and `icons/` let it run fullscreen in landscape when added to the home screen.

To try it on a phone, serve on your LAN (`python3 tools/serve.py 8080`) and open `http://<your-computer's-ip>:8080`. Fullscreen and tilt steering may need HTTPS on some browsers.

Debug: `?autopilot` lets the AI drive you. `window.pud` exposes the game state in the console, e.g. `pud.autopilot(true)`, `pud.restart()` or `pud.weather.cycle()`.

## Controls

| Action | Keyboard / mouse | Gamepad |
| --- | --- | --- |
| Throttle | W / ↑ | RT or A |
| Brake / reverse | S / ↓ | LT |
| Steer | A D / ← → | Left stick |
| Boost (builds heat) | Space / Shift | RB or B |
| Throw egg | E / left click | X or LB |
| Look around | hold right mouse button and drag | |
| Zoom (chase: distance, cockpit: field of view) | mouse wheel, middle click resets | |
| Repair (costs thrust) | R (hold) | D-pad up |
| Chase / cockpit camera | C | Y |
| Cycle weather | F | |
| Ship detail (greebles) | G | |
| FPS / perf counter | ` | |
| Pause | Esc / P | Start |
| Restart (paused or results) | Enter | Back |

Press the throttle within about 0.45 s before GO for a boost start. Holding it from early floods the engines.

## Mechanics

- **Boost** raises top speed from about 540 to about 720 km/h but builds engine heat. At 100% heat the engines vent and thrust drops for 2.5 s.
- **Speed strips** (glowing chevrons) give a free, heat-free boost to 775 km/h for 1.4 s. **Jumps** launch you over the Egg Drop and the Coop Hop.
- **Eggs**: drive through a glowing egg for +1 or a carton for +6 (12 max). Eggs home gently on the racer ahead. A hit damages and slows the target and knocks it sideways. When you are hit, a fried egg splats across the screen: the white sags, drips run down in stop-start streaks and the yolk breaks and runs (`js/splat.js`, a small 2D-canvas goo simulation).
- **Damage**: wall impacts and grinding wear down the hull, and damage lowers top speed. At 0% hull the rig explodes and respawns. Holding repair restores hull at the cost of thrust.
- **Braking while turning** tightens your line (a grip bonus).
- **AI pilots** leave the grid in their own lanes and merge gradually. They take the racing line only where a corner limits speed, and cruise in their own lane elsewhere. Each has its own personality (`personality` in `js/config.js`, defaults in `js/ai.js`):
  - **Clucky** is a smooth operator.
  - **Henrietta** is a speed demon: she brakes late, runs wide and boosts into the red.
  - **Peep** is a scrapper: dives up the inside, leans on rivals and throws at anything close.
  - **Dame Butterbuff** hoards eggs and unloads whole cartons.
  - **Pepper** is a wildcard who weaves and hops lanes.
- **Rubber banding** is implemented but off: set `CONFIG.rubberBand.enabled` in `js/config.js`.

## Look

The palette is pastel: buttercream and frosting-patch meadows with piped borders, sponge strata in vanilla, strawberry, matcha and ube, and a pink haze. Brown (chocolate) is kept for accents.

The pilots are caricatures: small bean bodies, skinny necks and big heads with googly eyes, heavy lids, chunky brows and oversized beaks. Each breed's `face` in `js/config.js` sets its expression (eye sizes, gaze, lids, brow angle, beak open, tongue, lashes, head tilt and proportions); see `FACE` in `js/models.js`.

**The Great Hen** is about 140 km tall and stands roughly 36 km beyond the end of the start straight (`js/giant.js`). From the course you only see her two straight, skinny legs rising out of the haze; everything from the thighs up fades into the sky. Every 5–14 s she leans onto one leg and slowly lifts the other, its curled toes just clearing the horizon. She is far beyond the far plane, so each frame she is scaled towards the camera (shrinking about the eye by 1/k and moving k times closer looks identical), then drawn in a blended "distant" pass after the sky with a depth prepass. She is skipped in the thickest fog.

## Sections and weather

The road surface changes by section. In order: sugar cookie, chocolate bar, strawberry wafer, meringue, strawberry fondant, fruity cereal, then caramel glass. The sections are set by `surfaces` in the track definition.

**F** cycles the weather: Sunny, Sprinkle Shower, Powdered Sugar Snow, Cotton Candy Fog, Caramel Sunset and Chocolate Rain. Each preset sets the light, sky, fog and precipitation. Wet and snowy weather also changes how surfaces look. The choice is saved between sessions.

## Performance notes

The counter (`) shows fps, frame ms, JS cpu ms, worst frame, triangles and draws.

- **Static world meshes** are chunked into 192–256 m cells and frustum-culled. Props are also distance-culled, and everything is culled where the fog has fully taken over.
- **Terrain** uses a static, crack-free LOD (`Terrain._lodIndex`). Blocks far from the course, where the error is small, are drawn at 2× or 4× coarser steps. Edges against coarser neighbours are snapped, and normals keep the full resolution. This cuts the terrain from about 740k to about 230k triangles.
- **Shader noise** reads a 256² noise texture (one fetch per 3D value noise instead of 8 hashes). Shadows use 4 hardware-filtered PCF taps.
- **The HUD** only writes to the DOM when a value changes. The canvas size comes from a ResizeObserver, because reading layout every frame forced synchronous reflows.

## Layout

```
index.html, css/style.css   page + HUD
js/main.js        boot, game loop, player input, event wiring
js/config.js      all tuning: physics, heat, damage, pads, eggs, AI, roster + personalities
js/track.js       course definitions (control points, pads, jumps, egg rows, surfaces) + spline sampling
js/terrain.js     procedural dessert heightfield (dunes, layer cakes, cream mountains) + static LOD
js/world.js       gorge walls, frosting berms, track ribbon, start area, grandstands, landmarks
js/scenery.js     lollipops, candy canes, cupcakes, farms, giant chickens, donut arches, Waffle Gate
js/models.js      dessert ships and caricature chicken pilots (standard + high-detail sets)
js/giant.js       the Great Hen on her jelly pudding + head animation
js/vehicle.js     racer physics, trailing-cockpit visuals
js/eggs.js        egg pickups, projectiles, hits
js/ai.js          racing line, AI driver + personalities, rubber-band hook
js/race.js        grid, countdown, fixed-step physics, collisions, laps, standings
js/weather.js     weather presets, blending, precipitation
js/renderer.js    shadow map, culling, opaque/sky/transparent passes
js/shaders.js     GLSL (cake strata, road surfaces, objects, sky, particles, beams)
js/effects.js     dust, smoke, fire, sparks, yolk, exhaust, tethers, speed lines
js/camera.js      chase cam with intro + free look, cockpit cam, speed FOV, shake
js/hud.js, js/input.js
js/splat.js       runny egg-on-screen overlay
js/touch.js       touch overlay: steering stick / tilt, thumb buttons, look drag, top bar
manifest.webmanifest, icons/   home-screen install (fullscreen, landscape)
tools/serve.py    no-cache dev server
```

Game logic (track, terrain, world data, physics, AI, eggs, race) has no DOM or GL dependencies, so it runs headless in Node for testing and tuning.

### Adding or editing a track

A track is a closed loop of `[x, z, y, width, canyon]` control points (see `SUGARCOOP_VALLEY` in `js/track.js`). `canyon` runs from 0 to 1 and blends open ground into layer-cake gorge walls. Pads, jumps, egg rows and surfaces are placed with `at`: a control-point index plus a fraction. Banking, walls, terrain, the racing line and the minimap are all derived from the definition.
