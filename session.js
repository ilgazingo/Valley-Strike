// One flight: the aircraft, game modes, cameras, effects and everything the renderer needs.
import { FLEET } from './fleet.js';
import * as PH from './physics.js';
import { spawnAir, spawnGround } from './spawn.js';
import * as M from './math.js';
import { MAPS, airportsNear, toRunway, fromRunway, sample } from './worldgen.js';
import { RINGS, COURSE, coursePoint } from './game.js';
const { qrot, qmul, qaxis, clamp, smooth, attitude } = PH;
const DEG = Math.PI / 180;

export const CHALLENGES = [
  { id: 'valley', name: 'Valley Visual', sub: 'Cessna 172 · calm evening', map: 'valley', plane: 'c172', weather: 'partly', hour: 17 },
  { id: 'city', name: 'City Sunset', sub: 'Airbus A320 · towers and river', map: 'city', plane: 'a320', weather: 'clear', hour: 17.5 },
  { id: 'desert', name: 'Desert Crosswind', sub: 'Boeing 737 · strong wind', map: 'desert', plane: 'b737', weather: 'windy', hour: 15 },
  { id: 'splash', name: 'Island Splashdown', sub: 'Otter floatplane · land on the sea by the beacon', map: 'tropical', plane: 'otter', weather: 'partly', hour: 10, water: true },
  { id: 'storm', name: 'Storm Approach', sub: 'Citation jet · thunderstorm', map: 'country', plane: 'citation', weather: 'storm', hour: 16 },
  { id: 'polar', name: 'Polar Night', sub: 'Boeing 787 · snow after dark', map: 'arctic', plane: 'b787', weather: 'snow', hour: 21.5 },
];
export const LESSONS = [
  { id: 'takeoff', name: 'Takeoff', sub: 'Roll, rotate, climb', map: 'country', plane: 'c172', start: 'runway' },
  { id: 'turns', name: 'Turns', sub: 'Bank, hold height, roll out', map: 'country', plane: 'c172', start: 'air' },
  { id: 'navigate', name: 'Navigation', sub: 'Follow the arrow to three waypoints', map: 'tropical', plane: 'twin', start: 'air' },
  { id: 'landing', name: 'Landing', sub: 'A guided approach and touchdown', map: 'valley', plane: 'c172', start: 'final' },
];

export function createSession(renderer, world, weather, audio, store, ui) {
  const S = {
    mode: 'menu', cfg: null, plane: null, paused: false, over: false, time: 0, hour: 11, clock: 'fixed',
    camera: 'chase', cameras: [], look: { yaw: 0, pitch: 0 }, orbit: { yaw: .7, pitch: .16, dist: 1, pan: [0, 0] },
    input: { pitch: 0, roll: 0, yaw: 0, throttle: 0, brake: 0, simple: true }, lights: null,
    score: 0, ring: 3, lapTime: 0, best: store.get('bestLap', 0), task: null, marker: null, result: null,
  };
  let acc = 0, camDir = [0, 0, 1], camBank = 0, prevMatrix = null, propAngle = 0, crashT = 0, debris = [], lost = {}, emitT = 0, touch = null, prevCam = '';
  const env = {
    time: 0, ground: (x, z) => world.height(x, z), obstacle: (x, y, z) => world.obstacle(x, y, z), frozen: (x, z) => world.cold(x, z) > .5,
    water: { level: (x, z) => weather.waveHeight(x, z, renderer.time) * .8 },
    wind: (p, t) => weather.wind(p, t), gust: (p, t) => weather.gust(p, t),
  };
  const groundAt = (x, z) => Math.max(0, world.height(x, z));
  const matrix = (pos, q) => { const x = qrot(q, [1, 0, 0]), y = qrot(q, [0, 1, 0]), z = qrot(q, [0, 0, 1]); return new Float32Array([...x, 0, ...y, 0, ...z, 0, ...pos, 1]); };
  const homeAirport = (map) => airportsNear(map, 0, 0, 9000).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))[0];
  S.homeAirport = homeAirport;

  function findWater(map, ax, az) {
    for (let r = 600; r < 40000; r += 500) for (let k = 0; k < 24; k++) {
      const a = k / 24 * 6.283, x = ax + Math.cos(a) * r, z = az + Math.sin(a) * r;
      if (sample(map, x, z)[0] > -4 || sample(map, x, z)[2] > .5) continue;
      for (let h = 0; h < 8; h++) {
        const hd = h / 8 * 6.283, fx = -Math.sin(hd), fz = Math.cos(hd); let ok = true;
        for (let d = -1900; d <= 900 && ok; d += 100) { const y = sample(map, x + fx * d, z + fz * d)[0]; if (d > -300 ? y > -3 : y > 25) ok = false; }
        if (ok) return { x, z, heading: hd };
      }
    }
    return null;
  }

  /* cfg: { mode, plane, map, weather, hour, start: runway|apron|air|water|final, challenge, lesson } */
  S.load = async function (cfg, progress) {
    S.cfg = cfg; S.mode = cfg.mode; S.over = false; S.paused = false; S.result = null; S.marker = null; S.task = null; crashT = 0; debris = []; lost = {}; touch = null; acc = 0; prevMatrix = null;
    const spec = FLEET[cfg.plane], map = cfg.map;
    if (world.map !== map || !S.worldReady) { world.setMap(map); renderer.resetHistory(); S.worldReady = true; }
    const apt = homeAirport(map);
    let start = cfg.start || (spec.floats ? 'water' : 'runway'), at = null, water = null;
    if (start === 'water' || (cfg.mode === 'landing' && cfg.challenge.water)) {
      water = findWater(map, apt.x, apt.z);
      if (!water) { start = 'air'; ui.toast('No open water nearby: starting in the air'); }
    }
    const H = apt.half;
    if (cfg.mode === 'rings') { const p = coursePoint(RINGS[2].t + .05), n = RINGS[3].p; at = { x: p[0], y: n[1], z: p[2], heading: Math.atan2(-(n[0] - p[0]), n[2] - p[2]) }; } // lined up on the first ring
    else if (water && (start === 'water' || cfg.challenge?.water)) at = { x: water.x, z: water.z, heading: water.heading };
    else { const s = start === 'apron' ? -60 : start === 'final' ? -H - 3200 : start === 'air' ? -H - 2500 : -H + 90; const [x, z] = fromRunway(apt, s, start === 'apron' ? 130 : 0); at = { x, z, heading: apt.hdg + (start === 'apron' ? Math.PI / 2 : 0) }; }
    await world.ready(at.x, at.z, progress);
    weather.set(cfg.weather === 'map' ? MAPS[map].weather : cfg.weather, world.cold(at.x, at.z));
    S.hour = cfg.hour ?? MAPS[map].hour; S.sunAz = MAPS[map].sunAz;

    const p = S.plane = PH.createPlane(spec); S.input.throttle = 0; S.input.pitch = S.input.roll = S.input.yaw = S.input.brake = 0; S.lights = null;
    if (cfg.mode === 'rings') { S.input.throttle = spawnAir(p, at.x, at.y, at.z, at.heading, 190); S.ring = 3; S.score = 0; S.lapTime = 0; }
    else if (cfg.mode === 'landing' && cfg.challenge.water && water) {
      const fx = -Math.sin(water.heading), fz = Math.cos(water.heading);
      S.input.throttle = spawnAir(p, water.x - fx * 1700, 105, water.z - fz * 1700, water.heading, spec.app * 1.1, 2, true);
      S.marker = [water.x, 25, water.z];
    } else if (start === 'final') {
      S.input.throttle = spawnAir(p, at.x, apt.elev + 205, at.z, at.heading, spec.app * 1.08, Math.min(3, spec.flaps), true) * .8;
    } else if (start === 'air') {
      S.input.throttle = spawnAir(p, at.x, Math.max(groundAt(at.x, at.z), apt.elev) + 450, at.z, at.heading, spec.cruise * .75, 0, false);
    } else if (start === 'water') { spawnGround(p, at.x, 0, at.z, at.heading); }
    else { spawnGround(p, at.x, Math.max(apt.elev, world.height(at.x, at.z)), at.z, at.heading); p.parking = true; }
    S.apt = apt;
    const a = attitude(p.q); camDir = a.f.slice(); camBank = 0; S.look = { yaw: 0, pitch: 0 }; S.orbit = { yaw: .7, pitch: .16, dist: 1, pan: [0, 0] };
    const m = renderer.model(cfg.plane);
    S.cameras = ['chase', 'cockpit', 'pilot', ...(m.info.cabin ? ['cabin'] : []), 'side', 'front', 'free'];
    if (!S.cameras.includes(S.camera)) S.camera = 'chase';
    if (cfg.mode === 'rings') S.marker = null;
    if (cfg.mode === 'landing' && !cfg.challenge.water) S.task = { title: cfg.challenge.name, text: 'Land on the runway ahead. Touch down gently on the centreline near the white blocks, then hold B to stop.' };
    if (cfg.mode === 'landing' && cfg.challenge.water) S.task = { title: cfg.challenge.name, text: 'Land on the water at the green beacon. Wings level, sink gently, throttle off.' };
    if (cfg.mode === 'explore') setupExplore(map);
    if (cfg.mode === 'training') setupLesson(cfg.lesson);
    renderer.resetHistory();
  };

  // ---- exploration ----
  function setupExplore(map) {
    const found = new Set(store.get('found-' + map, [])), pts = [], home = S.apt;
    airportsNear(map, home.x, home.z, 40000).slice(0, 4).forEach(a => pts.push({ name: a.name, x: a.x, z: a.z }));
    let peak = null, town = null, sea = null, lake = null, isle = null, snow = null;
    for (let x = -15000; x <= 15000; x += 600) for (let z = -15000; z <= 15000; z += 600) {
      const v = sample(map, x, z), d = Math.hypot(x - home.x, z - home.z); if (d < 2500) continue;
      if (!peak || v[0] > peak.v) peak = { x, z, v: v[0] };
      if (v[3] > .6 && (!town || v[3] - d / 60000 > town.v)) town = { x, z, v: v[3] - d / 60000 };
      if (v[0] < -8 && (!sea || d > sea.v)) sea = { x, z, v: d };
      if (v[0] < -1 && v[0] > -5 && (!lake || -d > lake.v)) lake = { x, z, v: -d };
      if (v[0] > 20 && sample(map, x + 900, z)[0] < 0 && sample(map, x - 900, z)[0] < 0 && (!isle || v[0] > isle.v)) isle = { x, z, v: v[0] };
      if (v[2] > .6 && (!snow || d < -snow.v)) snow = { x, z, v: -d };
    }
    [[peak, 'The high summit'], [town, 'Town centre'], [sea, 'Far waters'], [lake, 'Quiet shallows'], [isle, 'Lonely island'], [snow, 'Snowfield']].forEach(([q, n]) => q && pts.push({ name: n, x: q.x, z: q.z }));
    pts.forEach(q => q.found = found.has(q.name));
    S.explore = { pts, map, found };
    S.task = { title: 'Exploration', text: '' }; nextPlace();
  }
  function nextPlace() {
    const p = S.plane, E = S.explore, left = E.pts.filter(q => !q.found);
    left.sort((a, b) => Math.hypot(a.x - p.pos[0], a.z - p.pos[2]) - Math.hypot(b.x - p.pos[0], b.z - p.pos[2]));
    E.target = left[0] || null;
    S.marker = E.target ? [E.target.x, groundAt(E.target.x, E.target.z) + 150, E.target.z] : null;
    S.task.text = E.target ? `${E.pts.length - left.length} of ${E.pts.length} found. Next: ${E.target.name}.` : `All ${E.pts.length} places found on this map.`;
  }

  // ---- flight school ----
  function setupLesson(l) {
    const p = S.plane, spec = p.spec, a0 = attitude(p.q), alt0 = p.pos[1], kmh = v => Math.round(v * 3.6 / 5) * 5;
    const hd = () => attitude(p.q).heading, turned = h => Math.atan2(Math.sin(hd() - h), Math.cos(hd() - h)) / DEG;
    let steps = [];
    if (l.id === 'takeoff') steps = [
      ['Open the throttle fully (Shift, or the slider). The brake releases by itself.', () => p.throttle > .95],
      [`Steer along the centreline with Q and E. Wait for ${kmh(spec.vr)} km/h.`, () => p.ias >= spec.vr],
      ['Pull back gently (S) to lift off.', () => !p.onGround && p.pos[1] > alt0 + 8],
      ['Hold a gentle climb to 150 m above the runway.', () => p.pos[1] > alt0 + 150],
    ];
    if (l.id === 'turns') steps = [
      ['Roll right (D) to about 25° of bank and turn through 90°.', () => turned(a0.heading) > 80],
      ['Roll level (A) and hold that heading for 5 seconds.', (dt, s) => (s.t = Math.abs(attitude(p.q).bank) < 6 * DEG ? (s.t || 0) + dt : 0) > 5],
      ['Now turn left, back to your original heading.', () => Math.abs(turned(a0.heading)) < 10],
      ['Level off and keep your height steady for 5 seconds.', (dt, s) => (s.t = Math.abs(p.vs) < 2 && Math.abs(attitude(p.q).bank) < 8 * DEG ? (s.t || 0) + dt : 0) > 5],
    ];
    if (l.id === 'navigate') {
      const base = p.pos.slice(), f = a0.f, r = [-f[2], 0, f[0]];
      steps = [[2500, 600], [4800, -900], [7000, 500]].map(([d, o], i) => { const w = [base[0] + f[0] * d + r[0] * o, 0, base[2] + f[2] * d + r[2] * o]; w[1] = Math.max(groundAt(w[0], w[2]) + 250, alt0);
        const fn = () => Math.hypot(p.pos[0] - w[0], p.pos[2] - w[2]) < 300; fn.marker = w;
        return [`Waypoint ${i + 1} of 3: follow the arrow. Keep the compass on the heading to the beacon.`, fn]; });
    }
    if (l.id === 'landing') steps = [
      ['You are lined up on final. Pitch to aim at the runway; use throttle to hold about ' + kmh(spec.app) + ' km/h.', () => p.pos[1] - S.apt.elev < 120],
      ['Keep the wings level and stay on the centreline.', () => p.pos[1] - S.apt.elev < 25],
      ['Throttle to idle and raise the nose a little to flare.', () => p.onGround],
      ['Hold B to brake to a stop.', () => Math.hypot(p.vel[0], p.vel[2]) < 3],
    ];
    S.lesson = { steps, i: 0, state: {} };
    S.task = { title: 'Flight school: ' + l.name, text: steps[0][0] }; S.marker = steps[0][1].marker || null;
  }
  function lessonStep(dt) {
    const L = S.lesson; if (!L || L.i >= L.steps.length || S.over) return;
    if (!L.steps[L.i][1](dt, L.state)) return;
    L.i++; L.state = {}; audio.event('good');
    if (L.i < L.steps.length) { S.task.text = L.steps[L.i][0]; S.marker = L.steps[L.i][1].marker || null; }
    else { S.task.text = 'Lesson complete. Well flown!'; S.marker = null; ui.toast('Lesson complete'); const d = store.get('lessons', []); if (!d.includes(S.cfg.lesson.id)) store.set('lessons', [...d, S.cfg.lesson.id]); }
  }

  // ---- landing score ----
  function scoreLanding() {
    const p = S.plane, t = touch, c = S.cfg.challenge;
    const smoothness = Math.round(50 * clamp((5 - t.sink) / 4, 0, 1));
    let align, place, notes;
    if (c.water) {
      const dist = Math.hypot(t.x - S.marker[0], t.z - S.marker[2]);
      align = t.water ? Math.round(25 * clamp(1 - Math.abs(t.bank) / (10 * DEG), 0, 1)) : 0;
      place = t.water ? Math.round(25 * clamp((700 - dist) / 550, 0, 1)) : 0;
      notes = t.water ? `${Math.round(dist)} m from the beacon` : 'Not on the water';
    } else {
      const [s, off] = toRunway(S.apt, t.x, t.z), on = Math.abs(off) < 25 && Math.abs(s) < S.apt.half;
      const err = Math.abs(Math.atan2(Math.sin(t.heading - S.apt.hdg), Math.cos(t.heading - S.apt.hdg))) / DEG;
      align = on ? Math.round(12.5 * clamp(1 - Math.abs(off) / 18, 0, 1) + 12.5 * clamp(1 - err / 10, 0, 1)) : 0;
      place = on ? Math.round(25 * clamp((700 - Math.abs(s - (-S.apt.half + 350))) / 550, 0, 1)) : 0;
      notes = on ? `${Math.abs(off).toFixed(0)} m off centreline, ${Math.round(s + S.apt.half)} m past the threshold` : 'Touched down off the runway';
    }
    const dmg = p.damage, broken = Math.max(dmg.gear.nose, dmg.gear.left, dmg.gear.right, dmg.wingL, dmg.wingR) >= .5;
    const total = p.crashed ? 0 : Math.max(0, smoothness + align + place - (broken ? 30 : 0));
    const best = store.get('score-' + c.id, 0); if (total > best) store.set('score-' + c.id, total);
    return { total, smoothness, align, place, sink: t.sink, notes, broken, best: Math.max(best, total), crashed: p.crashed };
  }

  // ---- effects ----
  const local = v => { const p = S.plane, r = qrot(p.q, v); return [p.pos[0] + r[0], p.pos[1] + r[1], p.pos[2] + r[2]]; };
  const rnd = s => (Math.random() - .5) * s;
  function puff(pos, vel, o) { renderer.emit({ p: pos.slice(), v: [vel[0] + rnd(o.spread || 2), vel[1] + rnd(o.spread || 2), vel[2] + rnd(o.spread || 2)], life: o.life, size: o.size, grow: o.grow || 0, color: o.color, add: o.add || 0, drag: o.drag ?? .9, grav: o.grav || 0, splash: o.splash }); }
  function spray(pos, n, k) { for (let i = 0; i < n; i++) puff([pos[0] + rnd(2), Math.max(.2, pos[1]), pos[2] + rnd(2)], [S.plane.vel[0] * .25, 2 + Math.random() * k, S.plane.vel[2] * .25], { life: .8 + Math.random(), size: .5 + Math.random() * k * .15, grow: 1.4, color: [.85, .9, .95, .6], grav: 9.8, drag: .6, spread: 2 + k, splash: true }); }
  function effects(dt) {
    const p = S.plane, spec = p.spec, V = Math.hypot(...p.vel), d = p.damage;
    emitT += dt; if (emitT < 1 / 30) return; emitT = 0;
    if (p.onWater && V > 3) { const pts = spec.floats ? [p.geo.floats[1], p.geo.floats[4]] : [[0, -spec.gearH * .5, 0], [spec.b * .25, -spec.gearH * .3, 0], [-spec.b * .25, -spec.gearH * .3, 0]];
      for (const q of pts) { const w = local(q); spray([w[0], .4, w[2]], Math.min(4, 1 + V / 15 | 0), Math.min(9, V * .16)); } }
    else if (!p.onGround && p.pos[1] < 10 && V > 45 && world.height(p.pos[0], p.pos[2]) < 0) spray([p.pos[0], .3, p.pos[2]], 2, 3);
    if (p.onGround && V > 8 && (p.crashed || d.gear.nose >= .5 || d.gear.left >= .5 || d.gear.right >= .5)) {
      puff(local([rnd(3), -spec.gearH, rnd(4)]), [0, 2, 0], { life: 2.5, size: 2.5, grow: 4, color: [.45, .38, .3, .55] });
      puff(local([rnd(4), -spec.gearH, 0]), [p.vel[0] * .7, 4, p.vel[2] * .7], { life: .7, size: .25, color: [3, 1.5, .4, 1], add: 1, grav: 9.8, spread: 9 });
    }
    p.geo.engines.forEach((e, i) => { if (d.engines[i] > .25 && (!p.crashed || crashT < 30) && !p.ditched) {
      puff(local(e), [p.vel[0] * .2, 1.5, p.vel[2] * .2], { life: 3, size: 1.2, grow: 3.5, color: [.09, .09, .1, .5] });
      if (d.engines[i] >= 1 && (!p.crashed || crashT < 14) && !p.onWater) puff(local(e), [p.vel[0] * .6, 1, p.vel[2] * .6], { life: .35, size: 1.1, color: [3.5, 1.3, .25, .8], add: 1 });
    } });
    if (p.crashed && crashT < 25 && !p.onWater) puff(local([rnd(2), 0, rnd(spec.len * .3)]), [0, 2.5, 0], { life: 4, size: 2, grow: 4, color: [.07, .07, .075, .55] });
    if (d.fuselage > .3 && V > 20 && !p.onWater) puff(local([0, 0, -spec.len * .2]), [p.vel[0] * .3, 0, p.vel[2] * .3], { life: 2, size: 1.5, grow: 2.5, color: [.2, .2, .22, .4] });
  }
  function shed(part) {
    const p = S.plane; if (lost[part]) return; lost[part] = true;
    const side = part === 'wingL' ? 1 : part === 'wingR' ? -1 : 0, out = qrot(p.q, [side * 6, 2, side ? 0 : -5]);
    debris.push({ part, id: S.cfg.plane, pos: p.pos.slice(), q: p.q.slice(), vel: [p.vel[0] + out[0], p.vel[1] + out[1] + 3, p.vel[2] + out[2]], w: [rnd(4), rnd(3), rnd(5)], rest: false });
  }
  function stepDebris(dt) {
    for (const d of debris) { if (d.rest) continue;
      d.vel[1] -= 9.81 * dt; for (let i = 0; i < 3; i++) { d.vel[i] *= 1 - dt * .35; d.pos[i] += d.vel[i] * dt; }
      const l = Math.hypot(...d.w); if (l > .01) d.q = qmul(d.q, qaxis(d.w.map(v => v / l), l * dt));
      const h = world.height(d.pos[0], d.pos[2]), floor = h < 0 ? -.3 : h + .5;
      if (d.pos[1] < floor) { d.pos[1] = floor; if (h < 0 && d.vel[1] < -4) spray(d.pos, 14, 6);
        if (Math.abs(d.vel[1]) < 2.5) { d.vel = h < 0 ? [d.vel[0] * .9, 0, d.vel[2] * .9] : [0, 0, 0]; d.w = [0, 0, 0]; if (Math.hypot(d.vel[0], d.vel[2]) < .4) d.rest = true; } else { d.vel[1] *= -.25; d.vel[0] *= .7; d.vel[2] *= .7; d.w = d.w.map(v => v * .5); } } }
  }
  function handleEvents() {
    const p = S.plane;
    for (const e of p.events.splice(0)) {
      if (e.type === 'broke') {
        audio.event('broke'); const part = e.part.startsWith('engine') ? 'Engine failed' : e.part.startsWith('gear:') ? 'Landing gear damaged' : { wingL: 'Left wing damaged', wingR: 'Right wing damaged', tail: 'Tail damaged', fuselage: 'Fuselage damaged' }[e.part];
        ui.toast(part);
      } else if (e.type === 'hit') audio.event('hit');
      else if (e.type === 'crash') { audio.event('crash'); S.crashWhy = e.why; for (let i = 0; i < 24; i++) puff(local([rnd(6), rnd(2), rnd(6)]), [p.vel[0] * .4, 3 + Math.random() * 6, p.vel[2] * .4], { life: 2.5, size: 1.5, grow: 5, color: p.onWater || world.height(p.pos[0], p.pos[2]) < 0 ? [.85, .9, .95, .6] : [.35, .3, .26, .6], spread: 12, grav: 2 }); }
      else if (e.type === 'touchdown') {
        const t = p.touchdown; audio.event(e.water ? 'splash' : 'touchdown', e.water ? Math.min(3, e.sink) : e.sink);
        if (e.water) spray([t.pos[0], .5, t.pos[2]], 24, 7);
        else for (let i = 0; i < 10; i++) puff([t.x + rnd(3), p.pos[1] - p.spec.gearH + .3, t.z + rnd(3)], [p.vel[0] * .3, 1, p.vel[2] * .3], { life: 1.4, size: .8, grow: 3, color: [.7, .7, .72, .45] });
        ui.toast(`Touchdown ${e.sink.toFixed(1)} m/s${e.sink < 1.2 ? ' · smooth' : e.sink > 3.4 ? ' · hard' : ''}`);
        if (S.mode === 'landing' && !touch) touch = { ...t, at: S.time }; else if (touch) touch.sink = Math.max(touch.sink, e.sink);
      } else if (e.type === 'ditch') { ui.toast('Ditched in the water'); audio.event('splash', 4); spray(p.pos, 40, 9); }
      else if (e.type === 'fuel') ui.toast('Out of fuel');
    }
    for (const part of ['wingL', 'wingR', 'tail']) if (p.damage[part] >= (part === 'tail' ? .85 : .8) && Math.hypot(...p.vel) > 8) shed(part);
  }

  // ---- ring run ----
  function ringStep(old, dt) {
    const p = S.plane, R = RINGS[S.ring], s0 = (old[0] - R.p[0]) * R.dir[0] + (old[2] - R.p[2]) * R.dir[2], s1 = (p.pos[0] - R.p[0]) * R.dir[0] + (p.pos[2] - R.p[2]) * R.dir[2];
    S.lapTime += dt;
    if (s0 < 0 && s1 >= 0 && Math.hypot(p.pos[0] - R.p[0], p.pos[2] - R.p[2]) < 700) {
      if (Math.hypot(p.pos[0] - R.p[0], p.pos[1] - R.p[1], p.pos[2] - R.p[2]) < 48) { S.score += 100; audio.event('ring'); ui.toast('+100'); } else { audio.event('miss'); ui.toast('Ring missed'); }
      S.ring = (S.ring + 1) % COURSE.rings;
      if (S.ring === 0) { if (!S.best || S.lapTime < S.best) { S.best = S.lapTime; store.set('bestLap', S.best); } S.lapTime = 0; }
    }
  }

  S.update = function (dt) {
    const p = S.plane; if (!p) return;
    if (S.paused) return;
    S.time += dt;
    if (S.clock === 'cycle') S.hour = (S.hour + dt / 60) % 24; // a day in 24 minutes
    else if (S.clock === 'real') { const d = new Date(); S.hour = d.getHours() + d.getMinutes() / 60; }
    const cold = world.cold(p.pos[0], p.pos[2]);
    weather.update(dt, { cold });
    if (p.parking && (S.input.throttle > .25 || S.input.brake)) p.parking = false;
    const old = p.pos.slice();
    acc = Math.min(acc + dt, .1);
    while (acc >= 1 / 120) { env.time = S.time - acc; PH.step(p, S.input, env, 1 / 120); acc -= 1 / 120; }
    propAngle += p.rpm * 70 * dt;
    if (p.crashed) crashT += dt;
    handleEvents(); effects(dt); stepDebris(dt);
    const V = Math.hypot(...p.vel), f = qrot(p.q, [0, 0, 1]), low = world.height(p.pos[0], p.pos[2]) < 0 && p.pos[1] < 12 && V > 40;
    renderer.updateFx(dt, { pos: p.pos, nose: [p.pos[0] + f[0] * p.spec.len * .5, p.pos[1] + f[1] * p.spec.len * .5, p.pos[2] + f[2] * p.spec.len * .5], wake: p.onWater ? clamp(V / 30, .08, 1) : low ? .35 * (1 - p.pos[1] / 12) : 0 });
    if (S.mode === 'rings' && !p.crashed) ringStep(old, dt);
    if (S.mode === 'training') lessonStep(dt);
    if (S.mode === 'explore' && S.explore.target) { const t = S.explore.target; if (Math.hypot(t.x - p.pos[0], t.z - p.pos[2]) < 600) { t.found = true; S.explore.found.add(t.name); store.set('found-' + S.explore.map, [...S.explore.found]); audio.event('good'); ui.toast('Discovered: ' + t.name); nextPlace(); } }
    if (!S.over) {
      if (p.crashed && crashT > 2.8) { S.over = true; ui.crash(S.crashWhy || 'The aircraft was destroyed'); }
      else if (p.ditched && V < 3) { S.over = true; ui.crash('Ditched: the aircraft is down in the water'); }
      else if (S.mode === 'landing' && touch && !p.crashed && (Math.hypot(p.vel[0], p.vel[2]) < (S.cfg.challenge.water ? 6 : 12) || S.time - touch.at > 25)) { S.over = true; S.result = scoreLanding(); ui.result(S.result); }
    }
  };

  // ---- cameras ----
  function camera(dt, aspect) {
    const p = S.plane, spec = p.spec, m = renderer.model(S.cfg.plane), a = attitude(p.q), L = Math.max(spec.len, spec.b * .8);
    const vfov = d => 2 * Math.atan(Math.tan(d * DEG / 2) * clamp(1.35 / aspect, 1, 1.6));
    const k = 1 - Math.exp(-dt * 5);
    const level = M.norm([a.f[0], a.f[1] * (spec.layout === 'fighter' ? 1 : .6), a.f[2]]);
    if (S.camera !== prevCam) { prevCam = S.camera; camDir = level.slice(); renderer.resetHistory(); }
    camDir = M.norm([0, 1, 2].map(i => camDir[i] + (level[i] - camDir[i]) * k));
    camBank += (a.bank - camBank) * k;
    let pos, target, up = [0, 1, 0], fov = vfov(56), inside = null;
    if (S.camera === 'chase') {
      const dist = L * 1.25 + 9, high = L * .18 + 3;
      pos = [p.pos[0] - camDir[0] * dist, p.pos[1] - camDir[1] * dist + high, p.pos[2] - camDir[2] * dist];
      target = [p.pos[0] + camDir[0] * L * .6, p.pos[1] + camDir[1] * L * .6 + high * .35, p.pos[2] + camDir[2] * L * .6];
      const right = M.norm(M.cross(camDir, [0, 1, 0])), r = camBank * .3; up = [right[0] * Math.sin(r), Math.cos(r), right[2] * Math.sin(r)];
    } else if (S.camera === 'cockpit' || S.camera === 'pilot' || S.camera === 'cabin') {
      const eye = S.camera === 'cabin' ? m.info.cabin : m.info.eye, panel = S.camera === 'cockpit';
      fov = vfov(panel ? 68 : 62); inside = S.camera === 'cabin' ? 'cabin' : 'cockpit';
      pos = local(eye);
      const yaw = S.look.yaw + (S.camera === 'cabin' ? 1.35 : 0), pitch = S.look.pitch - (panel ? fov * .13 : S.camera === 'cabin' ? .12 : .03);
      const d = qrot(p.q, [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)]);
      target = [pos[0] + d[0] * 100, pos[1] + d[1] * 100, pos[2] + d[2] * 100]; up = a.u;
    } else {
      const o = S.orbit, h = a.heading, fwd = [-Math.sin(h), 0, Math.cos(h)];
      let yaw, pitch, dist = (L * 1.35 + 7) * o.dist;
      if (S.camera === 'side') { yaw = h + Math.PI / 2; pitch = .06; dist = (L * 1.15 + 6) * o.dist; }
      else if (S.camera === 'front') { yaw = h + Math.PI - .18; pitch = .08; dist = (L * 1.1 + 8) * o.dist; }
      else { yaw = h + o.yaw; pitch = o.pitch; }
      const back = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
      const c = [p.pos[0] + fwd[0] * o.pan[1] - fwd[2] * o.pan[0], p.pos[1], p.pos[2] + fwd[2] * o.pan[1] + fwd[0] * o.pan[0]];
      pos = [c[0] + back[0] * dist, c[1] + back[1] * dist, c[2] + back[2] * dist]; target = c;
    }
    if (!inside) pos[1] = Math.max(pos[1], groundAt(pos[0], pos[2]) + (p.crashed ? L * .5 + 14 : 1.8)); // look down on a wreck, over the trees
    else pos[1] = Math.max(pos[1], .4);
    return { pos, target, up, fov, inside };
  }

  S.view = function (dt, aspect) {
    const p = S.plane, cam = camera(dt, aspect), m = renderer.model(S.cfg.plane), mm = matrix(p.pos, p.q), night = renderer.night, f = qrot(p.q, [0, 0, 1]);
    const lightsOn = S.lights ?? (p.gearPos > .5 && (night > .15 || weather.now.overcast > .7));
    const nav = [], L = m.info.lights;
    const add = (v, col, type, phase = 0) => { if (!v) return; const w = local(v); nav.push([w[0], w[1], w[2], phase, ...col, type]); };
    if (!cam.inside) {
      if (!lost.wingL) { add(L.left, [1.4, .03, .02], 1); add(L.left, [2, 2, 2.2], 2, 0); }
      if (!lost.wingR) { add(L.right, [.03, 1.3, .25], 1); add(L.right, [2, 2, 2.2], 2, 0); }
      if (!lost.tail) add(L.tail, [1, 1, 1], 1);
      add(L.beacon, [2, .05, .02], 3, 2);
      if (lightsOn) add(L.land, [2.2, 2.1, 1.8], .6);
    }
    for (const d of debris) d.matrix = matrix(d.pos, d.q);
    const view = {
      cam, weather: weather.now, hour: S.hour, sunAz: S.sunAz, flash: weather.flash, rings: S.mode === 'rings' ? { next: S.ring } : null, marker: S.marker,
      planes: [{ id: S.cfg.plane, matrix: mm, prevMatrix, own: true, inside: cam.inside, state: { flap: p.flapPos / p.spec.flaps, ail: p.ail, elev: p.elev, rud: p.rud, gear: p.gearPos, rpm: p.rpm, propAngle, damage: p.damage, crashed: p.crashed } }],
      debris: debris.map(d => ({ id: d.id, part: d.part, matrix: d.matrix, state: { flap: 0, ail: 0, elev: 0, rud: 0, gear: 1, rpm: 0, propAngle: 0 } })),
      navLights: nav, landLight: { on: lightsOn && !p.crashed ? 1 : 0, pos: local(L.land || [0, -1, p.spec.len * .3]), dir: M.norm([f[0], f[1] - .07, f[2]]) },
      blur: cam.inside ? 0 : .35, hurt: p.crashed ? Math.max(0, .6 - crashT) : 0,
    };
    prevMatrix = mm;
    return view;
  };
  S.cycleCamera = () => { S.camera = S.cameras[(S.cameras.indexOf(S.camera) + 1) % S.cameras.length]; S.look = { yaw: 0, pitch: 0 }; return S.camera; };
  S.restart = () => S.cfg && S.load(S.cfg);
  S.debris = () => debris;
  return S;
}
