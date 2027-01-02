// Streams terrain around the aircraft and places trees, buildings, bridges and airports.
import { sample, setValley, airportsNear, toRunway, fromRunway, hash, CELL0, CELL1, TEX, TILE } from './worldgen.js';
import { makeTile } from './worker.js';
const NT = TEX / TILE, CHUNK = 512;

export function createWorld(G, assets) {
  const gl = G.gl;
  setValley(assets.heights, assets.N);
  let worker = null;
  const levels = [CELL0, CELL1].map(cell => ({ cell, data: new Float32Array(TEX * TEX * 4), keys: new Array(NT * NT).fill(''), ox: 0, oz: 0,
    tex: G.texture({ w: TEX, h: TEX, internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, filter: gl.NEAREST }) }));
  let map = 'valley', gen = 0, queue = [], inflight = 0, dirty = 0, missing = 1;
  try {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = e => { inflight--; receive(e.data); pump(); };
    worker.onerror = e => { console.warn('terrain worker unavailable, generating on the main thread', e.message); worker = null; inflight = 0; levels.forEach(l => l.keys.fill('')); queue = []; };
    const copy = assets.heights.slice(); worker.postMessage({ valley: copy, n: assets.N }, [copy.buffer]);
  } catch { worker = null; }

  function receive(m) {
    if (m.gen !== gen) return;
    const L = levels[m.level], sx = ((m.tx % NT) + NT) % NT, sz = ((m.tz % NT) + NT) % NT;
    if (L.keys[sz * NT + sx] !== m.tx + ',' + m.tz) return;
    for (let j = 0; j < TILE; j++) L.data.set(m.data.subarray(j * TILE * 4, (j + 1) * TILE * 4), ((sz * TILE + j) * TEX + sx * TILE) * 4);
    gl.bindTexture(gl.TEXTURE_2D, L.tex.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, sx * TILE, sz * TILE, TILE, TILE, gl.RGBA, gl.FLOAT, m.data);
    dirty++; missing--;
  }
  function pump() { if (worker) while (inflight < 4 && queue.length) { inflight++; worker.postMessage(queue.shift()); } }
  function request(x, z) {
    let added = false;
    levels.forEach((L, level) => {
      const span = TILE * L.cell, cx = Math.floor(x / span + .5) - NT / 2, cz = Math.floor(z / span + .5) - NT / 2;
      if (cx === L.ox && cz === L.oz && L.keys[0] !== '') return;
      L.ox = cx; L.oz = cz;
      for (let j = 0; j < NT; j++) for (let i = 0; i < NT; i++) {
        const tx = cx + i, tz = cz + j, sx = ((tx % NT) + NT) % NT, sz = ((tz % NT) + NT) % NT, key = tx + ',' + tz;
        if (L.keys[sz * NT + sx] === key) continue;
        L.keys[sz * NT + sx] = key; queue.push({ map, gen, level, tx, tz, d: Math.hypot((tx + .5) * span - x, (tz + .5) * span - z) * (level ? .25 : 1) }); added = true;
      }
    });
    if (added) { // newest wishes replace anything that has scrolled out of the window
      queue = queue.filter(m => { const L = levels[m.level], sx = ((m.tx % NT) + NT) % NT, sz = ((m.tz % NT) + NT) % NT; return m.gen === gen && L.keys[sz * NT + sx] === m.tx + ',' + m.tz; });
      queue.sort((a, b) => a.d - b.d); missing = queue.length + inflight;
    }
  }
  function texel(L, i, j, c) { return L.data[(((j % TEX) + TEX) % TEX * TEX + ((i % TEX) + TEX) % TEX) * 4 + c]; }
  function valid(L, x, z) {
    const tx = Math.floor(x / (TILE * L.cell)), tz = Math.floor(z / (TILE * L.cell)), sx = ((tx % NT) + NT) % NT, sz = ((tz % NT) + NT) % NT;
    return L.keys[sz * NT + sx] === tx + ',' + tz && !queue.some(m => m.level === 0 && m.tx === tx && m.tz === tz);
  }
  function read(x, z, c) {
    const L = levels[0];
    if (!valid(L, x, z)) return sample(map, x, z)[c];
    const u = x / L.cell - .5, v = z / L.cell - .5, i = Math.floor(u), j = Math.floor(v), fx = u - i, fz = v - j;
    return (texel(L, i, j, c) * (1 - fx) + texel(L, i + 1, j, c) * fx) * (1 - fz) + (texel(L, i, j + 1, c) * (1 - fx) + texel(L, i + 1, j + 1, c) * fx) * fz;
  }
  const height = (x, z) => read(x, z, 0);

  // ---- scattered objects ----
  const chunks = new Map(); let sceneDirty = true, density = 1;
  const roadAt = v => ((v % 4096) + 4096) % 4096;
  function buildChunk(ci, cj) {
    const trees = [], boxes = [], roofs = [], obstacles = [];
    const x0 = ci * CHUNK, z0 = cj * CHUNK, mid = sample(map, x0 + 256, z0 + 256);
    const airports = airportsNear(map, x0 + 256, z0 + 256, 4000);
    const clearOf = (x, z, m) => airports.every(a => { const [s, t] = toRunway(a, x, z); return Math.abs(s) > a.half + 500 + m || t < -160 - m || t > 480 + m; });
    const ground = (x, z) => { const h = height(x, z); return h; };
    const box = (x, y, z, w, h, d, rot, style, tint) => { boxes.push(x, y, z, rot, w, h, d, style + tint * .99); obstacles.push([x, z, Math.max(w, d) * .55, y + h]); };
    // trees
    const step = 26, nx = CHUNK / step | 0;
    for (let j = 0; j < nx; j++) for (let i = 0; i < nx; i++) {
      const r = hash(ci * 977 + i, cj * 991 + j, 1); if (r > density) continue;
      const x = x0 + (i + hash(ci * 977 + i, cj * 991 + j, 2)) * step, z = z0 + (j + hash(ci * 977 + i, cj * 991 + j, 3)) * step;
      const h = ground(x, z); if (h < 2.5) continue;
      const arid = mid[1], cold = mid[2], use = read(x, z, 3);
      if (use > .12 || arid > .5 && r > .012 * density) continue;
      if (h > (cold > .5 ? 260 : 1100) || Math.abs(ground(x + 9, z) - h) + Math.abs(ground(x, z + 9) - h) > 10) continue;
      const grove = Math.sin(x / 190 + Math.sin(z / 130) * 2) + Math.sin(z / 170 + Math.sin(x / 210) * 2) + Math.sin((x + z) / 67) * .5;
      if (grove < (cold > .5 ? 1.2 : .15) && r > .05 * density) continue;
      if (!clearOf(x, z, 40)) continue;
      const palm = (map === 'tropical' || map === 'ocean' || (map === 'endless' && z < -16000)) && h < 45;
      const type = palm ? 2 : arid > .5 ? 3 : (cold > .4 || h > 420 || hash(i, j, ci + cj) < .45) ? 0 : 1;
      trees.push(x, h - .6, z, type, 7 + hash(ci + i, cj + j, 7) * 9);
    }
    // settlements
    const gap = 64;
    for (let j = 0; j < CHUNK / gap; j++) for (let i = 0; i < CHUNK / gap; i++) {
      const x = x0 + 32 + i * gap, z = z0 + 32 + j * gap, use = read(x, z, 3);
      if (use < .45) continue;
      const h = ground(x, z); if (h < 1.5 || !clearOf(x, z, 80)) continue;
      const rr = k => hash(Math.round(x), Math.round(z), k);
      const down = Math.max(0, 1 - Math.hypot(x - 800, z) / 3200);
      if (use > .85) { // city blocks between the streets
        if (rr(21) < .1) continue;
        const tall = down * down * 260 * Math.pow(rr(22), 2.2) + 10 + rr(23) * 28;
        const w = 22 + rr(24) * 20, d = 22 + rr(25) * 20;
        box(x, h - 1, z, w, tall, d, 0, tall > 60 ? 1 : 0, rr(26));
        if (tall > 110) box(x, h - 1 + tall, z, w * .6, tall * .18, d * .6, 0, 1, rr(26));
      } else if (rr(27) < (use - .45) * 2.2) {
        const w = 9 + rr(28) * 7, d = 7 + rr(29) * 5, rot = rr(30) * 3.14, tall = 4 + rr(31) * 3;
        box(x + rr(32) * 22, h - .5, z + rr(33) * 22, w, tall, d, rot, 2, rr(34));
        roofs.push(x + rr(32) * 22, h - .5 + tall, z + rr(33) * 22, rot, w * 1.08, 3 + rr(35) * 2, d * 1.1, rr(36));
      }
    }
    // highway bridges over water
    if (map === 'city' || map === 'country' || map === 'endless') for (const axis of [0, 1]) {
      const lo = axis ? z0 : x0, k = Math.round(lo / 4096), line = k * 4096 + 40;
      if (line < lo || line >= lo + CHUNK) continue;
      for (let s = 0; s < CHUNK; s += 32) {
        const x = axis ? x0 + s + 16 : line, z = axis ? line : z0 + s + 16;
        const h = ground(x, z); if (h > 5) continue;
        if (ground(x + (axis ? 1800 : 0), z + (axis ? 0 : 1800)) < 0 && ground(x - (axis ? 1800 : 0), z - (axis ? 0 : 1800)) < 0) continue; // never bridge the open sea
        box(x, 10, z, axis ? 32.5 : 16, 2.2, axis ? 16 : 32.5, 0, 4, .5);
        if (s % 96 === 0) box(x, h - 4, z, 4, 16 - h, 4, 0, 4, .3);
        if (s % 256 === 0) for (const o of [-7, 7]) box(x + (axis ? 0 : o), 12, z + (axis ? o : 0), 2.2, 34, 2.2, 0, 4, .9);
      }
    }
    return { trees, boxes, roofs, obstacles, ci, cj };
  }
  let chunkRadius = 2800;
  function scenery(x, z, budget) {
    const ci = Math.floor(x / CHUNK), cj = Math.floor(z / CHUNK), R = Math.ceil(chunkRadius / CHUNK);
    for (const [k, c] of chunks) if (Math.hypot(c.ci - ci, c.cj - cj) > R + 1.5) { chunks.delete(k); sceneDirty = true; }
    for (let ring = 0; ring <= R && budget > 0; ring++) for (let j = -ring; j <= ring && budget > 0; j++) for (let i = -ring; i <= ring && budget > 0; i++) {
      if (Math.max(Math.abs(i), Math.abs(j)) !== ring || Math.hypot(i, j) > R) continue;
      const k = (ci + i) + ',' + (cj + j);
      if (chunks.has(k) || !valid(levels[0], (ci + i + .5) * CHUNK, (cj + j + .5) * CHUNK)) continue;
      chunks.set(k, buildChunk(ci + i, cj + j)); budget--; sceneDirty = true;
    }
  }
  let extraObstacles = [];
  function obstacle(x, y, z) {
    const ci = Math.floor(x / CHUNK), cj = Math.floor(z / CHUNK), c = chunks.get(ci + ',' + cj);
    if (c) for (const o of c.obstacles) if (y < o[3] && Math.abs(x - o[0]) < o[2] && Math.abs(z - o[1]) < o[2]) return true;
    return extraObstacles.some(o => y < o[3] && Math.abs(x - o[0]) < o[2] && Math.abs(z - o[1]) < o[2]);
  }
  return {
    levels, height, obstacle, chunks,
    cold: (x, z) => read(x, z, 2),
    get map() { return map; },
    get dirty() { return dirty; },
    get pending() { return queue.length + inflight; },
    set density(v) { density = v; chunks.clear(); },
    set radius(v) { chunkRadius = v; },
    set extra(v) { extraObstacles = v; },
    takeSceneDirty() { const d = sceneDirty; sceneDirty = false; return d; },
    setMap(m) { map = m; gen++; queue = []; levels.forEach(l => l.keys.fill('')); chunks.clear(); sceneDirty = true; },
    update(x, z, chunkBudget = 1) {
      request(x, z);
      if (worker) pump();
      else { const t = performance.now(); while (queue.length && performance.now() - t < 12) { const m = queue.shift(); receive({ ...m, data: makeTile(m.map, m.level, m.tx, m.tz) }); } }
      missing = queue.length + inflight;
      scenery(x, z, chunkBudget);
    },
    // wait for the ground around a point before placing an aircraft there
    async ready(x, z, progress) {
      request(x, z); const total = queue.length + inflight || 1;
      while (queue.length + inflight > 0) {
        this.update(x, z, 0); progress?.(1 - (queue.length + inflight) / total);
        await new Promise(r => setTimeout(r, 8));
      }
      for (let i = 0; i < 6; i++) scenery(x, z, 12);
    },
  };
}
