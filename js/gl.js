// Thin WebGL2 helpers: context, programs, static meshes, instanced batches
// and the shadow-map target.

export function createContext(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('WebGL2 is not available in this browser.');
  return gl;
}

function compile(gl, type, src, name) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    const numbered = src.split('\n').map((l, i) => `${String(i + 1).padStart(4)}: ${l}`).join('\n');
    console.error(`[${name}] shader compile error:\n${log}\n${numbered}`);
    throw new Error(`Shader compile failed (${name}): ${log}`);
  }
  return sh;
}

export function createProgram(gl, vsSrc, fsSrc, name = 'program') {
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, vsSrc, name + '.vs'));
  gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, fsSrc, name + '.fs'));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    throw new Error(`Program link failed (${name}): ${log}`);
  }
  const u = {};
  const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(prog, i);
    u[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(prog, info.name);
  }
  return { prog, u, name };
}

// Static indexed mesh. Attribute locations: 0 position, 1 normal, 2 colour, 3 uv.
export class Mesh {
  constructor(gl, { position, normal, color, uv, index, groups }) {
    this.groups = groups || null;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const attrib = (loc, data, size) => {
      if (!data) return;
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };
    attrib(0, position, 3);
    attrib(1, normal, 3);
    attrib(2, color, 4);
    attrib(3, uv, 2);
    if (index) {
      const ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
      this.count = index.length;
      this.indexType = index instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
      this.indexed = true;
    } else {
      this.count = position.length / 3;
      this.indexed = false;
    }
    gl.bindVertexArray(null);
  }

  // visible(group) -> bool culls chunked meshes; returns the number of indices drawn.
  draw(gl, visible = null) {
    gl.bindVertexArray(this.vao);
    if (!this.indexed) {
      gl.drawArrays(gl.TRIANGLES, 0, this.count);
      return this.count;
    }
    if (!this.groups || !visible) {
      gl.drawElements(gl.TRIANGLES, this.count, this.indexType, 0);
      return this.count;
    }
    const bytes = this.indexType === gl.UNSIGNED_INT ? 4 : 2;
    let drawn = 0, runStart = -1, runCount = 0;
    for (const g of this.groups) {
      if (visible(g)) {
        if (runStart < 0) runStart = g.start;
        runCount = g.start + g.count - runStart;
      } else if (runStart >= 0) {
        gl.drawElements(gl.TRIANGLES, runCount, this.indexType, runStart * bytes);
        drawn += runCount;
        runStart = -1;
      }
    }
    if (runStart >= 0) {
      gl.drawElements(gl.TRIANGLES, runCount, this.indexType, runStart * bytes);
      drawn += runCount;
    }
    return drawn;
  }
}

// Per-instance data drawn as 4-vertex triangle strips (sprites, beams).
export class InstanceBatch {
  constructor(gl, max, sizes) {
    this.gl = gl;
    this.max = max;
    this.stride = sizes.reduce((a, b) => a + b, 0);
    this.data = new Float32Array(max * this.stride);
    this.count = 0;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    this.buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    let off = 0;
    sizes.forEach((sz, loc) => {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, this.stride * 4, off * 4);
      gl.vertexAttribDivisor(loc, 1);
      off += sz;
    });
    gl.bindVertexArray(null);
  }

  draw() {
    if (!this.count) return;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.count * this.stride);
    gl.bindVertexArray(this.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
    gl.bindVertexArray(null);
  }
}

// Sprite layout: [x, y, z, size, r, g, b, a, rotation]
export function pushSprite(b, x, y, z, size, r, g, bl, a, rot = 0) {
  if (b.count >= b.max) return;
  const d = b.data;
  let o = b.count++ * 9;
  d[o++] = x; d[o++] = y; d[o++] = z; d[o++] = size;
  d[o++] = r; d[o++] = g; d[o++] = bl; d[o++] = a;
  d[o] = rot;
}

// Beam layout: [ax, ay, az, widthA, bx, by, bz, widthB, r, g, b, a]
export function pushBeam(b, A, wa, B, wb, r, g, bl, a) {
  if (b.count >= b.max) return;
  const d = b.data;
  let o = b.count++ * 12;
  d[o++] = A[0]; d[o++] = A[1]; d[o++] = A[2]; d[o++] = wa;
  d[o++] = B[0]; d[o++] = B[1]; d[o++] = B[2]; d[o++] = wb;
  d[o++] = r; d[o++] = g; d[o++] = bl; d[o] = a;
}

export function createShadowMap(gl, size) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    console.warn('Shadow framebuffer incomplete:', status);
    return null;
  }
  return { tex, fb, size };
}
