// Procedural aircraft. Vertex: pos(3) normal(3) part(1) edge(1). Axes: +x left wing, +y up, +z nose.
// Materials: 0 skin, 1 glass, 2 nozzle metal, 3 dark, 4 hot, 5 white, 6 tyre, 7 bare metal, 8 accent paint, 9 prop blade
import { buildJet } from './jet.js';
function builder() {
  const v = [];
  const tri = (a, b, c, na, nb, nc, part, e = 1) => { for (const [p, n] of [[a, na], [b, nb], [c, nc]]) v.push(p[0], p[1], p[2], n[0], n[1], n[2], part, e); };
  const norm = n => { const l = Math.hypot(...n) || 1; return n.map(x => x / l); };
  const face = (a, b, c) => norm([(b[1]-a[1])*(c[2]-a[2])-(b[2]-a[2])*(c[1]-a[1]), (b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]), (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])]);
  // body of revolution-like loft along z: [z, cx, cy, halfW, halfH, squareness]
  function loft(st, part, seg = 28) {
    const rows = [];
    for (let i = 0; i < st.length - 1; i++) for (let k = 0; k < 4; k++) {
      const t = k / 4, p = [st[Math.max(0, i - 1)], st[i], st[i + 1], st[Math.min(st.length - 1, i + 2)]];
      rows.push(st[i].map((_, j) => { const [a, b, c, d] = p.map(q => q[j]); return j === 0 ? b + (c - b) * t : .5 * (2*b + (c-a)*t + (2*a-5*b+4*c-d)*t*t + (3*b-a-3*c+d)*t*t*t); }));
    }
    rows.push(st[st.length - 1]);
    const P = rows.map(([z, cx, cy, w, h, e]) => Array.from({ length: seg + 1 }, (_, s) => { const a = s / seg * Math.PI * 2, c = Math.cos(a), n = Math.sin(a);
      return [cx + Math.sign(c) * Math.abs(c) ** (2 / e) * Math.max(w, .001), cy + Math.sign(n) * Math.abs(n) ** (2 / e) * Math.max(h, .001), z]; }));
    const N = P.map((row, i) => row.map((p, s) => {
      const a = P[Math.max(0, i - 1)][s], b = P[Math.min(P.length - 1, i + 1)][s], c = row[(s + seg - 1) % seg], d = row[(s + 1) % seg];
      let n = face([0, 0, 0], [d[0]-c[0], d[1]-c[1], d[2]-c[2]], [b[0]-a[0], b[1]-a[1], b[2]-a[2]]);
      if (n[0] * (p[0] - rows[i][1]) + n[1] * (p[1] - rows[i][2]) < 0) n = n.map(x => -x);
      return n; }));
    for (let i = 0; i < P.length - 1; i++) for (let s = 0; s < seg; s++) {
      tri(P[i][s], P[i+1][s], P[i+1][s+1], N[i][s], N[i+1][s], N[i+1][s+1], part);
      tri(P[i][s], P[i+1][s+1], P[i][s+1], N[i][s], N[i+1][s+1], N[i][s+1], part);
    }
  }
  // aerofoil from stations [span, leadZ, trailZ, thickness]; map(span, z, offset) places it
  function surface(st, map, part, cuts = 1) {
    const C = [0, .05, .15, .35, .6, .85, 1], prof = t => 2.5 * Math.sqrt(t) * (1 - t) + .06;
    const S = [];
    for (let i = 0; i < st.length - 1; i++) for (let k = 0; k < cuts; k++) S.push(st[i].map((x, j) => x + (st[i+1][j] - x) * k / cuts));
    S.push(st[st.length - 1]);
    const span = Math.abs(S[S.length - 1][0] - S[0][0]);
    const vert = (i, j, side) => { const [s, le, te, th] = S[i], t = C[j]; return { p: map(s, le + (te - le) * t, side * th * prof(t)), e: Math.min(Math.min(t, 1 - t) * Math.abs(le - te), span) }; };
    const emit = (q, outward) => { let n = face(q[0].p, q[1].p, q[2].p); if (n[0]*outward[0]+n[1]*outward[1]+n[2]*outward[2] < 0) n = n.map(x => -x);
      for (const [a, b, c] of [[0,1,2],[0,2,3]]) { tri(q[a].p, q[b].p, q[c].p, n, n, n, part); const L = v.length; v[L-1] = q[c].e; v[L-9] = q[b].e; v[L-17] = q[a].e; } };
    for (const side of [1, -1]) { const o = map(S[0][0], S[0][1], side), z = map(S[0][0], S[0][1], 0), out = [o[0]-z[0], o[1]-z[1], o[2]-z[2]];
      for (let i = 0; i < S.length - 1; i++) for (let j = 0; j < C.length - 1; j++) emit([vert(i,j,side), vert(i+1,j,side), vert(i+1,j+1,side), vert(i,j+1,side)], out); }
  }
  function tube(a, b, r, part, seg = 10, r2 = r) {
    const d = norm([b[0]-a[0], b[1]-a[1], b[2]-a[2]]), u = norm(Math.abs(d[1]) < .9 ? [d[2], 0, -d[0]] : [0, -d[2], d[1]]), w = [d[1]*u[2]-d[2]*u[1], d[2]*u[0]-d[0]*u[2], d[0]*u[1]-d[1]*u[0]];
    const ring = (c, rr, k) => { const t = k / seg * Math.PI * 2, n = [0,1,2].map(i => u[i]*Math.cos(t) + w[i]*Math.sin(t)); return [[0,1,2].map(i => c[i] + n[i]*rr), n]; };
    for (let k = 0; k < seg; k++) {
      const [p0, n0] = ring(a, r, k), [p1, n1] = ring(a, r, k+1), [q0] = ring(b, r2, k), [q1] = ring(b, r2, k+1);
      tri(p0, q0, q1, n0, n0, n1, part); tri(p0, q1, p1, n0, n1, n1, part);
      tri(a, p1, p0, d.map(x=>-x), d.map(x=>-x), d.map(x=>-x), part); tri(b, q0, q1, d, d, d, part);
    }
  }
  return { v, tri, loft, surface, tube, done: () => new Float32Array(v) };
}
const wheel = (b, c, r, w) => { b.tube([c[0]-w/2, c[1], c[2]], [c[0]+w/2, c[1], c[2]], r, 6, 18); b.tube([c[0]-w*.55, c[1], c[2]], [c[0]+w*.55, c[1], c[2]], r*.5, 7, 12); };

export function buildAircraft(spec) {
  const L = spec.len, h = spec.gearH, span = spec.b / 2, lay = spec.layout, body = builder(), parts = [], info = { lights: {}, eye: null, cabin: null, win: null, fr: 1 };
  const part = (name, b, opts = {}) => parts.push({ name, data: b.done(), ...opts });
  const high = lay === 'highwing' || lay === 'turboprop';
  const R = lay === 'airliner' ? (spec.b > 45 ? 2.9 : 1.98) : lay === 'turboprop' ? 1.35 : lay === 'bizjet' ? .95 : lay === 'highwing' ? (spec.mass > 2000 ? .95 : .62) : .66;
  info.fr = R;
  const track = Math.max(1.1, spec.b * (lay === 'airliner' ? .11 : .12));
  let wy, rootLE, rootC, tipC, sweep, dihedral;
  if (lay === 'fighter') {
    info.eye = [0, 1.25, 4.3]; info.cabin = null;
    const jv = buildJet(); for (let i = 0; i < jv.length; i++) body.v.push(jv[i]);
    wy = 0; info.lights = { left: [6.75, 0, -3], right: [-6.75, 0, -3], tail: [0, .2, -7.8], beacon: [0, 1.1, -1], land: [0, -1, 5] };
  } else {
    // ---- fuselage ----
    const F = L / 2, slim = lay === 'highwing' || lay === 'lowwing';
    if (slim) body.loft([[F, 0, 0, R*.28, R*.28, 2], [F*.86, 0, 0, R*.7, R*.68, 2.6], [F*.55, 0, .05*R, R*.92, R*.9, 3.2], [F*.34, 0, .22*R, R, R*1.12, 3.4], [-F*.02, 0, .2*R, R*.95, R*1.08, 3.4], [-F*.4, 0, .15*R, R*.55, R*.6, 2.6], [-F*.92, 0, .28*R, R*.12, R*.2, 2], [-F, 0, .3*R, .02, .02, 2]], 0);
    else body.loft([[F, 0, -.18*R, .03, .03, 2], [F-.45*R, 0, -.14*R, R*.45, R*.42, 2], [F-1.5*R, 0, -.04*R, R*.83, R*.82, 2], [F-3*R, 0, 0, R, R, 2], [-F+6*R, 0, 0, R, R, 2], [-F+3*R, 0, .15*R, R*.72, R*.74, 2], [-F+1*R, 0, .38*R, R*.3, R*.38, 2], [-F, 0, .45*R, .03, .03, 2]], 0, 36);
    info.win = slim ? { y: R*.62, half: R*.36, z0: -F*.12, z1: F*.42, pitch: 1.1, ck0: F*.2, ck1: F*.45 }
      : { y: R*.22, half: lay === 'bizjet' ? .17 : .2, z0: -F+6*R, z1: F-3.6*R, pitch: lay === 'bizjet' ? 1.15 : .66, ck0: F-2.1*R, ck1: F-1.05*R };
    info.eye = slim ? [R*.35, R*.78, F*.26] : [R*.3, R*.42, F-1.7*R];
    info.cabin = spec.seats ? [slim ? R*.45 : R*.7, slim ? R*.66 : R*.6, slim ? F*.02 : -L*.09] : null;
    // ---- wing ----
    wy = high ? R * (lay === 'highwing' ? 1.2 : 1.0) : -R * .45;
    rootC = spec.c * (lay === 'airliner' ? 1.55 : lay === 'bizjet' ? 1.4 : 1.1); tipC = spec.c * (lay === 'airliner' ? .4 : lay === 'highwing' ? .95 : .55);
    sweep = lay === 'airliner' ? .5 : lay === 'bizjet' ? .42 : .03; dihedral = high ? .015 : .09; rootLE = rootC * .42;
  }
  const leadAt = x => rootLE - sweep * x, chordAt = x => rootC + (tipC - rootC) * Math.pow(x / span, lay === 'airliner' ? .8 : 1), yAt = x => wy + dihedral * x + (spec.curved ? Math.pow(x / span, 4) * spec.b * .035 : 0);
  if (lay !== 'fighter') {
    for (const s of [1, -1]) {
      const stations = [0, .12, .3, .48, .66, .82, .93, 1].map(f => { const x = f * span; return [x, leadAt(x), leadAt(x) - chordAt(x) * .74, chordAt(x) * .055]; });
      body.surface(stations, (x, z, o) => [s * x, yAt(x) + o, z], 0, 2);
      // flaps and ailerons hinge along the rear of the wing
      for (const [name, a, z] of [['flap', .12, .58], ['aileron', .62, .97]]) {
        const sb = builder(), x0 = a * span, x1 = z * span, hinge = x => leadAt(x) - chordAt(x) * .74;
        const mid = (x0 + x1) / 2, pivot = [s * mid, yAt(mid), hinge(mid)];
        sb.surface([x0, mid, x1].map(x => [x, hinge(x) - .03, hinge(x) - chordAt(x) * .26, chordAt(x) * .018]), (x, zz, o) => [s*x - pivot[0], yAt(x) + o - pivot[1], zz - pivot[2]], name === 'flap' ? 7 : 0);
        const ax = [s * (x1 - x0), yAt(x1) - yAt(x0), hinge(x1) - hinge(x0)];
        part(name + (s > 0 ? 'L' : 'R'), sb, { pivot, axis: ax.map(q => q * s / Math.hypot(...ax)), side: s });
      }
      if (lay === 'airliner' || lay === 'bizjet') { // winglet
        const x = span; body.surface([[0, leadAt(x), leadAt(x) - tipC, .07], [spec.c * .55, leadAt(x) - tipC * .7, leadAt(x) - tipC * 1.15, .025]], (u, z, o) => [s * (span + u * .28) + o, yAt(x) + u, z], 8);
      }
      if (lay === 'highwing') body.tube([s * R * .85, -R * .55, rootLE - rootC * .35], [s * span * .48, wy - .1, rootLE - rootC * .35], .05, 5, 8);
    }
    // ---- tail ----
    const F = L / 2, tT = lay === 'turboprop' || lay === 'bizjet';
    const finH = lay === 'airliner' ? spec.b * .19 : lay === 'turboprop' ? spec.b * .16 : lay === 'bizjet' ? spec.b * .17 : spec.b * .13;
    const finC = lay === 'airliner' ? spec.c * 1.35 : spec.c * 1.05, finBase = lay === 'airliner' ? R * .6 : R * .25, finZ = -F + finC * 1.25;
    body.surface([[0, finZ + finC * .5, finZ - finC * .55, finC * .05], [finH, finZ - finH * (lay === 'highwing' ? .25 : .65), finZ - finH * (lay === 'highwing' ? .25 : .65) - finC * .42, finC * .025]], (u, z, o) => [o, finBase + u, z], 8, 3);
    const rb = builder(), rz = u => finZ - finC * .55 + u / finH * (finZ - finH * (lay === 'highwing' ? .25 : .65) - finC * .42 - (finZ - finC * .55));
    const rpivot = [0, finBase + finH * .5, rz(finH * .5)];
    rb.surface([.12, .5, .94].map(f => [f * finH, rz(f * finH), rz(f * finH) - finC * .24 * (1 - f * .45), finC * .02]), (u, z, o) => [o, finBase + u - rpivot[1], z - rpivot[2]], 8);
    const rax = [0, finH, rz(finH) - rz(0)]; part('rudder', rb, { pivot: rpivot, axis: rax.map(q => q / Math.hypot(...rax)) });
    const hy = tT ? finBase + finH : R * (lay === 'airliner' ? .3 : .3), hSpan = span * (lay === 'airliner' ? .36 : .33), hc = finC * .72;
    const hz = tT ? finZ - finH * .65 : -F + hc * 1.25;
    const eb = builder(), epivot = [0, hy, hz - hc * .45];
    for (const s of [1, -1]) {
      body.surface([[0, hz + hc * .5, hz - hc * .45, hc * .05], [hSpan, hz - hSpan * sweep * .9, hz - hSpan * sweep * .9 - hc * .42, hc * .02]], (x, z, o) => [s * x, hy + o + x * (tT ? 0 : .08), z], 0, 2);
      const te = x => (hz - hc * .45) + x / hSpan * (hz - hSpan * sweep * .9 - hc * .42 - (hz - hc * .45));
      eb.surface([.08, .55, .95].map(f => [f * hSpan, te(f * hSpan), te(f * hSpan) - hc * .25 * (1 - f * .4), hc * .018]), (x, z, o) => [s * x, x * (tT ? 0 : .08) + o, z - epivot[2]], 0);
    }
    part('elevator', eb, { pivot: epivot, axis: [1, 0, 0] });
    info.lights = { left: [span, yAt(span), leadAt(span) - tipC * .4], right: [-span, yAt(span), leadAt(span) - tipC * .4], tail: [0, R * .45, -F - .1], beacon: [0, R * 1.2, 0], land: [0, -R * .9, F * .5] };
  }
  // ---- engines and propellers ----
  const prop = (pos, radius, blades, name) => {
    const pb = builder();
    for (let k = 0; k < blades; k++) { const a = k / blades * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      pb.surface([[radius * .08, .02, -.09, .025], [radius * .55, .08, -.12, .014], [radius, .03, -.05, .006]], (r, z, o) => [c * r - s * z * 1.6, s * r + c * z * 1.6, o + z * .5], 9); }
    pb.loft([[-.1, 0, 0, radius * .12, radius * .12, 2], [.18, 0, 0, radius * .1, radius * .1, 2], [.42, 0, 0, .01, .01, 2]], 7, 14);
    part(name, pb, { pivot: pos, spin: true, radius, engine: +name.slice(4) });
  };
  if (spec.type === 'fan') {
    const rear = lay === 'bizjet', er = rear ? .5 : (spec.b > 45 ? 1.65 : 1.02), el = er * 3.6;
    [1, -1].forEach((s, i) => {
      const x = rear ? s * (R + er * 1.15) : s * span * .34, y = rear ? R * .35 : Math.max(-h + er + .45, yAt(span * .34) - er * 1.15), z = rear ? -L * .27 : leadAt(span * .34) + er * .5;
      const e = builder();
      e.loft([[z + el * .5, x, y, er * .93, er * .93, 2], [z + el * .42, x, y, er, er, 2], [z, x, y, er * 1.04, er * 1.04, 2], [z - el * .34, x, y, er * .82, er * .82, 2]], 8, 24);
      e.loft([[z + el * .5, x, y, er * .93, er * .93, 2], [z + el * .46, x, y, er * .82, er * .82, 2], [z + el * .3, x, y, er * .8, er * .8, 2]], 7, 24);
      e.loft([[z + el * .3, x, y, er * .8, er * .8, 2], [z + el * .29, x, y, .01, .01, 2]], 3, 24);
      e.loft([[z + el * .3, x, y, er * .28, er * .28, 2], [z + el * .47, x, y, .01, .01, 2]], 5, 14);
      for (let k = 0; k < 18; k++) { const a = k / 18 * 6.283; e.tube([x + Math.cos(a) * er * .25, y + Math.sin(a) * er * .25, z + el * .32], [x + Math.cos(a + .25) * er * .76, y + Math.sin(a + .25) * er * .76, z + el * .32], er * .035, 7, 4, er * .07); }
      e.loft([[z - el * .34, x, y, er * .62, er * .62, 2], [z - el * .55, x, y, er * .45, er * .45, 2], [z - el * .72, x, y, .02, .02, 2]], 2, 18);
      if (rear) e.surface([[R * .8, z + er, z - er, .1], [Math.abs(x) - er * .8, z + er * .8, z - er, .07]], (u, zz, o) => [s * u, y + o, zz], 0);
      else e.surface([[0, z + el * .2, z - el * .3, .12], [Math.max(.2, yAt(span * .34) - y - er * .9), z + el * .05, z - el * .45, .1]], (u, zz, o) => [x + o, y + er * .9 + u, zz], 0);
      part('engine' + i, e, { engine: i, center: [x, y, z] });
    });
  } else if (spec.type === 'piston' && spec.n === 1) {
    prop([0, 0, L / 2 + .05], Math.min(1.35, h * .85), spec.floats ? 3 : 2, 'prop0');
  } else if (spec.type === 'piston' || spec.type === 'turboprop') {
    const tp = spec.type === 'turboprop', er = tp ? .62 : .36, x = tp ? span * .3 : span * .34;
    [1, -1].forEach((s, i) => {
      const e = builder(), y = yAt(x) - (tp ? er * .55 : 0), z = leadAt(x) + er * 3;
      e.loft([[z, s * x, y, er * .45, er * .45, 2], [z - er, s * x, y, er * .9, er * .95, 2.4], [z - er * 4, s * x, y, er, er, 2.4], [z - er * 8.5, s * x, y, er * .2, er * .25, 2]], 8, 18);
      part('engine' + i, e, { engine: i, center: [s * x, y, z - er * 3] });
      prop([s * x, y, z + .05], tp ? 2.1 : 1.0, tp ? 6 : 3, 'prop' + i);
    });
  }
  // ---- undercarriage ----
  if (spec.floats) {
    const fb = builder();
    for (const s of [1, -1]) {
      const x = s * 1.9, y = -h + .38;
      fb.loft([[5.2, x, y + .14, .03, .03, 2], [4.2, x, y, .34, .3, 2.6], [1.5, x, y - .02, .46, .38, 3], [-1.5, x, y, .42, .34, 3], [-4, x, y + .1, .16, .2, 2.4], [-4.4, x, y + .12, .02, .02, 2]], 5, 20);
      for (const z of [2.2, -1.4]) { fb.tube([x, y + .3, z], [s * .75, -.7, z], .07, 7); fb.tube([x, y + .3, z], [-s * .75, -.7, z], .04, 7); }
    }
    part('gearFloats', fb, { gearId: 'floats' });
  } else {
    const wr = lay === 'airliner' ? (spec.b > 45 ? .7 : .55) : lay === 'fighter' ? .42 : lay === 'turboprop' ? .42 : lay === 'bizjet' ? .33 : .24;
    for (const [name, x, z] of [['nose', 0, .32 * L], ['left', track, -.045 * L], ['right', -track, -.045 * L]]) {
      const gb = builder(), top = name === 'nose' ? -R * .6 : lay === 'fighter' ? -.4 : high && lay !== 'highwing' ? -R * .8 : lay === 'highwing' ? -R * .7 : wy - .1;
      const topX = lay === 'highwing' && name !== 'nose' ? x * R / track * .8 : x, rel = p => [p[0] - x, p[1] - top, p[2] - z];
      gb.tube(rel([topX, top, z]), rel([x, -h + wr, z]), wr * .2, 7);
      if (lay === 'airliner' || name !== 'nose') gb.tube(rel([topX, top - (top + h) * .2, z + (name === 'nose' ? -wr : wr)]), rel([x, -h + wr * 1.6, z]), wr * .09, 7, 6);
      const twin = lay === 'airliner' || lay === 'turboprop';
      for (const o of twin ? [-wr * .55, wr * .55] : [0]) wheel(gb, rel([x + o, -h + wr, z]), wr, wr * .6);
      part('gear_' + name, gb, { pivot: [x, top, z], gearId: name });
    }
  }
  // ---- split the airframe so that pieces can break off ----
  const all = body.v, groups = { body: [], wingL: [], wingR: [], tail: [] };
  for (let i = 0; i < all.length; i += 24) {
    const cx = (all[i] + all[i+8] + all[i+16]) / 3, cy = (all[i+1] + all[i+9] + all[i+17]) / 3, cz = (all[i+2] + all[i+10] + all[i+18]) / 3;
    const g = Math.abs(cx) > Math.max(span * .5, info.fr * 1.3) && cz > -L * .34 ? (cx > 0 ? 'wingL' : 'wingR') : cz < -L * .34 && (cy > info.fr * 1.15 || (lay === 'fighter' && cy > .7)) ? 'tail' : 'body';
    for (let k = 0; k < 24; k++) groups[g].push(all[i + k]);
  }
  for (const n in groups) if (groups[n].length) parts.push({ name: n, data: new Float32Array(groups[n]) });
  return { parts, info, wingRoot: x => [x, yAt(x), leadAt(x)], span };
}
