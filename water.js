import { COMMON } from './shaders.js';
export const NW = 64;
// Deep-water dispersion with surface tension: w^2 = g k + (sigma/rho) k^3
export function makeWaves() {
  let seed = 12345; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const a = new Float32Array(NW * 4), b = new Float32Array(NW * 4), wind = 0.5;
  let maxH = 0;
  for (let i = 0; i < NW; i++) { // longest first
    const u = (i + rnd() * 0.8) / NW, len = 48 * Math.pow(0.3 / 48, u), k = 2 * Math.PI / len;
    const spread = 0.45 + 1.3 * u, dir = wind + (rnd() - 0.5) * 2 * spread + (rnd() < 0.08 ? Math.PI * 0.7 : 0);
    const slope = 0.033 * (0.55 + 0.9 * rnd()) * (len > 14 ? 0.55 : 1);
    const amp = slope / k, w = Math.sqrt(9.81 * k + 7.28e-5 * k * k * k);
    a.set([Math.cos(dir) * k, Math.sin(dir) * k, amp, w], i * 4); b.set([rnd() * 6.2831, len, 0, 0], i * 4);
    maxH += amp * amp * 0.5;
  }
  return { a, b, rms: Math.sqrt(maxH) };
}
const WAVES = `
uniform vec4 uWA[${NW}],uWB[${NW}]; uniform float uWaveOn;`;
export const WATER_VS = `
layout(location=0) in vec2 g; uniform mat4 uVP,uPrevVP; out vec3 W; out vec4 cur,prv; out vec2 P0;
${COMMON}${WAVES}
void main(){ vec2 p=uCam.xz+g; P0=p; vec3 o=vec3(p.x,0,p.y); float r=length(g);
  float fade=1.-smoothstep(150.,900.,r);
  if(fade>0.) for(int i=0;i<20;i++){ vec4 a=uWA[i]; a.z*=uWaveOn; float ph=dot(a.xy,p)-a.w*uTime+uWB[i].x;
    o.y+=a.z*sin(ph)*fade; o.xz+=normalize(a.xy)*a.z*cos(ph)*.7*fade; }
  W=o; cur=uVP*vec4(o,1); prv=uPrevVP*vec4(o,1); gl_Position=cur; }`;

export const WATER_FS = `
in vec3 W; in vec4 cur,prv; in vec2 P0; layout(location=0) out vec4 o; layout(location=1) out vec4 vel;
uniform sampler2D uRefl,uJetShadow; uniform mat4 uShadowVP; uniform vec2 uRes; uniform float uRms,uRain;
uniform vec4 uTrail[40]; uniform int uTrailN;
${COMMON}${WAVES}
float D_GGX(float nh,float a){float a2=a*a,d=nh*nh*(a2-1.)+1.;return a2/(PI*d*d);}
void main(){
  vec4 gr=ground(W.xz); float depth=-gr.x;
  if(depth<-.6) discard;
  float dist=length(uCam-W); vec3 V=(uCam-W)/dist;
  float px=max(fwidth(P0.x),fwidth(P0.y));
  vec2 slope=vec2(0); float lost=0., h=0., crest=0.;
  float ice=smoothstep(.5,.8,gr.z);
  float calm=mix(.45,1.,smoothstep(.0,7.,depth));
  // gusts: patches of rougher and smoother water
  float gust=.6+.8*fbm(P0/260.+uTime*.02);
  for(int i=0;i<${NW};i++){ vec4 a=uWA[i]; float len=uWB[i].y;
    float k=length(a.xy), s=a.z*k; float keep=smoothstep(1.6,4.,len/px);
    lost+=s*s*.5*(1.-keep);
    if(keep<=0.) continue;
    float ph=dot(a.xy,P0)-a.w*uTime+uWB[i].x, c=cos(ph), sn=sin(ph);
    slope+=a.xy*a.z*c*keep; h+=a.z*sn*keep; crest+=s*sn*keep; }
  slope*=calm*gust*uWaveOn; lost*=gust*gust*uWaveOn*uWaveOn;
  if(uRain>0.){ vec2 rc=floor(P0/1.6); float ph=fract(vnoise(rc*13.7)*7.+uTime*1.9); vec2 q=P0/1.6-rc-.5; float rr=length(q);
    slope+=q/max(rr,.05)*sin((rr-ph*.6)*40.)*exp(-abs(rr-ph*.6)*14.)*(1.-ph)*uRain*.35*exp(-dist/250.); }
  vec3 N=normalize(vec3(-slope.x,1,-slope.y));
  // wake of the jet: churned trough and spreading V arms
  float foam=0.; vec2 push=vec2(0);
  for(int i=0;i<uTrailN-1;i++){ vec4 A=uTrail[i],B=uTrail[i+1]; if(A.w<0.||B.w<0.) continue;
    vec2 ab=B.xy-A.xy, ap=W.xz-A.xy; float t=clamp(dot(ap,ab)/max(dot(ab,ab),1e-3),0.,1.);
    vec2 d=ap-ab*t; float l=length(d), age=mix(A.z,B.z,t), str=mix(A.w,B.w,t)*exp(-age*.55);
    float width=4.+age*9.; str*=smoothstep(.0,.025,age);
    float core=(1.-smoothstep(width*.1,width*.6,l+(fbm(W.xz*.4)-.5)*width*.6))*exp(-age*.8);
    float arm=exp(-pow((l-width+(fbm(W.xz*.23+3.)-.5)*5.)/(1.0+age*1.1),2.));
    float f=str*max(core*.8,arm*.55); if(f>foam){ foam=f; push=d/max(l,.1)*sin((l-width)*1.3)*arm*str*.35; } }
  float fn=fbm(W.xz*.55+vec2(uTime*.35,0))*.6+fbm(W.xz*2.1-uTime*.5)*.4;
  N=normalize(N+vec3(push.x,0,push.y)+vec3(fn-.5,0,fbm(W.xz*.6+9.)-.5)*foam*.8);
  float nv=max(dot(N,V),.02);
  float rough=clamp(sqrt(sqrt(lost*2.+.00012)),.06,.5);
  // Fresnel
  float F=.02+.98*pow(1.-clamp(dot(N,V)+lost*1.5,0.,1.),5.);
  // mirrored scene, bent by the waves
  vec2 suv=gl_FragCoord.xy/uRes;
  vec2 bend=N.xz*vec2(.5,1.)*clamp(18./(dist*.12+14.),.05,1.)*.16;
  vec2 ruv=clamp(suv+vec2(bend.x,-abs(bend.y)*.5+bend.y*.5),vec2(.002),vec2(.998));
  float blur=rough*.012;
  vec3 refl=vec3(0); for(int i=-2;i<=2;i++) refl+=texture(uRefl,clamp(ruv+vec2(0,float(i)*blur*(1.-V.y)),vec2(.002),vec2(.998))).rgb; refl/=5.;
  // water body: turquoise over shallows, deep blue green further out
  float d=max(depth,0.), path=d/max(V.y,.25);
  float sh=sunVis(W+vec3(0,1,0));
  vec4 jc=uShadowVP*vec4(W,1); vec3 jq=jc.xyz/jc.w*.5+.5;
  if(jq.x>0.&&jq.x<1.&&jq.y>0.&&jq.y<1.&&jq.z<1.){ float s=0.; for(int i=0;i<4;i++) s+=step(jq.z-.0001,texture(uJetShadow,jq.xy+(vec2(i&1,i>>1)-.5)/400.).r); sh*=.35+.65*s/4.; }
  vec3 light=uSunCol*sh*max(uSun.y,0.)*.9+sky(vec3(0,1,0))*1.2;
  vec2 rp=W.xz-N.xz*d*.5;
  vec3 bed=vec3(.42,.36,.24)*(.55+.9*fbm(rp/4.3))*(.7+.6*fbm(rp/23.));
  vec3 T=exp(-vec3(.34,.075,.085)*(path+d*.6));
  vec3 turq=vec3(.010,.125,.125), deep=vec3(.0022,.017,.028);
  vec3 scat=mix(turq,deep,smoothstep(2.,30.,d));
  float sss=pow(clamp(dot(V,-uSun)*.5+.5,0.,1.),3.)*max(h/(uRms*2.)+.3,0.);
  vec3 body=(bed*T*.42+scat*(1.-exp(-d*.45))+vec3(.0,.05,.04)*sss)*light/PI*2.2;
  vec3 c=mix(body,refl,F);
  // sun glint
  vec3 H=normalize(uSun+V); float a=rough*rough;
  c+=uSunCol*sh*min(D_GGX(max(dot(N,H),0.),a)*(.02+.98*pow(1.-max(dot(V,H),0.),5.))/(4.*nv+.1),18.)*.5;
  // foam: surf bands at the shore, breaking crests, wake
  float band=sin(d*5.2-uTime*1.7+fn*5.)*.5+.5;
  float shore=(1.-smoothstep(.15,2.2,d))*smoothstep(.45,.75,fn+band*.35-d*.12)+(1.-smoothstep(0.,.35,d))*.8;
  float white=smoothstep(2.1-(uWaveOn-1.)*.9,3.1-(uWaveOn-1.)*.9,crest/max(uRms,.01)*.16+gust*1.2+h/(uRms*2.2)*.6)*smoothstep(.55,.75,fn)*smoothstep(3.,9.,d);
  float streak=fbm(W.xz*1.4+vec2(uTime*.8,0))*.55+fbm(W.xz*.33)*.45;
  float wk=foam*smoothstep(.34,.70,streak+foam*.14)*.85;
  float f=clamp(shore+white+wk*1.1,0.,1.);
  c=mix(c,vec3(.75,.78,.78)*(uSunCol*sh*.09+sky(vec3(0,1,0))*.9),f*.92);
  // blend into the wet stone at the very edge
  float alpha=smoothstep(-.6,-.05,depth+ (fn-.5)*.3);
  if(ice>0.){ float cr=fbm(W.xz/7.), sn=smoothstep(.45,.62,fbm(W.xz/90.+3.));
    vec3 ic=mix(vec3(.16,.28,.34),vec3(.75,.79,.84),sn)*(.9+.2*cr); float crack=1.-smoothstep(.005,.02,abs(fbm(W.xz/23.)-.5));
    ic=mix(ic,vec3(.6,.7,.75),crack*(1.-sn)*.6);
    vec3 icec=ic*(uSunCol*sh*max(uSun.y,0.)*.3+sky(vec3(0,1,0))*1.1)+refl*.12*(1.-sn);
    c=mix(c,icec,ice); }
  o=vec4(c,alpha);
  vel=vec4((cur.xy/cur.w-prv.xy/prv.w)*.5,0,alpha);
}`;

export const SPRAY_VS = `
layout(location=0) in vec4 p; layout(location=1) in float a; uniform mat4 uVP; uniform float uScale; out float al; out vec3 W;
void main(){ gl_Position=uVP*vec4(p.xyz,1); W=p.xyz; al=a; gl_PointSize=min(160.,p.w*uScale/max(gl_Position.w,1.)); }`;
export const SPRAY_FS = `
in float al; in vec3 W; layout(location=0) out vec4 o; layout(location=1) out vec4 vel;
${COMMON}
void main(){ vec2 q=gl_PointCoord*2.-1.; float r=dot(q,q); if(r>1.) discard;
  float n=fbm(q*2.2+W.xz*1.7+W.y*2.3);
  float a=al*(1.-r)*(1.-r)*(.75+.5*n);
  vec3 c=vec3(.8,.84,.86)*(uSunCol*sunVis(W)*.11+sky(vec3(0,1,0))*1.1);
  o=vec4(c,a); vel=vec4(0); }`;
