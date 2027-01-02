// Rigid body flight model. Body axes: x = left wing, y = up, z = nose.
const G = 9.81, RAD = Math.PI / 180;
export const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const qrot = (q, v) => { const [x, y, z, w] = q, [a, b, c] = v, tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a);
  return [a + w * tx + y * tz - z * ty, b + w * ty + z * tx - x * tz, c + w * tz + x * ty - y * tx]; };
export const qinv = q => [-q[0], -q[1], -q[2], q[3]];
export const qmul = (a, b) => [a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1], a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0], a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3], a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];
export const qaxis = (ax, ang) => { const s = Math.sin(ang / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)]; };
export function attitude(q) { // heading (0 = +z, positive clockwise seen from above), pitch, bank (positive = right wing down)
  const f = qrot(q, [0, 0, 1]), l = qrot(q, [1, 0, 0]), u = qrot(q, [0, 1, 0]);
  return { heading: Math.atan2(-f[0], f[2]), pitch: Math.asin(clamp(f[1], -1, 1)), bank: Math.atan2(l[1], u[1]), f, l, u };
}
export const fromAttitude = (heading, pitch = 0, bank = 0) => qmul(qmul(qaxis([0, 1, 0], -heading), qaxis([1, 0, 0], -pitch)), qaxis([0, 0, 1], bank));
export const density = h => 1.225 * Math.exp(-Math.max(0, h) / 8500);

export function geometry(spec) {
  const L = spec.len, h = spec.gearH, track = Math.max(1.1, spec.b * (spec.layout === 'airliner' ? .11 : .12));
  const gear = [
    { id: 'nose', p: [0, -h, .32 * L], share: .14, steer: true },
    { id: 'left', p: [track, -h, -.045 * L], share: .43 },
    { id: 'right', p: [-track, -h, -.045 * L], share: .43 }];
  const high = spec.layout === 'highwing' || spec.layout === 'turboprop';
  const wy = high ? h * .45 : -h * .12;
  const hull = [
    { part: 'fuselage', p: [0, -h * .12, .5 * L] }, { part: 'tail', p: [0, -h * .05, -.46 * L] }, { part: 'tail', p: [0, h * 1.1, -.45 * L] },
    { part: 'wingL', p: [spec.b / 2, wy, -.08 * L] }, { part: 'wingR', p: [-spec.b / 2, wy, -.08 * L] },
    { part: 'belly', p: [0, -h * .55, .12 * L] }, { part: 'belly', p: [0, -h * .55, -.18 * L] }, { part: 'fuselage', p: [0, h * .5, .2 * L] }];
  const engines = spec.n === 2 && spec.type !== 'fighter' && spec.layout !== 'bizjet'
    ? [[spec.b * .17, wy - (high ? 0 : h * .25), .04 * L], [-spec.b * .17, wy - (high ? 0 : h * .25), .04 * L]]
    : spec.n === 2 ? [[spec.b * .08, 0, -.3 * L], [-spec.b * .08, 0, -.3 * L]] : [[0, 0, .45 * L]];
  const floats = [];
  if (spec.floats) for (const x of [1.9, -1.9]) for (const z of [3.6, 0, -2.8]) floats.push([x, -h, z]);
  return { gear, hull, engines, floats };
}

export function createPlane(spec) {
  const g = geometry(spec), L = spec.len;
  const Iroll = (spec.mass + spec.fuel) * (.13 * spec.b) ** 2, Ipitch = (spec.mass + spec.fuel) * (.2 * L) ** 2;
  return {
    spec, geo: g, pos: [0, 100, 0], vel: [0, 0, 0], q: [0, 0, 0, 1], w: [0, 0, 0], I: [Ipitch, Iroll + Ipitch * .95, Iroll],
    throttle: 0, rpm: 0, flap: 0, flapPos: 0, gearDown: true, gearPos: 1, brake: 0, parking: false, trim: 0,
    fuel: spec.fuel, elev: 0, ail: 0, rud: 0, onGround: false, onWater: false, alpha: 0, beta: 0, ias: 0, vs: 0, gload: 1, stalled: false, stallWarn: false,
    damage: { wingL: 0, wingR: 0, tail: 0, fuselage: 0, gear: { nose: 0, left: 0, right: 0 }, engines: g.engines.map(() => 0) },
    crashed: false, ditched: false, sinkT: 0, events: [], airTime: 0, touchdown: null, contacts: {}
  };
}
export const totalMass = p => p.spec.mass + p.fuel;

export function thrustPer(p, V, rho) {
  const s = p.spec, sr = rho / 1.225;
  if (s.type === 'fan' || s.type === 'fighter') {
    let T = s.thrust * p.rpm * Math.pow(sr, .7) * (1 - .32 * Math.min(V / 340, 1));
    if (s.ab) T *= .9 * Math.min(1, 1 / .85) + (p.rpm > .85 ? s.ab * (p.rpm - .85) / .15 : 0) + .1;
    return T;
  }
  return Math.min(s.static, s.power * .8 / Math.max(V, 1)) * p.rpm * sr;
}
export function liftCoef(spec, alpha, flap) {
  const as = (spec.stall - 2.5 * flap) * RAD, s = smooth(as, as + 5 * RAD, Math.abs(alpha));
  const lin = spec.cl0 + spec.flapCl * flap + spec.cla * alpha;
  return { cl: lin * (1 - s) + 1.7 * Math.sin(alpha) * Math.cos(alpha) * s, s, as };
}
// trimmed level flight at a given speed: returns angle of attack, elevator trim and throttle
export function trimFor(spec, mass, V, alt, flap = 0) {
  const rho = density(alt), q = .5 * rho * V * V;
  const cl = mass * G / (q * spec.S);
  const alpha = clamp((cl - spec.cl0 - spec.flapCl * flap) / spec.cla, -.1, (spec.stall - 3) * RAD);
  const drag = q * spec.S * (spec.cd0 + spec.k * cl * cl + .055 * flap);
  const probe = { spec, rpm: 1 };
  let rpm = 1; for (let i = 0; i < 24; i++) { probe.rpm = rpm; const T = thrustPer(probe, V, rho) * spec.n; rpm = clamp(rpm + (drag - T) / Math.max(1, T / Math.max(rpm, .1)) * .7, .05, 1); }
  return { alpha, trim: clamp((-.05 + 1.0 * alpha + .04 * flap) / spec.cmde, -1, 1), throttle: rpm };
}

function addDamage(p, part, amount, why) {
  const d = p.damage;
  if (part === 'belly') part = 'fuselage';
  const before = part.startsWith('engine') ? d.engines[+part.slice(6)] : part.startsWith('gear:') ? d.gear[part.slice(5)] : d[part];
  if (before >= 1) return;
  const after = Math.min(1, before + amount);
  if (part.startsWith('engine')) d.engines[+part.slice(6)] = after; else if (part.startsWith('gear:')) d.gear[part.slice(5)] = after; else d[part] = after;
  if (before < .5 && after >= .5) p.events.push({ type: 'broke', part, why });
  else if (amount > .05) p.events.push({ type: 'hit', part, why });
}
export function crash(p, why) { if (!p.crashed) { p.crashed = true; p.events.push({ type: 'crash', why }); p.damage.engines.fill(1); } }

/* env: { ground(x,z) -> height (negative = under water), water: {level(x,z,t)}, wind(pos,t) -> [x,y,z], frozen(x,z), obstacle(pos) -> bool, time }
   input: { pitch, roll, yaw (-1..1, pitch + = nose up, roll + = right, yaw + = right), throttle 0..1, brake 0..1, simple: bool } */
export function step(p, input, env, dt) {
  const s = p.spec, mass = totalMass(p), rho = density(p.pos[1]);
  p.throttle = clamp(input.throttle, 0, 1);
  const alive = p.damage.engines.filter(e => e < .5).length;
  const target = p.fuel > 0 && alive && !p.crashed ? (s.type === 'piston' || s.type === 'turboprop' ? .08 + .92 * p.throttle : .05 + .95 * p.throttle) : 0;
  p.rpm += (target - p.rpm) * Math.min(1, dt / s.spool);
  p.flapPos += clamp(p.flap - p.flapPos, -dt * .18, dt * .18);
  const gearTarget = s.retract ? (p.gearDown ? 1 : 0) : 1;
  p.gearPos += clamp(gearTarget - p.gearPos, -dt * .22, dt * .22);
  const flap = p.flapPos / s.flaps;

  const wind = env.wind ? env.wind(p.pos, env.time) : [0, 0, 0];
  const inv = qinv(p.q), rel = [p.vel[0] - wind[0], p.vel[1] - wind[1], p.vel[2] - wind[2]], vb = qrot(inv, rel);
  const V = Math.hypot(...vb), Vs = Math.max(V, 12);
  const alpha = V > 1 ? Math.atan2(-vb[1], vb[2]) : 0, beta = V > 1 ? Math.asin(clamp(-vb[0] / V, -1, 1)) : 0;
  p.alpha = alpha; p.beta = beta; p.ias = V * Math.sqrt(rho / 1.225);
  const qbar = .5 * rho * V * V, qS = qbar * s.S;
  const att = attitude(p.q), P = p.w[2], Q = -p.w[0], R = -p.w[1];
  const { cl, s: stallF, as } = liftCoef(s, alpha, flap);
  p.stalled = stallF > .5 && V > 8 && !p.onGround && !p.onWater;
  p.stallWarn = Math.abs(alpha) > as * .86 && V > 8 && !p.onGround && !p.onWater;

  // ---- pilot input to control surfaces ----
  let de, da, dr = input.yaw || 0;
  if (input.simple) {
    // fly-by-wire style assist: stick asks for attitude, computer works the surfaces
    const gnd = p.onGround || p.onWater;
    let wantBank = (input.roll || 0) * s.maxBank * RAD;
    da = gnd ? 0 : clamp((wantBank - att.bank) * 2.6 - P * 1.1, -1, 1);
    const turnQ = gnd ? 0 : G / Math.max(V, 20) * Math.abs(Math.sin(att.bank) * Math.tan(clamp(att.bank, -1.1, 1.1)));
    if (Math.abs(input.pitch) > .02) p.hold = att.pitch;
    let wantQ = Math.abs(input.pitch) > .02 ? input.pitch * (s.type === 'fighter' ? .65 : .2) + turnQ : clamp(((p.hold ?? att.pitch) - att.pitch) * 1.2, -.12, .12) + turnQ;
    if (s.type !== 'fighter') { // attitude protection
      const top = (s.layout === 'airliner' ? 17 : 24) * RAD, bottom = -25 * RAD;
      wantQ = clamp(wantQ, (bottom - att.pitch) * .8, (top - att.pitch) * .8 + turnQ);
      p.hold = clamp(p.hold ?? att.pitch, bottom, top);
    }
    // assisted controls keep the tail off the runway while rotating
    const tailMax = Math.atan(.95 * s.gearH / (.415 * s.len)) - 2.4 * RAD, low = gnd || (p.agl ?? 99) < s.gearH * 2;
    if (gnd) { de = (input.pitch || 0) * .9; if (att.pitch > tailMax - 1 * RAD) de = Math.min(de, clamp((tailMax - att.pitch) * 8 - Q * 5 + p.trim, -1, 1)); p.hold = att.pitch; p.autoTrim = p.trim; }
    else {
      p.autoTrim = clamp((p.autoTrim ?? p.trim) + (wantQ - Q) * dt * 1.6, -.6, .8);
      if (low) wantQ = Math.min(wantQ, .16);
      de = clamp(p.autoTrim + (wantQ - Q) * 2.2, -1, 1);
      if (low && att.pitch > tailMax - 1 * RAD) { de = Math.min(de, clamp((tailMax - att.pitch) * 8 - Q * 5 + p.trim, -1, 1)); p.hold = Math.min(p.hold ?? att.pitch, tailMax); p.autoTrim = Math.min(p.autoTrim, p.trim + .1); }
      if (alpha > as * .8) { de = Math.min(de, p.trim + .1 - (alpha - as * .8) * 9); p.autoTrim = Math.min(p.autoTrim, de + .05); p.hold = Math.min(p.hold, att.pitch - .02); }
    }
    dr = clamp((input.yaw || 0) + (gnd ? 0 : beta * 2.5), -1, 1);
  } else {
    p.autoTrim = undefined;
    const auth = s.type === 'fighter' ? 1 : clamp((1.7 * s.vr / Math.max(p.ias, 1)) ** 2, .22, 1); // control forces grow with speed
    de = clamp((input.pitch || 0) * .8 * auth + p.trim, -1, 1); da = input.roll || 0;
  }
  p.elev += clamp(de - p.elev, -dt * 4, dt * 4); p.ail += clamp(da - p.ail, -dt * 5, dt * 5); p.rud += clamp(dr - p.rud, -dt * 4, dt * 4);

  // ---- aerodynamic forces (body axes) ----
  const d = p.damage, wingLoss = (d.wingL + d.wingR) * .5;
  const F = [0, 0, 0], T = [0, 0, 0];
  if (V > .5) {
    const n = Math.hypot(vb[1], vb[2]) || 1, lift = qS * cl * (1 - wingLoss * .55);
    const mach = V / 320;
    const cd = s.cd0 + s.k * cl * cl + stallF * 1.1 * Math.sin(alpha) ** 2 + .11 * flap ** 2 + (s.retract ? p.gearPos * .018 : 0) + beta * beta * .6 + wingLoss * .05 + d.fuselage * .03 + Math.max(0, mach - .82) ** 2 * (s.type === 'fighter' ? .4 : 4) + (input.brake && !p.onGround ? .045 : 0);
    const drag = qS * cd;
    F[1] += lift * vb[2] / n; F[2] += -lift * vb[1] / n;
    for (let i = 0; i < 3; i++) F[i] -= drag * vb[i] / V;
    F[0] += qS * .9 * beta;
    // ---- aerodynamic moments ----
    const tail = 1 - .75 * d.tail, hb = s.b / (2 * Vs), hc = s.c / (2 * Vs);
    const gust = env.gust ? env.gust(p.pos, env.time) : [0, 0, 0];
    let Cm = (.05 - 1.0 * alpha - .04 * flap) * (1 - .6 * d.tail) - (mass > 30000 ? 27 : 16) * Q * hc + s.cmde * p.elev * tail * (1 - .55 * stallF) - stallF * Math.sign(alpha) * (.2 + .9 * Math.max(0, Math.abs(alpha) - as)) + gust[0];
    let Cl = -.5 * P * hb + .5 * s.rollK * p.ail * (1 - stallF * .7) - .07 * beta + .06 * R * hb + gust[2];
    Cl += (d.wingL - d.wingR) * -cl * .09;           // the good wing lifts the damaged side down
    if (stallF > .2) Cl += stallF * (.035 * Math.sin(env.time * 2.3) + .09 * beta + .5 * R * hb);
    let Cn = .09 * beta * (1 - .5 * d.tail) - .16 * R * hb + .055 * p.rud * tail - .006 * p.ail * cl + gust[1];
    T[2] += qS * s.b * Cl; T[0] -= qS * s.c * Cm; T[1] -= qS * s.b * Cn;
  }
  // ---- thrust, with yaw from uneven engines ----
  const tp = thrustPer(p, V, rho);
  p.geo.engines.forEach((e, i) => {
    if (d.engines[i] >= .5) return;
    const th = tp * (1 - d.engines[i] * .6); F[2] += th; T[1] += e[0] * th * (p.spec.type === 'fighter' ? .2 : .6);
  });
  if (s.n === 1 && s.type === 'piston' && !p.onGround && !p.onWater) T[2] -= tp * s.b * .0012; // propeller torque

  const Fw = qrot(p.q, F); Fw[1] -= mass * G;
  const Tw = [0, 0, 0]; // world torque from contacts
  contacts(p, env, dt, input, Fw, Tw, V);

  const Tc = qrot(inv, Tw); for (let i = 0; i < 3; i++) T[i] += Tc[i];
  const acc = [Fw[0] / mass, Fw[1] / mass, Fw[2] / mass];
  const up = qrot(p.q, [0, 1, 0]);
  p.gload = (acc[0] * up[0] + (acc[1] + G) * up[1] + acc[2] * up[2]) / G;
  for (let i = 0; i < 3; i++) { p.vel[i] += acc[i] * dt; p.pos[i] += p.vel[i] * dt; }
  const I = p.I, w = p.w;
  const gy = [w[1] * I[2] * w[2] - w[2] * I[1] * w[1], w[2] * I[0] * w[0] - w[0] * I[2] * w[2], w[0] * I[1] * w[1] - w[1] * I[0] * w[0]];
  for (let i = 0; i < 3; i++) w[i] = clamp(w[i] + (T[i] - gy[i]) / I[i] * dt, -5, 5);
  const wl = Math.hypot(...w);
  if (wl > 1e-6) { p.q = qmul(p.q, qaxis([w[0] / wl, w[1] / wl, w[2] / wl], wl * dt)); const n = Math.hypot(...p.q); p.q = p.q.map(v => v / n); }
  if (p.crashed && (p.onGround || p.onWater)) { const k = Math.exp(-dt * .9); p.vel[0] *= k; p.vel[2] *= k; } // wreckage digs in
  p.vs = p.vel[1];
  p.agl = p.pos[1] - Math.max(0, env.ground(p.pos[0], p.pos[2]));
  // fuel
  if (p.rpm > 0 && !p.crashed) {
    const flow = s.type === 'fan' ? tp * alive * 1.6e-5 : s.type === 'fighter' ? tp * alive * (p.rpm > .85 ? 4.5e-5 : 2.2e-5) : s.power * alive * p.rpm * 8.5e-8;
    p.fuel = Math.max(0, p.fuel - flow * dt);
    if (p.fuel === 0) p.events.push({ type: 'fuel' });
  }
  if (!p.onGround && !p.onWater) p.airTime += dt;
  if (p.gload > (s.type === 'fighter' ? 11 : s.layout === 'airliner' ? 4.5 : 6.5) && V > 30) { addDamage(p, 'wingL', dt * 1.5, 'overstress'); addDamage(p, 'wingR', dt, 'overstress'); }
  if (!isFinite(p.pos[1] + p.q[3])) { p.pos = [0, 500, 0]; p.vel = [0, 0, 0]; p.q = [0, 0, 0, 1]; p.w = [0, 0, 0]; }
}

function applyAt(p, rw, f, Fw, Tw) {
  for (let i = 0; i < 3; i++) Fw[i] += f[i];
  Tw[0] += rw[1] * f[2] - rw[2] * f[1]; Tw[1] += rw[2] * f[0] - rw[0] * f[2]; Tw[2] += rw[0] * f[1] - rw[1] * f[0];
}
function contacts(p, env, dt, input, Fw, Tw, V) {
  const s = p.spec, mass = totalMass(p), wW = qrot(p.q, p.w), was = p.onGround || p.onWater;
  let ground = false, water = false;
  const pointVel = r => [p.vel[0] + wW[1] * r[2] - wW[2] * r[1], p.vel[1] + wW[2] * r[0] - wW[0] * r[2], p.vel[2] + wW[0] * r[1] - wW[1] * r[0]];
  const probe = local => {
    const r = qrot(p.q, local), x = p.pos[0] + r[0], y = p.pos[1] + r[1], z = p.pos[2] + r[2];
    let h = env.ground(x, z), wet = false;
    if (h < 0) { if (env.frozen && env.frozen(x, z)) h = 0; else { wet = true; h = env.water ? env.water.level(x, z, env.time) : 0; } }
    return { r, x, y, z, depth: h - y, wet, v: null };
  };
  const touched = (kind, sink, wet, x, z) => {
    if (was || p.airTime < 1.5 || p.crashed) return;
    if (!p.touchdown || env.time - p.touchdown.time > 4) {
      const a = attitude(p.q);
      p.touchdown = { time: env.time, sink, x, z, speed: Math.hypot(p.vel[0], p.vel[2]), heading: a.heading, bank: a.bank, water: wet, pos: p.pos.slice() };
      p.events.push({ type: 'touchdown', sink, water: wet });
    }
  };
  const groundForce = (c, v, k, share, rollDir, muRoll, muSide) => {
    const n = [0, 1, 0]; const cdamp = 1.5 * Math.sqrt(k * mass * share);
    const N = Math.max(0, k * Math.min(c.depth, 1.2) - cdamp * v[1]);
    const lat = [rollDir[2], 0, -rollDir[0]];
    const vr = v[0] * rollDir[0] + v[2] * rollDir[2], vl = v[0] * lat[0] + v[2] * lat[2];
    const lim = mass * share / dt * .25;
    const fr = -Math.sign(vr) * Math.min(Math.abs(vr) * lim, muRoll * N), fl = -Math.sign(vl) * Math.min(Math.abs(vl) * lim, muSide * N);
    const f = [rollDir[0] * fr + lat[0] * fl, N, rollDir[2] * fr + lat[2] * fl];
    applyAt(p, [c.r[0], c.r[1] * .55, c.r[2]], f, Fw, Tw);
  };
  const fwd = qrot(p.q, [0, 0, 1]); const fl = Math.hypot(fwd[0], fwd[2]) || 1; const heading = [fwd[0] / fl, 0, fwd[2] / fl];
  // ---- wheels ----
  if (!s.floats && p.gearPos > .9) for (const leg of p.geo.gear) {
    if (p.damage.gear[leg.id] >= .5) continue;
    const c = probe(leg.p); if (c.depth <= 0 || c.wet) { p.contacts[leg.id] = false; continue; }
    const v = pointVel(c.r), sink = -v[1];
    if (!p.contacts[leg.id]) {
      p.contacts[leg.id] = true;
      if (sink > 3.8 && p.airTime > 1) addDamage(p, 'gear:' + leg.id, (sink - 3.4) * .28, 'hard landing');
      if (sink > 9) { crash(p, 'hit the ground too hard'); addDamage(p, 'fuselage', .8); addDamage(p, leg.id === 'right' ? 'wingR' : 'wingL', .7); }
      else if (sink > 5.5) addDamage(p, leg.id === 'right' ? 'wingR' : 'wingL', (sink - 5) * .12, 'hard landing');
    }
    ground = true; touched('gear', sink, false, c.x, c.z);
    let dir = heading;
    if (leg.steer) { const a = -(input.yaw || 0) * .6 / (1 + Math.hypot(p.vel[0], p.vel[2]) / 14), cs = Math.cos(a), sn = Math.sin(a); dir = [heading[0] * cs + heading[2] * sn, 0, -heading[0] * sn + heading[2] * cs]; }
    const brake = p.parking ? 1 : (input.brake || 0);
    groundForce(c, v, mass * G * leg.share / .16, leg.share, dir, .018 + (leg.steer ? 0 : brake * .5), .75);
  }
  // ---- floats ----
  if (s.floats) {
    let n = 0, sumDepth = 0, wetAny = false;
    for (const f of p.geo.floats) {
      const c = probe(f); if (c.depth <= 0) continue;
      const v = pointVel(c.r), sink = -v[1], broken = p.damage.gear[f[0] > 0 ? 'left' : 'right'] >= .5;
      if (!was && !p.contacts['f' + f] && p.airTime > 1) {
        if (sink > 4.2) addDamage(p, 'gear:' + (f[0] > 0 ? 'left' : 'right'), (sink - 3.6) * .3, 'hard alighting');
        if (sink > 8.5) { crash(p, c.wet ? 'slammed into the water' : 'hit the ground too hard'); addDamage(p, 'fuselage', .7); }
        p.contacts['f' + f] = true;
      }
      touched('float', sink, c.wet, c.x, c.z);
      if (c.wet) {
        water = true; wetAny = true; n++;
        const k = mass * G / 6 / .34, up = Math.max(0, k * Math.min(c.depth, 1.1) * (broken ? .35 : 1) - 1.3 * Math.sqrt(k * mass / 6) * v[1]);
        applyAt(p, c.r, [0, up, 0], Fw, Tw);
        const lat = [heading[2], 0, -heading[0]], vl = v[0] * lat[0] + v[2] * lat[2], vr = v[0] * heading[0] + v[2] * heading[2];
        const spd = Math.abs(vr), hump = smooth(0, 8, spd) / (1 + Math.max(0, spd - 10) / 14);
        const fr = -Math.sign(vr) * mass * G * (.13 * hump + Math.min(spd, 3) * .012) / 6, fs = -clamp(vl * mass * .9 / 6, -mass, mass);
        applyAt(p, [c.r[0], c.r[1] * .25, c.r[2]], [heading[0] * fr + lat[0] * fs, 0, heading[2] * fr + lat[2] * fs], Fw, Tw);
      } else { ground = true; const k = mass * G / 6 / .1; groundForce(c, v, k, 1 / 6, heading, .25 + (input.brake || 0) * .2, .9); }
    }
    for (const f of p.geo.floats) if (probe(f).depth <= 0) p.contacts['f' + f] = false;
    if (wetAny) { // water rudder and hydrodynamic damping
      const spd = Math.hypot(p.vel[0], p.vel[2]);
      Tw[1] += -(input.yaw || 0) * mass * 2.2 / (1 + spd / 9) - wW[1] * p.I[1] * 1.6;
      Tw[0] -= wW[0] * p.I[0] * .8; Tw[2] -= wW[2] * p.I[2] * .8;
    }
  }
  // ---- airframe ----
  let wetPts = 0;
  for (let i = 0; i < p.geo.hull.length; i++) {
    const h = p.geo.hull[i], c = probe(h.p);
    const key = 'h' + i;
    if (env.obstacle && env.obstacle(c.x, c.y, c.z)) {
      const spd = Math.hypot(...p.vel);
      if (spd > 4) { addDamage(p, h.part, .3 + spd / 60, 'collision'); if (spd > 30) { crash(p, 'collided with an obstacle'); addDamage(p, 'fuselage', .8); } }
      for (let k = 0; k < 3; k++) p.vel[k] *= .25; p.pos[0] -= p.vel[0] * .1; p.pos[2] -= p.vel[2] * .1;
    }
    if (c.depth <= 0) { p.contacts[key] = false; continue; }
    const v = pointVel(c.r), sink = -v[1], speed = Math.hypot(...p.vel);
    const first = !p.contacts[key]; p.contacts[key] = true;
    if (c.wet) {
      water = true; wetPts++;
      const safe = s.app * 1.12; // a ditching at approach speed is survivable
      if (first && (sink > 2.5 || speed > safe)) {
        addDamage(p, h.part, Math.max(0, sink - 2.5) * .14 + Math.max(0, speed - safe) * .02, 'water impact');
        if (h.part === 'wingL' || h.part === 'wingR') { const i2 = h.part === 'wingL' ? 0 : 1; if (p.geo.engines[i2] && speed > s.app * .7) addDamage(p, 'engine' + i2, 1, 'water'); }
        if (sink > 9 || speed > s.app * 1.5) { crash(p, 'struck the water at high speed'); addDamage(p, 'fuselage', .9); }
      }
      if (i >= 3) { // buoyancy of a ditched aircraft, fading as it floods
        const leak = s.floats ? 1 : Math.max(.25, 1 - p.sinkT / 70);
        const k = mass * G / 4 / .9;
        applyAt(p, c.r, [0, Math.max(0, k * Math.min(c.depth, 1.5) * leak - .9 * Math.sqrt(k * mass / 4) * v[1]), 0], Fw, Tw);
      }
      const drag = mass * .16;
      applyAt(p, [c.r[0] * .5, c.r[1] * .2, c.r[2] * .5], [-v[0] * drag * Math.min(1, c.depth), 0, -v[2] * drag * Math.min(1, c.depth)], Fw, Tw);
    } else {
      ground = true; touched('hull', sink, false, c.x, c.z);
      if (first) {
        const wing = h.part.startsWith('wing'), harsh = Math.max(0, sink - 2.5) * (wing ? .14 : .09) + Math.max(0, speed - s.app * 1.1) * .006 + (wing ? .18 + speed * .004 : h.part === 'belly' ? .03 : .09);
        if (speed > 6 && (wing || sink > .8) || sink > 2.5) addDamage(p, h.part, harsh, 'ground strike');
        if (h.part === 'belly' && !s.floats && speed > 20) p.damage.engines.forEach((_, i2) => addDamage(p, 'engine' + i2, .6, 'ground strike'));
        if (sink > 10 || (sink > 5 && speed > 60)) { crash(p, 'flew into the terrain'); addDamage(p, 'fuselage', .9); addDamage(p, 'wingL', .7); }
      }
      groundForce(c, v, mass * G / 3 / .2, .33, heading, .35, .55);
      for (let k = 0; k < 3; k++) Tw[k] -= wW[k] * mass * s.len * .25;
    }
  }
  if (wetPts) { const k = Math.min(1, wetPts / 3); for (let i = 0; i < 3; i++) Tw[i] -= wW[i] * p.I[(i + 2) % 3] * .9 * k; if (!s.floats) { p.sinkT += dt; if (p.sinkT > 1 && !p.ditched && !p.crashed) { p.ditched = true; p.events.push({ type: 'ditch' }); } } }
  p.onGround = ground; p.onWater = water && !ground;
  if (ground || water) { if (V < 5) p.airTime = Math.max(0, p.airTime - dt * 4); }
  if (p.damage.fuselage >= .6 && !p.crashed) crash(p, 'the airframe broke up');
}
