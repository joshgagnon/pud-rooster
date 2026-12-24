// GLSL ES 3.00 shaders. Lighting is done in linear space, then each shader
// applies fog and a filmic tonemap before writing to the canvas.

export const MESH_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec4 aColor;
layout(location=3) in vec2 aUV;
uniform mat4 uViewProj;
uniform mat4 uModel;
out vec3 vWorld;
out vec3 vNormal;
out vec4 vColor;
out vec2 vUV;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vWorld = w.xyz;
  vNormal = mat3(uModel) * aNormal;
  vColor = aColor;
  vUV = aUV;
  gl_Position = uViewProj * w;
}`;

const FS_COMMON = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyColor;
uniform vec3 uGroundColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uCamPos;
uniform float uTime;
uniform sampler2DShadow uShadowMap;
uniform mat4 uShadowVP;
uniform float uShadowOn;
uniform float uWet;     // weather: 0 dry .. 1 soaked
uniform float uSnow;    // weather: powdered-sugar dusting
uniform vec3 uZenith;   // weather: sky zenith colour (sRGB)
uniform float uCloud;   // weather: cloud cover
out vec4 outColor;

vec3 toLinear(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }

vec3 tonemap(vec3 x) {
  x *= 0.66; // exposure: tuned for the bright pastel world
  vec3 a = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  // the filmic curve washes out pastels; give back some saturation
  a = clamp(mix(vec3(dot(a, vec3(0.2126, 0.7152, 0.0722))), a, 1.18), 0.0, 1.0);
  return pow(a, vec3(1.0 / 2.2));
}

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

// Value noise from a 256x256 texture: R holds random values, G holds the
// same values shifted by (37, 17), so one bilinear fetch covers two z slices
// (smoothstep weights are applied before the fetch). One texture read instead
// of eight hashes.
uniform sampler2D uNoise;
float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 uv = (i.xy + vec2(37.0, 17.0) * i.z) + f.xy;
  vec2 rg = textureLod(uNoise, (uv + 0.5) / 256.0, 0.0).yx;
  return mix(rg.x, rg.y, f.z);
}

// 2D value noise for ground-plane patterns.
float vnoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return textureLod(uNoise, (i + f + 0.5) / 256.0, 0.0).x;
}

float fbm2(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise2(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return s;
}

float fbm(vec3 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return s;
}

float getShadow(vec3 wp, vec3 n) {
  if (uShadowOn < 0.5) return 1.0;
  vec4 sp = uShadowVP * vec4(wp + n * 0.3, 1.0);
  vec3 c = sp.xyz * 0.5 + 0.5;
  if (c.x <= 0.0 || c.x >= 1.0 || c.y <= 0.0 || c.y >= 1.0 || c.z >= 1.0) return 1.0;
  vec2 ts = 1.0 / vec2(textureSize(uShadowMap, 0));
  // 4 hardware-filtered taps (each a bilinear 2x2 compare) ~ a soft 4x4 kernel
  float z = c.z - 0.00025;
  float s = texture(uShadowMap, vec3(c.xy + vec2(-0.75, -0.75) * ts, z))
          + texture(uShadowMap, vec3(c.xy + vec2(0.75, -0.75) * ts, z))
          + texture(uShadowMap, vec3(c.xy + vec2(-0.75, 0.75) * ts, z))
          + texture(uShadowMap, vec3(c.xy + vec2(0.75, 0.75) * ts, z));
  s *= 0.25;
  vec2 e = min(c.xy, 1.0 - c.xy);
  return mix(1.0, s, smoothstep(0.0, 0.06, min(e.x, e.y)));
}

vec3 shade(vec3 albedo, vec3 n, vec3 wp, float ao, float shadow, float spec) {
  float up = smoothstep(0.55, 0.92, n.y);
  if (uSnow > 0.0) {
    float dust = up * uSnow * smoothstep(0.3, 0.55, vnoise(wp * 0.5) * 0.55 + 0.45 * vnoise(wp * 0.06));
    albedo = mix(albedo, vec3(0.92, 0.92, 0.95), dust);
    spec = max(spec, dust * 0.12);
  }
  if (uWet > 0.0) {
    float wet = uWet * up * (0.6 + 0.4 * smoothstep(0.35, 0.65, vnoise(wp * 0.15)));
    albedo *= 1.0 - 0.32 * wet;
    spec = mix(spec, max(spec, 0.75), wet);
  }
  float ndl = max(dot(n, uSunDir), 0.0);
  vec3 hemi = mix(uGroundColor, uSkyColor, n.y * 0.5 + 0.5);
  vec3 col = albedo * (uSunColor * ndl * shadow + hemi * ao);
  if (spec > 0.0) {
    vec3 v = normalize(uCamPos - wp);
    vec3 h = normalize(v + uSunDir);
    col += uSunColor * pow(max(dot(n, h), 0.0), 64.0) * spec * shadow;
    float fres = pow(1.0 - max(dot(n, v), 0.0), 4.0);
    col += uSkyColor * fres * spec * 0.6 * ao;
  }
  return col;
}

vec3 applyFog(vec3 col, vec3 wp) {
  vec3 d = wp - uCamPos;
  float dist = length(d);
  vec3 v = d / max(dist, 0.001);
  float sun = pow(max(dot(v, uSunDir), 0.0), 6.0);
  vec3 fc = uFogColor + uSunColor * 0.12 * sun;
  float hf = exp(-max(wp.y - 20.0, 0.0) * 0.004);
  float f = 1.0 - exp(-dist * uFogDensity * mix(0.55, 1.0, hf));
  return mix(col, fc, f);
}
`;

// Terrain: layer-cake strata on steep faces, cookie-crumb sugar ground on
// the flats, whipped cream on the high mountains, and per-vertex frosting
// (vertex alpha packs frosting weight + AO, see terrain.js packFrost).
export const TERRAIN_FS = FS_COMMON + `
in vec3 vWorld;
in vec3 vNormal;
in vec4 vColor;

vec3 sprinkleCol(float h) {
  if (h < 0.17) return vec3(1.0, 0.3, 0.42);
  if (h < 0.34) return vec3(0.3, 0.7, 1.0);
  if (h < 0.5) return vec3(1.0, 0.86, 0.2);
  if (h < 0.67) return vec3(0.45, 0.9, 0.4);
  if (h < 0.84) return vec3(0.82, 0.45, 1.0);
  return vec3(1.0);
}

void main() {
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 wp = vWorld;
  float dist = length(wp - uCamPos);
  float detail = 1.0 - smoothstep(120.0, 700.0, dist);
  float slope = 1.0 - n.y;

  // decode frosting weight + AO
  float ao = vColor.a, fw = 0.0;
  if (vColor.a >= 2.0) {
    float e = vColor.a - 2.0;
    float wi = floor(e);
    ao = e - wi;
    fw = wi / 63.0;
  }

  float sandAmt = smoothstep(0.42, 0.2, slope + (vnoise(wp * 0.09) - 0.5) * 0.3);
  vec3 rock = vec3(0.0), sand = vec3(0.0);

  if (sandAmt < 0.999) {
    // Layer cake: sponge / cream / jam bands in patisserie flavours.
    float warp = fbm(wp * 0.01) * 5.0 + vnoise(wp * 0.07) * 0.8 * detail;
    float band = wp.y + warp;
    float tier = floor(band / 11.0);
    float ph = fract(band / 11.0);
    float hs = hash13(vec3(tier, 3.1, 7.7));
    vec3 sponge = hs < 0.34 ? vec3(1.0, 0.88, 0.6)      // vanilla
                : hs < 0.58 ? vec3(1.0, 0.72, 0.76)     // strawberry
                : hs < 0.74 ? vec3(0.76, 0.9, 0.6)      // matcha
                : hs < 0.88 ? vec3(0.84, 0.78, 1.0)     // ube
                : vec3(0.62, 0.38, 0.28);               // the odd chocolate tier
    vec3 cream = mix(vec3(1.0, 0.98, 0.95), vec3(1.0, 0.88, 0.93), step(0.6, hash13(vec3(tier, 9.2, 1.3))));
    float hj = hash13(vec3(tier, 5.5, 2.2));
    vec3 jam = hj < 0.4 ? vec3(0.95, 0.2, 0.38) : hj < 0.7 ? vec3(0.45, 0.42, 0.9) : vec3(1.0, 0.62, 0.22);
    rock = sponge;
    rock = mix(rock, cream, step(0.62, ph) * (1.0 - step(0.76, ph)));
    rock = mix(rock, jam, step(0.76, ph) * (1.0 - step(0.84, ph)));
    rock = mix(rock, cream, step(0.84, ph) * (1.0 - step(0.9, ph)));
    // sponge crumb
    if (detail > 0.0) {
      float pores = smoothstep(0.62, 0.8, vnoise(wp * vec3(1.1, 1.6, 1.1)));
      rock *= 1.0 - pores * 0.18 * detail * (1.0 - step(0.62, ph) * (1.0 - step(0.9, ph)) * 0.8);
    }
    rock *= 0.93 + 0.1 * vnoise(wp * vec3(0.25, 0.6, 0.25));
  }

  if (sandAmt > 0.001) {
    // Frosting meadows: vanilla buttercream with broad soft patches of
    // strawberry, mint, lavender and lemon, piped swirls and sprinkles.
    sand = vec3(0.98, 0.86, 0.7); // buttercream
    float hue = fbm2(wp.xz * 0.0011 + vec2(40.0, 11.0));
    vec3 flav = mix(vec3(1.0, 0.6, 0.75), vec3(0.52, 0.88, 0.72), smoothstep(0.4, 0.46, hue));
    flav = mix(flav, vec3(0.74, 0.64, 1.0), smoothstep(0.5, 0.56, hue));
    flav = mix(flav, vec3(1.0, 0.85, 0.4), smoothstep(0.6, 0.66, hue));
    float pr = fbm2(wp.xz * 0.0032 + vec2(3.0, 71.0));
    float pm = smoothstep(0.43, 0.47, pr);
    sand = mix(sand, flav, pm);
    // piped white border around each patch
    float rim = 1.0 - smoothstep(0.0, 0.012, abs(pr - 0.45));
    sand = mix(sand, vec3(1.0, 0.98, 0.96), rim * 0.85);
    // piped buttercream ridges
    float sw = fbm2(wp.xz * 0.02);
    sand *= mix(1.0, 0.955 + 0.045 * sin(dot(wp.xz, vec2(0.45, 0.3)) + sw * 9.0), detail);
    float crumb = hash13(floor(wp * vec3(1.6, 0.0, 1.6)));
    sand *= mix(1.0, 0.96 + 0.07 * crumb, detail);
    // sprinkles
    vec3 cell = floor(wp * vec3(1.15, 0.0, 1.15));
    if (detail > 0.0 && hash13(cell + 31.7) > 0.975) sand = mix(sand, sprinkleCol(hash13(cell + 5.3)), detail * 0.9);
  }
  vec3 base = mix(rock, sand, sandAmt);

  // Whipped cream on the high country.
  float creamy = 0.0;
  if (wp.y > 95.0) {
    creamy = smoothstep(150.0, 185.0, wp.y + fbm(wp * 0.004) * 50.0);
    if (creamy > 0.0) {
      vec3 whip = vec3(1.0, 0.97, 0.93) * (0.93 + 0.07 * sin(wp.y * 0.35 + fbm(wp * 0.02) * 6.0));
      base = mix(base, whip, creamy);
    }
  }

  // Frosting: the interpolated weight is cut at a noisy threshold, so
  // frosting ends in drips down steep faces.
  float spec = creamy * 0.12;
  if (fw > 0.0) {
    float thr = 0.25 + 0.6 * vnoise2(wp.xz * 0.35) * smoothstep(0.15, 0.5, slope);
    float fm = smoothstep(thr - 0.04, thr + 0.04, fw);
    vec3 fc = vColor.rgb * (0.96 + 0.04 * sin(wp.x * 0.7 + wp.z * 0.5));
    // sprinkles on flat frosting
    vec3 cell = floor(wp * vec3(1.3, 0.0, 1.3));
    float hs = hash13(cell);
    if (hs > 0.93 && slope < 0.25 && detail > 0.0) fc = mix(fc, sprinkleCol(hash13(cell + 7.1)), detail);
    base = mix(base, fc, fm);
    spec = mix(spec, 0.3, fm);
  }

  vec3 albedo = toLinear(base);
  float sh = getShadow(wp, n);
  vec3 col = shade(albedo, n, wp, ao, sh, spec);
  col = applyFog(col, wp);
  outColor = vec4(tonemap(col), 1.0);
}`;

// Track: per-section dessert road with candy-cane kerbs, speed strips and jump ramps.
export const TRACK_FS = FS_COMMON + `
in vec3 vWorld;
in vec3 vNormal;
in vec4 vColor;
in vec2 vUV;
uniform float uTrackLength;
uniform vec4 uPads[12];   // s0, len, lat, halfWidth
uniform int uPadCount;
uniform vec4 uJumps[4];   // s0, lip, h, 0
uniform int uJumpCount;
uniform vec2 uSurf[10];   // section start s, surface id
uniform int uSurfCount;

float sDelta(float s, float s0) {
  float d = s - s0;
  if (d < -uTrackLength * 0.5) d += uTrackLength;
  if (d > uTrackLength * 0.5) d -= uTrackLength;
  return d;
}

void main() {
  vec3 n = normalize(vNormal);
  float lat = vUV.x;
  float s = vUV.y;
  float hw = vColor.r;
  float ao = vColor.b;
  float al = abs(lat);
  float dist = length(vWorld - uCamPos);
  float detail = 1.0 - smoothstep(60.0, 450.0, dist);

  // Road surface for this section of the course.
  float st = 0.0, seamD = 1e9;
  for (int i = 0; i < 10; i++) {
    if (i >= uSurfCount) break;
    vec2 q = uSurf[i];
    if (q.x <= s) st = q.y;
    seamD = min(seamD, abs(sDelta(s, q.x)));
  }
  vec3 base;
  float spec = 0.06;
  if (st < 0.5) {
    // Sugar cookie slabs: pale and buttery, docked with holes, glittering
    // with pastel sugar crystals.
    base = vec3(1.0, 0.9, 0.74);
    base *= 0.92 + 0.12 * fbm(vec3(vWorld.x * 0.05, 0.0, vWorld.z * 0.05));
    vec3 sc = floor(vec3(lat * 2.2, 0.0, s * 2.2));
    if (detail > 0.0 && hash13(sc + 13.0) > 0.955) {
      float hh = hash13(sc + 2.0);
      vec3 sug = hh < 0.33 ? vec3(1.0, 0.72, 0.84) : hh < 0.66 ? vec3(0.7, 0.92, 1.0) : vec3(0.8, 1.0, 0.82);
      base = mix(base, sug, 0.8 * detail);
    }
    vec2 sf = fract(vec2(lat / 7.0, s / 9.0));
    float groove = 1.0 - smoothstep(0.0, 0.025, min(min(sf.x, 1.0 - sf.x), min(sf.y, 1.0 - sf.y)) * 7.0);
    base *= 1.0 - 0.22 * groove * detail;
    vec2 dock = fract(vec2(lat / 1.75, s / 2.25)) - 0.5;
    base *= 1.0 - 0.22 * (1.0 - smoothstep(0.07, 0.12, length(dock))) * detail;
  } else if (st < 1.5) {
    // Chocolate bar: bevelled segments, glossy.
    base = vec3(0.38, 0.21, 0.11) * (0.92 + 0.12 * fbm(vec3(vWorld.x * 0.08, 0.0, vWorld.z * 0.08)));
    vec2 sf = fract(vec2(lat / 6.0, s / 8.0));
    float bevLo = 1.0 - smoothstep(0.0, 0.06, min(sf.x, sf.y));
    float bevHi = 1.0 - smoothstep(0.0, 0.06, min(1.0 - sf.x, 1.0 - sf.y));
    base *= 1.0 + 0.45 * bevLo * detail - 0.4 * bevHi * detail;
    spec = 0.4;
  } else if (st < 2.5) {
    // Strawberry wafer: pink, with a fine diagonal cross-hatch.
    base = vec3(1.0, 0.7, 0.78) * (0.93 + 0.1 * fbm(vec3(vWorld.x * 0.06, 0.0, vWorld.z * 0.06)));
    float g1 = abs(fract((lat + s) / 1.4) - 0.5), g2 = abs(fract((lat - s) / 1.4) - 0.5);
    float hatch = smoothstep(0.38, 0.47, max(g1, g2));
    base *= 1.0 - 0.2 * hatch * detail;
    spec = 0.03;
  } else if (st < 3.5) {
    // Meringue: soft piped swirls, faint pink.
    float sw = fbm(vec3(lat * 0.12, s * 0.03, 2.0));
    base = mix(vec3(0.93, 0.9, 0.86), vec3(0.96, 0.82, 0.84), smoothstep(0.4, 0.7, sw));
    base *= 0.92 + 0.08 * sin((lat * 0.9 + sw * 9.0));
    spec = 0.22;
  } else if (st < 4.5) {
    // Strawberry fondant with piped dots and sprinkles.
    base = vec3(0.98, 0.6, 0.68) * (0.93 + 0.1 * fbm(vec3(vWorld.x * 0.05, 0.0, vWorld.z * 0.05)));
    vec2 dp = vec2(abs(lat) - (hw - 4.0), fract(s / 2.0) - 0.5);
    base = mix(base, vec3(1.0, 0.96, 0.93), (1.0 - smoothstep(0.32, 0.42, length(dp * vec2(1.0, 2.0)))));
    vec3 cell = floor(vec3(lat * 2.0, 0.0, s * 2.0));
    float h = hash13(cell);
    if (h > 0.965 && detail > 0.0) base = mix(base, mix(vec3(0.3, 0.7, 1.0), vec3(1.0, 0.9, 0.2), step(0.5, hash13(cell + 3.3))), detail);
    spec = 0.15;
  } else if (st < 5.5) {
    // Fruity cereal: puffed grains in rainbow pastels over a marshmallow glaze.
    vec2 g = vec2(lat, s) * 2.4;
    vec2 gi = floor(g), gf = fract(g) - 0.5;
    float h = hash13(vec3(gi, 1.0));
    float hc = hash13(vec3(gi, 7.0));
    base = hc < 0.2 ? vec3(1.0, 0.62, 0.72) : hc < 0.4 ? vec3(1.0, 0.86, 0.5) : hc < 0.6 ? vec3(0.66, 0.92, 0.7)
         : hc < 0.8 ? vec3(0.66, 0.8, 1.0) : vec3(0.88, 0.72, 1.0);
    base = mix(vec3(1.0, 0.95, 0.9), base, detail * 0.85 + 0.15);
    vec2 off = vec2(h - 0.5, hash13(vec3(gi, 2.0)) - 0.5) * 0.4;
    float d = length(gf - off);
    base *= mix(1.0, 0.72 + 0.28 * (1.0 - smoothstep(0.25, 0.5, d)), detail);
    base *= 0.94 + 0.1 * h;
  } else {
    // Caramel glass: amber, glossy, swirled.
    float sw = fbm(vec3(lat * 0.08, s * 0.02, 5.0));
    base = mix(vec3(0.82, 0.46, 0.13), vec3(0.98, 0.7, 0.3), smoothstep(0.35, 0.75, sw));
    base *= 0.92 + 0.1 * sin(s * 0.15 + sw * 12.0);
    spec = 0.6;
  }
  float streak = vnoise(vec3(lat * 0.9, 0.0, s * 0.012));
  base *= mix(1.0, 0.88 + 0.2 * streak, detail);
  base *= 1.0 - 0.12 * exp(-lat * lat / (hw * hw * 0.12));
  base *= mix(1.0, 0.94 + 0.12 * hash13(floor(vWorld * 4.0)), detail * 0.5);
  // piped icing seam between sections
  base = mix(base, vec3(1.0, 0.97, 0.95), 1.0 - smoothstep(0.3, 0.7, seamD));

  // Candy-cane kerbs (diagonal stripes)
  float curb = step(hw - 2.0, al);
  float stripe = step(0.5, fract((s + al * 0.8) / 5.0));
  vec3 curbCol = mix(vec3(0.98, 0.96, 0.94), vec3(0.88, 0.1, 0.16), stripe);
  base = mix(base, curbCol, curb);

  // Start / finish chequers
  if (s < 6.0) {
    float ch = mod(floor(lat / 2.0) + floor(s / 2.0), 2.0);
    base = mix(vec3(0.12, 0.06, 0.03), vec3(0.98, 0.95, 0.9), ch);
  }

  vec3 glow = vec3(0.0);
  // Jump ramps: chocolate and caramel hazard stripes, glowing lip.
  for (int i = 0; i < 4; i++) {
    if (i >= uJumpCount) break;
    vec4 J = uJumps[i];
    float d = sDelta(s, J.x);
    float len = J.y - J.x;
    if (d > -10.0 && d < len + 6.0 && al < hw - 2.0) {
      float chev = fract((d + abs(lat) * 0.6) / 4.0);
      vec3 hz = mix(vec3(0.3, 0.15, 0.07), vec3(1.0, 0.78, 0.25), step(0.5, chev));
      float k = smoothstep(-10.0, 0.0, d);
      base = mix(base, hz, k * 0.9);
      float lip = 1.0 - smoothstep(0.0, 1.6, abs(d - len));
      glow += vec3(1.0, 0.6, 0.2) * lip * 2.5;
    }
  }

  vec3 albedo = toLinear(base);
  float sh = getShadow(vWorld, n);
  vec3 col = shade(albedo, n, vWorld, ao, sh, spec);

  // Speed strips: animated chevrons (strawberry pink + mint).
  for (int i = 0; i < 12; i++) {
    if (i >= uPadCount) break;
    vec4 P = uPads[i];
    float d = sDelta(s, P.x);
    float dl = lat - P.z;
    if (d > -0.5 && d < P.y + 0.5 && abs(dl) < P.w + 0.5) {
      float edge = 1.0 - smoothstep(P.w - 0.6, P.w, abs(dl));
      edge *= smoothstep(-0.5, 0.5, d) * (1.0 - smoothstep(P.y - 0.5, P.y + 0.5, d));
      float ch = fract((d - abs(dl) * 0.9) / 5.0 - uTime * 2.2);
      float chev = smoothstep(0.0, 0.08, ch) * (1.0 - smoothstep(0.42, 0.5, ch));
      vec3 padCol = mix(vec3(0.25, 1.0, 0.8), vec3(1.0, 0.35, 0.7), step(0.5, fract(d / 10.0 - uTime * 0.44)));
      col = mix(col, toLinear(vec3(0.15, 0.08, 0.12)), edge * 0.75);
      col += padCol * chev * edge * 3.2;
      float rim = smoothstep(P.w - 0.9, P.w - 0.3, abs(dl)) * edge;
      col += vec3(1.0, 0.85, 0.95) * rim * 2.0;
    }
  }

  // Embedded sugar-glass guide lights just inside each kerb.
  float dl = abs(al - (hw - 2.8));
  float dash = (1.0 - smoothstep(0.1, 0.28, dl)) * step(0.55, fract(s / 12.0));
  col += vec3(1.0, 0.45, 0.65) * dash * 2.0;
  col += glow;

  col = applyFog(col, vWorld);
  outColor = vec4(tonemap(col), 1.0);
}`;

export const OBJECT_FS = FS_COMMON + `
in vec3 vWorld;
in vec3 vNormal;
in vec4 vColor;
uniform float uSpec;
uniform float uEmissive;
uniform float uFogAmt; // < 1 lets distant landmarks punch through the haze
uniform vec4 uFade;    // distant pass: alpha fades out between y = x..y, times z
void main() {
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 albedo = toLinear(vColor.rgb);
  float sh = getShadow(vWorld, n);
  vec3 col = shade(albedo, n, vWorld, 1.0, sh, uSpec);
  col += albedo * vColor.a * uEmissive;
  col = mix(col, applyFog(col, vWorld), uFogAmt);
  outColor = vec4(tonemap(col), uFade.z * (1.0 - smoothstep(uFade.x, uFade.y, vWorld.y)));
}`;

export const SKY_VS = `#version 300 es
out vec2 vNdc;
void main() {
  vec2 p = vec2(float((gl_VertexID & 1) * 4 - 1), float((gl_VertexID & 2) * 2 - 1));
  vNdc = p;
  gl_Position = vec4(p, 1.0, 1.0);
}`;

export const SKY_FS = FS_COMMON + `
in vec2 vNdc;
uniform mat4 uInvViewProj;
void main() {
  vec4 p = uInvViewProj * vec4(vNdc, 1.0, 1.0);
  vec3 dir = normalize(p.xyz / p.w - uCamPos);
  float y = dir.y;
  vec3 zenith = toLinear(uZenith);
  vec3 col = mix(uFogColor, zenith, pow(clamp(y, 0.0, 1.0), 0.5));
  if (y < 0.0) col = uFogColor * mix(1.0, 0.88, clamp(-y * 4.0, 0.0, 1.0));
  float sd = max(dot(dir, uSunDir), 0.0);
  // High wispy clouds
  if (y > 0.0) {
    vec2 cp = dir.xz / (y + 0.12) * 1.6 + vec2(uTime * 0.004, uTime * 0.001);
    float cov = clamp((uCloud - 0.75) * 1.6, 0.0, 0.4);
    float c = smoothstep(0.48 - cov, 0.8 - cov * 0.6, fbm(vec3(cp * 1.1, 0.0)));
    // cotton-candy clouds: pink and pale blue puffs
    float tint = fbm(vec3(cp * 0.35, 4.0));
    vec3 cc = mix(vec3(1.0, 0.8, 0.9), vec3(0.85, 0.92, 1.0), smoothstep(0.35, 0.65, tint)) * 1.2;
    cc = mix(cc, uFogColor, 0.2) + uSunColor * 0.15 * pow(sd, 4.0);
    col = mix(col, cc, c * 0.75 * smoothstep(0.0, 0.25, y));
  }
  col += uSunColor * (pow(sd, 1400.0) * 10.0 + pow(sd, 50.0) * 0.22 + pow(sd, 5.0) * 0.1);
  outColor = vec4(tonemap(col), 1.0);
}`;

export const SHADOW_VS = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uLightVP;
uniform mat4 uModel;
void main() { gl_Position = uLightVP * uModel * vec4(aPos, 1.0); }`;

export const SHADOW_FS = `#version 300 es
precision mediump float;
void main() {}`;

export const PARTICLE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec4 aPosSize;
layout(location=1) in vec4 aColor;
layout(location=2) in float aRot;
uniform mat4 uView;
uniform mat4 uProj;
out vec2 vUV;
out vec4 vCol;
out vec3 vWorld;
void main() {
  vec2 c = vec2(float(gl_VertexID & 1) * 2.0 - 1.0, float((gl_VertexID >> 1) & 1) * 2.0 - 1.0);
  float cs = cos(aRot), sn = sin(aRot);
  vec2 rc = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
  vec4 vp = uView * vec4(aPosSize.xyz, 1.0);
  vp.xy += rc * aPosSize.w;
  vUV = c;
  vCol = aColor;
  vWorld = aPosSize.xyz;
  gl_Position = uProj * vp;
}`;

export const PARTICLE_ALPHA_FS = FS_COMMON + `
in vec2 vUV;
in vec4 vCol;
in vec3 vWorld;
void main() {
  float r = length(vUV);
  if (r > 1.0) discard;
  float a = (1.0 - r * r);
  a *= 0.7 + 0.3 * vnoise(vec3(vUV * 2.5, vCol.a * 7.0 + vWorld.x * 0.1));
  vec3 c = toLinear(vCol.rgb) * (uSunColor * 0.55 + uSkyColor * 0.9);
  c = applyFog(c, vWorld);
  outColor = vec4(tonemap(c), a * vCol.a);
}`;

export const PARTICLE_ADD_FS = FS_COMMON + `
in vec2 vUV;
in vec4 vCol;
in vec3 vWorld;
void main() {
  float r = length(vUV);
  if (r > 1.0) discard;
  float a = pow(1.0 - r, 1.6);
  float fogK = exp(-length(vWorld - uCamPos) * uFogDensity * 0.8);
  outColor = vec4(vCol.rgb * vCol.a * a * fogK, 1.0);
}`;

export const BEAM_VS = `#version 300 es
precision highp float;
layout(location=0) in vec4 aA;
layout(location=1) in vec4 aB;
layout(location=2) in vec4 aColor;
uniform mat4 uViewProj;
uniform vec3 uCamPos;
out float vSide;
out float vT;
out vec4 vCol;
out vec3 vWorld;
void main() {
  float t = float(gl_VertexID >> 1);
  float side = float(gl_VertexID & 1) * 2.0 - 1.0;
  vec3 P = mix(aA.xyz, aB.xyz, t);
  float w = mix(aA.w, aB.w, t);
  vec3 dir = aB.xyz - aA.xyz;
  vec3 sideV = cross(dir, uCamPos - P);
  sideV = sideV / max(length(sideV), 1e-5);
  vec3 wp = P + sideV * w * side;
  vSide = side;
  vT = t;
  vCol = aColor;
  vWorld = wp;
  gl_Position = uViewProj * vec4(wp, 1.0);
}`;

export const BEAM_ADD_FS = FS_COMMON + `
in float vSide;
in float vT;
in vec4 vCol;
in vec3 vWorld;
void main() {
  float a = 1.0 - vSide * vSide;
  a *= a;
  float fogK = exp(-length(vWorld - uCamPos) * uFogDensity * 0.8);
  outColor = vec4(vCol.rgb * (a + pow(a, 6.0) * 1.5) * vCol.a * fogK, 1.0);
}`;

export const BEAM_ALPHA_FS = FS_COMMON + `
in float vSide;
in float vT;
in vec4 vCol;
in vec3 vWorld;
void main() {
  float a = 1.0 - smoothstep(0.55, 1.0, abs(vSide));
  vec3 c = toLinear(vCol.rgb) * (uSkyColor * 0.9 + uSunColor * 0.35);
  c = applyFog(c, vWorld);
  outColor = vec4(tonemap(c), a * vCol.a);
}`;
