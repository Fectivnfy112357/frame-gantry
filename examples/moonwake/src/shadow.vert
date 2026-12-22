layout(location=0) in vec3 pos;
out float z;
void main(){
 vec3 v=parallelView(pos);
 gl_Position=vec4(v,1.);
 z=v.z;
}
