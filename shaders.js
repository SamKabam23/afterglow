// GLSL port of the Mac app's shaders (Sources/Shaders.swift).
const common = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform vec4 uRes, uAudio, uC1, uC2, uC3, uC4, uWave, uGlow, uMisc, uExtra, uDisp, uPlace;
float sat(float x){return clamp(x,0.,1.);}
float ss(float a,float b,float x){float t=clamp((x-a)/(b-a),0.,1.);return t*t*(3.-2.*t);}
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
float fbm(vec2 p){return noise(p)*.55+noise(p*2.1+7.3)*.3+noise(p*4.3+1.7)*.15;}
float fbm2(vec2 p){return noise(p)*.64+noise(p*2.1+7.3)*.36;}
float dith(vec2 p){return (hash(p*.731+.17)-.5)/255.;}
vec3 hsv(float h){return clamp(abs(fract(h+vec3(0.,2./3.,1./3.))*6.-3.)-1.,0.,1.);}
float mx3(vec3 c){return max(c.r,max(c.g,c.b));}
`;
export const fullV = `#version 300 es
void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}`;

export const glowF = common + `out vec4 o;
void main(){
  vec2 fc=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y),p=fc/uRes.z,sz=uRes.xy/uRes.z,q=p-sz*.5;
  float r=uExtra.x; vec2 a=abs(q)-sz*.5+r;
  float d=max(-(min(max(a.x,a.y),0.)+length(max(a,0.))-r),0.);
  int anim=int(uGlow.w); float bass=uAudio.x,beat=uMisc.w,thick=uGlow.x,rad=max(uGlow.y,.5),power=1.;
  if(anim==2)power=.62+.38*sin(uRes.w*1.6);
  if(anim==3){power=.5+.75*bass+.35*beat;thick*=.75+1.1*bass;rad*=.7+bass+.4*beat;}else{rad*=1.+.5*beat;power*=1.+.3*beat;}
  if(d>rad*7.+thick){o=vec4(0);return;}
  float s=atan(q.y/sz.y,q.x/sz.x)/6.2831853,w=.5+.5*cos(6.2831853*(s-uExtra.z));
  vec3 col=uC1.rgb;
  if(uExtra.w>1.5)col=hsv(s-uExtra.z);
  else if(uExtra.w>.5)col=sqrt(mix(uC1.rgb*uC1.rgb,uC2.rgb*uC2.rgb,ss(.12,.88,w)));
  if(anim==4){float tail=fract(s-uExtra.z*2.);power=pow(tail,2.6)*ss(1.,.965,tail)*1.25;}
  float core=1.-ss(thick*.35,thick+.8,d),halo=exp(-d/rad)*.42+exp(-d/(rad*.32))*.4;
  float I=sat(core+halo*(1.-core))*power*uGlow.z;
  col=mix(col,vec3(1),core*.18*mx3(col)); vec3 c=clamp(col*I,0.,1.); float al=mx3(c);
  o=vec4(max(c+dith(fc)*step(.002,al),0.),al);
}`;

export const artF = common + `uniform float sp[64]; uniform sampler2D wv,a0,a1,b0,b1; out vec4 o;
vec3 A(vec2 c){return mix(textureLod(a0,c,0.).rgb,textureLod(a1,c,0.).rgb,uMisc.x);}
vec3 B(vec2 c){return mix(textureLod(b0,c,0.).rgb,textureLod(b1,c,0.).rgb,uMisc.x);}
vec3 label(vec2 c,float lod){return mix(textureLod(a0,c,lod).rgb,textureLod(a1,c,lod).rgb,uMisc.x);}
float seg(vec2 p,vec2 a,vec2 b){vec2 q=p-a,d=b-a;return length(q-d*sat(dot(q,d)/dot(d,d)));}
vec3 vinyl(vec3 bg,vec2 c,float size){
  float r=length(c),aa=1.5/size,R=.5,L=.205,spin=uDisp.z,bass=uAudio.x,beat=uMisc.w;
  vec3 tint=max(max(uC1.rgb,uC2.rgb),.15);
  vec3 col=bg+mix(uC1.rgb,uC2.rgb,sat(c.x+.5))*exp(-max(r-R,0.)*9.)*(.10+bass*.4+beat*.25);
  float a=atan(c.y,c.x)+.025*sin(spin)*ss(.2,.5,r);
  float fine=.5+.5*sin(r*size*1.1),wide=noise(vec2(r*150.,3.));
  float gaps=1.-.75*(ss(.0035,0.,abs(r-.285))+ss(.0035,0.,abs(r-.352))+ss(.0035,0.,abs(r-.43)));
  float play=ss(L+.02,L+.03,r)*(1.-ss(R-.018,R-.01,r));
  vec3 disc=vec3(.014,.014,.017)+vec3(.016)*fine*play*gaps;
  float sheen=pow(abs(cos(a-.75)),22.)*.42+pow(abs(cos(a+.55)),40.)*.22+pow(abs(cos(a-1.9)),60.)*.12;
  disc+=mix(vec3(.8,.85,1.),tint,.45)*sheen*(.35+.65*wide)*mix(.35,gaps,play)*(.75+.25*fine);
  float f=sat((r-L-.03)/(R-L-.05))*44.;int k=clamp(int(f),0,62);
  float v=mix(sp[k],sp[k+1],ss(0.,1.,fract(f)));
  disc+=mix(uC1.rgb,uC2.rgb,f/44.)*v*v*.38*play*gaps*(.6+.4*fine);
  disc+=.22*ss(.006,0.,abs(r-R+.004));
  float cs=cos(spin),sn=sin(spin);vec2 lc=vec2(c.x*cs+c.y*sn,-c.x*sn+c.y*cs);
  vec3 lab=label(lc/(2.*L)+.5,max(log2(640./(size*2.*L)),0.))*(.88+.1*beat)+sheen*.10;
  lab=mix(lab,vec3(.03),ss(.0035,0.,abs(r-L+.002))*.8);
  disc=mix(disc,lab,1.-ss(L-aa,L,r));
  disc=mix(disc,vec3(.55)*(.6+.4*cos(a-.75)),1.-ss(.0135-aa,.0135,r));
  disc=mix(disc,vec3(0),1.-ss(.0075-aa,.0075,r));
  col=mix(col,disc,1.-ss(R-aa,R,r));
  vec2 P=vec2(.60,-.42);float Al=.62,d=length(P);
  float rt=mix(.57,mix(.475,.235,uDisp.w),ss(0.,1.,uAudio.y));
  float ph=-acos(clamp((d*d+Al*Al-rt*rt)/(2.*d*Al),-1.,1.));vec2 n=-P/d;
  vec2 dir=vec2(n.x*cos(ph)-n.y*sin(ph),n.x*sin(ph)+n.y*cos(ph)),H=P+dir*Al,side=vec2(-dir.y,dir.x);
  vec2 sh=c-vec2(.012,.018);float shadow=min(seg(sh,P,H)-.008,seg(sh,H-dir*.05,H)-.016);
  col*=1.-.6*(1.-ss(-.004,.016,shadow));
  float base=length(c-P);
  col=mix(col,vec3(.07,.07,.08)+.10*ss(.005,0.,abs(base-.058)),1.-ss(.062-aa,.062,base));
  float arm=seg(c,P-dir*.085,H),t=dot(c-P,side)/.0065;
  col=mix(col,vec3(.72,.74,.8)*(.35+.65*exp(-(t+.35)*(t+.35)*2.5)),1.-ss(.0065-aa,.0065,arm));
  float wt=seg(c,P-dir*.09,P-dir*.06);
  col=mix(col,vec3(.2,.2,.23)*(1.3-.6*abs(dot(c-P,side))/.022),1.-ss(.022-aa,.022,wt));
  col=mix(col,vec3(.16,.16,.19)+tint*.12,1.-ss(.013-aa,.013,seg(c,H-dir*.045,H)));
  col=mix(col,vec3(.8,.82,.88)*(1.15-base*6.),1.-ss(.028-aa,.028,base));
  return col;
}
float hAt(int k,int i){return texelFetch(wv,ivec2(k,i),0).r;}
vec2 waveAt(int i,float x){
  float f=clamp(x,0.,1.)*159.;int k=clamp(int(f),1,157);float t=f-float(k);
  float a=hAt(k-1,i),b=hAt(k,i),c=hAt(k+1,i),d=hAt(k+2,i);
  float c1=.5*(c-a),c2=a-2.5*b+2.*c-.5*d,c3=1.5*(b-c)+.5*(d-a);
  return vec2(b+t*(c1+t*(c2+t*c3)),(c1+t*(2.*c2+3.*t*c3))*159.);
}
vec3 pal(float x){x=clamp(x,0.,1.)*3.;return x<1.?mix(uC1.rgb,uC2.rgb,ss(0.,1.,x)):x<2.?mix(uC2.rgb,uC3.rgb,ss(0.,1.,x-1.)):mix(uC3.rgb,uC4.rgb,ss(0.,1.,x-2.));}
// Sheets of light standing on a dark mirror. Every sheet has a bright front edge and a dim back edge.
vec3 waves(vec3 bg,vec2 uv,vec2 sz){
  float y=uv.y-uPlace.x,asp=sz.x/sz.y,hit=uWave.x,burst=uWave.z,t=uRes.w,px=1./sz.y;
  float ends=ss(0.,.12,uv.x)*(1.-ss(.88,1.,uv.x));vec3 col=bg,here=pal(uv.x);
  // Fine upright lights either side of the horizon, like a level meter.
  float n=sz.x/uRes.z/4.,bx=uv.x*n,id=(floor(bx)+.5)/n,side=abs(id-.5)*2.,b=min(side*44.,62.);int k=int(b);
  float v=mix(sp[k],sp[k+1],fract(b)),tall=(.012+(.10*v+.05*hit)*(1.-side*.55)*(.65+.7*hash(vec2(floor(bx),3.))))*(1.+burst*.5);
  float bar=(1.-ss(.10,.34,abs(fract(bx)-.5)))*exp(-abs(y)/tall*1.5);
  col+=here*bar*ends*(.30+.5*hit)*(y>0.?.45:1.);
  col+=(here*exp(-abs(y)*70.)*.40+here*exp(-abs(y)*11.)*.13)*(.35+hit*.8+burst*.5)*ends;
  if(y>0.){                                                     // the floor
    float dep=1./(y+.045);vec2 g=vec2((uv.x-.5)*asp*dep*2.6,dep*1.15+t*.5),w=max(fwidth(g),1e-4),q=abs(fract(g)-.5);
    vec2 l=(1.-smoothstep(w*.4,w*1.5,.5-q))*clamp(.5/w,0.,1.);
    float cell=hash(floor(g+.5)),ring=exp(-abs(y-(1.-hit)*.42)*16.)*hit;
    col+=here*(l.x*.5+l.y*step(.3,cell))*(.22+.18*uAudio.w+.55*ring+.15*burst)*ss(0.,.035,y)*(1.-ss(.16,.46,y))*mix(.35,1.,ends);
  }
  for(int i=0;i<4;i++){
    float fi=float(i),z=y-fi*.017,up=-z;
    if(up>.46||up<-.34)continue;
    bool mir=up<0.;float x=uv.x;
    if(mir){up=-up*1.25;x+=(noise(vec2(uv.y*70.,t*1.3+fi*9.))-.5)*.022*ss(0.,.09,z);}
    vec2 f=waveAt(i*2,x),r=waveAt(i*2+1,x);
    float sf=f.y/asp,sr=r.y/asp,df=abs(up-f.x)/sqrt(1.+sf*sf),dr=abs(up-r.x)/sqrt(1.+sr*sr);
    float soft=mir?3.5:1.,lw=px*uRes.z*.95*soft;
    float line=exp(-df*df/(lw*lw))/soft,wd=abs(up-f.x)/sqrt(1.+min(sf*sf,4.)),glow=exp(-wd*mix(80.,40.,float(mir)))*.30+exp(-wd*22.)*.07*(.6+hit),thin=exp(-dr*dr/(lw*lw))*.30/soft;
    float lo=min(f.x,r.x),hi=max(f.x,r.x),e=lw*1.2,in_=ss(lo-e,lo+e,up)*(1.-ss(hi-e,hi+e,up)),m=(up-r.x)/(abs(f.x-r.x)<1e-4?1e-4:f.x-r.x);
    float sheet=in_*(.10+.55*pow(sat(m),2.))*(.8+.2*sin(x*260.+fi*2.));
    float foot=(1.-ss(0.,.05,up))*exp(-abs(up)*30.)*.12;
    vec3 c=pal(1.-abs(1.-mod(fi*.62+x*.75+.1,2.)));c=mix(c,c*c*1.25,.35);
    vec3 s=c*(line*1.05+glow+thin+sheet+foot)+mix(c,vec3(1),.75)*line*(.45+.35*hit);
    col+=s*ends*(1.-fi*.07)*(mir?.42*exp(z*-9.):1.);
  }
  return col;
}
void main(){
  vec2 p=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y),sz=uRes.xy,uv=p/sz;
  float t=uRes.w,bass=uAudio.x,tre=uAudio.z,lev=uAudio.w,beat=uMisc.w,dim=uMisc.z;int style=int(uMisc.y);
  vec2 wide=vec2(sz.x/sz.y,1.);
  vec2 warp=vec2(fbm2(uv*1.6*wide+vec2(t*.13,-t*.09)),fbm2(uv*1.6*wide+vec2(-t*.11,t*.12)+5.2))-.5;
  vec3 amb=B((uv-.5)*vec2(.62,.55)+.5+warp*.6);amb*=1.15/(mx3(amb)+.28);
  // On a tall screen the open space is above and below, so the drifting colour goes there instead.
  float side=wide.x<1.?ss(.12,.42,abs(uv.y-uPlace.x)):ss(.16,.52,abs(uv.x-.5));
  float patchy=ss(.34,.72,fbm2(uv*2.1*wide+vec2(-t*.16,t*.07)+11.)),fade=ss(0.,.2,uv.y)*(1.-ss(.8,1.,uv.y));
  vec3 col=amb*patchy*(.12+side*.75)*fade*(.4+lev*.75+beat*.3);
  int mode=int(uDisp.x);
  float size=min(sz.x,sz.y)*uPlace.y*(1.+bass*.04+beat*.05);
  vec2 c=(p-sz*vec2(.5,uPlace.x))/size;
  vec3 soft=B(clamp(c,-.5,.5)+.5);float reach=exp(-max(max(abs(c.x),abs(c.y))-.38,0.)*6.);
  if(mode==1)col=vinyl(col,c,size);
  else if(mode==2)col=waves(col*.55,uv,sz);
  else{
    float ang=atan(c.y,c.x),len=length(c);
    float amt=style==1?.05+.16*bass+.1*beat:.004+.02*tre+.018*beat;
    vec2 cc=c+(vec2(fbm(c*3.2+vec2(t*.5,0.)),fbm(c*3.2+vec2(0.,t*.45)+9.))-.5)*amt;
    if(style==1)cc.y-=.06*bass*sin(c.x*7.+t*1.3)*ss(-.5,.5,c.y);
    float R=.33+bass*.02;
    vec2 au=cc*(style==2?.49/R:1.)+.5,dir=c*(.0015+beat*.011+(style==1?bass*.012:0.))*2.;
    vec3 sharp=vec3(A(au+dir).r,A(au).g,A(au-dir).b);
    vec2 e=.5-abs(cc);float mask=ss(0.,.13,e.x)*ss(0.,.13,e.y);
    if(style==2){
      mask=1.-ss(R-.012,R,len);
      float f=abs(ang/3.14159265+.5);f=f>1.?2.-f:f;
      float bin=f*56.;int k=clamp(int(bin),0,63);
      float v=sp[k],fx=abs(fract(bin)-.5),h=.012+v*.16,dr=len-R-.035,arc=3.14159265*len/56.;
      float bar=(1.-ss(.28,.28+.004/max(arc,.001),fx))*ss(-.003,0.,dr)*(1.-ss(h-.004,h,dr));
      vec3 bc=mix(uC1.rgb,uC2.rgb,f);
      col+=bc*bar*(.75+v*.5)+bc*exp(-abs(dr)*16.)*(.12+v*.3)*step(0.,dr);
    }
    vec3 artc=sharp*(1.+beat*.25)+soft*(beat*.55+bass*.2);
    col+=soft*reach*(1.-mask)*(.2+bass*.8+beat*.7)*(style==2?.12+.88*ss(R+.03,R+.12,len):1.);col=mix(col,artc,mask);
  }
  vec3 behind=(soft*reach*.24+amb*patchy*.2*fade)*(.7+bass*.8+beat*.3);
  col=mix(col,behind*(1.-uDisp.y*.5)*(mode==2?.25:1.)+col*min(uDisp.y*(mode==1?1.5:mode==2?1.45:.8),1.),dim);
  col=col/(1.+max(mx3(col)-.85,0.))*(.35+.65*uAudio.y)*uPlace.w;
  o=vec4(max(col+dith(p),0.),1);
}`;

const word = `uniform vec4 wRect,wRow,wAnim,wFont,wInk,wFx;
`;
export const lyrV = common + word + `out vec2 vUv; out float vUu;
void main(){
  float x=float(gl_VertexID/2)/24.,y=float(gl_VertexID&1),pad=wFont.y,fs=wFont.x;
  float uu=(x*wRect.z-pad)/max(wRect.z-2.*pad,1.);
  float rv=ss(0.,1.,(wAnim.x*1.8-uu)/.8),ex=wAnim.y;int fx=int(wFx.x);
  vec2 l=wRect.xy+vec2(x,y)*wRect.zw;
  if(fx==4){float p=wAnim.x-1.,k=1.+2.7*p*p*p+1.7*p*p;vec2 mid=wRect.xy+wRect.zw*.5;l=mid+(l-mid)*mix(.45,1.,k);}
  l.y+=wAnim.z*sin(l.x/fs*.55+wAnim.w)-ex*fs*.22;
  if(fx==0||fx==3){l.y+=(1.-rv)*fs*.2+(y-.5)*wRect.w*(1.-rv)*.12;l.x+=(1.-rv)*fs*.12;}
  if(fx==1)l.y+=(1.-rv)*fs*.75;
  if(fx==3)l.y+=sin(l.x/fs*2.1-uRes.w*4.)*fs*(.05+.11*uAudio.x);
  float cs=cos(wRow.z),sn=sin(wRow.z);
  l=vec2(l.x*cs-l.y*sn,l.x*sn+l.y*cs)*wRow.w*(1.+ex*.05)+wRow.xy;
  vec2 sz=uRes.xy/uRes.z;gl_Position=vec4(l.x/sz.x*2.-1.,1.-l.y/sz.y*2.,0.,1.);vUv=vec2(x,y);vUu=uu;
}`;
export const lyrF = common + word + `uniform sampler2D tx; in vec2 vUv; in float vUu; out vec4 o;
void main(){
  vec2 gx=dFdx(vUv),gy=dFdy(vUv);
  float reveal=wAnim.x,rv=ss(0.,1.,(reveal*1.8-vUu)/.8),ex=wAnim.y,px=wFx.z;vec2 ts=wFont.zw;int fx=int(wFx.x);
  float blur=((1.-rv)*((fx==0||fx==3)?.2:fx==1?.03:0.)+ex*ex*.22)*px;
  if(fx==2)rv=step(vUu,reveal+(reveal>.999?1.:0.));
  if(fx==4)rv=ss(0.,.35,reveal);
  float a;
  if(blur<.6)a=textureGrad(tx,vUv,gx,gy).r;
  else{
    float lod=max(log2(blur*.5),0.),sum=0.,tw=0.,rot=hash(gl_FragCoord.xy)*6.28;
    for(int i=0;i<14;i++){float rr=sqrt((float(i)+.5)/14.),th=float(i)*2.39996+rot,wt=exp(-rr*rr*1.8);
      sum+=textureLod(tx,vUv+vec2(cos(th),sin(th))*rr*blur/ts,lod).r*wt;tw+=wt;}
    a=sum/tw;
  }
  float vis=ss(0.,.45,rv)*(1.-ss(.1,1.,ex));
  float halo=textureLod(tx,vUv,log2(px*.16)).r*.6+textureLod(tx,vUv,log2(px*.09)).r*.4;
  vec3 ink=mix(vec3(.60,.64,.74),vec3(.97,.98,1.),ss(-.25,.95,vUu*.55+(1.-vUv.y)*.5)),tint=max(uC1.rgb,uC2.rgb);
  int cm=int(wInk.w);
  if(cm==1)ink=vec3(1);
  if(cm==2){vec3 k=mix(uC1.rgb,uC2.rgb,sat(vUu));float m=mx3(k);ink=mix(vec3(1),k/max(m,.01),ss(.02,.2,m)*.85);}
  float g=halo*(1.-a)*(.10+.22*uMisc.w)*vis*wFx.y,al=a*vis;
  o=vec4(ink*al+tint*g,sat(al+g*.6));
}`;
