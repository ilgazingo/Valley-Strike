// All sound is synthesised with WebAudio.
export function createAudio() {
  let ctx, n = {}, muted = false, master, bus, send, muffle;
  const buffers = {};
  function noise(sec, color) {
    const b = ctx.createBuffer(2, ctx.sampleRate * sec, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); let last = 0, p0 = 0, p1 = 0, p2 = 0;
      for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1;
        if (color === 'brown') { last = (last + .02 * w) / 1.02; d[i] = last * 3.2; }
        else if (color === 'pink') { p0 = .99765 * p0 + w * .099046; p1 = .963 * p1 + w * .2965164; p2 = .57 * p2 + w * 1.0526913; d[i] = (p0 + p1 + p2 + w * .1848) * .18; }
        else if (color === 'crackle') { last = last * .985 + (Math.random() < .0025 ? w * 1.6 : 0); d[i] = last + w * .02; }
        else if (color === 'drops') { last = last * .9 + (Math.random() < .012 ? w * 1.4 : 0); d[i] = last + w * .06; }
        else d[i] = w * .6; } }
    return b;
  }
  const buf = c => buffers[c] || (buffers[c] = noise(4, c));
  function layer(color, type, freq, q, dest = bus) {
    const s = ctx.createBufferSource(); s.buffer = buf(color); s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain(); g.gain.value = 0; s.connect(f).connect(g).connect(dest); s.start(0, Math.random() * 3); return { f, g };
  }
  function tone(type, freq, dest = bus) { const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; const g = ctx.createGain(); g.gain.value = 0; o.connect(g).connect(dest); o.start(); return { o, g }; }
  function blip(freq, gain, dur, type = 'sine', delay = 0) { const t = ctx.currentTime + delay, x = tone(type, freq, master); x.g.gain.setValueAtTime(gain, t); x.g.gain.exponentialRampToValueAtTime(.001, t + dur); x.o.stop(t + dur + .05); }
  function burst(color, gain, dur, from, to, delay = 0, type = 'lowpass') {
    const t = ctx.currentTime + delay, s = ctx.createBufferSource(); s.buffer = buf(color);
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(.001, t); g.gain.exponentialRampToValueAtTime(gain, t + .02); g.gain.exponentialRampToValueAtTime(.001, t + dur);
    s.connect(f).connect(g); g.connect(master); g.connect(send); s.start(t, Math.random()); s.stop(t + dur + .1);
  }
  return {
    get muted() { return muted; },
    start() {
      if (ctx) { if (ctx.state !== 'running') ctx.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      ctx = new AC();
      master = ctx.createGain(); master.gain.value = muted ? 0 : .7;
      const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 5;
      master.connect(comp).connect(ctx.destination);
      this.stream = ctx.createMediaStreamDestination(); comp.connect(this.stream);
      const ir = ctx.createBuffer(2, ctx.sampleRate * 2.8, ctx.sampleRate); // valley echo
      for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < d.length; i++) { const t = i / ctx.sampleRate; d[i] = (Math.random() * 2 - 1) * Math.exp(-t * 2.2) * (t < .12 ? 0 : 1) * .5; } }
      const verb = ctx.createConvolver(); verb.buffer = ir; send = ctx.createGain(); send.gain.value = .18; send.connect(verb).connect(master);
      bus = ctx.createGain(); muffle = ctx.createBiquadFilter(); muffle.type = 'lowpass'; muffle.frequency.value = 16000; bus.connect(muffle); muffle.connect(master); muffle.connect(send);
      const prop = tone('sawtooth', 60), prop2 = tone('square', 30), propF = ctx.createBiquadFilter(); propF.type = 'lowpass'; propF.frequency.value = 400;
      prop.g.disconnect(); prop2.g.disconnect(); prop.g.connect(propF); prop2.g.connect(propF); propF.connect(bus);
      n = { rumble: layer('brown', 'lowpass', 180, .7), roar: layer('pink', 'bandpass', 480, .6), hiss: layer('white', 'bandpass', 3200, .8),
        burner: layer('crackle', 'lowpass', 2400, .5), wind: layer('pink', 'highpass', 900, .3), water: layer('white', 'bandpass', 1700, .5),
        rain: layer('drops', 'highpass', 1200, .4, master), roll: layer('brown', 'bandpass', 110, .8), motor: tone('sawtooth', 190), horn: tone('square', 420, master),
        w1: tone('sine', 1900), w2: tone('sine', 1917), w3: tone('sawtooth', 95), prop, prop2, propF };
    },
    toggle() { muted = !muted; if (master) master.gain.value = muted ? 0 : .7; return muted; },
    suspend() { ctx?.suspend(); },
    update(s) {
      if (!ctx) return;
      const t = ctx.currentTime, set = (p, v) => p.setTargetAtTime(v, t, .1), on = s.paused ? 0 : 1;
      const e = s.engine ?? 0, type = s.type || 'fan', run = s.dead ? 0 : 1, jet = type === 'fan' || type === 'fighter';
      const big = s.mass > 20000 ? 1 : 0, small = s.mass < 1000 ? 1 : 0, f = type === 'fighter' ? 1 : 0;
      const eng = on * run;
      set(n.rumble.g.gain, eng * (jet ? .25 + .4 * e + .2 * big : .15 + .2 * e)); set(n.rumble.f.frequency, (jet ? 100 : 80) + 170 * e);
      set(n.roar.g.gain, eng * (jet ? (.08 + .45 * e * e) * (f || big ? 1 : .7) : .1 * e)); set(n.roar.f.frequency, 250 + 550 * e - big * 90);
      set(n.hiss.g.gain, eng * (jet ? .02 + .06 * e : 0));
      set(n.burner.g.gain, eng * f * Math.max(0, (e - .82) / .18) * .55);
      const whine = jet ? 1 : type === 'turboprop' ? .8 : 0;
      const base = f ? 1300 + 1700 * e : type === 'turboprop' ? 1700 + 500 * e : (big ? 420 : 900) + (big ? 1300 : 2100) * e;
      set(n.w1.g.gain, eng * whine * .011 * (.4 + e)); set(n.w2.g.gain, eng * whine * .009 * (.4 + e)); set(n.w3.g.gain, eng * (jet ? .018 * e : 0));
      set(n.w1.o.frequency, base); set(n.w2.o.frequency, base * 1.008); set(n.w3.o.frequency, 55 + 90 * e);
      const hz = type === 'turboprop' ? 55 + 45 * e : (small ? 38 : 30) + (small ? 60 : 55) * e;
      set(n.prop.o.frequency, hz * 2); set(n.prop2.o.frequency, hz * (type === 'turboprop' ? 3.01 : 1.005));
      set(n.prop.g.gain, eng * (jet ? 0 : .11 + .13 * e)); set(n.prop2.g.gain, eng * (jet ? 0 : .05 + .07 * e)); set(n.propF.frequency, 220 + 900 * e);
      const V = s.speed || 0;
      set(n.wind.g.gain, on * Math.min(.45, (V / 360) ** 2 * .25 + (s.gear || 0) * V / 900 + (s.flaps || 0) * V / 1400 + (s.gust || 0) * .08)); set(n.wind.f.frequency, 500 + V * 3);
      set(n.water.g.gain, on * (s.spray || 0) * .45);
      set(n.rain.g.gain, on * (s.rain || 0) * (s.inside ? .35 : .18));
      set(n.roll.g.gain, on * (s.ground ? Math.min(.9, V / 60) : 0));
      set(n.motor.g.gain, on * (s.motor ? .025 : 0)); set(n.motor.o.frequency, s.motor === 'gear' ? 150 : 230);
      set(n.horn.g.gain, on * (s.stall && Math.sin(t * 22) > 0 ? .035 : 0));
      set(muffle.frequency, s.inCloud ? 1400 : s.inside ? 2600 : 16000);
    },
    event(name, k = 1) {
      if (!ctx || muted) return;
      if (name === 'ring') { blip(880, .16, .5); blip(1320, .16, .5, 'sine', .09); }
      else if (name === 'miss') blip(220, .16, .5);
      else if (name === 'good') { blip(660, .14, .4); blip(990, .14, .6, 'sine', .14); }
      else if (name === 'click') { blip(1400, .08, .05, 'square'); burst('white', .12, .06, 5000, 1500); }
      else if (name === 'touchdown') { burst('white', Math.min(.7, .15 + k * .12), .45, 5200, 900, 0, 'bandpass'); burst('brown', Math.min(1.4, .3 + k * .25), .5, 500, 60); }
      else if (name === 'hit') { burst('brown', 1.1, .7, 1800, 90); burst('crackle', .5, .5, 4000, 600); }
      else if (name === 'broke') { burst('brown', 1.4, 1.1, 2500, 80); burst('white', .3, .6, 6000, 800); blip(140, .2, .6, 'sawtooth'); }
      else if (name === 'crash') { burst('brown', 1.7, 2.4, 1500, 100); burst('crackle', 1, 2, 3500, 300, .1); }
      else if (name === 'splash') { burst('pink', Math.min(1.5, .3 + k * .4), 1.6, 5000, 200); burst('white', .25, .9, 7000, 1200, .08, 'highpass'); }
      else if (name === 'thunder') { burst('brown', 1.6, 3.5, 900, 50, k); burst('brown', 1.1, 3, 400, 40, k + .5); burst('crackle', .35, .8, 3000, 400, k); }
    }
  };
}
