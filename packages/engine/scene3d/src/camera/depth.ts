// 标准 WebGL 深度，距离沿相机前向轴测量。排除反向和对数深度。
export function cameraPlanes(camera: any) {
  const { near, far } = camera ?? {}
  const ortho = camera?.isOrthographicCamera === true
  if (
    !camera?.isCamera ||
    (!ortho && !camera.isPerspectiveCamera) ||
    camera.reversedDepth ||
    !Number.isFinite(near) ||
    !Number.isFinite(far) ||
    !(far > near) ||
    near < 0 ||
    (!ortho && near === 0)
  )
    throw Error('E_CAMERA_DEPTH: expected a standard camera with finite clipping planes')
  return { near, far, ortho }
}

export const cameraDepth = Object.freeze({
  encode(camera: any, distance: number) {
    const { near, far, ortho } = cameraPlanes(camera)
    if (!Number.isFinite(distance) || distance < near || distance > far)
      throw Error('E_CAMERA_DEPTH: outside clip interval')
    if (distance === far) return 1
    const t = (distance - near) / (far - near)
    return ortho ? t : t * (far / distance)
  },
  decode(camera: any, depth: number) {
    const { near, far, ortho } = cameraPlanes(camera)
    if (!Number.isFinite(depth) || depth < 0 || depth > 1) throw Error('E_CAMERA_DEPTH: expected normalized depth')
    if (depth === 1) return far
    return ortho ? near + depth * (far - near) : near / (1 - depth + depth * (near / far))
  },
  // 裁面参数依次为 near、far，外侧样点视作未遮挡。着色器与深度图共享同一个光源投影。
  glsl: `
float fgDepth(float distanceZ, vec2 clip, bool ortho) {
  float t=(distanceZ-clip.x)/(clip.y-clip.x);
  return clamp(ortho?t:t*(clip.y/distanceZ),0.,1.);
}
float fgDistance(float z,vec2 clip,bool ortho) {
  return ortho?mix(clip.x,clip.y,z):clip.x/((1.-z)+z*(clip.x/clip.y));
}
float fgShadowVisibility(sampler2D shadowDepth, mat4 lightVP, vec3 worldPosition, float bias) {
  vec4 clip=lightVP*vec4(worldPosition,1.);
  if(clip.w<=0.) return 1.;
  vec3 p=clip.xyz/clip.w*.5+.5;
  if(any(lessThan(p,vec3(0.)))||any(greaterThan(p,vec3(1.))))return 1.;
  vec2 texel=1./vec2(textureSize(shadowDepth,0));
  float visible=0.;
  for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++){
    vec2 q=p.xy+vec2(x,y)*texel;
    if(any(lessThan(q,vec2(0.)))||any(greaterThan(q,vec2(1.))))visible+=1.;
    else visible+=step(p.z-bias,texture(shadowDepth,q).r);
  }
  return visible/9.;
}
`
})
