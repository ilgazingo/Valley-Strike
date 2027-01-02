// Gameplay, controls and camera. Frozen after the baseline.
export const COURSE = { a: 1500, b: 3300, alt: 230, rings: 12 };
export function coursePoint(t) { // t in radians; counter-clockwise loop over the lake
  return [COURSE.a * Math.cos(t), COURSE.alt + 70 * Math.sin(t * 3), COURSE.b * Math.sin(t)];
}
export const RINGS = Array.from({ length: COURSE.rings }, (_, i) => {
  const t = (i + 0.5) / COURSE.rings * Math.PI * 2, p = coursePoint(t), q = coursePoint(t + 0.01);
  const d = [q[0]-p[0], 0, q[2]-p[2]], l = Math.hypot(...d);
  return { p, dir: [d[0]/l, 0, d[2]/l], t };
});
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export function createGame(heightAt) {
  const keys = new Set(), events = [];
  const g = { keys, events, pos: [0,0,0], yaw: 0, pitch: 0, roll: 0, speed: 190, throttle: 0.55,
    ring: 0, score: 0, lapTime: 0, best: 0, crashed: 0, started: false, paused: false, camMode: 0,
    time: 0, auto: true, autoT: 0, vel: [0,0,0], cam: { pos: [0,0,0], target: [0,0,0], up: [0,1,0] } };
  const fwd = () => [Math.sin(g.yaw)*Math.cos(g.pitch), Math.sin(g.pitch), Math.cos(g.yaw)*Math.cos(g.pitch)];
  g.forward = fwd;
  g.place = (t) => {
    const p = coursePoint(t), q = coursePoint(t + 0.01);
    g.pos = p.slice(); g.yaw = Math.atan2(q[0]-p[0], q[2]-p[2]); g.pitch = 0; g.roll = 0; g.autoT = t; g.camInit = false;
  };
  g.restart = () => { g.ring = 3; g.score = 0; g.lapTime = 0; g.speed = 190; g.crashed = 0; g.place(RINGS[2].t + 0.05); };
  g.restart();
  g.start = () => { if (!g.started) { g.started = true; g.auto = false; g.restart(); events.push('start'); } };
  g.update = (dt) => {
    if (g.paused) return;
    g.time += dt;
    const k = (...n) => n.some(c => keys.has(c)) ? 1 : 0;
    const old = g.pos.slice();
    if (g.crashed > 0) {
      g.crashed -= dt;
      if (g.crashed <= 0) { g.place(RINGS[(g.ring + COURSE.rings - 1) % COURSE.rings].t); g.speed = 180; }
    } else if (g.auto) {
      g.autoT += dt * g.speed / Math.hypot(COURSE.a*Math.sin(g.autoT), COURSE.b*Math.cos(g.autoT));
      const p = coursePoint(g.autoT), q = coursePoint(g.autoT + 0.02);
      const yaw = Math.atan2(q[0]-p[0], q[2]-p[2]);
      let dy = Math.atan2(Math.sin(yaw-g.yaw), Math.cos(yaw-g.yaw));
      g.roll += (clamp(-dy/Math.max(dt,1e-3)*0.9, -1.1, 1.1) - g.roll) * Math.min(1, dt*2);
      g.yaw = yaw; g.pos = p; g.pitch = Math.atan2(q[1]-p[1], Math.hypot(q[0]-p[0], q[2]-p[2]));
    } else {
      const rollIn = k('ArrowRight','KeyD') - k('ArrowLeft','KeyA');
      const pitchIn = k('ArrowDown','KeyS') - k('ArrowUp','KeyW'); // down = pull up
      const rudder = k('KeyE') - k('KeyQ');
      g.roll += (rollIn * 1.25 - g.roll) * Math.min(1, dt * 3.2);
      if (pitchIn) g.pitch += pitchIn * 0.75 * dt; else g.pitch += (0 - g.pitch) * Math.min(1, dt * 0.9);
      g.pitch = clamp(g.pitch, -1.05, 1.05);
      g.yaw -= (Math.sin(g.roll) * 0.72 + rudder * 0.3) * dt; // yaw decreases = right turn
      const boost = k('ShiftLeft','ShiftRight','Space'), brake = k('ControlLeft','KeyZ','KeyX');
      g.throttle += ((boost ? 1 : brake ? 0.1 : 0.55) - g.throttle) * Math.min(1, dt * 2);
      const want = 80 + g.throttle * 300;
      g.speed += (want - g.speed) * Math.min(1, dt * 0.6) - Math.sin(g.pitch) * 40 * dt;
      const f = fwd();
      for (let i = 0; i < 3; i++) g.pos[i] += f[i] * g.speed * dt;
      // gentle push back into the valley
      const r = Math.hypot(g.pos[0]/6000, g.pos[2]/7000);
      if (r > 1) { const to = Math.atan2(-g.pos[0], -g.pos[2]); g.yaw += Math.atan2(Math.sin(to-g.yaw), Math.cos(to-g.yaw)) * dt * (r-1) * 4; }
      if (g.pos[1] > 3400) g.pitch -= dt * 1.5;
      const ground = Math.max(0, heightAt(g.pos[0], g.pos[2]));
      if (g.pos[1] < ground + 4) { g.crashed = 2.2; g.pos[1] = ground + 4; events.push(ground <= 0 ? 'splash' : 'crash'); }
      g.lapTime += dt;
      const R = RINGS[g.ring];
      const s0 = (old[0]-R.p[0])*R.dir[0] + (old[2]-R.p[2])*R.dir[2], s1 = (g.pos[0]-R.p[0])*R.dir[0] + (g.pos[2]-R.p[2])*R.dir[2];
      if (s0 < 0 && s1 >= 0 && Math.hypot(g.pos[0]-R.p[0], g.pos[2]-R.p[2]) < 700) {
        const hit = Math.hypot(g.pos[0]-R.p[0], g.pos[1]-R.p[1], g.pos[2]-R.p[2]) < 48;
        if (hit) { g.score += 100; events.push('ring'); } else events.push('miss');
        g.ring = (g.ring + 1) % COURSE.rings;
        if (g.ring === 0) { if (!g.best || g.lapTime < g.best) g.best = g.lapTime; g.lapTime = 0; }
      }
    }
    g.vel = g.pos.map((v, i) => (v - old[i]) / Math.max(dt, 1e-4));
    if (Math.hypot(...g.vel) > 2000) g.vel = fwd().map(v => v * g.speed);
    updateCamera(dt);
  };
  function updateCamera(dt) {
    const f = fwd(), dist = g.camMode === 1 ? 55 : 27, high = g.camMode === 1 ? 14 : 6.2;
    const want = [-f[0]*dist, -f[1]*dist + high, -f[2]*dist];
    if (!g.camInit) { g.camOff = want.slice(); g.camRoll = g.roll * 0.35; g.camInit = true; }
    const a = 1 - Math.exp(-dt * 6);
    for (let i = 0; i < 3; i++) g.camOff[i] += (want[i] - g.camOff[i]) * a;
    g.camRoll += (g.roll * 0.35 - g.camRoll) * a;
    const pos = g.pos.map((v, i) => v + g.camOff[i]);
    pos[1] = Math.max(pos[1], Math.max(0, heightAt(pos[0], pos[2])) + 3);
    const target = [g.pos[0] + f[0]*14, g.pos[1] + f[1]*14 + 2.2, g.pos[2] + f[2]*14];
    const right = [-Math.cos(g.yaw), 0, Math.sin(g.yaw)], s = Math.sin(g.camRoll), c = Math.cos(g.camRoll);
    g.cam = { pos, target, up: [right[0]*s, c, right[2]*s] };
  }
  updateCamera(0);
  addEventListener('keydown', e => {
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    keys.add(e.code);
    if (e.code === 'Enter') g.started ? g.restart() : g.start();
    if (e.code === 'KeyC') g.camMode ^= 1;
    if (e.code === 'KeyP') g.paused = !g.paused;
    if (e.code === 'KeyM') events.push('mute');
  });
  addEventListener('keyup', e => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());
  return g;
}
