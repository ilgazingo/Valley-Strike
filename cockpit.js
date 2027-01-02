// Cockpit frames, instrument panel and cabin window, drawn on a 2D canvas over the 3D view.
const TAU = Math.PI * 2;
export function createCockpit(canvas) {
  const x = canvas.getContext('2d');
  let w = 0, h = 0, dpr = 1;
  function size() { dpr = Math.min(devicePixelRatio || 1, 2); const W = innerWidth, H = innerHeight; if (W !== w || H !== h || canvas.width !== Math.round(W * dpr)) { w = W; h = H; canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); } }
  const text = (s, px, py, sz, col = '#dfe7ee', align = 'center', weight = 600) => { x.fillStyle = col; x.font = `${weight} ${sz}px ui-monospace,Menlo,monospace`; x.textAlign = align; x.textBaseline = 'middle'; x.fillText(s, px, py); };
  function bezel(cx, cy, r) { x.beginPath(); x.arc(cx, cy, r * 1.07, 0, TAU); x.fillStyle = '#2b2f34'; x.fill(); x.beginPath(); x.arc(cx, cy, r, 0, TAU); x.fillStyle = '#0a0c0e'; x.fill(); }
  function needle(cx, cy, a, len, col = '#fff', width = 2.5) { x.strokeStyle = col; x.lineWidth = width; x.beginPath(); x.moveTo(cx - Math.sin(a) * len * .15, cy + Math.cos(a) * len * .15); x.lineTo(cx + Math.sin(a) * len, cy - Math.cos(a) * len); x.stroke(); }
  function ticks(cx, cy, r, n, a0, a1, label) { x.strokeStyle = '#c8d0d8'; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; x.lineWidth = i % 2 ? 1 : 2; x.beginPath(); x.moveTo(cx + Math.sin(a) * r * .9, cy - Math.cos(a) * r * .9); x.lineTo(cx + Math.sin(a) * r * (i % 2 ? .82 : .76), cy - Math.cos(a) * r * (i % 2 ? .82 : .76)); x.stroke(); const s = label?.(i); if (s != null) text(s, cx + Math.sin(a) * r * .58, cy - Math.cos(a) * r * .58, r * .17); } }
  function airspeed(cx, cy, r, d) { bezel(cx, cy, r); const max = Math.max(160, Math.ceil(d.vmax / 100) * 100), a = v => -2.6 + Math.min(1.02, v / max) * 5.2;
    x.lineWidth = r * .07; const arc = (v0, v1, col) => { x.strokeStyle = col; x.beginPath(); x.arc(cx, cy, r * .93, a(v0) - Math.PI / 2, a(v1) - Math.PI / 2); x.stroke(); };
    arc(d.vstall, d.vmax * .8, '#2f9e55'); arc(d.vmax * .8, d.vmax, '#d8a319'); arc(0, d.vstall, '#c33');
    ticks(cx, cy, r, 16, -2.6, 2.6, i => i % 4 === 0 && i > 0 && i < 16 ? Math.round(max * i / 16) : null); text('km/h', cx, cy - r * .22, r * .12, '#8d99a6'); text(Math.round(d.ias), cx, cy + r * .45, r * .22); needle(cx, cy, a(d.ias), r * .82); }
  function horizon(cx, cy, r, d) { bezel(cx, cy, r); x.save(); x.beginPath(); x.arc(cx, cy, r, 0, TAU); x.clip(); x.translate(cx, cy); x.rotate(-d.bank); const off = d.pitch * 57.3 * r / 35;
    x.fillStyle = '#2f79c4'; x.fillRect(-r * 2, -r * 4 + off, r * 4, r * 4); x.fillStyle = '#6d4a24'; x.fillRect(-r * 2, off, r * 4, r * 4); x.fillStyle = '#fff'; x.fillRect(-r * 2, off - 1, r * 4, 2);
    for (let p = -60; p <= 60; p += 10) { if (!p) continue; const y = off - p * r / 35; x.fillRect(-r * .25, y, r * .5, 1.5); text(Math.abs(p), -r * .38, y, r * .13); }
    x.restore(); x.strokeStyle = '#ffb020'; x.lineWidth = 3; x.beginPath(); x.moveTo(cx - r * .55, cy); x.lineTo(cx - r * .18, cy); x.lineTo(cx, cy + r * .12); x.lineTo(cx + r * .18, cy); x.lineTo(cx + r * .55, cy); x.stroke();
    x.save(); x.translate(cx, cy); x.rotate(-d.bank); x.fillStyle = '#fff'; x.beginPath(); x.moveTo(0, -r * .98); x.lineTo(-r * .07, -r * .82); x.lineTo(r * .07, -r * .82); x.fill(); x.restore(); }
  function altimeter(cx, cy, r, d) { bezel(cx, cy, r); ticks(cx, cy, r, 19, 0, TAU - TAU / 20, i => i % 2 === 0 ? i / 2 : null); text('ALT m', cx, cy - r * .22, r * .11, '#8d99a6'); text(Math.round(d.alt), cx, cy + r * .24, r * .18);
    needle(cx, cy, (d.alt % 10000) / 10000 * TAU, r * .5, '#fff', 4); needle(cx, cy, (d.alt % 1000) / 1000 * TAU, r * .82); }
  function vsi(cx, cy, r, d) { bezel(cx, cy, r); const m = 20, a = v => -Math.PI / 2 + Math.max(-m, Math.min(m, v)) / m * 2.8; ticks(cx, cy, r, 16, -Math.PI / 2 - 2.8, -Math.PI / 2 + 2.8, i => i % 4 === 0 ? Math.abs(-20 + i * 2.5) : null); text('V/S m/s', cx + r * .12, cy - r * .22, r * .12, '#8d99a6'); text((d.vs > 0 ? '+' : '') + d.vs.toFixed(1), cx + r * .15, cy + r * .24, r * .16); needle(cx, cy, a(d.vs), r * .82); }
  function compass(cx, cy, r, d) { bezel(cx, cy, r); const hd = d.heading; for (let k = 0; k < 36; k++) { const a = (k * 10 - hd) * Math.PI / 180; x.strokeStyle = '#c8d0d8'; x.lineWidth = k % 3 ? 1 : 2; x.beginPath(); x.moveTo(cx + Math.sin(a) * r * .92, cy - Math.cos(a) * r * .92); x.lineTo(cx + Math.sin(a) * r * .8, cy - Math.cos(a) * r * .8); x.stroke(); if (k % 9 === 0) text('NESW'[k / 9], cx + Math.sin(a) * r * .62, cy - Math.cos(a) * r * .62, r * .2); }
    x.fillStyle = '#ffb020'; x.beginPath(); x.moveTo(cx, cy - r * .5); x.lineTo(cx - r * .13, cy + r * .1); x.lineTo(cx + r * .13, cy + r * .1); x.fill(); text(String(Math.round(hd) % 360).padStart(3, '0') + '°', cx, cy + r * .35, r * .2); }
  function engines(px, py, pw, ph, d) { x.fillStyle = '#0a0c0e'; x.fillRect(px, py, pw, ph);
    const fs = Math.max(8, Math.min(12, ph / 9)), n = d.engines.length;
    d.engines.forEach((e, i) => { const cx = px + pw * (i + .5) / n, r = Math.min(pw / n * .34, ph * .2), cy = py + r + 6; x.lineWidth = 4; x.strokeStyle = '#333a42'; x.beginPath(); x.arc(cx, cy, r, Math.PI * .75, Math.PI * 2.25); x.stroke(); x.strokeStyle = e.failed ? '#e33' : '#4ec27a'; x.beginPath(); x.arc(cx, cy, r, Math.PI * .75, Math.PI * (.75 + 1.5 * e.v)); x.stroke(); text(e.failed ? 'FAIL' : Math.round(e.v * 100), cx, cy, fs, e.failed ? '#f66' : '#fff'); });
    text(d.jet ? 'N1 %' : 'RPM %', px + pw / 2, py + ph * .47, fs, '#8d99a6');
    const bar = (y, label, v, col) => { text(label, px + 6, y, fs, '#8d99a6', 'left'); x.fillStyle = '#333a42'; x.fillRect(px + pw * .34, y - 4, pw * .6, 8); x.fillStyle = col; x.fillRect(px + pw * .34, y - 4, pw * .6 * v, 8); };
    bar(py + ph * .6, 'FUEL', d.fuel, d.fuel < .12 ? '#e33' : '#4ec27a'); bar(py + ph * .71, 'THR', d.throttle, '#5aa9ff'); bar(py + ph * .82, 'FLAP', d.flap, '#e0b33a');
    text('GEAR', px + 6, py + ph * .93, fs, '#8d99a6', 'left'); ['nose', 'left', 'right'].forEach((g, i) => { x.beginPath(); x.arc(px + pw * (.46 + i * .18), py + ph * .93, fs * .45, 0, TAU); x.fillStyle = d.gearHurt[g] >= .5 ? '#e33' : d.gear > .95 ? '#3fd066' : d.gear < .05 ? '#33383e' : '#e0a62a'; x.fill(); }); }

  // where the panel goes: clear of the touch controls when they are showing
  function layout(d) {
    const portrait = h > w, lift = d.touch && portrait ? 335 : 0, side = d.touch && !portrait && w > 620 ? 175 : 0;
    const cols = portrait && !lift ? 3 : 6, rows = portrait && !lift ? 2 : 1, wide = w - side * 2;
    const r = Math.min(wide / (cols * 2.45), h * (rows === 2 ? .085 : .125)), ph = r * 2.35 * rows + 16;
    return { cols, r, ph, side, wide, top: h - ph - lift };
  }
  function panel(d) {
    const { cols, r, ph, side, wide, top } = layout(d);
    // glareshield and panel
    x.fillStyle = '#121417'; x.beginPath(); x.moveTo(0, top + 14); x.quadraticCurveTo(w / 2, top - Math.min(ph * .2, 30), w, top + 14); x.lineTo(w, h); x.lineTo(0, h); x.fill();
    x.fillStyle = '#1d2126'; x.fillRect(0, top + 12, w, h - top);
    const gap = wide / cols, at = i => [side + gap * (i % cols + .5), top + 12 + r * 1.18 + Math.floor(i / cols) * r * 2.35];
    [airspeed, horizon, altimeter, compass, vsi].forEach((f, i) => f(...at(i), r, d));
    const [ex, ey] = at(5); engines(ex - Math.min(gap * .47, r * 1.4), ey - r * 1.05, Math.min(gap * .94, r * 2.8), r * 2.15, d);
    if (d.stall) text('STALL', w / 2, top - 18, 22, '#ff4d3d');
    return top;
  }
  function frames(d, top) { // windscreen posts
    x.fillStyle = '#15181c';
    const post = (x0, x1, t) => { x.beginPath(); x.moveTo(x0 - t, top + 20); x.lineTo(x1 - t * .6, 0); x.lineTo(x1 + t * .6, 0); x.lineTo(x0 + t, top + 20); x.fill(); };
    const t = Math.min(w, h) * .018;
    post(-w * .01, w * .09, t * 1.5); post(w * 1.01, w * .91, t * 1.5); if (d.wide) post(w * .5, w * .5, t * .45);
    x.fillRect(0, 0, w, h * .035);
  }
  function cabin() {
    const ww = Math.min(w * .7, h * .62), wh = Math.min(h * .78, ww * 1.4), cx = w / 2, cy = h * .47;
    x.fillStyle = '#b9b6ae'; x.beginPath(); x.rect(0, 0, w, h); x.roundRect(cx - ww / 2, cy - wh / 2, ww, wh, ww * .45); x.fill('evenodd');
    const shade = x.createRadialGradient(cx, cy, ww * .4, cx, cy, Math.max(w, h) * .8); shade.addColorStop(0, '#0000'); shade.addColorStop(1, '#000b'); x.fillStyle = shade; x.beginPath(); x.rect(0, 0, w, h); x.roundRect(cx - ww / 2, cy - wh / 2, ww, wh, ww * .45); x.fill('evenodd');
    x.lineWidth = ww * .06; x.strokeStyle = '#d9d6ce'; x.beginPath(); x.roundRect(cx - ww / 2, cy - wh / 2, ww, wh, ww * .45); x.stroke();
    x.lineWidth = 3; x.strokeStyle = '#77736b'; x.beginPath(); x.roundRect(cx - ww * .54, cy - wh * .52, ww * 1.08, wh * 1.04, ww * .48); x.stroke();
    x.fillStyle = '#39445a'; x.beginPath(); x.roundRect(-w * .05, h * .68, w * .2, h * .4, 30); x.fill(); // seat back in front
  }
  return {
    draw(mode, d) {
      size(); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, h);
      if (mode === 'cockpit') { frames(d, layout(d).top); panel(d); }
      else if (mode === 'pilot') { x.fillStyle = '#15181c'; x.beginPath(); x.moveTo(0, h * .88); x.quadraticCurveTo(w / 2, h * .8, w, h * .88); x.lineTo(w, h); x.lineTo(0, h); x.fill(); frames(d, h * .9); if (d.stall) text('STALL', w / 2, h * .75, 22, '#ff4d3d'); }
      else if (mode === 'cabin') cabin();
    },
    clear() { size(); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, canvas.width, canvas.height); }
  };
}
