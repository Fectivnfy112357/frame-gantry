/** A scene-owned radiance pass. The original material is still used for the main image. */
export function emissivePass(
  THREE: any,
  scene: any,
  renderer: any,
  instance: string,
  accepts: (object: object) => boolean = () => true
) {
  type Variant = { material: any; version: number; dispose: () => void }
  const variants = new Map<any, Variant>()
  type SourceDraw = { material: any; color: any; intensity: number; map: any }
  type Adopted = WeakMap<object, Map<unknown, Map<number, SourceDraw>>>
  let adopted: Adopted = new WeakMap()
  let count = 0
  const emitting = (m: any) =>
    m?.visible !== false &&
    m?.colorWrite !== false &&
    m?.isMeshStandardMaterial === true &&
    m.emissiveIntensity > 0 &&
    (m.emissive.r > 0 || m.emissive.g > 0 || m.emissive.b > 0)

  function fail(detail: string): never {
    throw Object.assign(new Error(instance + ' ' + detail), { code: 'E_EMISSIVE_PASS' })
  }

  function adoptMain(view: unknown, output: unknown, renderView: () => void) {
    const direct = renderer.renderBufferDirect
    const stats = renderer.info?.render
    if (typeof direct !== 'function' || !stats) return fail('renderer cannot prove the submitted main-color draws')
    // A proof only belongs to this exact main framebuffer transaction.
    adopted = new WeakMap()
    count = 0
    const pending: Adopted = new WeakMap()
    let accepted = 0
    try {
      renderer.renderBufferDirect = function (...args: any[]) {
        const [camera, drawing, , material, object, group] = args
        if (
          camera !== view ||
          drawing !== scene ||
          !object?.isMesh ||
          !accepts(object) ||
          renderer.getRenderTarget() !== output ||
          !emitting(material)
        )
          return direct.apply(this, args)
        const { calls, triangles, lines } = stats
        const result = direct.apply(this, args)
        // Three counts a zero-length draw call; require a submitted primitive.
        if (stats.calls > calls && (stats.triangles - triangles >= 1 || stats.lines - lines >= 1)) {
          let groups = pending.get(object)
          if (!groups) pending.set(object, (groups = new Map()))
          let faces = groups.get(group)
          if (!faces) groups.set(group, (faces = new Map()))
          faces.set(material.side, {
            material,
            color: material.emissive.clone(),
            intensity: material.emissiveIntensity,
            map: material.emissiveMap
          })
          accepted++
        }
        return result
      }
      renderView()
      adopted = pending
      count = accepted
    } finally {
      renderer.renderBufferDirect = direct
    }
  }
  function variant(source: any) {
    let entry = variants.get(source)
    if (!entry) {
      const material = source.clone()
      const dispose = () => {
        variants.delete(source)
        source.removeEventListener('dispose', dispose)
        material.dispose()
      }
      entry = { material, version: source.version, dispose }
      material.customProgramCacheKey = () => source.customProgramCacheKey() + '/framegantry-emissive'
      material.onBeforeCompile = (shader: { fragmentShader: string }, activeRenderer: unknown) => {
        source.onBeforeCompile(shader, activeRenderer)
        const output = '#include <opaque_fragment>'
        const fog = '#include <fog_fragment>'
        const fogMix = 'mix( gl_FragColor.rgb, fogColor, fogFactor )'
        const fogChunk = THREE.ShaderChunk.fog_fragment
        if (
          !shader.fragmentShader.includes(output) ||
          !shader.fragmentShader.includes(fog) ||
          !fogChunk.includes(fogMix)
        )
          fail('emissive material ' + source.uuid + ' does not declare standard output and fog')
        // The built-in map, vertex, alpha/discard and transmission handling stay active.
        // Fog attenuates the source but its color cannot become a second emission source.
        shader.fragmentShader = shader.fragmentShader
          .replace(output, 'outgoingLight = totalEmissiveRadiance;\n' + output)
          .replace(fog, fogChunk.replace(fogMix, 'gl_FragColor.rgb * ( 1.0 - fogFactor )'))
      }
      source.addEventListener('dispose', dispose)
      variants.set(source, entry)
    } else {
      entry.material.copy(source)
      if (entry.version !== source.version) {
        entry.material.needsUpdate = true
        entry.version = source.version
      }
    }
    return entry.material
  }

  function suppress<R>(material: any, draw: () => R): R {
    if (material.colorWrite === false) return draw()
    const { blending, transparent, premultipliedAlpha } = material
    const normal = blending === THREE.NormalBlending
    let retention: number
    if (blending === THREE.NoBlending || (normal && !transparent)) retention = THREE.ZeroFactor
    else if (normal || (blending === THREE.MultiplyBlending && premultipliedAlpha))
      retention = THREE.OneMinusSrcAlphaFactor
    else if (blending === THREE.AdditiveBlending) retention = THREE.OneFactor
    else if (blending === THREE.SubtractiveBlending && premultipliedAlpha) retention = THREE.OneMinusSrcColorFactor
    else if (blending === THREE.CustomBlending && material.blendEquation === THREE.AddEquation)
      retention = material.blendDst
    else return fail('cannot preserve emissive coverage for material blend ' + String(blending))

    // Keep this concrete material's depth, discard, alpha, stencil and clipping
    // decisions. A zero source term excludes its RGB without hiding its occlusion.
    const override: Record<string, number> = {
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.ZeroFactor,
      blendDst: retention,
      blendEquationAlpha: THREE.AddEquation,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor
    }
    const prior = Object.fromEntries(Object.keys(override).map((key) => [key, material[key]]))
    try {
      Object.assign(material, override)
      return draw()
    } finally {
      Object.assign(material, prior)
    }
  }

  function draw(view: unknown, output: unknown, renderView: () => void) {
    const direct = renderer.renderBufferDirect
    if (typeof direct !== 'function') fail('renderer does not expose the actual emissive draw boundary')
    const clearColor = renderer.getClearColor(new THREE.Color()).clone()
    const clearAlpha = renderer.getClearAlpha()
    const background = scene.background
    const shadows = { autoUpdate: renderer.shadowMap.autoUpdate, needsUpdate: renderer.shadowMap.needsUpdate }
    const used = new Set<any>()
    try {
      // An already adopted view and existing depth tests decide the mask.
      scene.background = null
      renderer.setClearColor(0x000000, 0)
      renderer.shadowMap.autoUpdate = false
      renderer.shadowMap.needsUpdate = false
      renderer.renderBufferDirect = function (...args: any[]) {
        const [camera, drawing, , material, object, group] = args
        if (drawing !== scene || camera !== view || renderer.getRenderTarget() !== output || !material)
          return direct.apply(this, args)
        const source = adopted.get(object)?.get(group)?.get(material.side)
        if (!source || source.material !== material) return suppress(material, () => direct.apply(this, args))
        used.add(material)
        const priorMap = variants.get(material)?.material.emissiveMap
        const drawMaterial = variant(material)
        if (priorMap !== undefined && priorMap !== source.map) drawMaterial.needsUpdate = true
        drawMaterial.emissive.copy(source.color)
        drawMaterial.emissiveIntensity = source.intensity
        drawMaterial.emissiveMap = source.map
        args[3] = drawMaterial
        return direct.apply(this, args)
      }
      renderView()
    } finally {
      renderer.renderBufferDirect = direct
      Object.assign(renderer.shadowMap, shadows)
      scene.background = background
      renderer.setClearColor(clearColor, clearAlpha)
      for (const [source, record] of variants) if (!used.has(source)) record.dispose()
    }
  }

  return {
    adoptMain,
    hasSource: () => count > 0,
    endFrame() {
      adopted = new WeakMap()
      count = 0
    },
    draw,
    releaseUnused() {
      for (const record of variants.values()) record.dispose()
    }
  }
}
