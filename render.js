import { createGL } from './gl.js';
import * as S from './shaders.js';
import { makeWaves, WATER_VS, WATER_FS } from './water.js';
import { VOL_FS, COMPOSITE_FS, NBLOB, NTRAIL } from './volume.js';
import * as P from './post.js';
import * as SC from './scene.js';
import * as M from './math.js';
import { buildAircraft } from './models.js';
import { FLEET } from './fleet.js';
import { RINGS, coursePoint } from './game.js';
import { airportsNear, hash } from './worldgen.js';
import { qrot, fromAttitude, clamp, smooth } from './physics.js';

const NEAR = 1.2, FAR = 90000, NPART = 2600, SUNMAP = 24576;
const SUNMAP_FS = `
in vec2 uv; out vec4 o; uniform vec3 uKey; uniform vec2 uC0,uC1,uSC; uniform sampler2D uH0,uH1;
vec4 bil(sampler2D s,vec2 p,float cell){ vec2 t=p/cell-.5; vec2 fl=floor(t); ivec2 i=ivec2(fl); vec2 f=t-fl;
  float a=texelFetch(s,i&1023,0).r,b=texelFetch(s,(i+ivec2(1,0))&1023,0).r,c=texelFetch(s,(i+ivec2(0,1))&1023,0).r,d=texelFetch(s,(i+ivec2(1))&1023,0).r;
  return vec4(mix(mix(a,b,f.x),mix(c,d,f.x),f.y)); }
float height(vec2 p){ vec2 q=abs(p-uC0); if(max(q.x,q.y)<5300.) return bil(uH0,p,12.).x; return bil(uH1,p,96.).x; }
void main(){ vec2 p=uSC+(uv-.5)*24576.; vec2 dir=normalize(uKey.xz+vec2(1e-5)); float el=asin(clamp(uKey.y,0.,1.));
  float tl=tan(max(el-.016,.012)), th=tan(max(el+.016,.03)); float lo=-500., hi=-500.; float t=20.;
  for(int i=0;i<72;i++){ float h=height(p+dir*t); lo=max(lo,h-t*th); hi=max(hi,h-t*tl); t+=max(18.,t*.075); }
  o=vec4((lo+hi)*.5, min((hi-lo)*.5,400.), 0, 1); }`;

export function createRenderer(canvas, A, world, opt) {
  const G = createGL(canvas), gl = G.gl;
  const prog = {
    sky: G.program(S.FULL_VS, S.SKY_FS), env: G.program(S.FULL_VS, S.ENV_FS), bg: G.program(S.FULL_VS, S.SKYBG_FS), sunmap: G.program(S.FULL_VS, SUNMAP_FS),
    terrain: G.program(S.TERRAIN_VS, S.TERRAIN_FS), jet: G.program(S.JET_VS, S.JET_FS), depth: G.program(S.FLAT_VS, S.DEPTH_FS),
    ring: G.program(S.FLAT_VS, S.RING_FS), flame: G.program(S.FLAT_VS, S.FLAME_FS), water: G.program(WATER_VS, WATER_FS),
    tree: G.program(SC.TREE_VS, SC.TREE_FS), box: G.program(SC.BOX_VS, SC.BOX_FS), strip: G.program(SC.STRIP_VS, SC.STRIP_FS),
    light: G.program(SC.LIGHT_VS, SC.LIGHT_FS), part: G.program(SC.PART_VS, SC.PART_FS),
    vol: G.program(S.FULL_VS, VOL_FS), comp: G.program(S.FULL_VS, COMPOSITE_FS),
    motion: G.program(S.FULL_VS, P.MOTION_FS), add: G.program(S.FULL_VS, P.ADD_FS), down: G.program(S.FULL_VS, P.DOWN_FS), up: G.program(S.FULL_VS, P.UP_FS), final: G.program(S.FULL_VS, P.FINAL_FS)
  };
  const tRock = G.texture({ w: A.rock.w, h: A.rock.h, data: new Uint8Array(A.rock.d.buffer), mips: true, wrap: gl.REPEAT });
  const nz = new Uint8Array(256 * 256 * 4); { let s = 99; for (let i = 0; i < nz.length; i++) { s = (s * 48271) % 2147483647; nz[i] = s & 255; } }
  const tNoise = G.texture({ w: 256, h: 256, data: nz, wrap: gl.REPEAT });
  const tVol = { tex: gl.createTexture(), target: gl.TEXTURE_3D };
  gl.bindTexture(gl.TEXTURE_3D, tVol.tex); gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 128, 128, 128, 0, gl.RGBA, gl.UNSIGNED_BYTE, A.vol);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.REPEAT);
  const sunMap = G.target(768, 768, ['rgba16f']);
  // ---- sky and environment, refreshed as the sun and weather change ----
  const skyT = G.target(256, 192, ['rgba16f']);
  gl.bindTexture(gl.TEXTURE_2D, skyT.tex[0].tex); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  function cube(size, levels) { const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_CUBE_MAP, tex); gl.texStorage2D(gl.TEXTURE_CUBE_MAP, levels, gl.RGBA16F, size, size);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); return { tex, target: gl.TEXTURE_CUBE_MAP, size, levels }; }
  const tEnv = cube(48, 5), tIrr = cube(12, 1), cubeFB = gl.createFramebuffer();
  let faceQueue = [];
  function queueEnv() { faceQueue = []; for (const [c, cos] of [[tIrr, 1], [tEnv, 0]]) for (let l = 0; l < c.levels; l++) for (let f = 0; f < 6; f++) faceQueue.push([c, cos, l, f]); }
  function envStep(n) {
    if (!faceQueue.length) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, cubeFB); gl.bindVertexArray(G.empty); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    while (n-- > 0 && faceQueue.length) {
      const [c, cos, l, f] = faceQueue.shift();
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, c.tex, l); gl.viewport(0, 0, c.size >> l, c.size >> l);
      prog.env.use({ uFace: f, uRough: c.levels > 1 ? l / (c.levels - 1) : 1, uCosine: cos, uSky: skyT.tex[0] }); gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }
  const shadowT = G.target(1024, 1024, [], true);
  gl.bindTexture(gl.TEXTURE_2D, shadowT.depth.tex); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.NONE);
  // ---- geometry ----
  function vao(data, layout, stride, index, usage = gl.STATIC_DRAW) {
    const v = gl.createVertexArray(); gl.bindVertexArray(v);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    let off = 0; layout.forEach((n, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride * 4, off * 4); off += n; });
    let count = data.length / stride, e = null;
    if (index) { e = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, e); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW); count = index.length; }
    return { v, b, e, count };
  }
  const freeVao = o => { if (!o) return; gl.deleteVertexArray(o.v); gl.deleteBuffer(o.b); if (o.e) gl.deleteBuffer(o.e); if (o.i) gl.deleteBuffer(o.i); };
  // mesh + per instance stream
  function instanced(mesh, meshLayout, stride, instLayout, firstInst) {
    const o = vao(mesh, meshLayout, stride); o.i = gl.createBuffer(); o.n = 0; o.stride = 0; gl.bindBuffer(gl.ARRAY_BUFFER, o.i);
    const total = instLayout.reduce((a, b) => a + b, 0); let off = 0;
    instLayout.forEach((n, k) => { gl.enableVertexAttribArray(firstInst + k); gl.vertexAttribPointer(firstInst + k, n, gl.FLOAT, false, total * 4, off * 4); gl.vertexAttribDivisor(firstInst + k, 1); off += n; });
    o.stride = total;
    o.set = arr => { gl.bindBuffer(gl.ARRAY_BUFFER, o.i); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW); o.n = arr.length / total; };
    o.draw = () => { if (o.n) { gl.bindVertexArray(o.v); gl.drawArraysInstanced(gl.TRIANGLES, 0, o.count, o.n); } };
    return o;
  }
  const grid = (() => { const n = 32, v = [], idx = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) v.push(i / n, j / n, 0);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; idx.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2); }
    const edge = []; for (let i = 0; i < n; i++) edge.push([i, 0]); for (let i = 0; i < n; i++) edge.push([n, i]); for (let i = n; i > 0; i--) edge.push([i, n]); for (let i = n; i > 0; i--) edge.push([0, i]);
    const base = v.length / 3; edge.forEach(([i, j]) => v.push(i / n, j / n, 1));
    edge.forEach(([i, j], k) => { const k2 = (k + 1) % edge.length, a = j * (n + 1) + i, b = edge[k2][1] * (n + 1) + edge[k2][0]; idx.push(a, b, base + k, b, base + k2, base + k); });
    return vao(new Float32Array(v), [3], 3, new Uint16Array(idx)); })();
  const instBuf = gl.createBuffer(); gl.bindVertexArray(grid.v); gl.bindBuffer(gl.ARRAY_BUFFER, instBuf); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 12, 0); gl.vertexAttribDivisor(1, 1);
  const waterMesh = (() => { const R = 170, S2 = 220, v = [], idx = [];
    for (let r = 0; r <= R; r++) { const rad = r === 0 ? 0 : 3 * Math.pow(45000 / 3, (r - 1) / (R - 1)); for (let s = 0; s <= S2; s++) { const a = s / S2 * Math.PI * 2; v.push(Math.cos(a) * rad, Math.sin(a) * rad); } }
    for (let r = 0; r < R; r++) for (let s = 0; s < S2; s++) { const a = r * (S2 + 1) + s; idx.push(a, a + S2 + 1, a + 1, a + 1, a + S2 + 1, a + S2 + 2); }
    return vao(new Float32Array(v), [2], 2, new Uint32Array(idx)); })();
  const torus = (() => { const v = [], idx = [], a = 96, b = 8;
    for (let i = 0; i <= a; i++) for (let j = 0; j <= b; j++) { const t = i / a * Math.PI * 2, u = j / b * Math.PI * 2, r = 42 + 1.3 * Math.cos(u); v.push(r * Math.cos(t), r * Math.sin(t), 1.3 * Math.sin(u)); }
    for (let i = 0; i < a; i++) for (let j = 0; j < b; j++) { const k = i * (b + 1) + j; idx.push(k, k + b + 1, k + 1, k + 1, k + b + 1, k + b + 2); }
    return vao(new Float32Array(v), [3], 3, new Uint16Array(idx)); })();
  const flame = (() => { const v = [], seg = 20, rows = 14;
    for (const s of [1, -1]) for (let i = 0; i < rows; i++) for (let k = 0; k < seg; k++) {
      const P2 = (ii, kk) => { const t = ii / rows, a = kk / seg * Math.PI * 2, r = 0.36 * (1 - t * 0.75) * (1 + 0.12 * Math.sin(t * 26)); return [s * 0.9 + Math.cos(a) * r, Math.sin(a) * r, -7.9 - t * 6]; };
      v.push(...P2(i, k), ...P2(i + 1, k), ...P2(i + 1, k + 1), ...P2(i, k), ...P2(i + 1, k + 1), ...P2(i, k + 1)); }
    return vao(new Float32Array(v), [3], 3); })();
  const trees = SC.treeMeshes().map(m => instanced(m, [3, 3, 1], 7, [3, 1], 3));
  const boxes = instanced(SC.boxMesh(), [3, 3, 1], 7, [4, 4], 3), roofs = instanced(SC.roofMesh(), [3, 3, 1], 7, [4, 4], 3);
  const aptBoxes = instanced(SC.boxMesh(), [3, 3, 1], 7, [4, 4], 3);
  const sock = vao(SC.sockMesh(), [3, 3, 2], 8);
  const partData = [new Float32Array(NPART * 8), new Float32Array(NPART * 8)], partVao = partData.map(d => vao(d, [4, 4], 8, null, gl.DYNAMIC_DRAW));
  const lightStream = vao(new Float32Array(8), [4, 4], 8, null, gl.DYNAMIC_DRAW), dynLights = [];
  const disc = vao((() => { const v = []; for (let i = 0; i < 36; i++) { const a = i / 36 * 6.283, b = (i + 1) / 36 * 6.283; v.push(0, 0, 0, Math.cos(a), Math.sin(a), 0, Math.cos(b), Math.sin(b), 0); } return new Float32Array(v); })(), [3], 3);

  // ---- aircraft models ----
  const models = new Map();
  function model(id) {
    if (!models.has(id)) { const m = buildAircraft(FLEET[id]); m.spec = FLEET[id]; m.parts.forEach(p => p.vao = vao(p.data, [3, 3, 2], 8)); models.set(id, m); }
    return models.get(id);
  }
  const tr = (x, y, z) => new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1]);
  function rot(axis, a) { const [x, y, z] = axis, c = Math.cos(a), s = Math.sin(a), t = 1 - c; return new Float32Array([t*x*x+c, t*x*y+s*z, t*x*z-s*y, 0, t*x*y-s*z, t*y*y+c, t*y*z+s*x, 0, t*x*z+s*y, t*y*z-s*x, t*z*z+c, 0, 0,0,0,1]); }
  const poseMatrix = (pos, q) => { const x = qrot(q, [1,0,0]), y = qrot(q, [0,1,0]), z = qrot(q, [0,0,1]); return new Float32Array([...x, 0, ...y, 0, ...z, 0, pos[0], pos[1], pos[2], 1]); };
  // local transform of each moving or breakable part; null hides it
  function partLocal(p, st, m) {
    const d = st.damage;
    if (p.name.startsWith('flap')) return M.mul(tr(...p.pivot), rot(p.axis, st.flap * .7));
    if (p.name.startsWith('aileron')) { if (d && d[p.side > 0 ? 'wingL' : 'wingR'] >= .8) return null; return M.mul(tr(...p.pivot), rot(p.axis, -st.ail * .4 * p.side)); }
    if (p.name === 'elevator') return d && d.tail >= .85 ? null : M.mul(tr(...p.pivot), rot(p.axis, -st.elev * .42 - (d ? d.tail * .25 : 0)));
    if (p.name === 'rudder') return d && d.tail >= .85 ? null : M.mul(tr(...p.pivot), rot(p.axis, -st.rud * .45));
    if (p.spin) { if (d && d.engines[p.engine] >= 1 && st.crashed) return null; return M.mul(tr(...p.pivot), rot([0, 0, 1], st.propAngle + p.engine * 1.3)); }
    if (p.gearId) {
      if (p.gearId === 'floats') return I4;
      const hurt = d ? d.gear[p.gearId] : 0, up = m.spec.retract ? 1 - st.gear : 0;
      if (up > .98) return null;
      return M.mul(M.mul(tr(...p.pivot), rot([1, 0, 0], up * (p.gearId === 'nose' ? -1.6 : 1.5))), rot([0, 0, 1], hurt >= .5 ? (p.gearId === 'left' ? 1 : -1) * 1.25 : 0));
    }
    if (d && (p.name === 'wingL' || p.name === 'wingR' || p.name === 'tail')) {
      const k = d[p.name]; if (k >= .8) return null;
      if (k > .2) { const root = m.wingRoot(m.span * .5); const s = p.name === 'wingL' ? 1 : -1;
        if (p.name === 'tail') return M.mul(tr(0, 0, -m.spec.len * .34), M.mul(rot([0, 0, 1], k * .25), tr(0, 0, m.spec.len * .34)));
        return M.mul(tr(s * root[0], root[1], 0), M.mul(rot([0, 0, 1], -s * k * .28), tr(-s * root[0], -root[1], 0))); }
    }
    return I4;
  }
  const I4 = new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);

  // ---- targets ----
  let T = null;
  function resize(w, h) {
    if (T && T.w === w && T.h === h) return;
    if (T) [T.ms, T.main, T.hdr, T.mb, T.acc, T.refl, T.reflOut, T.vol, T.rvol, ...T.bloom].forEach(G.free);
    canvas.width = w; canvas.height = h;
    const hw = Math.max(2, w >> 1), hh = Math.max(2, h >> 1);
    T = { w, h, ms: G.msaaTarget(w, h), main: G.target(w, h, ['rgba16f', 'rg16f'], true), hdr: G.target(w, h, ['rgba16f']), mb: G.target(w, h, ['rgba16f']), acc: G.target(w, h, ['rgba16f']),
      refl: G.target(hw, hh, ['rgba16f', 'rg16f'], true), reflOut: G.target(hw, hh, ['rgba16f']), vol: G.target(hw, hh, ['rgba16f', 'rgba16f']), rvol: G.target(Math.max(2, hw >> 1), Math.max(2, hh >> 1), ['rgba16f', 'rgba16f']),
      bloom: [1, 2, 3, 4, 5, 6].map(i => G.target(Math.max(1, w >> i), Math.max(1, h >> i), ['rgba16f'])) };
    prevVP = null;
  }
  function selectNodes(cam, vp, detail) {
    const planes = [];
    for (let i = 0; i < 3; i++) for (const s of [1, -1]) planes.push([0, 1, 2, 3].map(c => vp[c * 4 + 3] + s * vp[c * 4 + i]));
    const out = [];
    const visit = (x, z, s) => {
      for (const p of planes) if (p[0] * (p[0] > 0 ? x + s : x) + p[1] * (p[1] > 0 ? 3200 : -300) + p[2] * (p[2] > 0 ? z + s : z) + p[3] < 0) return;
      const dx = Math.max(x - cam[0], 0, cam[0] - x - s), dz = Math.max(z - cam[2], 0, cam[2] - z - s), dy = Math.max(Math.abs(cam[1]) - 1200, 0);
      if (s > 256 && Math.hypot(dx, dy, dz) < s * detail) { const h = s / 2; visit(x, z, h); visit(x + h, z, h); visit(x, z + h, h); visit(x + h, z + h, h); }
      else out.push(x, z, s);
    };
    const S0 = 16384, bx = Math.floor(cam[0] / S0), bz = Math.floor(cam[2] / S0);
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) visit((bx + i) * S0, (bz + j) * S0, S0);
    return new Float32Array(out);
  }

  // ---- weather and sun state, set by frame() ----
  let E = null, sunKey = '', mapKey = '', frameNo = 0, prevVP = null, prevReflVP = null, shadowVP = I4, fxTime = 0;
  const waves = makeWaves();
  const drift = [0, 0];
  const dirFrom = (az, el) => [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
  function environment(v) {
    const W = v.weather, az = v.sunAz * Math.PI / 180, el = Math.sin((v.hour - 6) / 12 * Math.PI) * (v.hour > 6 && v.hour < 18 ? 62 : 45) * Math.PI / 180;
    const trueSun = dirFrom(az, el), moon = dirFrom(az + 2.4, clamp(-el * .8 + .18, .12, 1));
    const day = smooth(-.09, .03, trueSun[1]);
    const key = trueSun[1] > -.035 ? dirFrom(az, Math.max(el, .02)) : moon;
    const air = 1 / (Math.max(0, trueSun[1]) + .045);
    let col = [5.8e-6, 13.5e-6, 33.1e-6].map(b => 15.5 * Math.exp(-(b * 8000 + 6e-6 * 1.1 * 1200) * air * .62) * smooth(-.035, .04, trueSun[1]));
    if (trueSun[1] <= -.035) col = [.17, .22, .34].map(c => c * smooth(-.035, -.12, trueSun[1]));
    const over = W.overcast; col = col.map(c => c * (1 - .86 * over));
    const night = 1 - smooth(-.06, .16, trueSun[1]);
    return { trueSun, moon, key, col, day, night, over, dayLight: Math.max(0, trueSun[1]) + day * .25 };
  }
  function refreshSky(force) {
    const k = [E.trueSun[0].toFixed(2), E.trueSun[1].toFixed(2), E.over.toFixed(2)].join();
    if (k !== sunKey || force) {
      sunKey = k;
      prog.sky.use({ uSun: E.trueSun, uMoon: E.moon, uOver: E.over, uDayLight: E.dayLight }); G.full(skyT); queueEnv();
      if (force) envStep(999);
    }
  }
  function refreshSunMap(cam) {
    const L = world.levels, cx = Math.round(cam[0] / 1536) * 1536, cz = Math.round(cam[2] / 1536) * 1536;
    const key = [cx, cz, world.map, world.pending ? Math.floor(world.dirty / 24) : world.dirty, E.key[0].toFixed(2), E.key[1].toFixed(2)].join();
    if (key === mapKey) return;
    mapKey = key; E.sc = [cx, cz]; lastSC = [cx, cz];
    prog.sunmap.use({ uKey: E.key, uC0: windowCentre(0), uC1: windowCentre(1), uSC: lastSC, uH0: L[0].tex, uH1: L[1].tex }); gl.disable(gl.BLEND); G.full(sunMap);
  }
  let lastSC = [0, 0];
  const windowCentre = l => { const L = world.levels[l]; return [(L.ox + 8) * 64 * L.cell, (L.oz + 8) * 64 * L.cell]; };
  const common = cam => ({ uSun: E.key, uSunCol: E.col, uCam: cam, uTime: fxTime % 3600, uNight: E.night, uOver: E.over, uSnowCover: E.snowCover, uWet: E.wet,
    uH0: world.levels[0].tex, uH1: world.levels[1].tex, uSunMap: sunMap.tex[0], uSky: skyT.tex[0], uNoise: tNoise, uC0: windowCentre(0), uC1: windowCentre(1), uSC: lastSC });
  const pbr = () => ({ uEnv: tEnv, uIrr: tIrr, uJetShadow: shadowT.depth, uShadowVP: shadowVP, uLandPos: E.landPos, uLandDir: E.landDir, uLandOn: E.landOn });

  // ---- airports ----
  const airports = new Map(); let aptList = [], aptKey = '';
  function updateAirports(x, z) {
    const near = airportsNear(world.map, x, z, 13000).slice(0, 4), key = world.map + near.map(a => a.x | 0).join();
    if (key === aptKey) return;
    aptKey = key;
    const keep = new Set(near.map(a => world.map + a.x + ',' + a.z));
    for (const [k, o] of airports) if (!keep.has(k)) { freeVao(o.strip); freeVao(o.light); airports.delete(k); }
    aptList = near.map(a => { const k = world.map + a.x + ',' + a.z;
      if (!airports.has(k)) { const d = SC.buildAirport(a); d.strip = vao(d.strips, [3, 4], 7); d.light = vao(d.lights, [4, 4], 8); airports.set(k, d); }
      return airports.get(k); });
    const all = aptList.flatMap(o => Array.from(o.boxes)); aptBoxes.set(new Float32Array(all));
    world.extra = aptList.flatMap(o => o.obstacles);
  }
  function updateScenery() {
    if (!world.takeSceneDirty()) return;
    const t = [[], [], [], []], b = [], r = [];
    for (const c of world.chunks.values()) { for (let i = 0; i < c.trees.length; i += 5) t[c.trees[i + 3]].push(c.trees[i], c.trees[i + 1], c.trees[i + 2], c.trees[i + 4]); for (const v of c.boxes) b.push(v); for (const v of c.roofs) r.push(v); }
    t.forEach((a, i) => trees[i].set(new Float32Array(a))); boxes.set(new Float32Array(b)); roofs.set(new Float32Array(r));
  }

  // ---- drawing ----
  function drawAircraft(pl, view, depthOnly) {
    const m = model(pl.id), st = pl.state, base = pl.matrix;
    if (!depthOnly) prog.jet.use({ ...common(view.cam), ...pbr(), uVP: view.vp, uPrevVP: view.prev, uThrottle: st.rpm, uStyle: m.spec.layout === 'fighter' ? 0 : m.spec.layout === 'airliner' || m.spec.layout === 'bizjet' || m.spec.layout === 'turboprop' ? 1 : 2,
      uPaint: m.spec.paint, uStripe: m.spec.stripe, uFr: m.info.fr, uGlow: 1.2,
      uWin: m.info.win ? [m.info.win.y, m.info.win.half, m.info.win.pitch, m.info.win.z0] : [0, 0, 1, 0], uWin2: m.info.win ? [m.info.win.z1, m.info.win.ck0, m.info.win.ck1, 0] : [0, 0, 0, 0] });
    for (const p of m.parts) {
      if (pl.inside === 'cockpit' && (p.name === 'body' || p.name === 'tail')) continue;
      if (pl.inside === 'cabin' && p.name === 'body') continue;
      if (pl.only && p.name !== pl.only) continue;
      if (p.spin && st.rpm > .35 && !depthOnly) continue; // drawn as a blur disc instead
      const local = pl.only ? (p.pivot ? tr(...p.pivot) : I4) : partLocal(p, st, m); if (!local) continue;
      const mm = M.mul(base, local);
      if (depthOnly) prog.depth.use({ uVP: depthOnly, uModel: mm });
      else prog.jet.set({ uModel: mm, uPrevModel: M.mul(pl.prevMatrix || base, local), uGlow: p.radius || 1.2 });
      gl.bindVertexArray(p.vao.v); gl.drawArrays(gl.TRIANGLES, 0, p.vao.count);
    }
  }
  function drawScene(v, view) {
    const { cam, vp, prev, reflect, target } = view, C = common(cam);
    G.bind(target); gl.disable(gl.BLEND); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    prog.bg.use({ ...C, uInvVP: M.invert(vp), uPrevVP: prev, uTrue: E.trueSun, uMoon: E.moon, uFlashL: E.flash }); gl.bindVertexArray(G.empty); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    const nodes = selectNodes(cam, vp, reflect ? .8 : opt.detail);
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf); gl.bufferData(gl.ARRAY_BUFFER, nodes, gl.DYNAMIC_DRAW);
    const roads = world.map === 'city' || world.map === 'country' || world.map === 'endless' ? 1 : 0;
    prog.terrain.use({ ...C, ...pbr(), uVP: vp, uPrevVP: prev, uRock: tRock, uReflect: reflect ? 1 : 0, uRoads: roads });
    gl.bindVertexArray(grid.v); gl.drawElementsInstanced(gl.TRIANGLES, grid.count, gl.UNSIGNED_SHORT, 0, nodes.length / 3);
    // trees and buildings
    const cold = world.cold(cam[0], cam[2]);
    const leaf = world.map === 'tropical' ? [.035, .11, .025] : world.map === 'desert' ? [.09, .09, .04] : [.028, .075, .022];
    prog.tree.use({ ...C, ...pbr(), uVP: vp, uWind: E.windSpeed, uLeaf: leaf, uSnowy: Math.max(E.snowCover, smooth(.5, .9, cold)) });
    if (!reflect || opt.quality > 40) trees.forEach(t => t.draw());
    prog.box.use({ ...C, ...pbr(), uVP: vp, uRoof: 0, uSnowCover: Math.max(E.snowCover, smooth(.5, .9, cold)) }); boxes.draw(); aptBoxes.draw();
    prog.box.set({ uRoof: 1 }); roofs.draw();
    if (aptList.length) { prog.strip.use({ ...C, ...pbr(), uVP: vp }); for (const a of aptList) { gl.bindVertexArray(a.strip.v); gl.drawArrays(gl.TRIANGLES, 0, a.strip.count); } }
    for (const pl of v.planes) if (!reflect || pl.own) drawAircraft(pl, view);
    // parked aircraft and windsocks
    for (const a of aptList) {
      const dist = Math.hypot(a.a.x - cam[0], a.a.z - cam[2]); if (dist > 6000) continue;
      if (!reflect) for (const p of a.parked) { const s = FLEET[p.id], mm = poseMatrix([p.x, p.y + s.gearH, p.z], fromAttitude(p.heading)); drawAircraft({ id: p.id, matrix: mm, state: { flap: 0, ail: 0, elev: 0, rud: 0, gear: 1, rpm: 0, propAngle: 0 } }, view); }
      const wd = Math.atan2(-v.weather.windVec[0], v.weather.windVec[2]), droop = clamp(1.25 - E.windSpeed * .11, .05, 1.25);
      prog.jet.use({ ...C, ...pbr(), uVP: vp, uPrevVP: prev, uStyle: 1, uPaint: [.9, .9, .9], uStripe: [.85, .18, .02], uWin: [0, 0, 1, 0], uWin2: [0, 0, 0, 0], uFr: 1, uThrottle: 0, uGlow: 1 });
      const sm = poseMatrix(a.sock, fromAttitude(wd, -droop + Math.sin(fxTime * 5) * .03)); prog.jet.set({ uModel: sm, uPrevModel: sm }); gl.bindVertexArray(sock.v); gl.drawArrays(gl.TRIANGLES, 0, sock.count);
    }
    for (const d of v.debris) drawAircraft({ id: d.id, matrix: d.matrix, only: d.part, state: d.state }, view);
    const own = v.planes.find(p => p.own);
    if (!reflect) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      prog.water.use({ ...C, uVP: vp, uPrevVP: prev, uShadowVP: shadowVP, uJetShadow: shadowT.depth, uRefl: T.reflOut.tex[0], uRes: [target.w, target.h], uWA: waves.a, uWB: waves.b, uRms: waves.rms, uWaveOn: E.waves, uRain: E.rain, uTrail: wakeU, uTrailN: wakeN });
      gl.bindVertexArray(waterMesh.v); gl.drawElements(gl.TRIANGLES, waterMesh.count, gl.UNSIGNED_INT, 0);
      // smoke, spray, dust
      gl.depthMask(false);
      gl.bindBuffer(gl.ARRAY_BUFFER, partVao[0].b); gl.bufferData(gl.ARRAY_BUFFER, partData[0], gl.DYNAMIC_DRAW);
      prog.part.use({ ...C, uVP: vp, uScale: target.h / (2 * Math.tan(view.fov / 2)), uAdd: 0 }); gl.bindVertexArray(partVao[0].v); gl.drawArrays(gl.POINTS, 0, partCount[0]);
    }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false); gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.NONE]);
    if (partCount[1]) { gl.bindBuffer(gl.ARRAY_BUFFER, partVao[1].b); gl.bufferData(gl.ARRAY_BUFFER, partData[1], gl.DYNAMIC_DRAW);
      prog.part.use({ ...C, uVP: vp, uScale: target.h / (2 * Math.tan(view.fov / 2)), uAdd: 1 }); gl.bindVertexArray(partVao[1].v); gl.drawArrays(gl.POINTS, 0, partCount[1]); }
    // runway, navigation and beacon lights
    const scale = target.h / (2 * Math.tan(view.fov / 2));
    prog.light.use({ uVP: vp, uCam: cam, uScale: scale, uTime: fxTime, uNight: Math.max(E.night, E.gloom) });
    for (const a of aptList) { gl.bindVertexArray(a.light.v); gl.drawArrays(gl.POINTS, 0, a.light.count); }
    if (dynLights.length) { gl.bindBuffer(gl.ARRAY_BUFFER, lightStream.b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(dynLights), gl.DYNAMIC_DRAW); prog.light.use({ uVP: vp, uCam: cam, uScale: scale * .55, uTime: fxTime, uNight: 1 }); gl.bindVertexArray(lightStream.v); gl.drawArrays(gl.POINTS, 0, dynLights.length / 8); }
    if (v.rings) for (let k = 0; k < 3; k++) {
      const R = RINGS[(v.rings.next + k) % RINGS.length], r = [R.dir[2], 0, -R.dir[0]];
      prog.ring.use({ uVP: vp, uModel: new Float32Array([r[0], 0, r[2], 0, 0, 1, 0, 0, R.dir[0], 0, R.dir[2], 0, ...R.p, 1]), uTime: fxTime, uColor: k === 0 ? [1, .62, .12, 3.2] : [.25, .7, 1, k === 1 ? .9 : .4] });
      gl.bindVertexArray(torus.v); gl.drawElements(gl.TRIANGLES, torus.count, gl.UNSIGNED_SHORT, 0);
    }
    if (v.marker) { // exploration beacon
      for (let k = 0; k < 5; k++) { prog.ring.use({ uVP: vp, uModel: new Float32Array([1.6,0,0,0, 0,0,1.6,0, 0,1,0,0, v.marker[0], v.marker[1] + k * 120, v.marker[2], 1]), uTime: fxTime, uColor: [.2, 1, .75, 2 - k * .3] }); gl.bindVertexArray(torus.v); gl.drawElements(gl.TRIANGLES, torus.count, gl.UNSIGNED_SHORT, 0); }
    }
    for (const pl of v.planes) {
      const m = model(pl.id), st = pl.state;
      if (m.spec.layout === 'fighter' && st.rpm > .5 && !st.crashed && !pl.inside) { const power = clamp((st.rpm - .5) / .5, 0, 1), s = .35 + .65 * power;
        prog.flame.use({ uVP: vp, uModel: M.mul(pl.matrix, new Float32Array([1,0,0,0, 0,1,0,0, 0,0,s,0, 0,0,-7.9 * (1 - s),1])), uPower: .25 + power * power * 1.3, uTime: fxTime, uCam: cam });
        gl.bindVertexArray(flame.v); gl.drawArrays(gl.TRIANGLES, 0, flame.count); }
      for (const p of m.parts) if (p.spin && st.rpm > .35 && !(st.damage && st.damage.engines[p.engine] >= .5)) { // propeller disc
        const mm = M.mul(pl.matrix, M.mul(tr(...p.pivot), new Float32Array([p.radius,0,0,0, 0,p.radius,0,0, 0,0,1,0, 0,0,.06,1])));
        prog.ring.use({ uVP: vp, uModel: mm, uTime: st.propAngle * .2, uColor: [.5, .52, .56, (.07 + .05 * E.day) * (pl.inside ? .5 : 1) * Math.max(.1, E.day)] }); gl.bindVertexArray(disc.v); gl.drawArrays(gl.TRIANGLES, 0, disc.count); }
    }
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]); gl.disable(gl.BLEND); gl.depthMask(true);
  }

  // ---- clouds that can be flown through ----
  const blobU = new Float32Array(NBLOB * 4), blobR = new Float32Array(NBLOB * 4); let blobs = [];
  function updateBlobs(v, cam) {
    const W = v.weather;
    if (W.cover < .02) blobs = [];
    else if (world.map === 'valley') blobs = [4, 6, 9, 11, 1].map((k, i) => { const p = coursePoint(k / 12 * Math.PI * 2); return { c: [p[0], p[1] + 12, p[2], i * .37 + .11], r: [270, 135, 270, 0] }; });
    else { const S2 = 2600, ci = Math.floor(cam[0] / S2), cj = Math.floor(cam[2] / S2), list = [];
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) { const x = ci + i, z = cj + j; if (hash(x, z, 40) > .25 + W.cover * .6) continue;
        const px = (x + hash(x, z, 41)) * S2, pz = (z + hash(x, z, 42)) * S2, r = 220 + hash(x, z, 43) * 240, h = Math.max(0, world.height(px, pz)) + 450 + hash(x, z, 44) * 500;
        list.push({ c: [px, h, pz, hash(x, z, 45)], r: [r, r * .5, r, 0], d: Math.hypot(px - cam[0], pz - cam[2]) }); }
      blobs = list.sort((a, b) => a.d - b.d).slice(0, NBLOB); }
    blobR.fill(1); blobU.fill(0); for (let i = 0; i < NBLOB; i++) { const b = blobs[i]; if (b) { blobU.set(b.c, i * 4); blobR.set(b.r, i * 4); } else blobU.set([0, -9000, 0, 0], i * 4); }
  }
  // ---- particles, wake and cloud hole ----
  const parts = Array.from({ length: NPART }, () => ({ life: 0 })); let nextP = 0; const partCount = [0, 0];
  function emit(o) { const q = parts[nextP = (nextP + 1) % NPART]; Object.assign(q, { grow: 0, drag: .9, grav: 0, add: 0, splash: false }, o); q.max = q.life; }
  let wake = [], holes = [], tWake = 0, tHole = 0; const wakeU = new Float32Array(160), holeU = new Float32Array(NTRAIL * 4); let wakeN = 0, holeN = 0;
  function updateFx(dt, own) {
    fxTime += dt;
    for (const q of parts) if (q.life > 0) { q.life -= dt; q.v[1] -= q.grav * dt; for (let k = 0; k < 3; k++) { q.p[k] += q.v[k] * dt; q.v[k] *= 1 - Math.min(.9, dt * q.drag); } if (q.splash && q.p[1] < 0) q.life = 0; }
    let n0 = 0, n1 = 0;
    for (const q of parts) { if (q.life <= 0) continue; const f = q.life / q.max, a = Math.pow(Math.min(1, f), 1.3) * q.color[3] * Math.min(1, (q.max - q.life) * 8 + .2);
      const d = partData[q.add]; const i = (q.add ? n1++ : n0++) * 8; d.set([q.p[0], q.p[1], q.p[2], q.size + (q.max - q.life) * q.grow, q.color[0], q.color[1], q.color[2], a], i); }
    partCount[0] = n0; partCount[1] = n1;
    if (!own) { wakeN = holeN = 0; return; }
    tWake += dt; tHole += dt;
    const now = { x: own.pos[0], z: own.pos[2], t: fxTime, s: own.wake };
    if (tWake >= .11 || !wake.length) { wake.unshift(now); wake.length = Math.min(wake.length, 39); tWake = 0; }
    const hnow = { p: own.nose.slice(), t: fxTime };
    if (tHole >= .14 || !holes.length) { holes.unshift(hnow); holes.length = Math.min(holes.length, NTRAIL - 1); tHole = 0; }
    const w = [now, ...wake]; wakeN = Math.min(40, w.length);
    for (let i = 0; i < wakeN; i++) wakeU.set([w[i].x, w[i].z, fxTime - w[i].t, w[i].s > .02 ? w[i].s : (w[i - 1]?.s > .02 ? 0 : -1)], i * 4);
    const h = [hnow, ...holes]; holeN = Math.min(NTRAIL, h.length);
    for (let i = 0; i < holeN; i++) holeU.set([...h[i].p, fxTime - h[i].t], i * 4);
  }

  function atmosphere(v, cam, vp, src, volT, out, quality) {
    const W = v.weather;
    prog.vol.use({ ...common(cam), uDepth: src.depth, uVol: tVol, uInvVP: M.invert(vp), uFrame: frameNo, uQuality: quality, uClouds: opt.clouds ? 1 : 0, uAirOn: 1,
      uBlob: blobU, uBlobR: blobR, uHole: holeU, uHoleN: holeN, uCover: W.cover, uBase: W.base, uTop: W.base + 700, uFogMul: W.fog, uMist: W.mist, uFlashL: E.flash, uDrift: drift });
    G.full(volT);
    prog.comp.use({ uScene: src.tex[0], uDepth: src.depth, uAir: volT.tex[0], uCloud: volT.tex[1], uHalf: [volT.w, volT.h], uNear: NEAR, uFar: FAR });
    G.full(out);
  }
  /* v: { cam:{pos,target,up,fov}, planes:[{id,matrix,prevMatrix,state,own,inside}], weather, hour, sunAz, rings, marker, debris, landLight, navLights:[[x,y,z,phase,r,g,b,type]], flash, snowCover, wet } */
  function scene(v) {
    frameNo++;
    E = environment(v);
    Object.assign(E, { flash: v.flash || 0, snowCover: v.weather.snowCover, wet: v.weather.rain, rain: v.weather.rain, waves: v.weather.waves, windSpeed: Math.hypot(v.weather.windVec[0], v.weather.windVec[2]), gloom: v.weather.overcast * .8 + v.weather.mist * 300,
      landOn: v.landLight ? v.landLight.on : 0, landPos: v.landLight ? v.landLight.pos : [0, 0, 0], landDir: v.landLight ? v.landLight.dir : [0, 0, 1] });
    drift[0] = v.weather.drift[0]; drift[1] = v.weather.drift[1];
    const cam = v.cam.pos;
    refreshSky(!sunKey); envStep(3);
    updateAirports(cam[0], cam[2]); updateScenery(); refreshSunMap(cam); updateBlobs(v, cam);
    dynLights.length = 0; for (const l of v.navLights || []) dynLights.push(...l);
    const proj = M.perspective(v.cam.fov, T.w / T.h, NEAR, FAR), view = M.lookAt(cam, v.cam.target, v.cam.up), vp = M.mul(proj, view);
    const mir = p => [p[0], -p[1], p[2]], rcam = mir(cam), rvp = M.mul(proj, M.lookAt(rcam, mir(v.cam.target), mir(v.cam.up)));
    // shadow of the aircraft, looking along the key light
    const own = v.planes.find(p => p.own);
    if (own) { const s = FLEET[own.id], half = Math.max(s.b, s.len) * .6 + 2, c = [own.matrix[12], own.matrix[13], own.matrix[14]];
      shadowVP = M.mul(M.ortho(half, -half * 3, 6000), M.lookAt(M.add(c, M.scale(E.key, half * 3)), c, [0, 1, 0]));
      G.bind(shadowT); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT); drawAircraft(own, {}, shadowVP); }
    if (opt.reflections) {
      drawScene(v, { cam: rcam, vp: rvp, prev: prevReflVP || rvp, reflect: true, target: T.refl, fov: v.cam.fov });
      atmosphere(v, rcam, rvp, T.refl, T.rvol, T.reflOut, 14);
    } else { G.bind(T.reflOut); const s = E.day * .3 + .01; gl.clearColor(s * .6, s * .75, s, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.clearColor(0, 0, 0, 0); }
    drawScene(v, { cam, vp, prev: prevVP || vp, reflect: false, target: T.ms, fov: v.cam.fov });
    G.resolve(T.ms, T.main);
    atmosphere(v, cam, vp, T.main, T.vol, T.hdr, opt.quality);
    prevVP = vp; prevReflVP = rvp;
  }
  function finish(source, v) {
    let src = source;
    for (let i = 0; i < T.bloom.length; i++) { prog.down.use({ uColor: src.tex[0], uTexel: [1 / src.w, 1 / src.h], uThreshold: i === 0 ? 2.4 - E.night * 1.4 : 0 }); G.full(T.bloom[i]); src = T.bloom[i]; }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = T.bloom.length - 1; i > 0; i--) { prog.up.use({ uColor: T.bloom[i].tex[0], uTexel: [1 / T.bloom[i].w, 1 / T.bloom[i].h] }); G.full(T.bloom[i - 1]); }
    gl.disable(gl.BLEND);
    prog.final.use({ uColor: source.tex[0], uBloom: T.bloom[0].tex[0], uTime: fxTime, uFilm: 1, uExposure: .92 + E.night * 1.1 + E.over * .25, uFlash: v.hurt || 0, uRes: [T.w, T.h], uRain: v.weather.rain, uSnow: v.weather.snow, uGust: .12 + E.windSpeed * .01 });
    G.full(null);
  }
  return {
    gl, resize, emit, updateFx, model,
    get time() { return fxTime % 3600; },
    get night() { return E ? E.night : 0; },
    inCloud(p, W) { return W.cover > .02 && (blobs.some(b => Math.hypot((p[0] - b.c[0]) / b.r[0], (p[1] - b.c[1]) / b.r[1], (p[2] - b.c[2]) / b.r[2]) < .85) || (W.cover > .5 && p[1] > W.base + 60 && p[1] < W.base + 550)); },
    frame(v) {
      scene(v);
      prog.motion.use({ uColor: T.hdr.tex[0], uVel: T.main.tex[1], uShutter: v.blur, uJit: (frameNo % 17) / 17 }); G.full(T.mb); finish(T.mb, v);
    },
    frameAccum(samples, step) {
      G.bind(T.acc); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); let v;
      for (let i = 0; i < samples; i++) { v = step(i); scene(v); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); prog.add.use({ uColor: T.hdr.tex[0], uWeight: 1 / samples }); G.full(T.acc); gl.disable(gl.BLEND); }
      finish(T.acc, v);
    },
    resetHistory() { prevVP = prevReflVP = null; wake = []; holes = []; parts.forEach(q => q.life = 0); mapKey = ''; aptKey = ''; },
  };
}
