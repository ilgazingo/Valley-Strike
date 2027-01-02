// Weather presets, gradual automatic changes, wind, turbulence and lightning.
import { makeWaves } from './water.js';
import { clamp, smooth } from './physics.js';

const P = (cover, base, fog, mist, rain, snow, snowCover, overcast, wind, turb, waves) => ({ cover, base, fog, mist, rain, snow, snowCover, overcast, wind, turb, waves });
export const WEATHER = {
  clear: { name: 'Clear', ...P(.06, 1500, .6, 0, 0, 0, 0, 0, 2.5, .05, .65) },
  partly: { name: 'Partly cloudy', ...P(.45, 1000, 1, 0, 0, 0, 0, 0, 4.5, .18, 1) },
  cloudy: { name: 'Heavy cloud', ...P(.85, 850, 1.4, 0, 0, 0, 0, .65, 7, .3, 1.25) },
  rain: { name: 'Rain', ...P(.9, 650, 2.4, .00016, .7, 0, 0, .85, 8, .4, 1.5) },
  storm: { name: 'Thunderstorm', ...P(1, 550, 3, .00024, 1, 0, 0, .95, 15, 1, 2.6) },
  fog: { name: 'Fog', ...P(.25, 900, 2, .0021, 0, 0, 0, .55, 1.5, .03, .4) },
  snow: { name: 'Snow', ...P(.85, 750, 2, .0004, 0, 1, .75, .8, 5, .25, 1.1) },
  windy: { name: 'Strong wind', ...P(.4, 1100, .9, 0, 0, 0, 0, .1, 14, .7, 2.2) },
};
const waves = makeWaves();
const value = (t, k) => { const s = Math.sin(t * k[0] + k[1]) + Math.sin(t * k[0] * 2.17 + k[1] * 1.7) * .6 + Math.sin(t * k[0] * 4.6 + k[1] * .3) * .35; return s / 1.95; };

export function createWeather() {
  const now = { ...WEATHER.partly, windVec: [3, 0, 2], drift: [0, 0] };
  let target = 'partly', auto = false, next = 150, dir = 1.9, flash = 0, strike = 5, t = 0;
  const api = {
    now, waves: true,
    get preset() { return target; },
    get auto() { return auto; },
    get flash() { return flash; },
    thunder: null,
    set(id, cold = 0) {
      auto = id === 'auto';
      if (auto) { next = 90; id = cold > .5 ? 'snow' : 'partly'; }
      target = id; const W = WEATHER[id];
      for (const k in W) if (k !== 'name') now[k] = W[k];
      this.update(0, { cold });
    },
    update(dt, { cold = 0 } = {}) {
      t += dt;
      if (auto && (next -= dt) <= 0) {
        next = 120 + Math.random() * 150;
        const pool = cold > .5 ? ['snow', 'snow', 'cloudy', 'clear', 'fog', 'windy'] : ['clear', 'partly', 'partly', 'cloudy', 'rain', 'storm', 'fog', 'windy'];
        target = pool[Math.random() * pool.length | 0];
      }
      const W = WEATHER[target], f = Math.min(1, dt / 14);
      for (const k in W) if (k !== 'name') now[k] += (W[k] - now[k]) * f;
      dir += dt * .004 * Math.sin(t * .011);
      now.windVec = [Math.sin(dir) * now.wind, 0, Math.cos(dir) * now.wind];
      now.drift[0] -= now.windVec[0] * dt; now.drift[1] -= now.windVec[2] * dt;
      flash = Math.max(0, flash - dt * 5);
      if (now.rain > .85 && target === 'storm' && (strike -= dt) <= 0) { strike = 4 + Math.random() * 14; flash = 1; this.thunder?.(.6 + Math.random() * 3.5); }
    },
    // air movement seen by the aircraft
    wind(pos, time) {
      const h = .55 + .45 * smooth(5, 300, pos[1]) + .5 * smooth(500, 4000, pos[1]), u = now.turb;
      const air = smooth(1, 40, pos[1]);
      return [now.windVec[0] * h + value(time, [.9, pos[2] * .004]) * u * 3.5 * air, value(time, [1.3, pos[0] * .005]) * u * 3 * air, now.windVec[2] * h + value(time, [.7, pos[0] * .004 + 2]) * u * 3.5 * air];
    },
    gust(pos, time) {
      const u = now.turb * smooth(3, 60, pos[1]);
      return [value(time, [3.1, 1]) * .035 * u, value(time, [2.3, 4]) * .006 * u, value(time, [3.7, 2]) * .022 * u];
    },
    // height of the sea, matching the water shader
    waveHeight(x, z, time) {
      const a = waves.a, b = waves.b; let y = 0;
      for (let i = 0; i < 20; i++) y += a[i * 4 + 2] * Math.sin(a[i * 4] * x + a[i * 4 + 1] * z - a[i * 4 + 3] * time + b[i * 4]);
      return y * now.waves;
    },
  };
  return api;
}
