// Procedural twin-engine fighter. Vertex: pos(3) normal(3) part(1) edge(1)
export function buildJet() {
  const v = [];
  const push = (p, n, part, edge) => v.push(p[0], p[1], p[2], n[0], n[1], n[2], part, edge);
  const nrm = (a, b, c) => { const u=[b[0]-a[0],b[1]-a[1],b[2]-a[2]], w=[c[0]-a[0],c[1]-a[1],c[2]-a[2]];
    const n=[u[1]*w[2]-u[2]*w[1],u[2]*w[0]-u[0]*w[2],u[0]*w[1]-u[1]*w[0]], l=Math.hypot(...n)||1; return n.map(x=>x/l); };
  // lofted body along z with superellipse sections: [z, cx, cy, halfW, halfH, exponent]
  function loft(st, part, seg = 40) {
    const rows = [];
    for (let i = 0; i < st.length - 1; i++) for (let k = 0; k < 6; k++) {
      const t = k / 6, p = [st[Math.max(0,i-1)], st[i], st[i+1], st[Math.min(st.length-1,i+2)]];
      rows.push(st[i].map((_, j) => { const [a,b,c,d] = p.map(q => q[j]); const val = 0.5*(2*b+(c-a)*t+(2*a-5*b+4*c-d)*t*t+(3*b-a-3*c+d)*t*t*t); return j === 0 ? b + (c-b)*t : val; }));
    }
    rows.push(st[st.length-1]);
    const P = rows.map(([z,cx,cy,w,h,e]) => Array.from({length: seg+1}, (_, s) => { const a = s/seg*Math.PI*2, c = Math.cos(a), n = Math.sin(a);
      return [cx + Math.sign(c)*Math.abs(c)**(2/e)*Math.max(w,0.001), cy + Math.sign(n)*Math.abs(n)**(2/e)*Math.max(h,0.001), z]; }));
    const N = P.map((row, i) => row.map((p, s) => {
      const a = P[Math.max(0,i-1)][s], b = P[Math.min(P.length-1,i+1)][s], c = row[(s+seg-1)%seg], d = row[(s+1)%seg];
      const u=[d[0]-c[0],d[1]-c[1],d[2]-c[2]], w=[b[0]-a[0],b[1]-a[1],b[2]-a[2]];
      let n=[u[1]*w[2]-u[2]*w[1],u[2]*w[0]-u[0]*w[2],u[0]*w[1]-u[1]*w[0]]; const l=Math.hypot(...n)||1; n=n.map(x=>x/l);
      if (n[0]*(p[0]-rows[i][1]) + n[1]*(p[1]-rows[i][2]) < 0) n = n.map(x=>-x);
      return n; }));
    for (let i = 0; i < P.length-1; i++) for (let s = 0; s < seg; s++)
      for (const [a,b] of [[i,s],[i+1,s],[i+1,s+1],[i,s],[i+1,s+1],[i,s+1]]) push(P[a][b], N[a][b], part, 1);
  }
  // thin aerofoil surface from a planform: stations = [span, leadZ, trailZ, thickness]; map(span, chordwise, offset)
  function surface(st, map, part) {
    const C = [0, 0.04, 0.12, 0.3, 0.55, 0.8, 0.96, 1];
    const prof = t => 2.6*Math.sqrt(t)*(1-t)+0.04;
    for (let i = 0; i < st.length-1; i++) for (let j = 0; j < C.length-1; j++) for (const side of [1,-1]) {
      const q = [[i,j],[i+1,j],[i+1,j+1],[i,j+1]].map(([a,b]) => { const [s,le,te,th] = st[a], t = C[b];
        return { p: map(s, le+(te-le)*t, side*th*prof(t)), e: Math.min(t, 1-t)*(le-te) }; });
      let n = nrm(q[0].p, q[1].p, q[2].p); const o = map(0,0,side), z = map(0,0,0);
      if (n[0]*(o[0]-z[0])+n[1]*(o[1]-z[1])+n[2]*(o[2]-z[2]) < 0) n = n.map(x=>-x);
      for (const k of [0,1,2,0,2,3]) push(q[k].p, n, part, Math.min(q[k].e, (st[st.length-1][0]-st[0][0])));
    }
  }
  // fuselage and nose
  loft([[10.4,0,0,0.02,0.02,2],[9.0,0,0.02,0.34,0.30,2],[7.0,0,0.1,0.70,0.60,2.1],[4.8,0,0.15,0.92,0.82,2.3],[2.0,0,0.08,1.45,0.82,2.8],[-1.5,0,0.05,1.75,0.66,3],[-4.5,0,0.05,1.65,0.55,3],[-6.3,0,0.08,0.55,0.32,2.4],[-7.6,0,0.1,0.05,0.05,2]], 0);
  loft([[7.1,0,0.55,0.01,0.01,2],[6.2,0,0.72,0.34,0.30,2],[4.9,0,0.90,0.52,0.52,2],[3.3,0,0.85,0.48,0.48,2],[1.6,0,0.68,0.28,0.26,2],[0.2,0,0.55,0.02,0.02,2]], 1); // canopy
  for (const s of [1,-1]) {
    loft([[3.4,s*1.38,-0.34,0.50,0.52,4],[2.2,s*1.32,-0.32,0.60,0.62,3.6],[-1.0,s*1.05,-0.18,0.70,0.62,2.6],[-4.5,s*0.92,-0.05,0.68,0.62,2.2],[-6.6,s*0.90,0,0.62,0.60,2]], 0, 28); // engine trunks
    loft([[3.42,s*1.38,-0.34,0.44,0.46,4],[3.405,s*1.38,-0.34,0.01,0.01,4]], 3, 28); // intake mouth
    loft([[-6.6,s*0.9,0,0.60,0.58,2],[-7.2,s*0.9,0,0.54,0.52,2],[-7.9,s*0.9,0,0.43,0.42,2]], 2, 28); // nozzle
    loft([[-7.9,s*0.9,0,0.43,0.42,2],[-7.3,s*0.9,0,0.38,0.37,2],[-6.9,s*0.9,0,0.02,0.02,2]], 4, 28); // hot interior
    surface([[1.35,3.6,-3.9,0.17],[2.4,1.2,-3.9,0.12],[6.6,-2.3,-4.3,0.045]], (sp,z,o) => [s*sp, -0.02 - (sp-1.35)*0.015 + o, z], 0); // wing
    surface([[1.3,-4.4,-7.1,0.09],[4.0,-6.6,-7.8,0.03]], (sp,z,o) => [s*sp, -0.1 + o, z], 0); // tailplane
    surface([[0.3,-2.9,-6.2,0.09],[2.9,-5.4,-6.7,0.03]], (sp,z,o) => [s*(1.25 + sp*0.33) + o*0.95, 0.4 + sp*0.94 - o*0.33*s, z], 0); // fin
    loft([[0.0,s*6.68,-0.1,0.02,0.02,2],[-0.8,s*6.68,-0.1,0.11,0.11,2],[-4.0,s*6.68,-0.1,0.11,0.11,2],[-4.3,s*6.68,-0.1,0.04,0.04,2]], 5, 12); // missiles
    surface([[0.1,-3.3,-4.0,0.012],[0.45,-3.8,-4.1,0.008]], (sp,z,o) => [s*6.68 + s*sp*0.75, -0.1 + sp*0.66 + o, z], 5);
    surface([[0.1,-3.3,-4.0,0.012],[0.45,-3.8,-4.1,0.008]], (sp,z,o) => [s*6.68 + s*sp*0.75, -0.1 - sp*0.66 + o, z], 5);
  }
  return new Float32Array(v);
}
