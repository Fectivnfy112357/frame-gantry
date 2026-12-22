in vec2 uv;
out vec4 frag;
float density(vec3 p){
 vec3 a=p*vec3(.0072,.0132,.0072);
 a.x+=travel*.0072;
 a-=drift*.016;
 float b=fb(a);
 float f=1.-abs(p.y+303.+(b-.5)*351.)*.013;
 a+=1.04*b;
 return sat(f+(fb(a*4.17+.49*b)-.5)*1.16+.73*(fb(a*10.1)-.5)+.37*(fb(a*33.1)-.5));
}
void main(){
 vec3 rd=ray(uv);
 float hit=texelFetch(scene,ivec2(uv*res),0).a;
 if(hit==0.)hit=3000.;
 float glow=max(0.,dot(rd,moon));
 vec3 sum=vec3(0.);
 float trans=1.;
 float jitter=hash(gl_FragCoord.xy+41.01);
 float dist=3.+jitter*3.;
 if(tm>5.&&rd.y<.07){

  dist=max(dist,(eye.y+128.)/max(.056,-rd.y));
  for(int i=0;i<164;i++){
   if(dist>min(hit,2140.)||trans<.014)break;
   float stepSize=2.1+dist*.019;
   vec3 p=eye+rd*(dist+jitter*stepSize);
   if(p.y<-489.||p.y>0.&&rd.y>0.)break;
   float h=density(p)*smoothstep(135.,208.,-p.y);
   if(h>.002){
    float lit=exp(-3.3*density(p+moon*18.)-1.87*density(p+moon*46.)-1.29*density(p+moon*98.));
    float scatter=1.-exp(-stepSize*h*.085);
    vec3 c=mix(vec3(.008,.02,.052),vec3(.037,.073,.132),sat((p.y+355.)*.007));
    float shade=exp(-sq((p.x-83.)/223.)-sq((p.z+195.)/101.));
    float edge=exp(-2.8*density(p+moon*7.));
    c+=lit*(.53+.94*pow(glow,8.))*(.57+.9*edge)*vec3(.63,.825,1.);
    c*=1.-.73*shade;
    c=mix(c,vec3(.08,.162,.265),smoothstep(485.,1800.,dist)*.76);
    sum+=c*scatter*trans;trans*=1.-scatter;
   }
   dist+=stepSize;
  }
 }
 frag=vec4(sum,trans);
}
