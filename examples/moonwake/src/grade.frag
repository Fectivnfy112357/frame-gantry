in vec2 uv;
uniform vec2 planes;
out vec4 frag;
void main(){
 vec3 c=texture(composite,uv).rgb;
 // 离屏颜色的 alpha 存眼距，转回相机硬件深度供宿主景深采样。
 float z=texture(scene,uv).a*dot(ray(uv),fw);
 gl_FragDepth=z<=0.?1.:clamp(planes.y*(1.-planes.x/max(z,planes.x))/(planes.y-planes.x),0.,1.);
 // 保持线性光。曝光、渐晕、颗粒、色调映射及 sRGB 传递由引擎完成。
 c=max(vec3(0.),c-vec3(.012,.017,.017));
 c=c*mix(vec3(.35),vec3(1.54),smoothstep(vec3(.0),vec3(.49),c));
 c+=vec3(.0,.065,.048)*c.r*smoothstep(.12,1.3,c.r);
 frag=vec4(c+vec3(.0009,.0016,.003),1.);
}
