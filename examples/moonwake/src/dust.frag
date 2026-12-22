in vec4 tint;
in float dist;
in vec3 shape;
out vec4 frag;
void main(){
 float z=texelFetch(scene,ivec2(gl_FragCoord.xy),0).a;
 if(z>0.&&z<dist)discard;
 float l=length(gl_PointCoord-.5);
 vec2 u=gl_PointCoord-.5;
 float form=fb(vec3(shape.xy+u*3.4,1.3));
 vec3 c=tint.rgb;
 if(shape.z>.5){
  l=length(u*vec2(1.22+.36*fract(shape.x),.83))+(.52-form)*.98;
  c*=.73+.61*form-.68*u.y;
 }else l+=(.53-form)*.29;
 frag=vec4(c,tint.a*(1.-smoothstep(.21,.49,l)));
}
