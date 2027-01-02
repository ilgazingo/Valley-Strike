// Scenery: trees, buildings, airports, lights, particles.
import { COMMON, PBR, JET_VS } from './shaders.js';
import { toRunway, fromRunway } from './worldgen.js';

export const TREE_VS = `
layout(location=0) in vec3 p; layout(location=1) in vec3 nn; layout(location=2) in float m; layout(location=3) in vec3 at; layout(location=4) in float size;
uniform mat4 uVP; uniform float uWind,uTime; out vec3 W,N; out float mat; flat out float rnd;
void main(){ rnd=fract(at.x*.173+at.z*.291); float a=rnd*6.283, c=cos(a), s=sin(a); vec3 q=p*size; q.xz=mat2(c,s,-s,c)*q.xz;
  q.x+=sin(uTime*1.7+at.x*.1)*uWind*.004*q.y*p.y; W=at+q; N=vec3(c*nn.x-s*nn.z,nn.y,s*nn.x+c*nn.z); mat=m; gl_Position=uVP*vec4(W,1); }`;
export const TREE_FS = `
in vec3 W,N; in float mat; flat in float rnd; layout(location=0) out vec4 o; layout(location=1) out vec4 vel; uniform vec3 uLeaf; uniform float uSnowy;
${COMMON}${PBR}
void main(){ vec3 n=normalize(N+(vec3(vnoise(W.xz*3.+W.y),vnoise(W.zy*3.),vnoise(W.xy*3.))-.5)*1.3);
  vec3 albedo=mat>.5?vec3(.09,.065,.045):uLeaf*(.55+.9*rnd)*(.7+.6*vnoise(W.xz*2.3+W.y*1.7));
  if(mat<.5) albedo=mix(albedo,vec3(.75,.78,.82),uSnowy*smoothstep(.15,.7,n.y));
  float sh=sunVis(W+vec3(0,4,0));
  vec3 V=normalize(uCam-W); vec3 c=shade(n,V,albedo,.9,0.,.8,sh)+albedo*uSunCol*sh*.05*pow(max(dot(-V,uSun),0.),3.)+landing(W,n,albedo);
  o=vec4(c,1); vel=vec4(0); }`;
export const BOX_VS = `
layout(location=0) in vec3 p; layout(location=1) in vec3 nn; layout(location=3) in vec4 at; layout(location=4) in vec4 dim;
uniform mat4 uVP; out vec3 W,N,L; flat out float style; out float face;
void main(){ float c=cos(at.w), s=sin(at.w); vec3 q=p*dim.xyz; L=q; vec3 r=vec3(c*q.x-s*q.z,q.y,s*q.x+c*q.z); W=at.xyz+r;
  vec3 sn=normalize(nn/dim.xyz); N=vec3(c*sn.x-s*sn.z,sn.y,s*sn.x+c*sn.z); style=dim.w; face=abs(nn.x)>.5?1.:0.; gl_Position=uVP*vec4(W,1); }`;
export const BOX_FS = `
in vec3 W,N,L; flat in float style; in float face; layout(location=0) out vec4 o; layout(location=1) out vec4 vel; uniform float uRoof;
${COMMON}${PBR}
void main(){ int st=int(style); float tint=fract(style); vec3 n=normalize(N); vec3 V=normalize(uCam-W);
  vec3 albedo=vec3(.4); float rough=.8, metal=0.; vec3 emis=vec3(0);
  float u=face>.5?L.z:L.x; float wall=1.-step(.6,abs(n.y));
  float aa=max(fwidth(u),fwidth(L.y)); float dist=length(uCam-W);
  if(uRoof>.5){ albedo=tint<.4?vec3(.22,.07,.045):tint<.7?vec3(.08,.085,.1):vec3(.16,.11,.07); albedo*=.85+.3*step(.5,fract(L.y*3.)); albedo=mix(albedo,vec3(.8,.83,.87),uSnowCover); }
  else if(st<=1){ vec2 cell=st==1?vec2(2.6,3.4):vec2(3.6,3.3); vec2 id=floor(vec2(u,L.y)/cell), f=fract(vec2(u,L.y)/cell);
    float win=wall*step(.12,f.x)*step(f.x,st==1?.94:.78)*step(.22,f.y)*step(f.y,.86);
    win=mix(win,wall*.45,smoothstep(.6,2.5,aa));
    albedo=st==1?mix(vec3(.18,.22,.27),vec3(.10,.17,.2),tint):mix(vec3(.52,.47,.4),mix(vec3(.33,.16,.11),vec3(.6,.6,.62),step(.66,tint)),step(.33,tint));
    vec3 glass=st==1?vec3(.06,.11,.16):vec3(.03,.045,.065);
    albedo=mix(albedo,glass,win); metal=win*(st==1?.85:.5); rough=mix(.75,.08,win);
    float on=step(.58,fract(sin(dot(id+floor(W.xz/40.),vec2(12.9,78.2)))*43758.5));
    float far_=smoothstep(.25,1.2,aa); vec3 lamp=mix(vec3(1.,.72,.38),vec3(.75,.85,1.),step(.8,fract(tint*7.+id.y*.31)));
    emis=mix(lamp*win*on*.6, vec3(1.,.72,.4)*wall*.022*(.3+1.4*tint), far_)*uNight;
    if(n.y>.6) albedo=vec3(.16,.16,.17)*(.8+.4*vnoise(W.xz/3.)); }
  else if(st==2){ vec2 f=fract(vec2(u,L.y)/vec2(2.8,2.9)); float win=wall*step(.3,f.x)*step(f.x,.68)*step(.34,f.y)*step(f.y,.74);
    albedo=tint<.33?vec3(.66,.6,.5):tint<.66?vec3(.5,.2,.13):vec3(.72,.72,.7); albedo=mix(albedo,vec3(.04,.05,.07),win); rough=mix(.85,.15,win); emis=vec3(1.,.68,.32)*mix(win*step(.35,fract(tint*13.+floor(u/2.8)*.37)),wall*.025,smoothstep(.2,1.,aa))*uNight*.6; }
  else if(st==4){ albedo=mix(vec3(.25,.25,.24),vec3(.45,.43,.4),tint); if(tint>.8){ albedo=vec3(.45,.09,.05); rough=.5; } if(n.y>.6&&dim_deck(L)) albedo=vec3(.04,.042,.046); }
  else if(st==5){ albedo=vec3(.36,.38,.4)*(.85+.3*step(.5,fract(u*.7))); metal=.6; rough=.4; float door=wall*(1.-face)*step(abs(L.x),14.)*step(L.y,8.); albedo=mix(albedo,vec3(.05,.055,.06),door); emis=vec3(1.,.8,.5)*door*uNight*.25; }
  else { float win=wall*step(1.2,L.y)*step(L.y,9.)*step(.06,fract(u/3.)); albedo=mix(vec3(.62,.63,.65),vec3(.05,.1,.14),win); metal=win*.7; rough=mix(.6,.06,win); emis=vec3(1.,.86,.62)*win*uNight*.8; }
  albedo=mix(albedo,vec3(.78,.82,.86),uSnowCover*step(.6,n.y));
  float sh=sunVis(W+n*4.);
  vec3 c=shade(n,V,albedo,rough,metal,clamp(.55+L.y*.06,0.,1.),sh)+emis+landing(W,n,albedo);
  o=vec4(c,1); vel=vec4(0); }`.replace('&&dim_deck(L)', '');
export const STRIP_VS = `
layout(location=0) in vec3 p; layout(location=1) in vec4 d; uniform mat4 uVP; out vec3 W; out vec2 st; flat out float kind,half_;
void main(){ W=p; st=d.xy; kind=d.z; half_=d.w; gl_Position=uVP*vec4(p,1); gl_Position.z-=.00002*gl_Position.w; }`;
export const STRIP_FS = `
in vec3 W; in vec2 st; flat in float kind,half_; layout(location=0) out vec4 o; layout(location=1) out vec4 vel;
${COMMON}${PBR}
float box(float d,float h,float aa){ return 1.-smoothstep(h-aa,h+aa,abs(d)); }
void main(){ float aa=max(fwidth(st.x),fwidth(st.y))+.01; float s=st.x,t=st.y;
  vec3 albedo=vec3(.055,.058,.062)*(.75+.5*vnoise(W.xz*.9)*.6+.3*fbm(W.xz/14.)); float rough=.82; vec3 white=vec3(.62,.63,.62);
  if(kind<.5){ float e=half_-abs(s);
    float mark=box(abs(t)-21.,.45,aa);
    mark=max(mark,box(t,.45,aa)*step(.5,fract(s/50.))*step(80.,e));
    mark=max(mark,step(6.,e)*step(e,36.)*step(2.,abs(t))*step(abs(t),19.)*step(.5,fract(t/3.6)));
    mark=max(mark,box(abs(t)-8.,1.6,aa)*step(300.,e)*step(e,345.));
    mark=max(mark,box(abs(t)-9.,.8,aa)*step(.5,fract(e/150.))*step(150.,e)*step(e,760.)*(1.-step(300.,e)*step(e,345.)));
    albedo=mix(albedo,white,mark);
    float rubber=smoothstep(8.,2.,abs(abs(t)-5.))*smoothstep(200.,380.,e)*smoothstep(800.,450.,e); albedo*=1.-.45*rubber*fbm(vec2(t*.8,s*.03)); }
  else if(kind<1.5){ albedo*=1.25; albedo=mix(albedo,vec3(.55,.4,.04),max(box(t,.18,aa),box(abs(t)-half_+1.,.15,aa))); }
  else { albedo=vec3(.2,.2,.195)*(.85+.3*vnoise(W.xz*.4)); vec2 j=abs(fract(W.xz/7.)-.5); albedo*=1.-.3*step(.485,max(j.x,j.y)); albedo=mix(albedo,vec3(.55,.4,.04),box(mod(s,45.)-22.,.2,aa)*step(abs(t),18.)); }
  albedo=mix(albedo,vec3(.72,.75,.8),uSnowCover*.45*smoothstep(.4,.8,fbm(W.xz/9.)));
  albedo*=1.-.35*uWet; rough=mix(rough,.14,uWet*.85);
  vec3 V=normalize(uCam-W); float sh=sunVis(W+vec3(0,3,0))*jetShadow(W);
  vec3 c=shade(vec3(0,1,0),V,albedo,rough,0.,1.,sh)+landing(W,vec3(0,1,0),albedo);
  o=vec4(c,1); vel=vec4(0); }`;
export const LIGHT_VS = `
layout(location=0) in vec4 p; layout(location=1) in vec4 col; uniform mat4 uVP; uniform vec3 uCam,uPapi; uniform float uScale,uTime,uNight; out vec4 c;
void main(){ vec3 d=uCam-p.xyz; float dist=length(d); c=col;
  if(col.a>3.5){ float ang=degrees(atan(d.y,length(d.xz))); float unit=col.a-4.; bool white=ang>2.5+unit*.33; c=vec4(white?vec3(1.6,1.5,1.3):vec3(2.2,.05,.02),1); }
  else if(col.a>1.5){ float ph=fract(uTime*(col.a>2.5?1.4:.9)+p.w*.13); c=vec4(col.rgb*(ph<.07?3.:0.),1); }
  else c=vec4(col.rgb*(col.a>.5?max(uNight,.06):1.),1);
  gl_Position=uVP*vec4(p.xyz,1); gl_PointSize=clamp(uScale*1.5/max(gl_Position.w,1.),2.2,26.)*(1.+p.w*.0); }`;
export const LIGHT_FS = `in vec4 c; layout(location=0) out vec4 o; void main(){ vec2 q=gl_PointCoord*2.-1.; float a=max(0.,1.-dot(q,q)); o=vec4(c.rgb*a*a*3.,0); }`;
export const PART_VS = `
layout(location=0) in vec4 p; layout(location=1) in vec4 col; uniform mat4 uVP; uniform float uScale; out vec4 c; out vec3 W;
void main(){ gl_Position=uVP*vec4(p.xyz,1); W=p.xyz; c=col; gl_PointSize=min(220.,p.w*uScale/max(gl_Position.w,1.)); }`;
export const PART_FS = `
in vec4 c; in vec3 W; layout(location=0) out vec4 o; layout(location=1) out vec4 vel; uniform float uAdd;
${COMMON}
void main(){ vec2 q=gl_PointCoord*2.-1.; float r=dot(q,q); if(r>1.) discard; float n=fbm(q*2.2+W.xz*1.7+W.y*2.3);
  float a=c.a*(1.-r)*(1.-r)*(.6+.8*n);
  if(uAdd>.5){ o=vec4(c.rgb*a,0); return; }
  vec3 col=c.rgb*(uSunCol*sunVis(W)*.11+sky(vec3(0,1,0))*1.1);
  o=vec4(col,a); vel=vec4(0); }`;

// ---- meshes ----
function meshBuilder() {
  const v = [];
  const nrm = (a, b, c) => { const u = [b[0]-a[0], b[1]-a[1], b[2]-a[2]], w = [c[0]-a[0], c[1]-a[1], c[2]-a[2]]; const n = [u[1]*w[2]-u[2]*w[1], u[2]*w[0]-u[0]*w[2], u[0]*w[1]-u[1]*w[0]], l = Math.hypot(...n) || 1; return n.map(x => x / l); };
  const tri = (a, b, c, m, centre) => { let n = nrm(a, b, c); if (centre) { const d = [(a[0]+b[0]+c[0])/3 - centre[0], (a[1]+b[1]+c[1])/3 - centre[1], (a[2]+b[2]+c[2])/3 - centre[2]]; if (n[0]*d[0]+n[1]*d[1]+n[2]*d[2] < 0) n = n.map(x => -x); } for (const p of [a, b, c]) v.push(...p, ...n, m); };
  const cone = (y0, y1, r0, r1, seg, m) => { for (let i = 0; i < seg; i++) { const a = i / seg * 6.283, b = (i + 1) / seg * 6.283, p = (t, r, y) => [Math.cos(t) * r, y, Math.sin(t) * r], c = [0, (y0 + y1) / 2 - .05, 0]; tri(p(a, r0, y0), p(b, r0, y0), p(b, r1, y1), m, c); tri(p(a, r0, y0), p(b, r1, y1), p(a, r1, y1), m, c); } };
  return { v, tri, cone, done: () => new Float32Array(v) };
}
export function treeMeshes() {
  const conifer = meshBuilder(); conifer.cone(0, .25, .035, .03, 5, 1);
  for (let i = 0; i < 4; i++) conifer.cone(.14 + i * .19, .46 + i * .19, .25 - i * .045, 0, 9, 0);
  const broad = meshBuilder(); broad.cone(0, .4, .04, .025, 5, 1);
  const blob = (cx, cy, cz, r) => { const rows = 5, seg = 9, P = (i, j) => { const t = i / rows * Math.PI, a = j / seg * 6.283, k = r * (1 + .22 * Math.sin(a * 3 + i * 2.1 + cx * 20)); return [cx + Math.sin(t) * Math.cos(a) * k, cy - Math.cos(t) * k * .85, cz + Math.sin(t) * Math.sin(a) * k]; }; for (let i = 0; i < rows; i++) for (let j = 0; j < seg; j++) { broad.tri(P(i, j), P(i+1, j), P(i+1, j+1), 0, [cx, cy, cz]); broad.tri(P(i, j), P(i+1, j+1), P(i, j+1), 0, [cx, cy, cz]); } };
  blob(0, .64, 0, .27); blob(.17, .52, .08, .17); blob(-.15, .56, -.1, .18); blob(.02, .84, .03, .16);
  const palm = meshBuilder(); for (let i = 0; i < 5; i++) { const y = i * .16, lean = (k) => k * k * .16; const seg = 5; for (let s = 0; s < seg; s++) { const a = s / seg * 6.283, b = (s + 1) / seg * 6.283, P = (t, yy) => [Math.cos(t) * .022 + lean(yy), yy, Math.sin(t) * .022]; palm.tri(P(a, y), P(b, y), P(b, y + .16), 1, [lean(y), y, 0]); palm.tri(P(a, y), P(b, y + .16), P(a, y + .16), 1, [lean(y), y, 0]); } }
  for (let k = 0; k < 8; k++) { const a = k / 8 * 6.283, d = [Math.cos(a), Math.sin(a)], side = [-d[1] * .07, d[0] * .07], top = [.102, .8, 0];
    const p = (t, w) => [top[0] + d[0] * t * .42 + side[0] * w, top[1] + Math.sin(t * 2.4) * .09 - t * t * .14, d[1] * t * .42 + side[1] * w];
    palm.tri(top, p(.5, 1), p(1, 0), 0); palm.tri(top, p(1, 0), p(.5, -1), 0); }
  const scrub = meshBuilder(); scrub.cone(0, .22, .2, .16, 7, 0); scrub.cone(.22, .34, .16, 0, 7, 0);
  return [conifer.done(), broad.done(), palm.done(), scrub.done()];
}
export function boxMesh() {
  const m = meshBuilder(), P = (x, y, z) => [x * .5, y, z * .5], c = [0, .5, 0];
  for (const [a, b, d, e] of [[P(-1,0,1), P(1,0,1), P(1,1,1), P(-1,1,1)], [P(1,0,-1), P(-1,0,-1), P(-1,1,-1), P(1,1,-1)], [P(1,0,1), P(1,0,-1), P(1,1,-1), P(1,1,1)], [P(-1,0,-1), P(-1,0,1), P(-1,1,1), P(-1,1,-1)], [P(-1,1,1), P(1,1,1), P(1,1,-1), P(-1,1,-1)]]) { m.tri(a, b, d, 0, c); m.tri(a, d, e, 0, c); }
  return m.done();
}
export function roofMesh() {
  const m = meshBuilder(), c = [0, .2, 0], A = [-.5, 0, .5], B = [.5, 0, .5], C = [.5, 0, -.5], D = [-.5, 0, -.5], E = [-.5, 1, 0], F = [.5, 1, 0];
  m.tri(A, B, F, 0, c); m.tri(A, F, E, 0, c); m.tri(C, D, E, 0, c); m.tri(C, E, F, 0, c); m.tri(B, C, F, 0, c); m.tri(D, A, E, 0, c);
  return m.done();
}
export function sockMesh() {
  const m = meshBuilder(); for (let i = 0; i < 5; i++) { const z0 = i * 1.1, z1 = z0 + 1.1, r0 = .8 - i * .11, r1 = r0 - .11; for (let s = 0; s < 10; s++) { const a = s / 10 * 6.283, b = (s + 1) / 10 * 6.283, P = (t, r, z) => [Math.cos(t) * r, Math.sin(t) * r, z]; m.tri(P(a, r0, z0), P(b, r0, z0), P(b, r1, z1), i % 2 ? 5 : 8, [0, 0, z0]); m.tri(P(a, r0, z0), P(b, r1, z1), P(a, r1, z1), i % 2 ? 5 : 8, [0, 0, z0]); } }
  const out = []; for (let i = 0; i < m.v.length; i += 7) out.push(...m.v.slice(i, i + 7), 1); return new Float32Array(out);
}

// ---- one airport: pavement, buildings, lights, parked aircraft ----
export function buildAirport(a) {
  const strips = [], boxes = [], lights = [], parked = [], obstacles = [], y = a.elev + .12, H = a.half;
  const quad = (s0, s1, t0, t1, kind, half, lift = 0) => { const n = Math.ceil((s1 - s0) / 200);
    for (let i = 0; i < n; i++) { const a0 = s0 + (s1 - s0) * i / n, a1 = s0 + (s1 - s0) * (i + 1) / n, mid = (t0 + t1) / 2;
      for (const [s, t] of [[a0, t0], [a1, t0], [a1, t1], [a0, t0], [a1, t1], [a0, t1]]) { const [x, z] = fromRunway(a, s, t); strips.push(x, y + lift, z, kind === 1 && t1 - t0 > s1 - s0 ? t - (t0 + t1) / 2 : s, kind === 1 && t1 - t0 > s1 - s0 ? s - (s0 + s1) / 2 : t - (kind === 0 ? 0 : mid), kind, half); } } };
  quad(-H, H, -23, 23, 0, H, .04);
  quad(-H + 40, H - 40, 88, 112, 1, 12);
  for (const s of [-H + 60, -H / 2, 0, H / 2, H - 60]) quad(s - 12, s + 12, 23, 88, 1, 12);
  quad(-380, 380, 112, 270, 2, 380, -.02);
  const wx = (s, t) => fromRunway(a, s, t);
  const rot = Math.atan2(Math.cos(a.hdg), -Math.sin(a.hdg)); // box x axis along the runway
  const box = (s, t, w, h, d, style, lift = 0) => { const [x, z] = wx(s, t); boxes.push(x, a.elev + lift, z, rot, w, h, d, style); if (h > 2) obstacles.push([x, z, Math.min(w, d) * .55, a.elev + h + lift]); };
  for (let i = 0; i < 4; i++) box(-340 + i * 56, 305, 44, 13, 40, 5.5);
  box(70, 305, 170, 12, 34, 6.5); box(70, 300, 60, 5, 20, 6.5, 12);
  box(225, 300, 9, 30, 9, 4.6); box(225, 300, 16, 5, 16, 6.5, 30);
  const light = (s, t, h, col, type, phase = 0) => { const [x, z] = wx(s, t); lights.push(x, a.elev + h, z, phase, col[0], col[1], col[2], type); };
  for (let s = -H; s <= H; s += 60) { light(s, -25, .5, [1, .85, .55], 1); light(s, 25, .5, [1, .85, .55], 1); }
  for (let t = -20; t <= 20; t += 5) { light(-H - 3, t, .5, [.1, 1.2, .3], 0.6); light(H + 3, t, .5, [1.2, .08, .05], 0.6); }
  for (const end of [-1, 1]) for (let k = 1; k <= 9; k++) { for (const t of [-4, 0, 4]) light(end * (H + 40 + k * 45), t, 1.2, [1, .95, .85], 1); light(end * (H + 40 + k * 45), 0, 1.4, [1.5, 1.5, 1.7], 3, -k * end); }
  for (const end of [-1, 1]) for (let u = 0; u < 4; u++) light(end * (H - 320), -end * (34 + u * 8), .8, [1, 1, 1], 4 + u); // PAPI glide slope lights
  for (let s = -H + 40; s < H; s += 90) { light(s, 87, .4, [.1, .25, 1.2], 1); light(s, 113, .4, [.1, .25, 1.2], 1); }
  for (let s = -360; s <= 360; s += 90) light(s, 268, 9, [1, .9, .65], 1);
  light(225, 300, 36, [1, .1, .05], 2.1);
  [['b737', -250, 160], ['a320', 40, 165], ['citation', 190, 160], ['c172', 260, 145], ['atr', -130, 165]].forEach(([id, s, t], i) => { if (H > 1100 || i > 1) { const [x, z] = wx(s, t); parked.push({ id, x, y: a.elev, z, heading: a.hdg + Math.PI / 2 }); } });
  const [sx, sz] = wx(-H + 380, -70);
  return { a, strips: new Float32Array(strips), boxes: new Float32Array(boxes), lights: new Float32Array(lights), parked, obstacles, sock: [sx, a.elev + 8, sz] };
}
