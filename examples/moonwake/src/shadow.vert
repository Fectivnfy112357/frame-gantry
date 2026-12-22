#include <batching_pars_vertex>
out float z;
void main(){
 #include <batching_vertex>
 vec4 placed=vec4(position,1.);
 #ifdef USE_BATCHING
 placed=batchingMatrix*placed;
 #endif
 #ifdef USE_INSTANCING
 placed=instanceMatrix*placed;
 #endif
 vec3 v=parallelView((modelMatrix*placed).xyz);
 gl_Position=vec4(v,1.);
 z=v.z;
}
