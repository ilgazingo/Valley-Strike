import { createGL } from './gl.js';
import { createRenderer } from './render.js';
import { createWorld } from './world.js';
import { createWeather, WEATHER } from './weather.js';
import { createAudio } from './audio.js';
import { createCockpit } from './cockpit.js';
import { createSession, CHALLENGES, LESSONS } from './session.js';
import { loadAssets } from './assets.js';
import { FLEET } from './fleet.js';
import { MAPS } from './worldgen.js';
import { RINGS } from './game.js';
import { attitude, clamp, qrot } from './physics.js';

const $ = id => document.getElementById(id);
const q = new URLSearchParams(location.search);
const canvas = $('c');
const store = {
  get(k, d) { try { const v = localStorage.getItem('vs2-' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('vs2-' + k, JSON.stringify(v)); } catch { /* private browsing: keep going */ } },
};
const coarse = matchMedia('(pointer: coarse)').matches;
const settings = Object.assign({ plane: 'a320', map: 'valley', weather: 'map', hour: null, clock: 'fixed', start: 'runway', simple: true, sens: 1, quality: coarse ? 'low' : 'high', sound: true, touch: coarse }, store.get('settings', {}));
const save = () => store.set('settings', settings);
const QUALITY = { low: { detail: 1.3, quality: 22, reflections: false, clouds: true, scale: .75, trees: .5, radius: 1800 }, medium: { detail: 1.7, quality: 34, reflections: true, clouds: true, scale: .9, trees: .75, radius: 2400 }, high: { detail: 2.2, quality: 48, reflections: true, clouds: true, scale: 1, trees: 1, radius: 2800 } };
const opt = { ...QUALITY[settings.quality] };
const CAM_NAMES = { chase: 'Chase', cockpit: 'Cockpit', pilot: 'Pilot seat', cabin: 'Cabin', side: 'Side', front: 'Front', free: 'Free' };

function fail(msg) { $('load').hidden = false; $('status').textContent = msg; $('retry').hidden = false; $('retry').onclick = () => location.reload(); }
addEventListener('error', e => console.error(e.message));
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); fail('The graphics context was lost. Reload to continue.'); });

(async () => {
  const progress = f => $('bar').style.width = Math.round(f * 100) + '%';
  const assets = await loadAssets(f => progress(f * .5));
  $('status').textContent = 'Compiling shaders';
  await new Promise(r => setTimeout(r, 30));
  let world, renderer;
  { const G = createGL(canvas); world = createWorld(G, assets); renderer = createRenderer(canvas, assets, world, opt); }
  const weather = createWeather(), audio = createAudio(), cockpit = createCockpit($('cockpit'));
  if (!settings.sound) audio.toggle();
  let toastT = 0;
  const ui = {
    toast(s) { $('toast').textContent = s; toastT = 2.2; },
    crash(why) { showOverlay(why.startsWith('Ditched') ? 'Ditched' : 'Crashed', `<p>${why[0].toUpperCase() + why.slice(1)}.</p>`, [['Restart', restart, true], ['Main menu', toMenu]]); $('overlay').classList.add('low'); },
    result(r) { showOverlay('Landing score', `<div class="bigscore">${r.total}</div><table><tr><td>Smoothness (${r.sink.toFixed(1)} m/s)</td><td>${r.smoothness} / 50</td></tr><tr><td>Alignment</td><td>${r.align} / 25</td></tr><tr><td>Touchdown point</td><td>${r.place} / 25</td></tr>${r.broken ? '<tr><td>Damage</td><td>−30</td></tr>' : ''}</table><p>${r.notes}. Best: ${r.best}.</p>`, [['Try again', restart, true], ['Keep flying', () => { hideOverlay(); }], ['Main menu', toMenu]]); },
  };
  const S = createSession(renderer, world, weather, audio, store, ui);
  weather.thunder = d => audio.event('thunder', d);
  function applyQuality() { Object.assign(opt, QUALITY[settings.quality]); world.density = opt.trees; world.radius = opt.radius; }
  applyQuality();

  let scale = 1;
  const size = () => { const d = Math.min(devicePixelRatio || 1, 1.25) * scale * opt.scale, max = 1920 / Math.max(innerWidth * d, 1920); renderer.resize(Math.max(2, Math.round(innerWidth * d * max)), Math.max(2, Math.round(innerHeight * d * max))); };
  size();

  // ---- overlays and screens ----
  let screen = 'load';
  function showOverlay(title, html, buttons) {
    $('ovTitle').textContent = title; $('ovBody').innerHTML = html; const b = $('ovButtons'); b.textContent = '';
    for (const [label, fn, primary] of buttons) { const e = document.createElement('button'); e.textContent = label; if (primary) e.className = 'primary'; e.onclick = () => { audio.event('click'); fn(); }; b.append(e); }
    $('overlay').classList.remove('low'); $('overlay').hidden = false; clearKeys();
  }
  const hideOverlay = () => { $('overlay').hidden = true; canvas.focus(); };
  function pause(on = !S.paused) {
    if (screen !== 'fly' || S.over) return;
    S.paused = on;
    if (on) showOverlay('Paused', `<p>${FLEET[S.cfg.plane].name} · ${MAPS[S.cfg.map].name}</p>`, [['Resume', () => pause(false), true], ['Restart', restart], ['Settings', () => { hideOverlay(); showOverlay('Flight settings', settingsHTML(), [['Done', () => pause(true), true]]); bindSettings($('ovBody')); }], ['Controls', () => showOverlay('Controls', controlsHTML(), [['Back', () => pause(true), true]])], ['Main menu', toMenu]]);
    else hideOverlay();
  }

  // flights and menu backdrops load one at a time: two at once would fight over the terrain
  let loading = Promise.resolve();
  const load = (cfg, progress) => (loading = loading.catch(() => {}).then(() => S.load(cfg, progress)));
  let busy = false;
  async function fly(cfg) {
    if (busy) return; busy = true; audio.start();
    screen = 'loading'; $('menu').hidden = true; hideOverlay(); $('load').hidden = false; $('status').textContent = 'Preparing ' + MAPS[cfg.map].name; progress(0);
    try {
      S.clock = settings.clock; S.input.simple = settings.simple;
      await load(cfg, progress);
      enterFlight();
    } catch (e) { console.error(e); fail('Could not start the flight: ' + e.message); }
    busy = false;
  }
  function enterFlight() {
    $('pageBody').textContent = ''; pageName = null;
    screen = 'fly'; S.camera = 'chase'; $('load').hidden = true; $('menu').hidden = true; hideOverlay();
    $('hud').hidden = hudHidden; $('bar2').hidden = false; $('touch').hidden = !settings.touch; document.body.classList.toggle('touchui', settings.touch);
    $('task').hidden = !S.task; $('nav').hidden = true; $('rings').hidden = S.mode !== 'rings'; $('thrSlider').value = Math.round(S.input.throttle * 100); canvas.focus(); clearKeys();
  }
  async function restart() { if (S.cfg) await fly(S.cfg); }
  function toMenu() { hideOverlay(); S.paused = false; showMenu(); }

  // free flight from the current choices
  const freeCfg = () => { const spec = FLEET[settings.plane]; let start = settings.start; if (start === 'runway' && spec.floats) start = 'water'; if (start === 'water' && !spec.floats) start = 'runway'; return { mode: 'free', plane: settings.plane, map: settings.map, weather: settings.weather, hour: settings.hour ?? undefined, start }; };

  // ---- menu pages ----
  let pageName = null;
  const tile = (attr, title, sub, on) => `<button class="tile${on ? ' on' : ''}" ${attr}>${title}<small>${sub}</small></button>`;
  const select = (id, list, val) => `<select id="${id}">${list.map(([v, n]) => `<option value="${v}"${v === val ? ' selected' : ''}>${n}</option>`).join('')}</select>`;
  function settingsHTML() {
    const hours = [['', 'Map default'], ['6.4', 'Sunrise'], ['9', 'Morning'], ['14', 'Afternoon'], ['17.6', 'Sunset'], ['22.5', 'Night']];
    return `<div class="field"><span>Weather</span>${select('sWeather', [['map', 'Map default'], ['auto', 'Automatic (changes)'], ...Object.entries(WEATHER).map(([k, v]) => [k, v.name])], settings.weather)}</div>
    <div class="field"><span>Time of day</span>${select('sHourPick', hours, settings.hour == null ? '' : String(settings.hour))}</div>
    <div class="field"><span>Exact hour <b id="sHourVal"></b></span><input id="sHour" type="range" min="0" max="23.9" step="0.1" value="${settings.hour ?? 12}"></div>
    <div class="field"><span>Clock</span>${select('sClock', [['fixed', 'Fixed'], ['cycle', 'Day and night cycle (24 min)'], ['real', 'My real local time']], settings.clock)}</div>
    <div class="field"><span>Start at</span>${select('sStart', [['runway', 'Runway (floatplane: water)'], ['apron', 'Airport parking'], ['air', 'In the air']], settings.start === 'water' ? 'runway' : settings.start)}</div>
    <div class="field"><span>Flight controls</span>${select('sSimple', [['1', 'Simplified (assisted)'], ['0', 'Full (direct surfaces)']], settings.simple ? '1' : '0')}</div>
    <div class="field"><span>Sensitivity <b id="sSensVal"></b></span><input id="sSens" type="range" min="0.4" max="1.6" step="0.05" value="${settings.sens}"></div>
    <div class="field"><span>Graphics</span>${select('sQuality', [['low', 'Fast (phones)'], ['medium', 'Balanced'], ['high', 'Best']], settings.quality)}</div>
    <div class="field"><span>Touch controls</span>${select('sTouch', [['1', 'Shown'], ['0', 'Hidden']], settings.touch ? '1' : '0')}</div>
    <div class="field"><span>Sound</span>${select('sSound', [['1', 'On'], ['0', 'Off']], settings.sound ? '1' : '0')}</div>`;
  }
  function bindSettings(root) {
    const el = id => root.querySelector('#' + id);
    const show = () => { el('sHourVal').textContent = settings.hour == null ? '(map)' : `${String(Math.floor(settings.hour)).padStart(2, '0')}:${String(Math.round(settings.hour % 1 * 60)).padStart(2, '0')}`; el('sSensVal').textContent = Math.round(settings.sens * 100) + '%'; };
    const live = () => { if (screen !== 'fly') return; if (settings.weather !== 'map') weather.set(settings.weather, world.cold(S.plane.pos[0], S.plane.pos[2])); else weather.set(MAPS[S.cfg.map].weather); S.hour = settings.hour ?? MAPS[S.cfg.map].hour; S.clock = settings.clock; S.input.simple = settings.simple; S.cfg = { ...S.cfg, weather: settings.weather, hour: settings.hour ?? undefined }; };
    el('sWeather').onchange = e => { settings.weather = e.target.value; save(); live(); };
    el('sHourPick').onchange = e => { settings.hour = e.target.value === '' ? null : +e.target.value; if (settings.hour != null) el('sHour').value = settings.hour; settings.clock = el('sClock').value = 'fixed'; save(); show(); live(); };
    el('sHour').oninput = e => { settings.hour = +e.target.value; settings.clock = el('sClock').value = 'fixed'; save(); show(); live(); };
    el('sClock').onchange = e => { settings.clock = e.target.value; save(); S.clock = settings.clock; };
    el('sStart').onchange = e => { settings.start = e.target.value; save(); };
    el('sSimple').onchange = e => { settings.simple = e.target.value === '1'; S.input.simple = settings.simple; save(); };
    el('sSens').oninput = e => { settings.sens = +e.target.value; save(); show(); };
    el('sQuality').onchange = e => { settings.quality = e.target.value; save(); applyQuality(); size(); };
    el('sTouch').onchange = e => { settings.touch = e.target.value === '1'; save(); if (screen === 'fly') { $('touch').hidden = !settings.touch; document.body.classList.toggle('touchui', settings.touch); } };
    el('sSound').onchange = e => { settings.sound = e.target.value === '1'; save(); audio.start(); if (audio.muted === settings.sound) audio.toggle(); };
    show();
  }
  function controlsHTML() {
    const rows = [['<kbd>W</kbd> <kbd>S</kbd> or <kbd>↑</kbd> <kbd>↓</kbd>', 'Pitch: S or ↓ pulls the nose up'], ['<kbd>A</kbd> <kbd>D</kbd> or <kbd>←</kbd> <kbd>→</kbd>', 'Roll'], ['<kbd>Q</kbd> <kbd>E</kbd>', 'Rudder and nose-wheel steering'], ['<kbd>Shift</kbd> / <kbd>Ctrl</kbd>', 'Throttle up / down (<kbd>Z</kbd> also lowers it)'], ['<kbd>B</kbd>', 'Wheel brakes and air brake (hold)'], ['<kbd>G</kbd>', 'Landing gear'], ['<kbd>F</kbd> / <kbd>V</kbd>', 'Flaps out / in'], ['<kbd>C</kbd>', 'Change camera'], ['<kbd>H</kbd>', 'Show or hide the HUD'], ['<kbd>Space</kbd> or <kbd>P</kbd>', 'Pause'], ['<kbd>L</kbd>', 'Landing lights'], ['<kbd>I</kbd><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd> / drag / wheel', 'Free camera: drag to orbit, wheel or pinch to zoom, I J K ; to move'], ['<kbd>M</kbd> <kbd>R</kbd> <kbd>Enter</kbd>', 'Sound, record a clip, restart']];
    rows[11] = ['Drag, wheel or pinch', 'Look around in cockpit views; orbit and zoom the free camera. <kbd>I</kbd><kbd>J</kbd><kbd>K</kbd><kbd>O</kbd> move the free camera'];
    return `<table>${rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join('')}</table><p>Touch: the stick flies, the slider is the throttle, and the buttons work gear, flaps, brakes and lights.</p><p><b>Takeoff:</b> full throttle, keep straight with Q and E, pull back gently at rotation speed, then raise the gear. <b>Landing:</b> gear down, flaps out, keep the approach speed, throttle to idle just above the runway and lift the nose slightly.</p>`;
  }
  function hangarHTML() {
    const s = FLEET[settings.plane], all = Object.values(FLEET), top = f => Math.max(...all.map(f));
    const power = a => a.type === 'fan' || a.type === 'fighter' ? a.thrust * a.n / 1000 : a.power * a.n / 1000;
    const vmax = a => ({ a320: 890, a350: 950, b737: 880, b787: 950, c172: 220, cub: 165, twin: 375, atr: 560, otter: 225, citation: 880, fighter: 1090 })[Object.keys(FLEET).find(k => FLEET[k] === a)];
    const bar = (label, v, max, txt) => `<div class="spec"><span>${label}</span><i><b style="width:${Math.max(4, Math.min(100, Math.pow(v / max, .5) * 100))}%"></b></i><span>${txt}</span></div>`;
    const acc = a => (a.type === 'fan' || a.type === 'fighter' ? a.thrust * a.n : a.static * a.n) / (a.mass + a.fuel);
    return ['Commercial', 'Small', 'Other'].map(c => `<h3>${c}</h3><div class="row">${Object.entries(FLEET).filter(([, a]) => a.cat === c).map(([k, a]) => `<button data-plane="${k}" class="${k === settings.plane ? 'on' : ''}">${a.name}</button>`).join('')}</div>`).join('') +
      `<h3>${s.name}</h3>` + bar('Maximum speed', vmax(s), top(vmax), vmax(s) + ' km/h') + bar('Acceleration', acc(s), top(acc), acc(s).toFixed(1) + ' m/s²') + bar('Weight', s.mass + s.fuel, top(a => a.mass + a.fuel), ((s.mass + s.fuel) / 1000).toFixed(1) + ' t') + bar('Engine power', power(s), top(power), s.type === 'fan' || s.type === 'fighter' ? Math.round(power(s)) + ' kN' : Math.round(power(s)) + ' kW') + bar('Roll handling', s.rollK, top(a => a.rollK), s.maxBank + '° bank') + bar('Fuel capacity', s.fuel, top(a => a.fuel), s.fuel.toLocaleString() + ' kg') + bar('Takeoff speed', s.vr, top(a => a.vr), Math.round(s.vr * 3.6) + ' km/h') +
      `<p style="color:var(--dim)">${s.n} ${s.type === 'fan' ? 'turbofan' : s.type === 'fighter' ? 'afterburning jet' : s.type} engine${s.n > 1 ? 's' : ''} · wingspan ${s.b} m · length ${s.len} m · ${s.floats ? 'floats: takes off and lands on water' : s.retract ? 'retractable gear' : 'fixed gear'}. Drag the preview to turn it.</p><div class="row"><button class="primary" data-go="free">Fly this aircraft</button></div>`;
  }
  const PAGES = {
    play: ['Play', () => `<h3>Modes</h3><div class="grid">${tile('data-go="free"', 'Free Flight', `${FLEET[settings.plane].name} · ${MAPS[settings.map].name}`)}${tile('data-go="rings"', 'Ring Run', 'The original valley course' + (S.best ? ` · best ${S.best.toFixed(1)} s` : ''))}${tile('data-page2="landing"', 'Landing Challenges', 'Six approaches, scored')}${tile('data-page2="explore"', 'Exploration', 'Discover places on any map')}${tile('data-page2="school"', 'Flight School', 'Takeoffs, turns, navigation, landing')}</div>`],
    free: ['Free Flight', () => `<div class="field"><span>Aircraft</span>${select('fPlane', Object.entries(FLEET).map(([k, a]) => [k, a.name]), settings.plane)}</div><div class="field"><span>Map</span>${select('fMap', Object.entries(MAPS).map(([k, m]) => [k, m.name]), settings.map)}</div>${settingsHTML()}<div class="row"><button class="primary" data-go="free">Start flying</button></div>`],
    hangar: ['Aircraft Gallery', hangarHTML],
    maps: ['Map Selection', () => `<div class="grid">${Object.entries(MAPS).map(([k, m]) => tile(`data-map="${k}"`, m.name, m.sub, k === settings.map)).join('')}</div><div class="row"><button class="primary" data-go="free">Fly here</button></div>`],
    settings: ['Flight Settings', settingsHTML],
    controls: ['Controls', controlsHTML],
    school: ['Flight School', () => { const done = store.get('lessons', []); return `<div class="grid">${LESSONS.map(l => tile(`data-lesson="${l.id}"`, (done.includes(l.id) ? '✓ ' : '') + l.name, `${l.sub} · ${FLEET[l.plane].name}`)).join('')}</div>`; }],
    landing: ['Landing Challenges', () => `<div class="grid">${CHALLENGES.map(c => tile(`data-ch="${c.id}"`, c.name, `${c.sub} · best ${store.get('score-' + c.id, '–')}`)).join('')}</div>`],
    explore: ['Exploration', () => `<p>Fly to each marked place. Your discoveries are kept on this device. Aircraft: ${FLEET[settings.plane].name}.</p><div class="grid">${Object.entries(MAPS).map(([k, m]) => tile(`data-explore="${k}"`, m.name, `${store.get('found-' + k, []).length} places found`)).join('')}</div>`],
  };
  function openPage(name) {
    pageName = name; if (!name) { $('page').hidden = true; return; }
    const [title, html] = PAGES[name], body = $('pageBody'), keep = body.dataset.page === name ? body.scrollTop : 0;
    $('page').hidden = false; $('page').classList.toggle('see', name === 'hangar'); $('pageTitle').textContent = title; body.innerHTML = html(); body.dataset.page = name; body.scrollTop = keep;
    if (name === 'settings' || name === 'free') bindSettings(body);
    if (name === 'free') { body.querySelector('#fPlane').onchange = e => { settings.plane = e.target.value; save(); preview(); }; body.querySelector('#fMap').onchange = e => { settings.map = e.target.value; save(); preview(); }; }
  }
  $('pageBody').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; audio.start(); audio.event('click'); const d = b.dataset;
    if (d.plane) { settings.plane = d.plane; save(); openPage('hangar'); preview(); }
    else if (d.map) { settings.map = d.map; save(); openPage('maps'); preview(); }
    else if (d.page2) openPage(d.page2);
    else if (d.go === 'free') fly(freeCfg());
    else if (d.go === 'rings') fly({ mode: 'rings', plane: 'fighter', map: 'valley', weather: 'partly', hour: 17.1, start: 'air' });
    else if (d.ch) { const c = CHALLENGES.find(x => x.id === d.ch); fly({ mode: 'landing', challenge: c, plane: c.plane, map: c.map, weather: c.weather, hour: c.hour, start: c.water ? 'air' : 'final' }); }
    else if (d.lesson) { const l = LESSONS.find(x => x.id === d.lesson); fly({ mode: 'training', lesson: l, plane: l.plane, map: l.map, weather: 'clear', hour: 11, start: l.start }); }
    else if (d.explore) fly({ mode: 'explore', plane: settings.plane, map: d.explore, weather: 'map', start: 'air' });
  });
  document.querySelectorAll('nav button').forEach(b => b.onclick = () => { audio.start(); audio.event('click'); openPage(pageName === b.dataset.page ? null : b.dataset.page); });
  $('pageClose').onclick = () => openPage(null);

  // ---- menu background: the chosen aircraft flying over the chosen map ----
  let previewing = false, previewAgain = false, menuT = 0, drag = { yaw: 0, pitch: 0 };
  async function preview() {
    if (previewing) { previewAgain = true; return; }
    previewing = true;
    do {
      previewAgain = false;
      if (screen !== 'menu' && screen !== 'load') break;
      S.clock = 'fixed';
      await load({ mode: 'menu', plane: settings.plane, map: settings.map, weather: 'map', start: 'air' });
      if (screen !== 'menu' && screen !== 'load') break;
      const p = S.plane, g = Math.max(0, world.height(p.pos[0], p.pos[2])); p.pos[1] = Math.max(p.pos[1] - 150, g + 160);
    } while (previewAgain);
    previewing = false;
  }
  async function showMenu() {
    screen = 'menu'; $('menu').hidden = false; $('hud').hidden = true; $('bar2').hidden = true; $('touch').hidden = true; $('load').hidden = true; cockpit.clear(); document.body.classList.remove('cockpit'); openPage(null);
    await preview();
  }
  function menuView(dt) {
    const p = S.plane, spec = p.spec; menuT += dt;
    // a gentle scripted cruise, banking slowly over the scenery
    const h = attitude(p.q).heading + dt * .02, v = Math.min(spec.cruise * .6, 120);
    p.q = fromAtt(h, .03, .18); p.pos[0] -= Math.sin(h) * v * dt; p.pos[2] += Math.cos(h) * v * dt;
    const floor = Math.max(0, world.height(p.pos[0] - Math.sin(h) * 600, p.pos[2] + Math.cos(h) * 600)) + 140;
    p.pos[1] += (Math.max(floor, p.pos[1] > floor + 250 ? floor + 250 : p.pos[1]) - p.pos[1]) * Math.min(1, dt);
    p.vel = [-Math.sin(h) * v, 0, Math.cos(h) * v]; p.rpm = .7; p.gearPos = 0; p.gearDown = false; if (!spec.retract) p.gearPos = 1; p.flapPos = 0;
    weather.update(dt); renderer.updateFx(dt, null);
    const hangar = pageName === 'hangar', wide = innerWidth > 720;
    S.camera = 'free'; S.orbit = { yaw: (hangar ? .9 : .65 + Math.sin(menuT * .07) * .5) + menuT * (hangar ? .12 : 0) + drag.yaw, pitch: clamp(.13 + drag.pitch, -.5, 1.2), dist: hangar ? .72 : .85, pan: [0, 0] };
    const view = S.view(dt, canvas.width / canvas.height);
    // keep the aircraft clear of the menu panel
    const dir = norm(sub(view.cam.target, view.cam.pos)), right = norm(cross(dir, [0, 1, 0])), dist = Math.hypot(...sub(view.cam.target, view.cam.pos));
    if (pageName && wide) { const k = dist * .25 * Math.min(1.6, canvas.width / canvas.height); view.cam.target = view.cam.target.map((c, i) => c + right[i] * k); view.cam.pos = view.cam.pos.map((c, i) => c + right[i] * k); }
    else if (!wide) { const k = dist * (pageName ? .3 : .12); view.cam.target[1] -= k; view.cam.pos[1] -= k * .2; }
    view.blur = 0; return view;
  }

  // ---- input ----
  const keys = new Set(), held = new Set(); let stick = null, hudHidden = false;
  const clearKeys = () => { keys.clear(); held.clear(); stick = null; $('knob').style.transform = ''; };
  function act(name) {
    const p = S.plane; if (screen !== 'fly') return;
    if (name === 'menu') { if (!S.over) pause(true); return; }
    if (name === 'pause') return pause();
    if (S.paused) return;
    audio.event('click');
    if (name === 'camera') { S.cycleCamera(); ui.toast(CAM_NAMES[S.camera] + ' view'); }
    else if (name === 'hud') { hudHidden = !hudHidden; $('hud').hidden = hudHidden; }
    else if (name === 'gear') { if (!p.spec.retract) ui.toast('This aircraft has fixed gear'); else if (p.onGround || p.onWater) ui.toast('Gear cannot be raised on the ground'); else { p.gearDown = !p.gearDown; ui.toast('Gear ' + (p.gearDown ? 'down' : 'up')); } }
    else if (name === 'flapDown') { p.flap = p.flap >= p.spec.flaps ? 0 : p.flap + 1; ui.toast('Flaps ' + p.flap); }
    else if (name === 'flapUp') { p.flap = Math.max(0, p.flap - 1); ui.toast('Flaps ' + p.flap); }
    else if (name === 'lights') { const night = renderer.night; S.lights = !(S.lights ?? (p.gearPos > .5 && night > .15)); ui.toast('Landing lights ' + (S.lights ? 'on' : 'off')); }
  }
  addEventListener('keydown', e => {
    if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT' && e.target.id !== 'thrSlider') return;
    audio.start();
    if (e.code === 'Escape') { if (screen === 'fly') pause(); else openPage(null); return; }
    if (screen !== 'fly') return;
    if (e.code.startsWith('Arrow') || e.code === 'Space' || e.ctrlKey) e.preventDefault();
    keys.add(e.code);
    if (e.repeat) return;
    const map = { Space: 'pause', KeyP: 'pause', KeyC: 'camera', KeyH: 'hud', KeyG: 'gear', KeyF: 'flapDown', KeyV: 'flapUp', KeyL: 'lights' };
    if (map[e.code]) act(map[e.code]);
    else if (e.code === 'KeyM') { settings.sound = !audio.toggle(); save(); ui.toast('Sound ' + (settings.sound ? 'on' : 'off')); }
    else if (e.code === 'Enter' && e.target.tagName !== 'BUTTON') restart();
    else if (e.code === 'KeyR') toggleRecord();
  });
  addEventListener('keyup', e => keys.delete(e.code));
  addEventListener('blur', clearKeys);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { clearKeys(); if (screen === 'fly' && !S.paused && !S.over) pause(true); } });
  document.querySelectorAll('[data-act]').forEach(b => b.onclick = () => { act(b.dataset.act); b.blur(); });
  document.querySelectorAll('[data-hold]').forEach(b => {
    b.addEventListener('pointerdown', e => { e.preventDefault(); audio.start(); held.add(b.dataset.hold); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => held.delete(b.dataset.hold));
  });
  { const el = $('stick'); let id = null;
    const move = e => { const r = el.getBoundingClientRect(); let x = (e.clientX - r.left - r.width / 2) / (r.width * .38), y = (e.clientY - r.top - r.height / 2) / (r.height * .38); const l = Math.max(1, Math.hypot(x, y)); stick = { x: x / l, y: y / l }; $('knob').style.transform = `translate(${stick.x * r.width * .3}px,${stick.y * r.height * .3}px)`; };
    el.addEventListener('pointerdown', e => { e.preventDefault(); audio.start(); id = e.pointerId; el.setPointerCapture(id); move(e); });
    el.addEventListener('pointermove', e => { if (e.pointerId === id) move(e); });
    for (const ev of ['pointerup', 'pointercancel']) el.addEventListener(ev, e => { if (e.pointerId === id) { id = null; stick = null; $('knob').style.transform = ''; } });
  }
  $('thrSlider').oninput = e => { S.input.throttle = e.target.value / 100; };
  // drag to look around, wheel or pinch to zoom
  const pts = new Map(); let pinch = 0;
  canvas.addEventListener('pointerdown', e => { audio.start(); pts.set(e.pointerId, [e.clientX, e.clientY]); canvas.setPointerCapture(e.pointerId); pinch = 0; });
  canvas.addEventListener('pointermove', e => {
    const last = pts.get(e.pointerId); if (!last) return; const dx = e.clientX - last[0], dy = e.clientY - last[1]; pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom(pinch / d); pinch = d; return; }
    if (screen === 'menu') { drag.yaw -= dx * .008; drag.pitch = clamp(drag.pitch + dy * .006, -.6, 1); }
    else if (S.camera === 'free' || S.camera === 'side' || S.camera === 'front') { if (S.camera !== 'free') return; S.orbit.yaw -= dx * .008; S.orbit.pitch = clamp(S.orbit.pitch + dy * .006, -.6, 1.4); }
    else if (S.camera !== 'chase') { S.look.yaw = clamp(S.look.yaw + dx * .005, -2.4, 2.4); S.look.pitch = clamp(S.look.pitch + dy * .004, -.9, .9); }
  });
  for (const ev of ['pointerup', 'pointercancel']) canvas.addEventListener(ev, e => { pts.delete(e.pointerId); pinch = 0; });
  const zoom = k => S.orbit.dist = clamp(S.orbit.dist * k, .35, 6);
  canvas.addEventListener('wheel', e => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.1 : 1 / 1.1); }, { passive: false });
  canvas.addEventListener('dblclick', () => { S.look = { yaw: 0, pitch: 0 }; });
  addEventListener('resize', () => size());

  function controls(dt) {
    const k = (...c) => c.some(x => keys.has(x)) ? 1 : 0, I = S.input;
    const want = { pitch: k('KeyS', 'ArrowDown') - k('KeyW', 'ArrowUp'), roll: k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft'), yaw: k('KeyE') - k('KeyQ') + (held.has('yawR') ? 1 : 0) - (held.has('yawL') ? 1 : 0) };
    if (stick) { want.pitch = stick.y; want.roll = stick.x; }
    for (const a of ['pitch', 'roll', 'yaw']) {
      const t = clamp(want[a] * settings.sens, -1, 1), rate = (t === 0 ? 5 : 3) * dt * (stick ? 3 : 1);
      I[a] += clamp(t - I[a], -rate, rate);
    }
    const dth = k('ShiftLeft', 'ShiftRight') - k('ControlLeft', 'ControlRight', 'KeyZ', 'KeyX');
    if (dth) { I.throttle = clamp(I.throttle + dth * dt * .5, 0, 1); $('thrSlider').value = Math.round(I.throttle * 100); }
    I.brake = k('KeyB') || held.has('brake') ? 1 : 0;
    if (S.camera === 'free') { const o = S.orbit, v = 18 * dt * o.dist; o.pan[1] += (k('KeyI') - k('KeyK')) * v; o.pan[0] += (k('KeyO') - k('KeyJ')) * v; }
  }

  // ---- HUD and instruments ----
  let motorT = { gear: 0, flap: 0 }, lastGear = 1, lastFlap = 0;
  function hud() {
    const p = S.plane, spec = p.spec, a = attitude(p.q), hd = (a.heading / Math.PI * 180 + 360) % 360, ground = Math.max(0, world.height(p.pos[0], p.pos[2])), agl = p.pos[1] - ground - spec.gearH;
    const kmh = Math.round(p.ias * 3.6), fuel = p.fuel / spec.fuel;
    $('spd').textContent = kmh; $('alt').textContent = Math.round(p.pos[1]); $('agl').textContent = agl < 600 ? `m · ${Math.max(0, Math.round(agl))} agl` : 'm';
    $('hdg').textContent = String(Math.round(hd) % 360).padStart(3, '0'); $('vs').textContent = (p.vs > 0.05 ? '+' : '') + p.vs.toFixed(1);
    $('pwr').textContent = Math.round(p.rpm * 100); $('fuel').textContent = Math.round(fuel * 100); $('flap').textContent = p.flap;
    $('gear').textContent = !spec.retract ? (spec.floats ? 'FLOAT' : 'FIXED') : p.gearPos > .98 ? 'DOWN' : p.gearPos < .02 ? 'UP' : '···';
    const h = Math.floor(S.hour), mm = Math.floor((S.hour % 1) * 60), w = weather.now;
    $('info').innerHTML = `<b>${spec.name}</b>${MAPS[S.cfg.map].name}<br>${WEATHER[weather.preset].name}${weather.auto ? ' (auto)' : ''} · wind ${Math.round(w.wind * 3.6)} km/h · ${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    const warns = [];
    if (p.stalled) warns.push('STALL: lower the nose, add power'); else if (p.stallWarn) warns.push('STALL WARNING');
    if (!p.onGround && !p.onWater && agl < 120 && p.vs < -8 && !p.crashed) warns.push('PULL UP');
    if (spec.retract && !p.gearDown && agl < 150 && p.vs < -1 && p.ias < spec.app * 1.35) warns.push('GEAR UP');
    if (fuel < .1) warns.push('LOW FUEL');
    if (p.parking) warns.push('');
    $('warn').textContent = warns.filter(Boolean).join(' · ');
    if (S.task) { $('task').hidden = false; $('taskTitle').textContent = S.task.title; $('taskText').textContent = S.task.text; } else $('task').hidden = true;
    let tgt = S.marker; if (S.mode === 'rings') tgt = RINGS[S.ring].p;
    $('nav').hidden = !tgt;
    if (tgt) { const dx = tgt[0] - p.pos[0], dz = tgt[2] - p.pos[2], bearing = Math.atan2(-dx, dz); let rel = bearing - a.heading; rel = Math.atan2(Math.sin(rel), Math.cos(rel));
      $('arrow').style.transform = `rotate(${rel}rad)`; const dy = tgt[1] - p.pos[1];
      $('ndist').textContent = `${(Math.hypot(dx, dz) / 1000).toFixed(1)} km · hdg ${String(Math.round((bearing * 180 / Math.PI + 360) % 360)).padStart(3, '0')}` + (S.mode === 'rings' || S.mode === 'training' ? ' · ' + (dy > 25 ? 'climb' : dy < -25 ? 'descend' : 'level') : ''); }
    if (S.mode === 'rings') { $('score').textContent = S.score; $('lap').textContent = S.lapTime.toFixed(1); $('best').textContent = S.best ? S.best.toFixed(1) : '–'; }
    $('camName').textContent = CAM_NAMES[S.camera];
    const mode = S.camera === 'cockpit' || S.camera === 'pilot' || S.camera === 'cabin' ? S.camera : null;
    document.body.classList.toggle('cockpit', S.camera === 'cockpit' && !hudHidden);
    if (mode) cockpit.draw(mode, { ias: kmh, vmax: Math.max(spec.cruise * 1.5 * 3.6, 200), vstall: Math.sqrt(2 * (spec.mass + p.fuel) * 9.81 / (1.225 * spec.S * 1.5)) * 3.6, bank: a.bank, pitch: a.pitch, alt: p.pos[1], vs: p.vs, heading: hd, fuel, flap: p.flapPos / spec.flaps, throttle: S.input.throttle, gear: spec.retract ? p.gearPos : 1, gearHurt: p.damage.gear, jet: spec.type === 'fan' || spec.type === 'fighter', engines: p.damage.engines.map(d => ({ v: d >= .5 ? 0 : p.rpm, failed: d >= .5 })), stall: p.stallWarn || p.stalled, touch: settings.touch, wide: spec.seats });
    else cockpit.clear();
  }
  function sound(dt) {
    const p = S.plane, spec = p.spec, flying = screen === 'fly';
    if (Math.abs(p.gearPos - lastGear) > 1e-4) motorT.gear = .15; if (Math.abs(p.flapPos - lastFlap) > 1e-4) motorT.flap = .15; lastGear = p.gearPos; lastFlap = p.flapPos; motorT.gear -= dt; motorT.flap -= dt;
    const inside = S.camera === 'cockpit' || S.camera === 'pilot' || S.camera === 'cabin';
    audio.update({ paused: !flying || S.paused, type: spec.type, mass: spec.mass, engine: p.rpm, dead: p.crashed || !p.damage.engines.some(e => e < .5) || p.fuel <= 0, speed: Math.hypot(...p.vel), gear: spec.retract ? p.gearPos : .4, flaps: p.flapPos / spec.flaps, gust: weather.now.turb, spray: p.onWater ? Math.min(1, Math.hypot(...p.vel) / 30) : 0, rain: weather.now.rain, inside, ground: p.onGround, motor: motorT.gear > 0 ? 'gear' : motorT.flap > 0 ? 'flap' : null, stall: p.stallWarn || p.stalled, inCloud: renderer.inCloud(p.pos, weather.now) });
  }

  // ---- recording: fixed 30 fps steps, several samples per frame ----
  let rec = null, downloads = null; window.claude?.use?.('downloads').then(d => downloads = d).catch(() => {});
  async function toggleRecord() {
    if (rec) { const r = rec; rec = null; $('rec').textContent = ''; r.mr.resume(); r.mr.stop(); return; }
    if (screen !== 'fly' || !window.MediaRecorder || !canvas.captureStream) return ui.toast('Recording is not available here');
    const stream = canvas.captureStream(0), chunks = [];
    const type = ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'].find(t => MediaRecorder.isTypeSupported(t));
    const mr = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 16e6 });
    mr.ondataavailable = e => chunks.push(e.data);
    mr.onstop = () => {
      const blob = new Blob(chunks, { type }), name = 'valley-flight.' + (type.includes('mp4') ? 'mp4' : 'webm');
      URL.revokeObjectURL($('clipVideo').src); $('clipVideo').src = URL.createObjectURL(blob); $('clip').hidden = false; S.paused = true;
      $('save').onclick = async () => {
        try { if (downloads) await downloads.save({ filename: name, data: blob }); else { const a = document.createElement('a'); a.href = $('clipVideo').src; a.download = name; a.click(); } }
        catch { $('clipNote').textContent = 'The video was not saved.'; }
      };
    };
    mr.start(); mr.pause(); rec = { mr, track: stream.getVideoTracks()[0], frames: 0 };
  }
  $('close').onclick = () => { $('clip').hidden = true; S.paused = false; };

  // ---- main loop ----
  let last = performance.now(), slow = 0, fast = 0;
  function tick(dt, real) {
    if (!S.plane) return;
    let view;
    const p = S.plane;
    if (screen === 'menu') { if (!previewing) { world.update(p.pos[0], p.pos[2]); view = menuView(dt); } }
    else if (screen === 'fly') {
      world.update(p.pos[0], p.pos[2]); controls(dt); S.update(dt);
      view = S.view(S.paused ? 0 : dt, canvas.width / canvas.height);
      hud(); sound(dt);
    }
    if (screen !== 'fly') sound(dt);
    if (view) { size(); renderer.frame(view); }
    toastT -= dt; $('toast').style.opacity = Math.max(0, Math.min(1, toastT * 2));
  }
  async function frame(now) {
    const real = (now - last) / 1000, dt = Math.min(.05, Math.max(0, real)); last = now;
    try {
      if (rec && screen === 'fly') {
        const step = 1 / 30; world.update(S.plane.pos[0], S.plane.pos[2]); controls(step); S.update(step);
        const v = S.view(step, canvas.width / canvas.height); renderer.frameAccum(4, () => v); hud();
        rec.mr.resume(); rec.track.requestFrame(); await new Promise(r => setTimeout(r, step * 1000)); rec?.mr.pause();
        if (rec) { $('rec').textContent = `● recording ${(++rec.frames / 30).toFixed(1)} s · press R to stop`; if (rec.frames >= 450) toggleRecord(); }
      } else {
        tick(dt, real);
        // trade resolution for frame rate
        if (real > 1 / 40) { slow++; fast = 0; } else if (real < 1 / 55) { fast++; slow = 0; }
        if (slow > 40 && scale > .5) { scale -= .1; slow = 0; } if (fast > 240 && scale < 1) { scale += .1; fast = 0; }
      }
    } catch (e) { console.error(e); fail('Something went wrong: ' + e.message); return; }
    requestAnimationFrame(frame);
  }

  window.T = { S, renderer, world, weather, settings, fly, act, keys, freeCfg, openPage, get screen() { return screen; },
    step(n = 1, dt = 1 / 30) { for (let i = 0; i < n; i++) { world.update(S.plane.pos[0], S.plane.pos[2]); controls(dt); S.update(dt); } },
    draw() { world.update(S.plane.pos[0], S.plane.pos[2]); const v = S.view(1 / 30, canvas.width / canvas.height); renderer.frame(v); if (screen === 'fly') hud(); renderer.gl.finish(); },
    hold(v) { screen = v ? 'held' : 'fly'; } };
  progress(.6); $('status').textContent = 'Building the terrain';
  await showMenu();
  if (!q.has('manual')) requestAnimationFrame(frame);
  else window.T.fly = async cfg => { await fly(cfg); };
  window.ready = true;
})().catch(e => { console.error(e); fail('Could not start: ' + e.message); });

import * as M from './math.js';
import { fromAttitude as fromAtt } from './physics.js';
const { sub, cross, norm } = M;
