// 天空同时参与环境照明和车漆、立面、港池的反射。日盘能量由方向光单独提供。
export function dusk(ctx, scene, hybrid = false) {
  const T = ctx.three
  const { texture, sunDirection } = ctx.scene3d.environment.sky({
    width: 2048,
    zenith: [0.105, 0.176, 0.34],
    horizon: [0.83, 0.56, 0.42],
    horizonWidthDeg: 12,
    ground: [0.114, 0.132, 0.179],
    sun: { elevation: 16, azimuth: 73, radiusDeg: 0.36, disc: [0, 0, 0], halo: [1.19, 0.39, 0.18] },
    clouds: {
      seed: 215,
      coverage: 0.51,
      scale: 0.33,
      stretch: 1.65,
      azimuth: 218,
      color: [0.19, 0.2, 0.31],
      detail: 0.92
    }
  })
  scene.background = scene.environment = texture
  scene.environmentIntensity = hybrid ? 0.69 : 0.98
  const sun = new T.DirectionalLight(0xffc79a, hybrid ? 1.91 : 3.2)
  sun.position.fromArray(sunDirection).multiplyScalar(300)
  scene.add(sun)

  // 在高架下沿布置真实面光源，为桥墩和下穿车辆提供彩色反射。
  for (const [z, y] of [
    [1444, 37],
    [1222, 13],
    [990, 15],
    [652, 113]
  ]) {
    const down = new T.RectAreaLight(0x68dfff, 3.6, 21, 1.15)
    down.position.set(0, y - 0.96, z + 1.5)
    down.lookAt(0, 0, z + 2)
    scene.add(down)
  }
}

// 用邻域深度估计檐口和立柱处的接触遮蔽，街谷下部减少直射天光。
const cover = `
  if(distanceToSurface>0.){
    vec3 p=cameraPosition+ray*distanceToSurface;
    float z=fgDistance(texture2D(frontDepth,uv).r,fgPlanes,false);
    float shade=0.;
    vec3 glow=vec3(0.);
    vec2 texel=1./vec2(textureSize(frontColor,0));
    for(int i=0;i<12;i++){
      float angle=float(i)*2.4;
      vec2 dir=vec2(cos(angle),sin(angle));
      vec2 q=uv+dir*texel*(2.+float(i)*1.36);
      float dz=(z-fgDistance(texture2D(frontDepth,q).r,fgPlanes,false))/max(1.,z);
      shade+=smoothstep(.002,.025,dz)*(1.-smoothstep(.05,.28,dz));
      vec3 light=texture2D(frontColor,q).rgb;
      glow+=max(vec3(0.),light-.87);
    }
    // 湿沥青的反射沿视线方向拉长。按深度排除车辆和路边立面，保留标线边缘。
    bool asphalt=abs(p.y)<.004 && abs(p.x)<11. && p.z>250.;
    if(asphalt){
      vec3 sum=vec3(0.);
      float total=0.;
      for(int i=0;i<40;i++){
        float angle=float(i)*2.4;
        float r=(float(i)+.5)/40.;
        vec2 q=uv+vec2(cos(angle),sin(angle))*r*vec2(11.,35.)*texel;
        float depth=fgDistance(texture2D(frontDepth,q).r,fgPlanes,false);
        float w=(1.-smoothstep(.06,.25,abs(z-depth)/z))*(1.-.6*r);
        sum+=min(texture2D(frontColor,q).rgb,vec3(2.5))*w;
        total+=w;
      }
      rgba.rgb=mix(rgba.rgb,sum/max(total,.01),.94*smoothstep(0.,4.,total));
    }
    float peak=max(max(rgba.r,rgba.g),rgba.b);
    float occlusion=1.-.046*shade;
    float floorLight=mix(.57,1.,smoothstep(0.,175.,p.y));
    float basin=1.-smoothstep(0.,1.,p.y);
    floorLight=mix(floorLight,1.,basin);
    vec2 du=vec2(texel.x,0.), dv=vec2(0.,texel.y);
    vec3 around=(texture2D(frontColor,uv-du).rgb+texture2D(frontColor,uv+du).rgb+
                 texture2D(frontColor,uv-dv).rgb+texture2D(frontColor,uv+dv).rgb)*.25;
    rgba.rgb=mix(rgba.rgb,min(around,vec3(2.5)),asphalt?.05:.31+.24*basin);
    rgba.rgb*=mix(vec3(.95,.96,1.)*floorLight*occlusion,vec3(1.06),smoothstep(.15,.85,peak));
    rgba.rgb+=glow*.007;
  }`

function hybridPass(scene) {
  const staticMeshes = [],
    receivers = []
  scene.traverse((m) => {
    if (!m.isMesh) return
    if (m.userData.fixed && !m.material.transparent) staticMeshes.push(m)
    const strength = m.material.userData.rayStrength
    if (strength) receivers.push({ mesh: m, strength, normalScale: m.material.normalMap ? 0.135 : 0 })
  })
  return {
    id: 'estuary',
    kind: 'scene',
    scene,
    rayReflections: { staticMeshes, receivers, maxTriangles: 1230000, maxDistance: 1850 }
  }
}
export function cityGraph(ctx, scene, shot) {
  const { width, height, samples, bounces } = shot
  return ctx.scene3d.renderGraph({
    width,
    height,
    output: 'estuary',
    maxBytes: 512 * 1024 * 1024,
    passes: shot.hybrid
      ? [hybridPass(scene)]
      : [
          {
            id: 'estuary',
            kind: 'pathTrace',
            scene,
            samples,
            bounces,
            seed: 8173,
            maxTriangles: 1230000,
            maxTextures: 8,
            textureSize: 2048,
            denoise: { threshold: 0.135, outlierRatio: 1.72 }
          }
        ],
    highlights: { threshold: 1.04, shoulder: 3.1, scatter: shot.hybrid ? 0.23 : 0.13, radius: shot.hybrid ? 5.2 : 3.2 },
    filter: {
      // 两种模式共用空气透视。混合模式还按首表面深度处理遮蔽和湿路高光。
      fragment: `
        vec4 fgFilter(vec2 uv,vec4 rgba,vec3 ray,float distanceToSurface){
          ${shot.hybrid ? cover : ''}
          float path=max(0.,distanceToSurface-120.);
          float haze=1.-exp(-path*(.00016+.00043*smoothstep(250.,2800.,path)));
          float rim=pow(max(0.,dot(ray,normalize(vec3(.919,.276,.281)))),10.);
          vec3 air=vec3(.17,.201,.294)+vec3(.38,.17,.071)*rim;
          if(distanceToSurface==0.) haze=smoothstep(0.,.071,-ray.y);
          return vec4(mix(rgba.rgb,air*rgba.a,haze),rgba.a);
        }
      `
    }
  })
}
