import { COMMON } from './shaders.js';
export const NBLOB = 5, NTRAIL = 32;
export const VOL_FS = `
in vec2 uv; layout(location=0) out vec4 oAir; layout(location=1) out vec4 oCloud;
uniform sampler2D uDepth; uniform sampler3D uVol; uniform mat4 uInvVP; uniform int uFrame,uQuality; uniform float uClouds,uAirOn;
uniform vec4 uBlob[${NBLOB}], uBlobR[${NBLOB}]; uniform vec4 uHole[${NTRAIL}]; uniform int uHoleN;
${COMMON}
uniform float uCover,uBase,uTop,uFogMul,uMist,uFlashL; uniform vec2 uDrift;
float ign(vec2 p){ p+=float(uFrame%64)*5.588238; return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
float remap(float v,float a,float b){ return clamp((v-a)/max(b-a,1e-3),0.,1.); }
float layerDensity(vec3 p,bool detail){
  float hf=(p.y-uBase)/(uTop-uBase); if(hf<=0.||hf>=1.) return 0.;
  vec2 w=p.xz+uDrift;
  float cover=smoothstep(.40-(uCover-.4)*.6,.72-(uCover-.4)*.55,fbm(w/1900.)*.75+fbm(w/640.)*.25);
  if(cover<=0.) return 0.;
  float prof=smoothstep(0.,.14,hf)*(1.-smoothstep(.45,1.,hf));
  vec3 s=textureLod(uVol,vec3(w.x,p.y*1.6,w.y)/3300.,0.).rgb;
  float d=remap(s.r*.65+s.g*.35, 1.-cover*prof*.86, 1.);
  if(detail&&d>0.){ float e=textureLod(uVol,vec3(w.x,p.y,w.y)/690.,0.).b; d=remap(d,e*.34,1.); }
  return d*.022;
}
float holeAt(vec3 p){ float m=1.;
  for(int i=0;i<uHoleN-1;i++){ vec4 a=uHole[i],b=uHole[i+1]; vec3 ab=b.xyz-a.xyz, ap=p-a.xyz;
    float t=clamp(dot(ap,ab)/max(dot(ab,ab),1e-3),0.,1.); float age=mix(a.w,b.w,t);
    float R=28.+age*10.; vec3 d=ap-ab*t; float l=length(d);
    float swirl=sin(atan(d.y,d.x)*3.+age*5.+t*3.)*3.*min(age,1.);
    m=min(m, 1.-(1.-smoothstep(R*.55,R*1.25,l+swirl))*(1.-smoothstep(4.,7.5,age))); }
  return m; }
float blobDensity(vec3 p,int i,bool detail){
  vec3 q=(p-uBlob[i].xyz)/uBlobR[i].xyz; float r=length(q); if(r>=1.) return 0.;
  vec3 s=textureLod(uVol,(p+uBlob[i].w*713.)/720.,0.).rgb;
  float d=remap((1.-r)*1.5+(s.r*.6+s.g*.4-.62)*1.9, 0.02, .55);
  d*=smoothstep(-.85,-.45,q.y)*smoothstep(1.,.82,r);
  if(detail&&d>0.){ vec3 e=textureLod(uVol,p/190.+vec3(0,uTime*.01,0),0.).rgb; d=remap(d,(e.g*.6+e.b*.4)*.66,1.); }
  return d*.058;
}
float cloudShadow(vec3 p){ // coverage of the broken layer between a point and the sun
  if(uClouds<.5||p.y>uBase) return 1.;
  vec3 q=p+uSun*((uBase+270.-p.y)/max(uSun.y,.05)); vec2 w=q.xz+uDrift;
  float cover=smoothstep(.40-(uCover-.4)*.6,.72-(uCover-.4)*.55,fbm(w/1900.)*.75+fbm(w/640.)*.25);
  return 1.-.6*cover; }
float hg(float mu,float g){ return (1.-g*g)/(4.*PI*pow(1.+g*g-2.*g*mu,1.5)); }
// march one cloud volume; blob<0 means the layer
void marchCloud(vec3 ro,vec3 rd,float t0,float t1,int blob,int N,float jit,inout vec3 col,inout float T,inout float dsum,inout float wsum){
  float mu=dot(rd,uSun);
  float phase=mix(hg(mu,.55),hg(mu,-.2),.35)+hg(mu,.90)*.22;
  vec3 ambT=sky(vec3(0,1,0))*1.9+vec3(.6,.65,.8)*uFlashL, ambB=sky(normalize(vec3(-uSun.x,.05,-uSun.z)))*.55+vec3(.03,.026,.022);
  float dt=(t1-t0)/float(N);
  for(int i=0;i<N;i++){
    float t=t0+(float(i)+jit)*dt; vec3 p=ro+rd*t;
    float d=blob<0?layerDensity(p,true):blobDensity(p,blob,true);
    if(d<=0.) continue;
    d*=holeAt(p); if(d<=1e-5) continue;
    // self shadowing: march towards the sun
    float tau=0., ls=blob<0?38.:13., lt=0.;
    for(int k=0;k<6;k++){ float st=ls*(1.+float(k)*.7); lt+=st; vec3 q=p+uSun*(lt-st*.5);
      float ld=blob<0?layerDensity(q,false):blobDensity(q,blob,false)*holeAt(q); tau+=ld*st; }
    float beer=exp(-tau)+.28*exp(-tau*.25)+.08*exp(-tau*.06);
    float powder=1.-.55*exp(-d*260.);
    float rim=hg(mu,.82)*exp(-tau*.6)*.45;
    float hf=blob<0?clamp((p.y-uBase)/(uTop-uBase),0.,1.):clamp((p.y-uBlob[blob].y)/uBlobR[blob].y*.5+.5,0.,1.);
    vec3 S=uSunCol*(beer*phase*powder+rim)*1.1*sunVis(p)+mix(ambB,ambT,hf)*(.6+.4*exp(-tau*.5))*.55+uSunCol*.006*exp(-tau*.08);
    float a=exp(-d*dt);
    // aerial perspective on the cloud itself
    float fogT=exp(-t*3.2e-5);
    S=mix(sky(normalize(vec3(rd.x,max(rd.y,.02),rd.z))),S,fogT);
    col+=T*(1.-a)*S; dsum+=t*T*(1.-a); wsum+=T*(1.-a); T*=a;
    if(T<.02){ T=0.; break; }
  }
}
void main(){
  float z=textureLod(uDepth,uv,0.).r;
  vec4 f=uInvVP*vec4(uv*2.-1.,z*2.-1.,1); vec3 wp=f.xyz/f.w;
  vec3 ro=uCam, rd=normalize(wp-ro); bool isSky=z>=.999999;
  float sceneT=isSky?1e6:length(wp-ro);
  float jit=ign(gl_FragCoord.xy);
  // clouds
  vec3 col=vec3(0); float T=1., dsum=0., wsum=0.;
  if(uClouds>.5&&uCover>.01){
    float a0=(uBase-ro.y)/rd.y, a1=(uTop-ro.y)/rd.y; float t0=max(min(a0,a1),0.), t1=max(a0,a1);
    t1=min(min(t1,sceneT),t0+4200.); bool layer=t1>t0&&t0<22000.;
    float bt0[${NBLOB}], bt1[${NBLOB}]; bool done[${NBLOB}];
    for(int i=0;i<${NBLOB};i++){ vec3 o=(ro-uBlob[i].xyz)/uBlobR[i].xyz, d=rd/uBlobR[i].xyz;
      float a=dot(d,d), b=dot(o,d), c=dot(o,o)-1., h=b*b-a*c; done[i]=true; bt0[i]=1e9;
      if(h>0.){ h=sqrt(h); bt0[i]=max((-b-h)/a,0.); bt1[i]=min((-b+h)/a,sceneT); done[i]=bt1[i]<=bt0[i]; } }
    bool layerFirst=layer&&ro.y>uBase-1.&&rd.y<=0.;
    if(layerFirst||(layer&&ro.y>uBase)) { marchCloud(ro,rd,t0,t1,-1,uQuality,jit,col,T,dsum,wsum); layer=false; }
    // blobs front to back
    for(int n=0;n<${NBLOB};n++){ int best=-1; float bd=1e9;
      for(int i=0;i<${NBLOB};i++) if(!done[i]&&bt0[i]<bd){ bd=bt0[i]; best=i; }
      if(best<0||T<=0.) break; done[best]=true;
      marchCloud(ro,rd,bt0[best],bt1[best],best,uQuality,jit,col,T,dsum,wsum); }
    if(layer&&T>0.) marchCloud(ro,rd,t0,t1,-1,uQuality,jit,col,T,dsum,wsum);
  }
  // air: height fog with sun visibility tested at every step
  float tmax=min(sceneT,isSky?26000.:30000.);
  vec3 L=vec3(0); float Ta=1.;
  if(uAirOn>.5){
    float mu=dot(rd,uSun);
    vec3 fogSky=sky(normalize(vec3(rd.x,clamp(rd.y,.015,.5),rd.z)));
    float prev=0.; const int N=56;
    for(int i=0;i<N;i++){
      float x=(float(i)+jit)/float(N); float t=tmax*x*x; float ds=t-prev; prev=t;
      vec3 p=ro+rd*(t-ds*.5);
      float dens=(8.0e-5*exp(-max(p.y,0.)/330.)+2.4e-5*exp(-max(p.y,0.)/1700.))*uFogMul+uMist*exp(-max(p.y-40.,0.)/160.);
      // low mist lying on the water
      dens+=1.3e-4*exp(-max(p.y,0.)/70.)*smoothstep(.45,.8,fbm(p.xz/900.+uTime*.008));
      float vis=sunVis(p)*cloudShadow(p);
      float a=exp(-dens*ds);
      vec3 S=fogSky*(.22+.78*vis)+uSunCol*vis*(hg(mu,.80)*.10)*exp(-max(p.y,0.)/900.);
      L+=Ta*(1.-a)*S; Ta*=a;
    }
  }
  float cd=wsum>0.?dsum/wsum:1e5;
  // air in front of the cloud only partly covers what lies behind it
  oAir=vec4(L,Ta);
  oCloud=vec4(col, T);
  if(uAirOn>.5&&T<1.){ float k=exp(-cd*5.0e-5); vec3 fs=sky(normalize(vec3(rd.x,clamp(rd.y,.015,.5),rd.z))); oCloud.rgb=mix(fs*(1.-T),col,k); }
}`;

// depth aware upsample of the half resolution march over the full resolution scene
export const COMPOSITE_FS = `
in vec2 uv; out vec4 o; uniform sampler2D uScene,uDepth,uAir,uCloud; uniform vec2 uHalf; uniform float uNear,uFar;
float lin(float z){ return 2.*uNear*uFar/(uFar+uNear-(z*2.-1.)*(uFar-uNear)); }
void main(){
  vec3 c=texture(uScene,uv).rgb; float z=lin(texture(uDepth,uv).r);
  vec2 p=uv*uHalf-.5, f=fract(p); ivec2 i=ivec2(floor(p));
  vec4 A=vec4(0),C=vec4(0); float W=0.;
  for(int y=-1;y<=2;y++) for(int x=-1;x<=2;x++){ ivec2 q=clamp(i+ivec2(x,y),ivec2(0),ivec2(uHalf)-1);
    float zq=lin(texture(uDepth,(vec2(q)+.5)/uHalf).r);
    vec2 d=vec2(x,y)-f; float w=exp(-dot(d,d)*.8)*(1./(1e-3+abs(zq-z)/z*25.+.02));
    A+=texelFetch(uAir,q,0)*w; C+=texelFetch(uCloud,q,0)*w; W+=w; }
  A/=W; C/=W;
  c=c*A.a+A.rgb;
  c=c*C.a+C.rgb;
  o=vec4(c,1);
}`;
