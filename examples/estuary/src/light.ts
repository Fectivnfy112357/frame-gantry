// 天空同时参与环境照明和车漆、立面、港池的反射。日盘能量由方向光单独提供。
export function dusk(ctx, scene) {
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
  scene.environmentIntensity = 0.98
  const sun = new T.DirectionalLight(0xffc79a, 3.2)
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

export function cityGraph(ctx, scene, shot) {
  const { width, height, samples, bounces } = shot
  return ctx.scene3d.renderGraph({
    width,
    height,
    output: 'estuary',
    maxBytes: 512 * 1024 * 1024,
    passes: [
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
    highlights: { threshold: 1.04, shoulder: 3.1, scatter: 0.13, radius: 3.2 },
    filter: {
      // 首表面深度只用于空气透视，水面和墙面的倒影全部由路径积分产生。
      fragment: `
        vec4 fgFilter(vec2 uv,vec4 rgba,vec3 ray,float distanceToSurface){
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
