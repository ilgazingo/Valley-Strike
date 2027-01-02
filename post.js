export const MOTION_FS = `
in vec2 uv; out vec4 o; uniform sampler2D uColor,uVel; uniform float uShutter,uJit;
void main(){
  vec2 v=texture(uVel,uv).xy*uShutter; float l=length(v); if(l>.045) v*=.045/l;
  vec3 c=vec3(0); float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))+uJit));
  const int N=12;
  for(int i=0;i<N;i++){ float t=(float(i)+j)/float(N)-.5; c+=texture(uColor,uv+v*t).rgb; }
  o=vec4(c/float(N),1);
}`;
export const ADD_FS = `in vec2 uv; out vec4 o; uniform sampler2D uColor; uniform float uWeight; void main(){ o=vec4(texture(uColor,uv).rgb*uWeight,uWeight); }`;
export const DOWN_FS = `
in vec2 uv; out vec4 o; uniform sampler2D uColor; uniform vec2 uTexel; uniform float uThreshold;
vec3 s(vec2 d){ return texture(uColor,uv+d*uTexel).rgb; }
void main(){
  vec3 c=s(vec2(0))*.25+(s(vec2(-1,-1))+s(vec2(1,-1))+s(vec2(-1,1))+s(vec2(1,1)))*.125+(s(vec2(-2,0))+s(vec2(2,0))+s(vec2(0,-2))+s(vec2(0,2)))*.0625;
  if(uThreshold>0.){ float l=max(c.r,max(c.g,c.b)); c*=max(l-uThreshold,0.)/max(l,1e-4); c=min(c,vec3(12)); }
  o=vec4(c,1);
}`;
export const UP_FS = `
in vec2 uv; out vec4 o; uniform sampler2D uColor; uniform vec2 uTexel;
void main(){ vec3 c=vec3(0); for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++) c+=texture(uColor,uv+vec2(x,y)*uTexel).rgb*float((2-abs(x))*(2-abs(y))); o=vec4(c/16.,1); }`;
export const FINAL_FS = `
in vec2 uv; out vec4 o; uniform sampler2D uColor,uBloom; uniform float uTime,uFilm,uExposure,uFlash,uRain,uSnow,uGust; uniform vec2 uRes;
vec3 filmic(vec3 x){ // toe, straight section and a long shoulder that stays below white
  x*=.9; vec3 a=(x*(2.51*x+.03))/(x*(2.43*x+.59)+.14);
  vec3 sh=.80+.175*(1.-exp(-(max(a,.80)-.80)*4.));
  return mix(a,sh,step(.80,a)); }
vec3 fetch(vec2 p){ return texture(uColor,p).rgb+texture(uBloom,p).rgb*.075*uFilm; }
float hash(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
void main(){
  vec2 d=uv-.5; float r2=dot(d,d);
  vec2 ca=d*r2*.0065*uFilm;
  vec3 c=vec3(fetch(uv-ca).r, fetch(uv).g, fetch(uv+ca).b);
  // soften stair steps left on high contrast edges
  vec2 px=1./uRes; vec3 n=texture(uColor,uv+vec2(0,px.y)).rgb,s=texture(uColor,uv-vec2(0,px.y)).rgb,e=texture(uColor,uv+vec2(px.x,0)).rgb,w=texture(uColor,uv-vec2(px.x,0)).rgb;
  c*=uExposure;
  c=filmic(c);
  float l=dot(c,vec3(.2126,.7152,.0722));
  if(uFilm>.5){
    c=mix(vec3(l),c,1.07);
    c*=mix(vec3(.91,.98,1.11),vec3(1.0),smoothstep(0.,.42,l));   // blue shadows
    c*=mix(vec3(1.0),vec3(1.055,1.005,.925),smoothstep(.38,.95,l)); // warm highlights
    c*=1.-.34*smoothstep(.12,.62,r2);
  }
  c=pow(clamp(c,0.,1.),vec3(1./2.2));
  if(uRain>0.){ for(int i=0;i<2;i++){ float k=float(i)+1.; vec2 q=vec2((uv.x+uv.y*uGust)*(uRes.x/uRes.y)*55.*k, uv.y*3.*k+uTime*(9.+k*3.));
      vec2 id=floor(q); float h=hash(id+k*7.); float x=abs(fract(q.x)-.3-h*.4); float y=fract(q.y);
      c+=vec3(.6,.68,.78)*step(1.-.35*uRain,h)*smoothstep(.09,.0,x)*smoothstep(0.,.3,y)*smoothstep(1.,.5,y)*.13*(.4+l); } }
  if(uSnow>0.){ for(int i=0;i<3;i++){ float k=float(i)+1.; vec2 q=uv*vec2(uRes.x/uRes.y,1.)*(9.+k*8.)+vec2(uTime*uGust*6.+sin(uTime+k+uv.y*5.)*.3, uTime*(1.2+k*.4));
      vec2 id=floor(q); float h=hash(id+k*31.); vec2 f=fract(q)-.5-(vec2(h,fract(h*91.))-.5)*.6;
      c+=vec3(.85,.88,.95)*step(1.-.4*uSnow,h)*smoothstep(.09,.02,length(f))*.5*(.35+l); } }
  c+=(hash(gl_FragCoord.xy+fract(uTime*13.7)*431.)+hash(gl_FragCoord.yx-fract(uTime*7.3)*197.)-1.)*(uFilm>.5?.022*(1.-l*.6):.004);
  c=mix(c,vec3(1.,.55,.25),uFlash);
  o=vec4(min(c,vec3(.985)),1);
}`;
