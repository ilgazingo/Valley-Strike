import { trimFor, fromAttitude, totalMass, clamp } from './physics.js';
// put an aircraft in trimmed flight, or parked on a runway / water
export function spawnAir(p, x, y, z, heading, speed, flaps = 0, gear = false) {
  const V = speed || p.spec.cruise, t = trimFor(p.spec, totalMass(p), V, y, flaps / p.spec.flaps);
  p.pos = [x, y, z]; p.q = fromAttitude(heading, t.alpha, 0); p.vel = [-Math.sin(heading) * V, 0, Math.cos(heading) * V]; p.w = [0, 0, 0];
  p.trim = t.trim; p.autoTrim = t.trim; p.hold = t.alpha; p.rpm = .05 + .95 * t.throttle; p.gearDown = gear || !p.spec.retract; p.gearPos = p.gearDown ? 1 : 0; p.flap = p.flapPos = flaps; p.airTime = 10;
  return t.throttle;
}
export function spawnGround(p, x, groundY, z, heading) {
  const s = p.spec;
  p.pos = [x, groundY + s.gearH - (s.floats ? .3 : .14), z]; p.q = fromAttitude(heading, 0, 0); p.vel = [0, 0, 0]; p.w = [0, 0, 0];
  p.trim = .1; p.autoTrim = .1; p.hold = 0; p.rpm = .08; p.gearDown = true; p.gearPos = 1; p.airTime = 0;
  p.flap = p.flapPos = s.layout === 'fighter' ? 2 : 1;
}
