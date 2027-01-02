// Deterministic endless terrain. Pure functions, shared by the worker and the game.
export const CELL0 = 12, CELL1 = 96, TEX = 1024, TILE = 64;
export const MAPS = {
  valley:     { name: 'Valley Strike', sub: 'The eroded lake valley and ring run', hour: 17.1, weather: 'partly', sunAz: 14 },
  tropical:   { name: 'Tropical Islands', sub: 'Turquoise sea, beaches, green islands', hour: 10.5, weather: 'partly', sunAz: 60 },
  mountains:  { name: 'Mountains', sub: 'Snow peaks and deep valleys', hour: 8, weather: 'clear', sunAz: -70 },
  desert:     { name: 'Desert', sub: 'Dune seas and rock mesas', hour: 16.5, weather: 'clear', sunAz: 70 },
  city:       { name: 'Modern City', sub: 'Towers, bridges, river and coast', hour: 17.3, weather: 'clear', sunAz: 95 },
  arctic:     { name: 'Arctic', sub: 'Snowfields and frozen lakes', hour: 12, weather: 'snow', sunAz: 10 },
  country:    { name: 'Countryside', sub: 'Forests, rivers, farms, villages', hour: 9, weather: 'partly', sunAz: -40 },
  ocean:      { name: 'Open Ocean', sub: 'Big swell and lonely islands', hour: 15, weather: 'windy', sunAz: 30 },
  endless:    { name: 'Endless World', sub: 'Every landscape, different in every direction', hour: 11, weather: 'auto', sunAz: 40 },
};
const PERM = new Uint8Array(512); { let s = 1234567; for (let i = 0; i < 512; i++) { s = (s * 48271) % 2147483647; PERM[i] = s & 255; } }
export const hash = (i, j, k = 0) => { let h = Math.imul(i | 0, 374761393) ^ Math.imul(j | 0, 668265263) ^ Math.imul(k | 0, 1274126177); h = Math.imul(h ^ (h >>> 13), 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function noise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const g = (i, j, dx, dy) => { const h = PERM[(PERM[i & 255] + j) & 255]; return ((h & 1) ? dx : -dx) + ((h & 2) ? dy : -dy); };
  const a = g(ix, iy, fx, fy), b = g(ix + 1, iy, fx - 1, fy), c = g(ix, iy + 1, fx, fy - 1), d = g(ix + 1, iy + 1, fx - 1, fy - 1);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}
export function fbm(x, y, o) { let s = 0, a = .5; for (let i = 0; i < o; i++) { s += a * noise(x, y); const t = 1.6 * x - 1.2 * y + 17.3; y = 1.2 * x + 1.6 * y + 5.1; x = t; a *= .5; } return s; }
function ridged(x, y, o) { let s = 0, a = .55, w = 1; for (let i = 0; i < o; i++) { let n = 1 - Math.abs(noise(x, y)); n *= n; s += a * n * w; w = Math.min(1, Math.max(0, n * 1.6)); const t = 1.6 * x - 1.2 * y + 31.7; y = 1.2 * x + 1.6 * y + 9.2; x = t; a *= .5; } return s; }
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

let valley = null; // the precomputed eroded heightmap
export function setValley(data, n) { valley = { data, n }; }
function valleySample(x, z) {
  const N = valley.n, u = Math.min(N - 1.01, Math.max(0, (x / 16384 + .5) * N - .5)), v = Math.min(N - 1.01, Math.max(0, (z / 16384 + .5) * N - .5));
  const i = u | 0, j = v | 0, fx = u - i, fz = v - j, k = j * N + i, d = valley.data;
  return (d[k] * (1 - fx) + d[k + 1] * fx) * (1 - fz) + (d[k + N] * (1 - fx) + d[k + N + 1] * fx) * fz;
}

// each returns [height, aridity, cold, land use (0 wild, .25 farm, 1 city)]
const G = {
  valley(x, z) {
    const edge = Math.max(Math.abs(x), Math.abs(z));
    if (valley && edge < 7200) return [valleySample(x, z), 0, 0, 0];
    const far = 120 + 1500 * Math.pow(ridged(x / 5200, z / 5200, 6), 1.3) * (.6 + .8 * Math.max(0, fbm(x / 14000, z / 14000, 3) + .35));
    const h = valley ? mix(valleySample(x, z), far, ss(7200, 8150, edge)) : far;
    return [h, 0, 0, 0];
  },
  tropical(x, z) {
    const wx = x + 700 * fbm(x / 1900, z / 1900, 4), wz = z + 700 * fbm(x / 1900 + 8, z / 1900, 4);
    const m = fbm(wx / 6200 + 3.3, wz / 6200 + 1.7, 4) + .22 * Math.max(0, 1 - Math.hypot(x, z) / 4200);
    let h = -38 + ss(-.02, .2, m) * 44 + Math.pow(ss(.12, .55, m), 1.6) * 620 * ridged(wx / 2300, wz / 2300, 5);
    h += fbm(x / 180, z / 180, 3) * 4;
    const village = ss(.25, .42, fbm(x / 2100 + 9, z / 2100, 3)) * ss(2, 8, h) * (1 - ss(30, 60, h));
    return [h, .05, 0, village * .7];
  },
  mountains(x, z) {
    const wx = x + 900 * fbm(x / 2600 + 3, z / 2600, 4), wz = z + 900 * fbm(x / 2600, z / 2600 + 9, 4);
    const big = ss(-.25, .35, fbm(wx / 11000, wz / 11000, 3));
    let h = 90 + 2700 * big * Math.pow(ridged(wx / 6500, wz / 6500, 7), 1.55) + 260 * fbm(wx / 1700, wz / 1700, 5);
    const r = Math.abs(fbm(wx / 7000 + 4, wz / 7000, 4));
    h = mix(-6, h, ss(.012, .2, r) * .93 + .07 * ss(0, .012, r));
    return [h, 0, .1, h < 260 && fbm(x / 3000, z / 3000, 2) > .18 ? .8 * ss(0, 20, h) * (1 - ss(120, 260, h)) : 0];
  },
  desert(x, z) {
    const wx = x + 600 * fbm(x / 2400, z / 2400, 3), wz = z + 600 * fbm(x / 2400 + 5, z / 2400, 3);
    const dune = Math.pow(1 - Math.abs(Math.sin((wx * .8 + wz * .6) / 150 + fbm(x / 500, z / 500, 3) * 4)), 1.7);
    const dune2 = Math.pow(1 - Math.abs(Math.sin((wx * -.3 + wz) / 61)), 2);
    const sea = ss(-.1, .3, fbm(x / 5200, z / 5200, 3));
    let h = 60 + 90 * fbm(wx / 3800, wz / 3800, 4) + sea * (dune * 46 + dune2 * 7);
    const m = fbm(wx / 4300 + 11, wz / 4300, 5);
    h += ss(.16, .2, m) * 190 + ss(.27, .31, m) * 170 + ss(.2, .5, m) * 420 * ridged(wx / 2600, wz / 2600, 5);
    return [h, 1, 0, fbm(x / 2600 + 4, z / 2600, 2) > .3 ? .5 : 0];
  },
  city(x, z) {
    const coast = x + 5200 + 1400 * fbm(z / 3800, 2.5, 4);
    const river = Math.abs(x - 1700 - 1500 * fbm(z / 5200 + 7, .5, 4) - 500 * Math.sin(z / 2900));
    let h = 7 + 3 * fbm(x / 900, z / 900, 3) + ss(9000, 16000, Math.hypot(x, z)) * 500 * Math.max(0, fbm(x / 6000, z / 6000, 5) + .1);
    h = mix(-9, h, ss(150, 190, river)); h = mix(-30, h, ss(-60, 60, coast));
    const u = (1 - ss(7500, 12500, Math.hypot(x, z))) * ss(230, 300, river) * ss(150, 300, coast);
    const sub = ss(.1, .3, fbm(x / 3000, z / 3000, 3)) * .8 * ss(250, 320, river) * ss(150, 300, coast);
    return [h, 0, 0, Math.max(u, sub)];
  },
  arctic(x, z) {
    const wx = x + 800 * fbm(x / 2200, z / 2200, 4), wz = z + 800 * fbm(x / 2200 + 2, z / 2200, 4);
    let h = 34 + 190 * fbm(wx / 4200, wz / 4200, 5);
    h += 1500 * ss(.02, .4, fbm(wx / 9000 + 6, wz / 9000, 3)) * Math.pow(ridged(wx / 4200, wz / 4200, 6), 1.6);
    if (h < 6) h = -8 + h * .1;
    return [h, 0, 1, fbm(x / 2500 + 2, z / 2500, 2) > .34 ? .7 : 0];
  },
  country(x, z) {
    const wx = x + 500 * fbm(x / 2000, z / 2000, 4), wz = z + 500 * fbm(x / 2000 + 3, z / 2000, 4);
    let h = 26 + 130 * fbm(wx / 3600, wz / 3600, 5) + 500 * ss(.18, .45, fbm(wx / 9000, wz / 9000, 3)) * ridged(wx / 3000, wz / 3000, 5);
    const r = Math.abs(fbm(wx / 4800, wz / 4800 + 4, 4));
    h = mix(-5, h, ss(.008, .075, r));
    const village = ss(.2, .34, fbm(x / 1500 + 9, z / 1500, 3));
    const farm = fbm(x / 1900, z / 1900 + 5, 3) > -.06 && h > 3 && h < 130 ? .25 : 0;
    return [h, .12, 0, h > 4 && h < 110 && village > .05 ? .55 + .2 * village : farm];
  },
  ocean(x, z) {
    const wx = x + 600 * fbm(x / 1500, z / 1500, 3), wz = z + 600 * fbm(x / 1500 + 8, z / 1500, 3);
    const m = fbm(wx / 5200 + 9.3, wz / 5200 + 2.7, 4) + .3 * Math.max(0, 1 - Math.hypot(x, z) / 2500);
    let h = -90 + ss(.14, .3, m) * 96 + ss(.27, .5, m) * 330 * ridged(wx / 1600, wz / 1600, 5) + fbm(x / 160, z / 160, 3) * 3;
    return [h, .1, 0, 0];
  },
};
// Endless world: north is arctic, east desert, south tropical sea, west mountains, countryside and city at the centre.
const REGIONS = [['country', 0, 0], ['city', 9000, 14000], ['arctic', 0, 34000], ['desert', -34000, 0], ['tropical', 0, -34000], ['mountains', 34000, 0], ['ocean', -30000, -40000]];
export function regionWeights(x, z) {
  const wx = x + 9000 * fbm(x / 26000, z / 26000, 3), wz = z + 9000 * fbm(x / 26000 + 9, z / 26000, 3);
  const far = Math.hypot(wx, wz);
  if (far > 52000) { // beyond the named lands the regions keep changing for ever
    const names = ['country', 'arctic', 'desert', 'tropical', 'mountains', 'ocean', 'city'], S = 26000;
    const t = ss(52000, 62000, far), i = Math.floor(wx / S), j = Math.floor(wz / S);
    const fx = ss(.3, .7, wx / S - i), fz = ss(.3, .7, wz / S - j), out = {};
    for (const [di, dj, w] of [[0, 0, (1 - fx) * (1 - fz)], [1, 0, fx * (1 - fz)], [0, 1, (1 - fx) * fz], [1, 1, fx * fz]]) { const n = names[(hash(i + di, j + dj, 5) * names.length) | 0]; out[n] = (out[n] || 0) + w * t; }
    if (t < 1) for (const [n, v] of Object.entries(near(wx, wz))) out[n] = (out[n] || 0) + v * (1 - t);
    return out;
  }
  return near(wx, wz);
}
function near(wx, wz) {
  const w = REGIONS.map(([n, x, z]) => [n, 1 / Math.pow(Math.hypot(wx - x, wz - z) / 10000 + .15, 6)]);
  const sum = w.reduce((a, b) => a + b[1], 0), out = {};
  for (const [n, v] of w) if (v / sum > .02) out[n] = (out[n] || 0) + v / sum;
  return out;
}
G.endless = (x, z) => {
  const w = regionWeights(x, z); let r = [0, 0, 0, 0], sum = 0;
  for (const n in w) { const v = G[n](x, z); for (let i = 0; i < 4; i++) r[i] += v[i] * w[n]; sum += w[n]; }
  return r.map(v => v / sum);
};

// ---- airports: one at home on every map, then more scattered for ever ----
const HOME = { valley: [2950, 0, 0, 14], tropical: [0, 0, .35, 5], mountains: [0, 0, .5, 180], desert: [0, 0, 1.2, 62], city: [-2200, 0, 0, 8], arctic: [0, 0, -.6, 40], country: [0, 0, .9, 28], ocean: [0, 0, .2, 6], endless: [0, 0, 0, 30] };
const NAMES = ['Alder', 'Bayfront', 'Cedar Point', 'Dunmore', 'Eastwind', 'Falcon Ridge', 'Granite', 'Harbour', 'Ibis', 'Juniper', 'Kestrel', 'Larkfield', 'Meridian', 'Northgate', 'Osprey', 'Pinecrest'];
const APT = 16000; const cache = new Map();
function airportCell(map, i, j) {
  const key = map + i + ',' + j;
  if (cache.has(key)) return cache.get(key);
  let a = null;
  if (i === 0 && j === 0) { const [x, z, hdg, elev] = HOME[map]; a = { x, z, hdg, elev, name: MAPS[map].name.split(' ')[0] + ' International', half: map === 'valley' ? 1200 : 1600 }; }
  else if (map !== 'valley' && hash(i, j, 11) < .7) {
    const x = (i + (hash(i, j, 12) - .5) * .5) * APT, z = (j + (hash(i, j, 13) - .5) * .5) * APT;
    const elev = Math.min(900, Math.max(4, G[map](x, z)[0]));
    a = { x, z, hdg: hash(i, j, 14) * Math.PI, elev, name: NAMES[(hash(i, j, 15) * NAMES.length) | 0] + ' Field', half: 900 + hash(i, j, 16) * 800 };
  }
  cache.set(key, a); return a;
}
export function airportsNear(map, x, z, r) {
  const out = [], n = Math.ceil(r / APT) + 1, ci = Math.round(x / APT), cj = Math.round(z / APT);
  for (let i = ci - n; i <= ci + n; i++) for (let j = cj - n; j <= cj + n; j++) { const a = airportCell(map, i, j); if (a && Math.hypot(a.x - x, a.z - z) < r) out.push(a); }
  return out.sort((p, q) => Math.hypot(p.x - x, p.z - z) - Math.hypot(q.x - x, q.z - z));
}
// runway-local coordinates: s along the runway, t to the right
export const toRunway = (a, x, z) => { const dx = x - a.x, dz = z - a.z, sn = -Math.sin(a.hdg), cs = Math.cos(a.hdg); return [dx * sn + dz * cs, dx * cs - dz * sn]; };
export const fromRunway = (a, s, t) => { const sn = -Math.sin(a.hdg), cs = Math.cos(a.hdg); return [a.x + s * sn + t * cs, a.z + s * cs - t * sn]; };
export function sample(map, x, z) {
  const v = G[map](x, z);
  const ci = Math.round(x / APT), cj = Math.round(z / APT);
  for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
    const a = airportCell(map, i, j); if (!a || Math.abs(x - a.x) > 5600 || Math.abs(z - a.z) > 5600) continue;
    const [s, t] = toRunway(a, x, z);
    const d = Math.hypot(Math.max(0, Math.abs(s) - a.half - 150), Math.max(0, -t - 150, t - 450));
    const approach = Math.hypot(Math.max(0, Math.abs(s) - a.half - 150), t); // keep the approach paths clear
    let k = ss(0, map === 'mountains' || map === 'valley' ? 650 : 800, d);
    v[0] = mix(a.elev, v[0], k);
    const lim = a.elev + Math.max(0, approach - 300) * .045;
    if (v[0] > lim && Math.abs(t) < 900 && Math.abs(s) < a.half + 3500) v[0] = mix(lim, v[0], ss(350, 900, Math.abs(t)));
    if (d < 250) v[3] = 0;
  }
  return v;
}
