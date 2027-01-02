export function createGL(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('This game needs WebGL2 with float render targets.');
  gl.getExtension('OES_texture_float_linear');
  function program(vs, fs) {
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const h = gl.createShader(t); gl.shaderSource(h, '#version 300 es\nprecision highp float;precision highp int;precision highp sampler3D;precision highp sampler2D;\n' + s); gl.compileShader(h);
      if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(h));
      gl.attachShader(p, h);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const info = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const u = gl.getActiveUniform(p, i); info[u.name.replace('[0]', '')] = { loc: gl.getUniformLocation(p, u.name), type: u.type }; }
    let unit = 0;
    return {
      use(values) {
        gl.useProgram(p); unit = 0;
        if (values) this.set(values);
        return this;
      },
      set(values) {
        for (const k in values) {
          const u = info[k], v = values[k]; if (!u) continue;
          switch (u.type) {
            case gl.FLOAT: v.length ? gl.uniform1fv(u.loc, v) : gl.uniform1f(u.loc, v); break;
            case gl.FLOAT_VEC2: gl.uniform2fv(u.loc, v); break;
            case gl.FLOAT_VEC3: gl.uniform3fv(u.loc, v); break;
            case gl.FLOAT_VEC4: gl.uniform4fv(u.loc, v); break;
            case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.loc, false, v); break;
            case gl.INT: case gl.BOOL: gl.uniform1i(u.loc, v); break;
            default: gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(v.target, v.tex); gl.uniform1i(u.loc, unit++);
          }
        }
        return this;
      }
    };
  }
  function texture({ w, h, internal = gl.RGBA8, format = gl.RGBA, type = gl.UNSIGNED_BYTE, data = null, filter = gl.LINEAR, wrap = gl.CLAMP_TO_EDGE, mips = false }) {
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    if (mips) { gl.generateMipmap(gl.TEXTURE_2D); const a = gl.getExtension('EXT_texture_filter_anisotropic'); if (a) gl.texParameterf(gl.TEXTURE_2D, a.TEXTURE_MAX_ANISOTROPY_EXT, 8); }
    return { tex, target: gl.TEXTURE_2D, w, h };
  }
  const F = {
    rgba16f: { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT },
    rg16f: { internal: gl.RG16F, format: gl.RG, type: gl.HALF_FLOAT },
    r16f: { internal: gl.R16F, format: gl.RED, type: gl.HALF_FLOAT },
    depth: { internal: gl.DEPTH_COMPONENT24, format: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_INT, filter: gl.NEAREST }
  };
  function target(w, h, colors, depth) {
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    const tex = colors.map((f, i) => { const t = texture({ w, h, ...F[f] }); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t.tex, 0); return t; });
    let d = null;
    if (depth) { d = texture({ w, h, ...F.depth }); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, d.tex, 0); }
    gl.drawBuffers(colors.length ? colors.map((_, i) => gl.COLOR_ATTACHMENT0 + i) : [gl.NONE]);
    return { fb, w, h, tex, depth: d };
  }
  function msaaTarget(w, h) {
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    const s = Math.min(4, gl.getParameter(gl.MAX_SAMPLES)), rbs = [];
    [[gl.RGBA16F, gl.COLOR_ATTACHMENT0], [gl.RG16F, gl.COLOR_ATTACHMENT1], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].forEach(([f, a]) => {
      const rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, s, f, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, a, gl.RENDERBUFFER, rb); rbs.push(rb); });
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    return { fb, w, h, rbs };
  }
  function resolve(src, dst) {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src.fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst.fb);
    for (let i = 0; i < 2; i++) { gl.readBuffer(gl.COLOR_ATTACHMENT0 + i); gl.drawBuffers(i ? [gl.NONE, gl.COLOR_ATTACHMENT1] : [gl.COLOR_ATTACHMENT0, gl.NONE]);
      gl.blitFramebuffer(0, 0, src.w, src.h, 0, 0, dst.w, dst.h, gl.COLOR_BUFFER_BIT | (i ? 0 : gl.DEPTH_BUFFER_BIT), gl.NEAREST); }
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]); gl.readBuffer(gl.COLOR_ATTACHMENT0);
  }
  function free(t) { if (!t) return; gl.deleteFramebuffer(t.fb); (t.tex || []).forEach(x => gl.deleteTexture(x.tex)); if (t.depth) gl.deleteTexture(t.depth.tex); (t.rbs || []).forEach(r => gl.deleteRenderbuffer(r)); }
  const empty = gl.createVertexArray();
  function bind(t) { gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fb : null); gl.viewport(0, 0, t ? t.w : canvas.width, t ? t.h : canvas.height); }
  function full(t) { bind(t); gl.bindVertexArray(empty); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.drawArrays(gl.TRIANGLES, 0, 3); }
  return { gl, program, texture, target, msaaTarget, resolve, free, bind, full, empty };
}
