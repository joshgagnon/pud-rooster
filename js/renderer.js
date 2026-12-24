import { createProgram, createShadowMap, InstanceBatch } from './gl.js';
import * as S from './shaders.js';
import { m4, v3 } from './math.js';

// Frustum planes (a, b, c, d) of a column-major view-projection matrix.
function frustumPlanes(m) {
  const row = (r) => [m[r], m[4 + r], m[8 + r], m[12 + r]];
  const r0 = row(0), r1 = row(1), r2 = row(2), r3 = row(3);
  const out = [];
  for (const [a, sgn] of [[r0, 1], [r0, -1], [r1, 1], [r1, -1], [r2, 1], [r2, -1]]) {
    out.push([r3[0] + sgn * a[0], r3[1] + sgn * a[1], r3[2] + sgn * a[2], r3[3] + sgn * a[3]]);
  }
  return out;
}

function boxVisible(planes, min, max) {
  for (const p of planes) {
    const x = p[0] >= 0 ? max[0] : min[0];
    const y = p[1] >= 0 ? max[1] : min[1];
    const z = p[2] >= 0 ? max[2] : min[2];
    if (p[0] * x + p[1] * y + p[2] * z + p[3] < 0) return false;
  }
  return true;
}

// 256x256 random values for the shaders' value noise. G repeats R shifted
// by (37, 17) texels, which is what vnoise() relies on to read two z slices
// with one fetch.
function createNoiseTexture(gl) {
  const N = 256, data = new Uint8Array(N * N * 4);
  let seed = 0x9e3779b9;
  const rnd = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return (seed >>> 0) & 255;
  };
  const R = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) R[i] = rnd();
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const k = (y * N + x) * 4;
      data[k] = R[y * N + x];
      data[k + 1] = R[((y - 17) & 255) * N + ((x - 37) & 255)];
      data[k + 2] = rnd();
      data[k + 3] = 255;
    }
  }
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.activeTexture(gl.TEXTURE0);
  return tex;
}

const lin = (r, g, b) => [Math.pow(r, 2.2), Math.pow(g, 2.2), Math.pow(b, 2.2)];

export class Renderer {
  constructor(gl, { shadowSize = 2048, shadowExtent = 260, viewDist = Infinity } = {}) {
    this.gl = gl;
    this.prog = {
      terrain: createProgram(gl, S.MESH_VS, S.TERRAIN_FS, 'terrain'),
      track: createProgram(gl, S.MESH_VS, S.TRACK_FS, 'track'),
      object: createProgram(gl, S.MESH_VS, S.OBJECT_FS, 'object'),
      sky: createProgram(gl, S.SKY_VS, S.SKY_FS, 'sky'),
      shadow: createProgram(gl, S.SHADOW_VS, S.SHADOW_FS, 'shadow'),
      partAlpha: createProgram(gl, S.PARTICLE_VS, S.PARTICLE_ALPHA_FS, 'particleAlpha'),
      partAdd: createProgram(gl, S.PARTICLE_VS, S.PARTICLE_ADD_FS, 'particleAdd'),
      beamAlpha: createProgram(gl, S.BEAM_VS, S.BEAM_ALPHA_FS, 'beamAlpha'),
      beamAdd: createProgram(gl, S.BEAM_VS, S.BEAM_ADD_FS, 'beamAdd'),
    };
    this.shadowSize = shadowSize;
    this.shadow = createShadowMap(gl, this.shadowSize);
    this.shadowExtent = shadowExtent;
    this.viewDist = viewDist; // hard cap on how far terrain and props are drawn
    this.noiseTex = createNoiseTexture(gl);
    this.shadowVP = m4.identity();

    const sunDir = v3.norm([-0.55, 0.5, 0.66]);
    this.env = {
      sunDir,
      sunColor: [2.6, 2.45, 2.25],
      skyColor: lin(0.74, 0.76, 0.9).map((c) => c * 1.05),
      groundColor: lin(0.95, 0.78, 0.82).map((c) => c * 0.8),
      fogColor: lin(0.98, 0.86, 0.92),
      fogDensity: 0.00032,
    };

    this.batches = {
      partAlpha: new InstanceBatch(gl, 6000, [4, 4, 1]),
      partAdd: new InstanceBatch(gl, 6000, [4, 4, 1]),
      beamAlpha: new InstanceBatch(gl, 3200, [4, 4, 4]),
      beamAdd: new InstanceBatch(gl, 4096, [4, 4, 4]),
    };
    this.emptyVAO = gl.createVertexArray();
    this.width = 1;
    this.height = 1;
    this.view = m4.identity();
    this.proj = m4.identity();
    this.viewProj = m4.identity();
    this.invViewProj = m4.identity();
    this.camPos = [0, 0, 0];
    this.time = 0;
  }

  resize(w, h) {
    this.width = w;
    this.height = h;
  }

  setCamera(pos, target, fovDeg, near = 0.3, far = 9000) {
    const aspect = this.width / this.height;
    this.camPos = pos;
    this.view = m4.lookAt(pos, target, [0, 1, 0]);
    this.proj = m4.perspective((fovDeg * Math.PI) / 180, aspect, near, far);
    this.viewProj = m4.multiply(this.proj, this.view);
    this.invViewProj = m4.invert(this.viewProj);
  }

  // Directional shadow box that follows a focus point, snapped to texels.
  updateShadow(center) {
    const e = this.shadowExtent, sd = this.env.sunDir;
    const eye = [center[0] + sd[0] * 800, center[1] + sd[1] * 800, center[2] + sd[2] * 800];
    const view = m4.lookAt(eye, center, [0, 1, 0]);
    const proj = m4.ortho(-e, e, -e, e, 10, 1800);
    const vp = m4.multiply(proj, view);
    const o = m4.transformPoint(vp, [0, 0, 0]);
    const half = this.shadowSize / 2;
    proj[12] += Math.round(o[0] * half) / half - o[0];
    proj[13] += Math.round(o[1] * half) / half - o[1];
    this.shadowVP = m4.multiply(proj, view);
  }

  _common(p) {
    const gl = this.gl, u = p.u, e = this.env;
    gl.useProgram(p.prog);
    gl.uniform3fv(u.uSunDir, e.sunDir);
    gl.uniform3fv(u.uSunColor, e.sunColor);
    gl.uniform3fv(u.uSkyColor, e.skyColor);
    gl.uniform3fv(u.uGroundColor, e.groundColor);
    gl.uniform3fv(u.uFogColor, e.fogColor);
    gl.uniform1f(u.uFogDensity, e.fogDensity);
    gl.uniform3fv(u.uCamPos, this.camPos);
    gl.uniform1f(u.uTime, this.time);
    gl.uniformMatrix4fv(u.uViewProj, false, this.viewProj);
    gl.uniformMatrix4fv(u.uShadowVP, false, this.shadowVP);
    gl.uniform1f(u.uShadowOn, this.shadow ? 1 : 0);
    gl.uniform1i(u.uShadowMap, 0);
    if (u.uNoise) gl.uniform1i(u.uNoise, 1);
    gl.uniform1f(u.uWet, e.wet || 0);
    gl.uniform1f(u.uSnow, e.snow || 0);
    gl.uniform3fv(u.uZenith, e.zenith || [0.36, 0.55, 0.86]);
    gl.uniform1f(u.uCloud, e.cloud ?? 0.75);
  }

  // scene.opaque: [{ mesh, model, kind: 'object'|'terrain'|'track', spec, emissive, hidden, castShadow }]
  render(scene) {
    const gl = this.gl;
    const st = (this.stats = this.stats || { draws: 0, tris: 0 });
    st.draws = 0;
    st.tris = 0;
    const viewPlanes = frustumPlanes(this.viewProj);
    const shadowPlanes = frustumPlanes(this.shadowVP);
    const inView = (g) => boxVisible(viewPlanes, g.min, g.max);
    // Beyond this the fog has swallowed everything (f > 0.985 in applyFog).
    const fogVis = Math.min(this.viewDist, 7.6 / Math.max(this.env.fogDensity, 1e-5));
    const cp = this.camPos;
    let cullD2 = Infinity;
    const inRange = (g) => {
      const dx = Math.max(g.min[0] - cp[0], 0, cp[0] - g.max[0]);
      const dy = Math.max(g.min[1] - cp[1], 0, cp[1] - g.max[1]);
      const dz = Math.max(g.min[2] - cp[2], 0, cp[2] - g.max[2]);
      return dx * dx + dy * dy + dz * dz < cullD2 && boxVisible(viewPlanes, g.min, g.max);
    };
    const inShadow = (g) => boxVisible(shadowPlanes, g.min, g.max);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.noiseTex);
    gl.activeTexture(gl.TEXTURE0);

    // --- shadow pass
    if (this.shadow) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadow.fb);
      gl.viewport(0, 0, this.shadowSize, this.shadowSize);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.depthFunc(gl.LESS);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(2.0, 4.0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, null);
      const sp = this.prog.shadow;
      gl.useProgram(sp.prog);
      gl.uniformMatrix4fv(sp.u.uLightVP, false, this.shadowVP);
      for (const d of scene.opaque) {
        if (d.castShadow === false) continue;
        gl.uniformMatrix4fv(sp.u.uModel, false, d.model);
        st.tris += d.mesh.draw(gl, inShadow) / 3;
        st.draws++;
      }
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }

    // --- main pass
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.clearColor(0.88, 0.86, 0.96, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.depthFunc(gl.LEQUAL);
    if (this.shadow) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.shadow.tex);
    }

    for (const kind of ['object', 'track', 'terrain']) {
      const p = this.prog[kind];
      this._common(p);
      if (kind === 'object') {
        gl.enable(gl.CULL_FACE);
        gl.uniform4f(p.u.uFade, 1e9, 2e9, 1, 0);
      } else gl.disable(gl.CULL_FACE);
      if (kind === 'track') {
        gl.uniform1f(p.u.uTrackLength, scene.trackLength || 0);
        const F = scene.trackFeatures;
        if (F) {
          if (!F.padData) {
            F.padData = new Float32Array(48);
            F.pads.slice(0, 12).forEach((q, i) => F.padData.set([q.s0, q.len, q.lat, q.w / 2], i * 4));
            F.jumpData = new Float32Array(16);
            F.jumps.slice(0, 4).forEach((j, i) => F.jumpData.set([j.s0, j.lip, j.h, 0], i * 4));
          }
          gl.uniform4fv(p.u.uPads, F.padData);
          gl.uniform1i(p.u.uPadCount, Math.min(12, F.pads.length));
          if (!F.surfData) {
            F.surfData = new Float32Array(20);
            (F.surfaces || []).slice(0, 10).forEach((q, i) => F.surfData.set([q.s, q.type], i * 2));
          }
          gl.uniform2fv(p.u.uSurf, F.surfData);
          gl.uniform1i(p.u.uSurfCount, Math.min(10, (F.surfaces || []).length));
          gl.uniform4fv(p.u.uJumps, F.jumpData);
          gl.uniform1i(p.u.uJumpCount, Math.min(4, F.jumps.length));
        }
      }
      for (const d of scene.opaque) {
        if (d.kind !== kind || d.hidden) continue;
        gl.uniformMatrix4fv(p.u.uModel, false, d.model);
        if (kind === 'object') {
          gl.uniform1f(p.u.uSpec, d.spec ?? 0.2);
          gl.uniform1f(p.u.uEmissive, d.emissive ?? 4.0);
          gl.uniform1f(p.u.uFogAmt, d.fogAmt ?? 1.0);
        }
        const maxD = Math.min(d.maxDist ?? Infinity, fogVis);
        cullD2 = maxD * maxD;
        st.tris += d.mesh.draw(gl, maxD < Infinity ? inRange : inView) / 3;
        st.draws++;
      }
    }
    gl.disable(gl.CULL_FACE);

    // --- sky fills whatever is left at depth 1
    {
      const p = this.prog.sky;
      this._common(p);
      gl.uniformMatrix4fv(p.u.uInvViewProj, false, this.invViewProj);
      gl.depthMask(false);
      gl.bindVertexArray(this.emptyVAO);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    }

    // --- distant: colossal landmarks blended over the sky. A depth prepass
    // keeps overlapping parts from double-blending as they fade out.
    if (scene.distant && scene.distant.length) {
      const p = this.prog.object;
      this._common(p);
      gl.enable(gl.CULL_FACE);
      gl.colorMask(false, false, false, false);
      gl.depthMask(true);
      for (const d of scene.distant) {
        gl.uniformMatrix4fv(p.u.uModel, false, d.model);
        d.mesh.draw(gl);
      }
      gl.colorMask(true, true, true, true);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      for (const d of scene.distant) {
        gl.uniformMatrix4fv(p.u.uModel, false, d.model);
        gl.uniform1f(p.u.uSpec, d.spec ?? 0.2);
        gl.uniform1f(p.u.uEmissive, d.emissive ?? 2.0);
        gl.uniform1f(p.u.uFogAmt, d.fogAmt ?? 1.0);
        gl.uniform4fv(p.u.uFade, d.fade);
        st.tris += d.mesh.draw(gl) / 3;
        st.draws++;
      }
      gl.disable(gl.CULL_FACE);
    }

    // --- transparent
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    const B = this.batches;

    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this._common(this.prog.beamAlpha);
    gl.uniform3fv(this.prog.beamAlpha.u.uCamPos, this.camPos);
    B.beamAlpha.draw();

    this._common(this.prog.partAlpha);
    gl.uniformMatrix4fv(this.prog.partAlpha.u.uView, false, this.view);
    gl.uniformMatrix4fv(this.prog.partAlpha.u.uProj, false, this.proj);
    B.partAlpha.draw();

    gl.blendFunc(gl.ONE, gl.ONE);
    this._common(this.prog.beamAdd);
    B.beamAdd.draw();

    this._common(this.prog.partAdd);
    gl.uniformMatrix4fv(this.prog.partAdd.u.uView, false, this.view);
    gl.uniformMatrix4fv(this.prog.partAdd.u.uProj, false, this.proj);
    B.partAdd.draw();

    gl.depthMask(true);
    gl.disable(gl.BLEND);
    for (const k in B) {
      if (B[k].count) { st.draws++; st.tris += B[k].count * 2; }
      B[k].count = 0;
    }
  }
}
