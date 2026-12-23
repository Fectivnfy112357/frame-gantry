import { invalid, type PathTrace } from './graph-plan.ts'
import { traceInventory } from './path-input.ts'
import { pathDenoiser } from './path-denoise.ts'

// 一条路径最多 bounces 次反弹，透射穿越另有同额步数。排队量按最多步数估计，
// 默认相当于四次反弹时的一张 1024×512 样本，不替工程设定总采样或画幅上限。
export function pathBatches(spec: PathTrace, target: any) {
  const { width, height } = target
  const stepCost = 2 * spec.bounces
  const limit = spec.maxBatchWork ?? Math.max(2 ** 22, stepCost)
  const pixels = Math.floor(limit / stepCost)
  const cols = Math.min(width, pixels),
    rows = Math.min(height, Math.floor(pixels / cols))
  const batch = Math.floor(pixels / (cols * rows))
  const tiled = cols < width || rows < height
  const probe = new Float32Array(4)
  return (renderer: any, gl: WebGL2RenderingContext, sample: (i: number) => void) => {
    try {
      for (let y = 0; y < height; y += rows)
        for (let x = 0; x < width; x += cols) {
          if (tiled) {
            // 只改本目标的裁剪区，保留完整视口、像素坐标、相机和随机流。
            target.scissorTest = true
            target.scissor.set(x, y, Math.min(cols, width - x), Math.min(rows, height - y))
            renderer.setRenderTarget(target)
          }
          for (let i = 1; i <= spec.samples; i++) {
            sample(i)
            if (i % batch !== 0 && i !== spec.samples) continue
            // 图的读取者是同步的。直接读当前浮点附件的一点，让该批结果对 CPU 可见，
            // 避免仅提交命令后继续积压。读回值不参与颜色或下一批的采样。
            probe.fill(NaN)
            gl.readPixels(x, y, 1, 1, gl.RGBA, gl.FLOAT, probe)
            if (gl.isContextLost()) {
              const code = 'E_GRAPHICS_CONTEXT_LOST'
              throw Object.assign(Error(code + ' at sample ' + i + ' tile ' + x + ',' + y), { code })
            }
            if (gl.getError() !== gl.NO_ERROR || !probe.every(Number.isFinite))
              invalid('path batch readback failed at sample ' + i)
          }
        }
    } finally {
      if (tiled) {
        target.scissorTest = false
        target.scissor.set(0, 0, width, height)
      }
    }
  }
}

export function pathIntegrator(T: any, spec: PathTrace, width: number, height: number) {
  if (!T.PathTracingSceneGenerator || !T.PhysicalPathTracingMaterial || !T.DenoiseMaterial)
    invalid('compile with pathTracing enabled')
  const { scene, seed, bounces, lens, textureSize } = spec
  const inventory = traceInventory(T, spec)
  const integrator = new T.PhysicalPathTracingMaterial()
  // PCG 只读取像素和样本序号。任意机位和冷启动均从同一序列开头计算。
  integrator.setDefine('RANDOM_TYPE', 0)
  integrator.resolution.set(width, height)
  integrator.bounces = bounces
  integrator.transmissiveBounces = bounces
  integrator.depthTest = false
  integrator.blending = T.NormalBlending
  if (lens)
    Object.assign(integrator.physicalCamera, {
      focusDistance: lens.focusDistance,
      bokehSize: lens.apertureMm,
      apertureBlades: lens.blades
    })
  const accumulation = new T.WebGLRenderTarget(width, height, {
    type: T.FloatType,
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
    depthBuffer: false
  })
  const filter = pathDenoiser(T, spec.denoise, accumulation)
  const integrate = pathBatches(spec, accumulation)
  const resolve = filter?.material ?? new T.MeshBasicMaterial({ map: accumulation.texture })
  resolve.depthTest = resolve.depthWrite = resolve.toneMapped = false
  const plane = new T.PlaneGeometry(2, 2)
  const quad = new T.Mesh(plane, integrator)
  const screen = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const depth = new T.MeshDepthMaterial({ side: T.DoubleSide, colorWrite: false })
  const solid = new T.DataTexture(new Float32Array(4), 1, 1, T.RGBAFormat, T.FloatType)
  // 直接持有图集的渲染目标。数组纹理本身无法归还其帧缓冲，也不能持有源材质的变换。
  const atlas = new T.WebGLArrayRenderTarget(textureSize, textureSize, 1, {
    depthBuffer: false,
    wrapS: T.RepeatWrapping,
    wrapT: T.RepeatWrapping,
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
    generateMipmaps: false
  })
  const blank = new T.DataArrayTexture(new Uint8Array(4), 1, 1, 1)
  blank.needsUpdate = true
  integrator.iesProfiles = blank
  const source = { value: null as any }
  const copy = new T.ShaderMaterial({
    uniforms: { source },
    vertexShader: 'varying vec2 coord;void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: 'varying vec2 coord;uniform sampler2D source;void main(){gl_FragColor=texture2D(source,coord);}',
    depthWrite: false,
    depthTest: false,
    blending: T.NoBlending
  })
  const layers: { map: any; version: number }[] = []
  let sky: any, revision: number | undefined
  function lighting() {
    const env = scene.environment
    if (env && (env !== sky || env.version !== revision)) {
      integrator.envMapInfo.updateFrom(env)
      sky = env
      revision = env.version
    }
    integrator.environmentIntensity = env ? scene.environmentIntensity : 0
    integrator.environmentRotation.makeRotationFromEuler(scene.environmentRotation).invert()
    const bg = scene.background
    if (bg?.isColor || !bg) {
      const data = solid.image.data
      if (bg) bg.toArray(data)
      else data.fill(0)
      data[3] = 1
      solid.needsUpdate = true
      integrator.backgroundMap = solid
    } else integrator.backgroundMap = bg
    integrator.backgroundIntensity = scene.backgroundIntensity
    integrator.backgroundRotation.makeRotationFromEuler(scene.backgroundRotation).invert()
  }
  function upload(renderer: any, materials: any[], textures: any[], select: (target: any, layer?: number) => void) {
    integrator.textures = textures.length ? atlas.texture : blank
    if (layers.length !== textures.length) {
      layers.length = 0
      atlas.setSize(textureSize, textureSize, Math.max(1, textures.length))
    }
    // 库按材质记录变换，图集只保存原始线性纹素。即使复制失败也不改源纹理状态。
    const saved = textures.map((t) => t.matrix.clone())
    try {
      integrator.materials.updateFrom(materials, textures)
      quad.material = copy
      for (const [i, map] of textures.entries()) {
        const cached = layers[i]
        if (cached?.map === map && cached?.version === map.version) continue
        source.value = map
        select(atlas, i)
        renderer.render(quad, screen)
        layers[i] = { map, version: map.version }
      }
    } finally {
      source.value = null
      textures.forEach((t, i) => t.matrix.copy(saved[i]))
    }
  }
  function draw(renderer: any, camera: any, target: any) {
    if (!camera.isPerspectiveCamera || camera.isArrayCamera) invalid('path tracing requires a perspective view')
    if (!renderer.extensions.has('EXT_color_buffer_float') || !renderer.extensions.has('EXT_float_blend'))
      invalid('path accumulation requires float targets and float blending')
    const gl = renderer.getContext()
    const maximum = renderer.capabilities.maxTextureSize
    if (textureSize > maximum) invalid('texture size exceeds device')
    const { meshes, lights, textureCount } = inventory(camera, maximum)
    if (textureCount > gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS)) invalid('path texture budget exceeded')
    // 每次从当前几何重建，跳帧不会继承另一种拓扑、蒙皮、索引位宽或之前的 BVH 划分。
    const generator = new T.PathTracingSceneGenerator(meshes)
    function select(output: any, layer = 0) {
      renderer.setRenderTarget(output, layer)
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) invalid('incomplete path framebuffer')
    }
    try {
      const { geometry, materials, textures, bvh } = generator.generate()
      const a = geometry.attributes
      integrator.bvh.updateFrom(bvh)
      integrator.attributesArray.updateFrom(a.normal, a.tangent, a.uv, a.color)
      integrator.materialIndexAttribute.updateFrom(a.materialIndex)
      upload(renderer, materials, textures, select)
      integrator.lights.updateFrom(lights)
      lighting()
      integrator.cameraWorldMatrix.copy(camera.matrixWorld)
      integrator.invProjectionMatrix.copy(camera.projectionMatrixInverse)
      select(accumulation)
      renderer.clear()
      quad.material = integrator
      integrate(renderer, gl, (i) => {
        integrator.seed = seed + i
        integrator.opacity = 1 / i
        renderer.render(quad, screen)
      })
      select(target)
      renderer.clear()
      // 直接读取本次 BVH 的三角面。首表面深度包含玻璃，不调用源场景的光栅回调。
      const first = new T.Mesh(geometry, depth)
      first.frustumCulled = false
      first.layers.mask = camera.layers.mask
      renderer.render(first, camera)
      if (filter) {
        filter.prepare(camera, target.depthTexture)
        select(filter.target)
        quad.material = filter.reject
        renderer.render(quad, screen)
        select(target)
      }
      quad.material = resolve
      renderer.render(quad, screen)
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) invalid('WebGL path draw failed')
    } catch (error) {
      layers.length = 0
      sky = undefined
      throw error
    } finally {
      generator.geometry.dispose()
      for (const mesh of meshes) mesh.skeleton?.dispose()
    }
  }
  function dispose() {
    for (const resource of [
      integrator.bvh,
      integrator.attributesArray,
      integrator.materialIndexAttribute,
      integrator.materials,
      integrator.lights.tex,
      integrator.envMapInfo,
      integrator.stratifiedTexture,
      integrator.stratifiedOffsetTexture,
      copy,
      blank,
      atlas,
      integrator,
      resolve,
      solid,
      depth,
      plane,
      accumulation,
      filter?.target,
      filter?.reject
    ])
      resource?.dispose()
  }
  return { draw, dispose }
}
