export const FULL_VS = `out vec2 uv;void main(){uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(uv*2.-1.,0,1);}`;

const COMMON = `
const float PI=3.14159265;
uniform vec3 uSun,uSunCol,uCam; uniform float uTime,uNight,uOver,uSnowCover,uWet;
uniform sampler2D uH0,uH1,uSunMap,uSky,uNoise; uniform vec2 uC0,uC1,uSC;
vec4 bil(sampler2D s,vec2 p,float cell){ vec2 t=p/cell-.5; vec2 fl=floor(t); ivec2 i=ivec2(fl); vec2 f=t-fl;
  vec4 a=texelFetch(s,i&1023,0),b=texelFetch(s,(i+ivec2(1,0))&1023,0),c=texelFetch(s,(i+ivec2(0,1))&1023,0),d=texelFetch(s,(i+ivec2(1))&1023,0);
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y); }
// height, aridity, cold, land use
vec4 ground(vec2 p){ vec2 q=abs(p-uC0); float m=max(q.x,q.y);
  if(m<5000.) return bil(uH0,p,12.);
  if(m>5600.) return bil(uH1,p,96.);
  return mix(bil(uH0,p,12.),bil(uH1,p,96.),(m-5000.)/600.); }
float height(vec2 p){ return ground(p).x; }
float sunVis(vec3 p){ vec2 u=(p.xz-uSC)/24576.+.5; if(u.x<=0.||u.x>=1.||u.y<=0.||u.y>=1.) return 1.;
  vec2 s=textureLod(uSunMap,u,0.).rg; return smoothstep(s.x-s.y-6.,s.x+s.y+6.,p.y); }
float vnoise(vec2 p){ return textureLod(uNoise,p/256.,0.).r; }
float fbm(vec2 p){ return vnoise(p)*.55+vnoise(p*2.03+17.)*.3+vnoise(p*4.1+5.)*.15; }
vec2 skyUV(vec3 d){ float e=asin(clamp(d.y,-1.,1.)); return vec2(atan(d.x,d.z)/(2.*PI)+.5, .5+.5*sign(e)*sqrt(abs(e)/(PI*.5))); }
vec3 sky(vec3 d){ return textureLod(uSky,skyUV(d),0.).rgb; }
`;

const PBR = `
uniform vec3 uLandPos,uLandDir; uniform float uLandOn;
vec3 landing(vec3 p,vec3 n,vec3 albedo){ if(uLandOn<.01) return vec3(0); vec3 d=p-uLandPos; float l=length(d); d/=max(l,.01);
  float cone=smoothstep(.86,.975,dot(d,uLandDir)); return albedo*vec3(1,.96,.86)*cone*max(dot(n,-d),.12)*uLandOn*2200./(900.+l*l); }
uniform samplerCube uEnv,uIrr; uniform sampler2D uJetShadow; uniform mat4 uShadowVP;
float D_GGX(float nh,float a){float a2=a*a,d=nh*nh*(a2-1.)+1.;return a2/(PI*d*d);}
float jetShadow(vec3 p){ vec4 c=uShadowVP*vec4(p,1); vec3 q=c.xyz/c.w*.5+.5;
  if(q.x<=0.||q.x>=1.||q.y<=0.||q.y>=1.||q.z>=1.) return 1.;
  float s=0.; for(int i=0;i<12;i++){ float a=float(i)*2.39996, r=sqrt((float(i)+.5)/12.)*3./1024.;
    s+=step(q.z-.00012, texture(uJetShadow,q.xy+vec2(cos(a),sin(a))*r).r); } return s/12.; }
vec3 shade(vec3 N,vec3 V,vec3 albedo,float rough,float metal,float ao,float shadow){
  vec3 L=uSun, H=normalize(L+V); float nl=max(dot(N,L),0.), nv=max(dot(N,V),1e-4), nh=max(dot(N,H),0.), vh=max(dot(V,H),0.);
  vec3 F0=mix(vec3(.04),albedo,metal); float a=max(rough*rough,.002);
  vec3 F=F0+(1.-F0)*pow(1.-vh,5.);
  float k=a*.5, G=.25/((nl*(1.-k)+k)*(nv*(1.-k)+k));
  vec3 spec=D_GGX(nh,a)*G*F;
  vec3 diff=albedo*(1.-metal)*(1.-F)/PI;
  vec3 direct=(diff+spec)*uSunCol*nl*shadow;
  // image based light from the sky environment map
  vec3 R=reflect(-V,N);
  vec4 c0=vec4(-1,-.0275,-.572,.022), c1=vec4(1,.0425,1.04,-.04); vec4 r=rough*c0+c1;
  float a004=min(r.x*r.x,exp2(-9.28*nv))*r.x+r.y; vec2 ab=vec2(-1.04,1.04)*a004+r.zw;
  vec3 irr=texture(uIrr,N).rgb;
  vec3 pref=textureLod(uEnv,R,rough*5.).rgb;
  float so=clamp(ao+nv-1.+ao,0.,1.);
  vec3 amb=irr*albedo*(1.-metal)*ao + pref*(F0*ab.x+ab.y)*so;
  return direct+amb;
}`;

export const SKY_FS = `
in vec2 uv; out vec4 o; uniform vec3 uSun,uMoon; uniform float uOver,uDayLight;
const float PI=3.14159265, Rg=6360e3, Ra=6460e3;
const vec3 BR=vec3(5.8e-6,13.5e-6,33.1e-6); const float BM=4.2e-6;
vec2 sphere(vec3 o,vec3 d,float r){float b=dot(o,d),c=dot(o,o)-r*r,h=b*b-c; if(h<0.)return vec2(-1); h=sqrt(h); return vec2(-b-h,-b+h);}
vec2 optical(vec3 p,vec3 d){ float t=sphere(p,d,Ra).y/12.; vec2 s=vec2(0); for(int i=0;i<12;i++){ float h=length(p+d*(float(i)+.5)*t)-Rg; s+=exp(-max(h,0.)/vec2(8000,1200))*t;} return s; }
void main(){
  float az=(uv.x-.5)*2.*PI, v=uv.y*2.-1., el=sign(v)*v*v*PI*.5;
  vec3 d=vec3(sin(az)*cos(el),sin(el),cos(az)*cos(el));
  vec3 dd=normalize(vec3(d.x,max(d.y,.004),d.z));
  vec3 p=vec3(0,Rg+400.,0); float tmax=sphere(p,dd,Ra).y; vec2 od=vec2(0); vec3 sr=vec3(0),sm=vec3(0); float prev=0.;
  for(int i=0;i<48;i++){ float f=(float(i)+1.)/48.; float t1=tmax*f*f, ds=t1-prev; vec3 q=p+dd*(prev+ds*.5); prev=t1;
    float h=length(q)-Rg; vec2 dens=exp(-max(h,0.)/vec2(8000,1200))*ds; od+=dens;
    if(sphere(q,uSun,Rg).x>0.) continue;
    vec2 ol=optical(q,uSun); vec3 T=exp(-(BR*(od.x+ol.x)+BM*1.1*(od.y+ol.y)));
    sr+=T*dens.x; sm+=T*dens.y; }
  float mu=dot(dd,uSun), g=.76;
  float pr=3./(16.*PI)*(1.+mu*mu);
  float pm=3./(8.*PI)*((1.-g*g)*(1.+mu*mu))/((2.+g*g)*pow(1.+g*g-2.*g*mu,1.5));
  vec3 c=20.*(sr*BR*pr+sm*BM*pm);
  c+=vec3(.012,.022,.045); // multiple scattering fill
  float day=smoothstep(-.14,.08,uSun.y);
  c*=day;
  // moonlit night sky and twilight glow
  c+=vec3(.0022,.0040,.0095)*(1.+1.5*pow(max(dot(dd,uMoon),0.),6.))*(1.-smoothstep(.05,.25,uSun.y));
  float grey=dot(c,vec3(.25,.6,.15));
  c=mix(c, vec3(.78,.84,.93)*(grey*.55+.012+.22*uDayLight)*(.7+.5*max(d.y,0.)), uOver);
  if(d.y<0.) c=mix(c, c*vec3(.45,.45,.48), smoothstep(0.,-.25,d.y));
  o=vec4(c,1);
}`;

export const ENV_FS = `
in vec2 uv; out vec4 o; uniform int uFace; uniform float uRough,uCosine; uniform sampler2D uSky;
const float PI=3.14159265;
vec2 skyUV(vec3 d){ float e=asin(clamp(d.y,-1.,1.)); return vec2(atan(d.x,d.z)/(2.*PI)+.5, .5+.5*sign(e)*sqrt(abs(e)/(PI*.5))); }
vec3 env(vec3 d){ vec3 c=texture(uSky,skyUV(d)).rgb;
  vec3 ground=vec3(.085,.075,.062)*dot(texture(uSky,vec2(.5,.93)).rgb,vec3(.9,.9,.9))*3.;
  return mix(ground,c,smoothstep(-.12,.06,d.y)); }
void main(){
  vec2 s=uv*2.-1.; vec3 N=uFace==0?vec3(1,-s.y,-s.x):uFace==1?vec3(-1,-s.y,s.x):uFace==2?vec3(s.x,1,s.y):uFace==3?vec3(s.x,-1,-s.y):uFace==4?vec3(s.x,-s.y,1):vec3(-s.x,-s.y,-1);
  N=normalize(N); vec3 T=normalize(cross(abs(N.y)<.99?vec3(0,1,0):vec3(1,0,0),N)), B=cross(N,T);
  vec3 sum=vec3(0); float w=0.; const int n=256;
  for(int i=0;i<n;i++){ float x=(float(i)+.5)/float(n), phi=float(i)*2.39996323;
    if(uCosine>.5){ float r=sqrt(x); vec3 d=T*r*cos(phi)+B*r*sin(phi)+N*sqrt(1.-x); sum+=env(d); w+=1.; }
    else { float a=max(uRough*uRough,.001); float ct=sqrt((1.-x)/(1.+(a*a-1.)*x)), st=sqrt(1.-ct*ct);
      vec3 H=T*st*cos(phi)+B*st*sin(phi)+N*ct; vec3 L=reflect(-N,H); float nl=dot(N,L); if(nl>0.){ sum+=env(L)*nl; w+=nl; } } }
  o=vec4(sum/w,1);
}`;

export const TERRAIN_VS = `
layout(location=0) in vec3 g; layout(location=1) in vec3 inst;
uniform mat4 uVP,uPrevVP; out vec3 W; out vec4 cur,prv;
${COMMON}
void main(){ vec2 p=inst.xy+g.xy*inst.z; float y=height(p)-g.z*inst.z*.04; W=vec3(p.x,y,p.y);
  cur=uVP*vec4(W,1); prv=uPrevVP*vec4(W,1); gl_Position=cur; }`;

export const TERRAIN_FS = `
in vec3 W; in vec4 cur,prv; layout(location=0) out vec4 o; layout(location=1) out vec4 vel;
uniform sampler2D uRock; uniform float uReflect,uRoads;
${COMMON}${PBR}
void tri(vec3 p,vec3 w,float s,out vec3 bump,out float h){
  vec3 x=texture(uRock,p.zy/s).rgb, y=texture(uRock,p.xz/s+.37).rgb, z=texture(uRock,p.xy/s+.71).rgb;
  vec2 nx=x.xy*2.-1., ny=y.xy*2.-1., nz=z.xy*2.-1.;
  bump=vec3(0,nx.y,nx.x)*w.x+vec3(ny.x,0,ny.y)*w.y+vec3(nz.x,nz.y,0)*w.z;
  h=x.b*w.x+y.b*w.y+z.b*w.z; }
float line(float d,float half_,float aa){ return 1.-smoothstep(half_-aa,half_+aa,d); }
void main(){
  if(uReflect>.5 && W.y<-.3) discard;
  vec4 g=ground(W.xz); float arid=g.y, cold=g.z, use=g.w;
  float dist=length(uCam-W);
  float e=max(12., min(dist*.006,96.));
  float hl=height(W.xz-vec2(e,0)),hr=height(W.xz+vec2(e,0)),hd=height(W.xz-vec2(0,e)),hu=height(W.xz+vec2(0,e));
  vec3 N=normalize(vec3(hl-hr,2.*e,hd-hu));
  float ao=clamp(1.-((hl+hr+hd+hu)*.25-g.x)/e*1.4,.45,1.);
  vec3 w=pow(abs(N),vec3(4)); w/=w.x+w.y+w.z;
  vec3 b1,b2,b3; float h1,h2,h3;
  tri(W,w,11.,b1,h1); tri(W,w,73.,b2,h2); tri(W,w,470.,b3,h3);
  float warp=fbm(W.xz/310.)*90.+fbm(W.xz/71.)*16.;
  float s=W.y+warp+W.x*.035-W.z*.018;
  float l1=vnoise(vec2(s/31.,3.5)), l2=vnoise(vec2(s/9.3,11.5)), l3=vnoise(vec2(s/88.,27.5));
  vec3 rock=mix(vec3(.115,.110,.105),vec3(.215,.195,.170),smoothstep(.3,.7,l1));
  rock=mix(rock,vec3(.19,.130,.095),smoothstep(.58,.78,l3)*.6);
  rock=mix(rock,vec3(.27,.25,.22),smoothstep(.66,.8,l2)*.55);
  rock=mix(rock,vec3(.09,.085,.085),smoothstep(.34,.2,l2)*.7);
  rock=mix(rock,mix(vec3(.34,.135,.06),vec3(.48,.29,.15),smoothstep(.3,.7,l1*.6+l2*.4)),arid);
  rock*=(.45+1.1*(h1*.3+h2*.4+h3*.3))*(.8+.4*fbm(vec2(W.x+W.z,W.y*2.)/120.));
  float ledge=(vnoise(vec2((s+1.5)/9.3,11.5))-l2)*2.2*(1.-N.y);
  vec3 n=normalize(N+b1*.55+b2*.6+b3*.55+vec3(0,ledge,0));
  vec3 albedo=rock; float rough=.86-.12*h1;
  float slopeY=N.y+(h2-.5)*.06+(fbm(W.xz/23.)-.5)*.07;
  // vegetation on gentle slopes
  float grass=smoothstep(.80,.90,slopeY)*(1.-smoothstep(560.,880.,W.y+fbm(W.xz/140.)*260.-130.))*(1.-arid);
  grass*=smoothstep(2.,6.,W.y);
  float g1=fbm(W.xz/57.), g2=fbm(W.xz/6.3+31.), forest=smoothstep(.47,.66,fbm(W.xz/190.+7.)+(fbm(W.xz/17.)-.5)*.35);
  vec3 gc=mix(vec3(.062,.105,.026),vec3(.17,.16,.06),smoothstep(.35,.68,g1));
  gc=mix(gc,vec3(.024,.055,.022)*(.5+1.3*vnoise(W.xz/5.)),forest*.8);
  gc*=(.75+.5*g2)*(.85+.3*vnoise(W.xz/1.3));
  albedo=mix(albedo,gc,grass); rough=mix(rough,.95,grass);
  vec3 gn=normalize(N+vec3(vnoise(W.xz/2.1)-.5,0,vnoise(W.xz/2.1+40.)-.5)*(.18+forest*.55)*exp(-dist/1100.)+b2*.15);
  n=normalize(mix(n,gn,grass));
  // sand: deserts and beaches
  float sandy=max(arid*smoothstep(.72,.88,N.y), (1.-cold)*(1.-smoothstep(2.2,4.5,W.y+fbm(W.xz/31.)*2.))*smoothstep(.8,.9,N.y));
  vec3 sand=mix(vec3(.50,.40,.25),vec3(.56,.34,.17),smoothstep(.35,.7,fbm(W.xz/700.))*arid)*(.85+.25*vnoise(W.xz/1.7)+.12*sin(W.x*.9+W.z*.5+fbm(W.xz/9.)*9.)*exp(-dist/500.));
  albedo=mix(albedo,sand,sandy); rough=mix(rough,.9,sandy); n=normalize(mix(n,normalize(N+b2*.08),sandy));
  // farmland patchwork
  float farm=smoothstep(.12,.2,use)*(1.-smoothstep(.34,.45,use))*smoothstep(.93,.97,N.y)*smoothstep(2.,5.,W.y);
  if(farm>0.){ vec2 q=W.xz+vec2(vnoise(W.xz/400.)*60.); vec2 cell=floor(q/vec2(190.,150.)); float r=vnoise(cell*7.3+.5), r2=vnoise(cell*3.1+19.5);
    vec3 f=r<.25?vec3(.23,.19,.045):r<.45?vec3(.07,.15,.03):r<.65?vec3(.13,.085,.05):r<.85?vec3(.11,.17,.045):vec3(.33,.27,.10);
    float rows=.9+.2*sin((r2>.5?q.x:q.y)*2.1)*exp(-dist/400.);
    vec2 edge=min(fract(q/vec2(190.,150.)),1.-fract(q/vec2(190.,150.)))*vec2(190.,150.);
    f=mix(f*rows,vec3(.03,.06,.02),line(min(edge.x,edge.y),3.,1.+dist*.002));
    albedo=mix(albedo,f*(.85+.3*g2),farm); rough=mix(rough,.95,farm); n=normalize(mix(n,N,farm)); }
  // towns and city blocks
  float town=smoothstep(.45,.6,use)*smoothstep(.9,.95,N.y)*smoothstep(1.,3.,W.y);
  float lamp=0.;
  if(town>0.){ float aa=max(fwidth(W.x),fwidth(W.z));
    vec2 st=min(mod(W.xz,64.),64.-mod(W.xz,64.)); float big=smoothstep(.82,.9,use);
    float road=max(line(st.x,mix(3.,7.,big),aa),line(st.y,mix(3.,7.,big),aa));
    vec3 block=mix(mix(vec3(.08,.12,.04),vec3(.25,.22,.18),step(.55,vnoise(floor(W.xz/16.)*9.7))),vec3(.17,.17,.165)*(.8+.4*vnoise(floor(W.xz/8.)*5.)),big);
    vec3 c=mix(block,vec3(.045,.047,.05),road);
    float mark=(line(st.x,.18,aa)*step(.5,fract(W.z/8.))+line(st.y,.18,aa)*step(.5,fract(W.x/8.)))*big;
    c=mix(c,vec3(.5,.45,.25),min(mark,1.));
    albedo=mix(albedo,c,town); rough=mix(rough,.8,town); n=normalize(mix(n,N,town));
    vec2 lp=min(mod(W.xz+vec2(8.),32.),32.-mod(W.xz+vec2(8.),32.));
    lamp=(exp(-dot(lp,lp)*.05)+road*.12)*town*(.5+.5*big); }
  // highways
  if(uRoads>.5){ vec2 k=abs(W.xz-40.-floor((W.xz-40.)/4096.+.5)*4096.); float aa=max(fwidth(W.x),fwidth(W.z));
    float rd=max(line(k.x,11.,aa),line(k.y,11.,aa))*smoothstep(1.,3.,W.y);
    vec3 a=vec3(.04,.042,.045);
    a=mix(a,vec3(.55),min(1.,line(abs(k.x-10.),.25,aa)+line(abs(k.y-10.),.25,aa)+line(k.x,.2,aa)*step(.5,fract(W.z/12.))+line(k.y,.2,aa)*step(.5,fract(W.x/12.))));
    albedo=mix(albedo,a,rd); rough=mix(rough,.75,rd); n=normalize(mix(n,N,rd)); grass*=1.-rd;
    vec2 q=vec2(mod(W.z,48.)-24.,mod(W.x,48.)-24.);
    lamp+=rd*(exp(-q.x*q.x*.03)*line(k.x,11.,aa)+exp(-q.y*q.y*.03)*line(k.y,11.,aa))*.5; }
  // snow: high up, cold lands, or falling weather; never on steep rock
  float sl=mix(mix(820.,3200.,arid),-60.,cold)-uSnowCover*500.;
  float snow=smoothstep(sl,sl+240.,W.y+(fbm(W.xz/230.)-.5)*330.+(h2-.5)*90.)*smoothstep(.70,.82,N.y+(h1-.5)*.14+(h2-.5)*.1)*smoothstep(.62,.72,N.y);
  snow=max(snow,uSnowCover*smoothstep(.75,.9,N.y+(g2-.5)*.2)*.85);
  snow*=1.-town*.55;
  vec3 sn=normalize(N+b2*.16+b3*.2+vec3(vnoise(W.xz/3.)-.5,0,vnoise(W.xz/3.+9.)-.5)*.12);
  albedo=mix(albedo,vec3(.80,.83,.87),snow); rough=mix(rough,.55,snow); n=normalize(mix(n,sn,snow));
  // dark wet stone at the waterline, pale sediment on the bed
  float edge=.5+fbm(W.xz/11.)*1.2;
  float wet=(1.-smoothstep(edge*.6,edge,W.y))*(1.-cold);
  albedo=mix(albedo,albedo*.35+vec3(.02),wet); rough=mix(rough,.16+.2*h1,wet*smoothstep(-.5,.3,W.y));
  albedo=mix(albedo,vec3(.36,.31,.21)*(.75+.5*h1),smoothstep(-.3,-2.5,W.y));
  albedo*=1.-.3*uWet*(1.-snow); rough=mix(rough,.22,uWet*(1.-snow)*smoothstep(.85,.97,N.y)*.8);
  float aoF=clamp(ao*(.6+.4*smoothstep(0.,.6,h2*.5+h1*.5)+grass*.3),0.,1.);
  float sh=sunVis(W+n*3.+vec3(0,3,0))*jetShadow(W);
  vec3 V=normalize(uCam-W);
  vec3 c=shade(n,V,albedo,rough,0.,aoF,sh);
  c+=albedo*uSunCol*.018*ao*clamp(.6-dot(n,uSun),0.,1.);
  c+=landing(W,N,albedo);
  c+=vec3(1.,.55,.18)*lamp*uNight*.9;
  o=vec4(c,1);
  vel=vec4((cur.xy/cur.w-prv.xy/prv.w)*.5,0,1);
}`;

export const JET_VS = `
layout(location=0) in vec3 p; layout(location=1) in vec3 nn; layout(location=2) in vec2 m;
uniform mat4 uVP,uPrevVP,uModel,uPrevModel; out vec3 W,L,N,LN; flat out int part; out float edge; out vec4 cur,prv;
void main(){ L=p; LN=nn; part=int(m.x+.5); edge=m.y; vec4 w=uModel*vec4(p,1); W=w.xyz; N=mat3(uModel)*nn;
  cur=uVP*w; prv=uPrevVP*(uPrevModel*vec4(p,1)); gl_Position=cur; }`;

export const JET_FS = `
in vec3 W,L,N,LN; flat in int part; in float edge; in vec4 cur,prv; layout(location=0) out vec4 o; layout(location=1) out vec4 vel;
uniform float uThrottle,uStyle,uGlow; uniform vec3 uPaint,uStripe; uniform vec4 uWin,uWin2; uniform float uFr;
${COMMON}${PBR}
float seg(float x,float period){ float f=fract(x/period+.5)-.5; return abs(f)*period; }
void main(){
  vec3 gn=normalize(N); if(dot(gn,uCam-W)<0.) gn=-gn;
  vec3 p=L; float top=abs(LN.y);
  // panel layout: frames along z, stringers along span, a few access hatches
  vec2 q=top>.5?p.xz:vec2(p.y*1.3,p.z);
  float ax=abs(q.x);
  float dz=seg(p.z+.35*step(2.,ax),1.65), dx=min(min(abs(ax-.55),abs(ax-1.55)),min(abs(ax-2.9),abs(ax-4.6)));
  float dd=abs(abs(p.x)*.62+p.z+1.9); if(abs(p.x)<2.) dd=9.; // flap hinge
  vec2 hc=abs(vec2(ax-1.0,seg(p.z-.8,3.3))); float hatch=abs(max(hc.x-.22,hc.y-.34));
  float line=min(min(dz,dx),min(dd,hatch));
  float aa=max(fwidth(line),.004);
  float groove=(1.-smoothstep(.006,.006+aa,line))*clamp(.04/aa,0.,1.);
  // rivets in rows either side of each seam
  float rz=length(vec2(dz-.075,seg(q.x,.14))), rx=length(vec2(dx-.075,seg(p.z,.14)));
  float rv=min(rz,rx); float raa=max(fwidth(p.z),.004);
  float rivet=(1.-smoothstep(.016,.016+raa,rv))*clamp(.035/raa,0.,1.);
  float bumpH=-groove*.006+rivet*.004;
  float n1=fbm(p.xz*5.+p.y*3.), n2=fbm(vec2(p.x*22.,p.z*3.)+p.y*9.), n3=fbm(p.xz*1.3+4.);
  // low visibility grey scheme
  vec3 albedo=mix(vec3(.215,.235,.255),vec3(.125,.14,.16),smoothstep(.50,.53,fbm(p.xz*.42+vec2(3,9))));
  albedo*=.88+.24*n3; albedo*=1.-.05*step(.5,vnoise(floor(vec2(ax/1.0,(p.z+.35*step(2.,ax))/1.65+.5))*7.3));
  float rough=.42+.16*n1, metal=0.;
  // streaks and grime along the airflow
  albedo*=1.-.22*smoothstep(.52,.8,n2)*smoothstep(3.,-4.,p.z);
  // bare metal along leading and trailing edges, chipped at seams
  float wear=(1.-smoothstep(.07,.17+.16*n1,edge))*(part==0||part==5?1.:0.);
  wear=max(wear, groove*smoothstep(.62,.75,n1));
  wear=max(wear, smoothstep(9.3,9.9,p.z)); if(part==0) wear=max(wear,(1.-smoothstep(.03,.14,abs(p.z-3.3)))*step(.8,abs(p.x)));
  wear*=smoothstep(.12,.42,n1+n2*.4);
  albedo=mix(albedo,vec3(.62,.61,.59),wear); metal=mix(metal,1.,wear); rough=mix(rough,.26+.2*n2,wear);
  albedo=mix(albedo,albedo*.55,groove*(1.-wear)); rough=mix(rough,.7,groove*(1.-wear));
  albedo=mix(albedo,albedo*1.15,rivet); metal=max(metal,rivet*.6); rough=mix(rough,.3,rivet);
  rivet*=smoothstep(-4.6,-3.8,p.z)*(1.-wear*.5);
  if(part==5){ albedo=mix(vec3(.55,.56,.55),albedo,wear); if(abs(p.z+1.25)<.08) albedo=vec3(.45,.3,.05); }
  // soot around the engines
  float soot=smoothstep(-4.2,-6.6,p.z)*smoothstep(2.2,1.3,abs(p.x))*smoothstep(.2,.7,n2*.7+n1*.5);
  soot=max(soot,.6*smoothstep(-5.8,-6.6,p.z)*step(abs(p.x),2.));
  if(part==0){ albedo=mix(albedo,vec3(.012,.010,.009),soot); rough=mix(rough,.88,soot); metal*=1.-soot; bumpH+=soot*n2*.0012; }
  if(part==2){ float petal=seg(atan(p.y,abs(p.x)-.9)*.55,.11); float pg=1.-smoothstep(.006,.02,petal);
    vec3 heat=mix(vec3(.30,.27,.25),vec3(.22,.17,.24),smoothstep(-6.9,-7.5,p.z)); heat=mix(heat,vec3(.33,.22,.12),smoothstep(-7.4,-7.9,p.z));
    albedo=heat*(.7+.5*n1); metal=1.; rough=.34+.3*n2; bumpH=-pg*.012; float st=smoothstep(.35,.75,n2); albedo*=1.-.7*st; rough=mix(rough,.8,st*.7); }
  if(part==3){ albedo=vec3(.008); rough=.7; metal=0.; bumpH=0.; }
  vec3 emis=vec3(0);
  if(part==4){ albedo=vec3(.02); rough=.6; metal=.5; emis=mix(vec3(.25,.04,.01),vec3(6,2.2,.6),smoothstep(.55,1.,uThrottle))*(.3+uThrottle)*smoothstep(-7.9,-6.9,p.z); }
  if(part==1){ float frame=min(abs(p.z-4.75),abs(p.z-1.9)); float fr=1.-smoothstep(.05,.07,frame);
    albedo=mix(vec3(.022,.018,.010),vec3(.06,.07,.08),fr); metal=mix(.85,0.,fr); rough=mix(.04,.45,fr); bumpH=fr*.008;
    albedo=mix(albedo,vec3(.5,.34,.1),(1.-fr)*.25); }
  if(uStyle>.5 && (part==0||part==8||part==7||part==5)){
    // painted airliner and light aircraft skin
    float seamz=seg(p.z,1.4), seamx=seg(p.x,2.1); float ln=min(seamz,seamx); float a2=max(fwidth(ln),.004);
    float gr=(1.-smoothstep(.006,.006+a2,ln))*clamp(.04/a2,0.,1.);
    albedo=part==8?uStripe:part==7?vec3(.55,.57,.6):uPaint; metal=part==7?.75:0.; rough=(part==7?.32:.22)+.12*n1;
    albedo*=.94+.1*n3; albedo*=1.-gr*.3; bumpH=-gr*.003;
    float body=step(abs(p.x),uFr*1.08)*(part==0?1.:0.);
    if(part==0){
      float belly=(1.-smoothstep(-uFr*.55,-uFr*.45,p.y))*body;
      float band=body*smoothstep(uWin.x-uWin.y-.34,uWin.x-uWin.y-.3,p.y)*(1.-smoothstep(uWin.x-uWin.y-.1,uWin.x-uWin.y-.06,p.y));
      albedo=mix(albedo,mix(uPaint,uStripe,.25)*.75,belly);
      albedo=mix(albedo,uStripe,band);
      if(uStyle>1.5){ albedo=mix(albedo,uStripe,step(uFr*1.3,abs(p.x))*step(uWin2.z,abs(p.x))); }
      // cabin windows
      float aaz=max(fwidth(p.z),.01), aay=max(fwidth(p.y),.01);
      float wz=uStyle>1.5?.44:.28;
      float dz2=abs(fract(p.z/uWin.z+.5)-.5)*uWin.z, dy=abs(p.y-uWin.x);
      float win=(1.-smoothstep(uWin.z*wz-aaz,uWin.z*wz+aaz,dz2))*(1.-smoothstep(uWin.y-aay,uWin.y+aay,dy))*step(uWin.w,p.z)*step(p.z,uWin2.x)*body*step(uFr*.55,abs(p.x));
      // cockpit glazing
      float ck=body*smoothstep(uWin2.y-.05,uWin2.y,p.z)*(1.-smoothstep(uWin2.z,uWin2.z+.05,p.z));
      if(uStyle>1.5) ck*=smoothstep(uFr*.4,uFr*.48,p.y)*(1.-smoothstep(uFr*1.02,uFr*1.1,p.y));
      else ck*=smoothstep(uFr*.28,uFr*.33,p.y)*(1.-smoothstep(uFr*.62,uFr*.68,p.y))*step(.03,abs(p.x));
      float glass=max(win,ck);
      albedo=mix(albedo,vec3(.015,.022,.032),glass); rough=mix(rough,.05,glass); metal=mix(metal,.6,glass);
      emis+=vec3(1.,.78,.45)*win*uNight*.7*step(.3,vnoise(vec2(p.z*3.1,sign(p.x)*9.)));
    }
  }
  if(part==6){ albedo=vec3(.012); rough=.85; metal=0.; bumpH=0.; }
  if(part==9){ albedo=vec3(.035,.035,.04); rough=.4; metal=.5; if(length(p.xy)>0.) albedo=mix(albedo,vec3(.6,.45,.03),step(.86,length(p.xy)/uGlow)); }
  if(uStyle>.5&&part==7){ metal=.85; rough=.3; albedo=vec3(.45,.46,.48); }
  // bump from the height field
  vec3 sx=dFdx(W), sy=dFdy(W); float hx=dFdx(bumpH), hy=dFdy(bumpH);
  vec3 r1=cross(sy,gn), r2=cross(gn,sx); float det=dot(sx,r1);
  vec3 n=normalize(abs(det)*gn-sign(det)*(hx*r1+hy*r2)*1.6);
  vec3 V=normalize(uCam-W);
  float sh=jetShadow(W+gn*.06)*sunVis(W);
  float ao=clamp(.82+.28*(LN.y*.5+.5),0.,1.)*(1.-groove*.25);
  albedo*=1.-.25*uWet; rough=mix(rough,rough*.5,uWet);
  vec3 c=shade(n,V,albedo,rough,metal,ao,sh)+emis+landing(W,n,albedo)*.15;
  o=vec4(c,1);
  vel=vec4((cur.xy/cur.w-prv.xy/prv.w)*.5,0,1);
}`;

export const SKYBG_FS = `
in vec2 uv; layout(location=0) out vec4 o; layout(location=1) out vec4 vel; uniform mat4 uInvVP,uPrevVP; uniform vec3 uTrue,uMoon; uniform float uFlashL;
${COMMON}
void main(){ vec4 f=uInvVP*vec4(uv*2.-1.,1,1); vec3 d=normalize(f.xyz/f.w-uCam);
  vec3 c=sky(d);
  float mu=dot(d,uTrue), clear=(1.-uOver)*smoothstep(-.02,.01,uTrue.y);
  c+=uSunCol*(smoothstep(.999975,.999990,mu)*9.+pow(max(mu,0.),1500.)*.12)*clear;
  float dark=smoothstep(.02,-.16,uTrue.y)*(1.-uOver);
  if(dark>0.&&d.y>0.){ vec3 q=d*260.; vec3 id=floor(q); float h=fract(sin(dot(id,vec3(12.99,78.23,37.72)))*43758.55);
    float star=step(.992,h)*smoothstep(.45,.1,length(fract(q)-.5));
    c+=vec3(.8,.85,1.)*star*dark*(h-.992)*110.*smoothstep(0.,.15,d.y); }
  float mm=dot(d,uMoon);
  if(mm>.9999){ vec2 q=(d-uMoon*mm).xy*70.; c+=vec3(.9,.92,.98)*smoothstep(.99990,.99994,mm)*(.55+.45*fbm(q*3.))*dark*1.6; }
  c+=vec3(.5,.55,.7)*pow(max(mm,0.),900.)*.08*dark;
  if(d.y>.02){ vec2 q=d.xz/(d.y+.08)*vec2(2.2,6.); float ci=smoothstep(.45,.95,fbm(q*2.+vec2(uTime*.01,0))*.7+fbm(q*vec2(3.,7.)+fbm(q*2.)*3.)*.3)*smoothstep(.02,.25,d.y);
    c=mix(c,c*1.2+uSunCol*.04*(1.+2.*pow(max(mu,0.),8.)),ci*.45*(1.-uOver)); }
  c+=vec3(.5,.55,.75)*uFlashL*(.3+.7*fbm(d.xz/(abs(d.y)+.2)*3.));
  o=vec4(c,1);
  vec4 p=uPrevVP*vec4(uCam+d*5e4,1); vel=vec4(uv-(p.xy/p.w*.5+.5),0,1); }`;

export const FLAT_VS = `
layout(location=0) in vec3 p; uniform mat4 uVP,uModel; out vec3 L,W; void main(){ L=p; vec4 w=uModel*vec4(p,1); W=w.xyz; gl_Position=uVP*w; }`;
export const DEPTH_FS = `void main(){}`;
export const RING_FS = `
in vec3 L,W; layout(location=0) out vec4 o; uniform vec4 uColor; uniform float uTime;
void main(){ float a=atan(L.y,L.x); float pulse=.75+.25*sin(a*12.-uTime*6.); o=vec4(uColor.rgb*pulse*uColor.a,0); }`;
export const FLAME_FS = `
in vec3 L,W; layout(location=0) out vec4 o; uniform float uPower,uTime; uniform vec3 uCam;
${''}
void main(){ float t=clamp((-7.9-L.z)/6.,0.,1.);
  float fl=.8+.2*sin(L.z*9.+uTime*70.)*sin(uTime*37.+L.z*3.);
  float diamonds=pow(.5+.5*cos(t*26.),6.)*(1.-t);
  vec3 c=mix(vec3(1.6,.9,.55),vec3(.25,.35,1.3),smoothstep(0.,.4,t))+vec3(3,1.8,.9)*diamonds;
  o=vec4(c*(1.-t)*(1.-t)*uPower*fl*.55,0); }`;
export { COMMON, PBR };
