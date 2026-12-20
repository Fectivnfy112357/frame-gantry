import { copyCoverageUpload, coverageTexelBounds, createWetCoverage } from '../environment/wet-coverage.ts'
import { coverageMasksOf, type MaskFrame } from './masks.ts'

type StaticSurfaceMask = Readonly<{
  frame: MaskFrame
  rect: { min: [number, number]; max: [number, number] }
  validWindow: { fromSeconds: number; toSeconds: number }
  amount: number
  color: string
  environment: string
}>

/** Bounded horizontal world-XZ surface. The material owns its single-channel coverage texture. */
export function buildCoverageSurface(
  T: any,
  input: Parameters<typeof createWetCoverage>[0] & { staticMask?: StaticSurfaceMask },
  tint: { dry: string; wet: string; roughness?: { dry: number; wet: number } },
  mount: Readonly<{ instancePath: string; scene: unknown }>
) {
  const { instancePath, scene } = mount
  const author = input?.descriptor?.owner?.instancePath
  if (!instancePath || !(scene as { isScene?: boolean } | undefined)?.isScene || author !== instancePath)
    throw new Error('E_COVERAGE_SCOPE: ' + (author ?? 'unbound') + ' cannot declare for ' + (instancePath ?? 'unbound'))
  const response = tint.roughness
  if (
    response !== undefined &&
    (!response || ![response.dry, response.wet].every((v) => Number.isFinite(v) && v >= 0 && v <= 1))
  )
    throw new Error('E_COVERAGE_ROUGHNESS: expected two endpoints within [0,1]')
  const adoptedRoughness = response === undefined ? undefined : { ...response }
  const coverage = createWetCoverage(input)
  const d = coverage.descriptor
  const staticMask = input.staticMask
  const [width, height] = d.resolution
  const [originX, , originZ] = d.rect.origin
  const [sizeX, sizeZ] = d.rect.size
  const staticAmount = staticMask?.amount ?? 0
  const staticKey = 'static-base'
  let baseCell: ((x: number, z: number) => number) | undefined
  let activeBase: ((seconds: number) => boolean) | undefined
  let staticGrid: readonly [number, number, number, number] = [0, 0, 0, 0]
  if (staticMask !== undefined) {
    if (
      !staticMask ||
      !Array.isArray(staticMask.frame?.origin) ||
      !staticMask.frame.origin.every((v, i) => v === d.rect.origin[i])
    )
      throw new Error('E_MASK_FRAME: ' + instancePath + '/staticMask must match the surface origin')
    const { rect, amount, validWindow } = staticMask
    if (
      !rect ||
      !Array.isArray(rect.min) ||
      !Array.isArray(rect.max) ||
      rect.min.length !== 2 ||
      rect.max.length !== 2 ||
      ![...rect.min, ...rect.max].every(Number.isFinite) ||
      rect.min[0] < originX ||
      rect.min[1] < originZ ||
      rect.max[0] > originX + sizeX ||
      rect.max[1] > originZ + sizeZ ||
      rect.min[0] >= rect.max[0] ||
      rect.min[1] >= rect.max[1] ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount > 1 ||
      !validWindow ||
      !Number.isFinite(validWindow.fromSeconds) ||
      !Number.isFinite(validWindow.toSeconds) ||
      validWindow.fromSeconds >= validWindow.toSeconds
    )
      throw new Error('E_MASK_BOUNDS: ' + instancePath + '/staticMask')
    if (staticMask.environment !== d.owner.resultName)
      throw new Error(
        'E_MASK_MISSING: ' + instancePath + '/' + d.surfaceId + ' expected environment ' + staticMask.environment
      )
    const cell = (origin: number, size: number, count: number, bound: number) => {
      const fraction = (bound - origin) / size
      let index = 0
      while (index < count && (index + 0.5) / count < fraction) index++
      return index
    }
    const x0 = cell(originX, sizeX, width, rect.min[0])
    const z0 = cell(originZ, sizeZ, height, rect.min[1])
    const x1 = cell(originX, sizeX, width, rect.max[0])
    const z1 = cell(originZ, sizeZ, height, rect.max[1])
    staticGrid = [x0, z0, x1, z1]
    baseCell = (x, z) => (x >= x0 && x < x1 && z >= z0 && z < z1 ? amount : 0)
    const { fromSeconds, toSeconds } = validWindow
    activeBase = (seconds) => seconds >= fromSeconds && seconds < toSeconds
  }
  const registry = coverageMasksOf(scene as object, instancePath)
  let material: any, geometry: any, mesh: any
  let placed: readonly number[] = []
  // Any material reader of the shared registry must observe the same live
  // geometry binding as direct reads and draws.
  const release = registry.registerEnvironment(d.owner.resultName, coverage, requireAdopted)
  let releaseBase: (() => void) | undefined
  const ownedTextures = new Set<any>()
  let disposed = false
  let boundToScene = false
  let placementNodes: any[] = []
  function stopWatchingPlacement() {
    for (const node of placementNodes) {
      node.removeEventListener('added', watchPlacement)
      node.removeEventListener('removed', placementRemoved)
    }
    placementNodes = []
  }
  function watchPlacement() {
    if (disposed) return
    stopWatchingPlacement()
    let candidate = mesh
    // Observe only the physical adoption chain. Watching the Scene itself
    // would mistake its use as a render root for a component relocation.
    while (candidate && candidate !== scene) {
      placementNodes.push(candidate)
      candidate.addEventListener('added', watchPlacement)
      candidate.addEventListener('removed', placementRemoved)
      candidate = candidate.parent
    }
    boundToScene ||= candidate === scene
  }
  function placementRemoved({ target }: { target: unknown }) {
    if (!boundToScene || target === mesh) {
      // A direct mesh removal also occurs when regrouping. Its owner can
      // dispose it explicitly; all reads still require adoption by this scene.
      watchPlacement()
      return
    }
    // Unloading the component ancestor takes all its descendants out of
    // the host's shutdown traversal, so retire the surface and its leases.
    const errors: unknown[] = []
    for (const cleanup of [dispose, () => geometry.dispose(), () => material.dispose()]) {
      try {
        cleanup()
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length === 1) throw errors[0]
    if (errors.length) throw new AggregateError(errors, 'detached coverage disposal failed')
  }
  function requireAdopted() {
    if (disposed) throw new Error('E_COVERAGE_SCOPE: ' + instancePath + '/' + d.surfaceId + ' released')
    let owner = mesh?.parent
    while (owner && owner !== scene) owner = owner.parent
    if (owner !== scene || mesh.material !== material || mesh.geometry !== geometry)
      throw new Error('E_COVERAGE_SCOPE: ' + instancePath + '/' + d.surfaceId + ' is not bound to its adopted scene')
    mesh.updateWorldMatrix(true, false)
    if (mesh.matrixWorld.elements.some((value: number, index: number) => value !== placed[index]))
      throw new Error('E_COVERAGE_TRANSFORM: ground must stay in its authored world placement')
  }
  function dispose() {
    if (disposed) return
    disposed = true
    const textures = [...ownedTextures]
    ownedTextures.clear()
    const errors: unknown[] = []
    try {
      for (const cleanup of [
        stopWatchingPlacement,
        () => material?.removeEventListener('dispose', dispose),
        () => geometry?.removeEventListener('dispose', dispose),
        ...textures.map((t) => () => t.dispose())
      ]) {
        try {
          cleanup()
        } catch (error) {
          errors.push(error)
        }
      }
    } finally {
      releaseBase?.()
      release()
    }
    if (errors.length === 1) throw errors[0]
    if (errors.length) throw new AggregateError(errors, 'coverage texture disposal failed')
  }
  try {
    if (staticMask && baseCell) {
      const sampleCell = baseCell
      releaseBase = registry.registerStatic(
        {
          owner: d.owner,
          surfaceId: d.surfaceId,
          key: staticKey,
          frame: staticMask.frame,
          validWindow: staticMask.validWindow
        },
        ([x, , z]) =>
          sampleCell(Math.floor(((x - originX) / sizeX) * width), Math.floor(((z - originZ) / sizeZ) * height)),
        requireAdopted
      )
    }
    const footprint = coverageTexelBounds(coverage)
    const [cropX, cropZ, cropWidth, cropHeight] = footprint
    const initial = copyCoverageUpload(coverage)
    const lit = adoptedRoughness
      ? litMaterial(
          T,
          initial,
          width,
          height,
          footprint,
          tint,
          adoptedRoughness,
          (value) => {
            material = value
          },
          (value) => ownedTextures.add(value),
          staticMask && baseCell ? { color: staticMask.color, cell: baseCell } : undefined
        )
      : null
    // Three's partial-upload path only supports RGBA. Keep a single-channel
    // texture, but do not transfer texels that can never contain rain.
    const texture = lit
      ? null
      : new T.DataTexture(
          initial.length ? initial : new Float32Array(1),
          cropWidth || 1,
          cropHeight || 1,
          T.RedFormat,
          T.FloatType
        )
    if (texture) {
      ownedTextures.add(texture)
      texture.minFilter = texture.magFilter = T.NearestFilter
      texture.generateMipmaps = false
      texture.needsUpdate = true
    }
    material =
      lit?.material ??
      new T.ShaderMaterial({
        uniforms: {
          coverage: { value: texture },
          present: { value: 0 },
          fullGrid: { value: new T.Vector2(width, height) },
          cropGrid: { value: new T.Vector4(cropX, cropZ, cropWidth, cropHeight) },
          dry: { value: new T.Color(tint.dry) },
          wet: { value: new T.Color(tint.wet) },
          staticGrid: { value: new T.Vector4(...staticGrid) },
          staticAmount: { value: 0 },
          staticColor: { value: new T.Color(staticMask?.color ?? tint.dry) }
        },
        vertexShader: `
      varying vec2 coverageUV;
      void main() {
        coverageUV = vec2(uv.x, 1. - uv.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
        fragmentShader: `
      uniform sampler2D coverage;
      uniform float present;
      uniform vec2 fullGrid;
      uniform vec4 cropGrid;
      uniform vec3 dry, wet, staticColor;
      uniform vec4 staticGrid;
      uniform float staticAmount;
      varying vec2 coverageUV;
      void main() {
        vec2 gridCell = clamp(floor(coverageUV * fullGrid), vec2(0.), fullGrid - vec2(1.));
        vec2 cell = gridCell - cropGrid.xy;
        float amount = 0.;
        if (present > 0. && all(greaterThanEqual(cell, vec2(0.))) && all(lessThan(cell, cropGrid.zw))) {
          amount = texture2D(coverage, (cell + vec2(.5)) / cropGrid.zw).r;
        }
        vec3 base = dry;
        if (staticAmount > 0. && all(greaterThanEqual(gridCell, staticGrid.xy)) && all(lessThan(gridCell, staticGrid.zw))) {
          base = mix(dry, staticColor, staticAmount);
        }
        gl_FragColor = vec4(mix(base, wet, amount), 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
      })
    const [sizeX, sizeZ] = d.rect.size
    const [x, y, z] = d.rect.origin
    geometry = new T.PlaneGeometry(sizeX, sizeZ)
    geometry.rotateX(-Math.PI / 2)
    mesh = new T.Mesh(geometry, material)
    mesh.position.set(x + sizeX / 2, y, z + sizeZ / 2)
    mesh.updateMatrix()
    placed = [...mesh.matrix.elements]
    // This adapter owns the single committed world-space placement; it must not
    // be attached under a moving/scaled transform while using a static grid.
    material.addEventListener('dispose', dispose)
    geometry.addEventListener('dispose', dispose)
    watchPlacement()
    // Guard the actual material resource, not just the original mesh hook.
    // A second mesh may not borrow a wetness texture by reusing this material.
    material.onBeforeRender = (
      renderer: unknown,
      drawingScene: unknown,
      _camera: unknown,
      drawGeometry: unknown,
      drawObject: unknown
    ) => {
      requireAdopted()
      if (drawingScene !== scene || drawObject !== mesh || drawGeometry !== geometry)
        throw new Error('E_COVERAGE_SCOPE: ' + instancePath + '/' + d.surfaceId + ' received a foreign draw')
      if (lit) lit.prepareForDraw(renderer)
      else if (material.uniforms.coverage.value !== texture)
        throw new Error(
          'E_COVERAGE_SCOPE: ' + instancePath + '/' + d.surfaceId + ' received a foreign coverage texture'
        )
    }
    let preparedAt = d.validWindow.fromSeconds
    return {
      mesh,
      sample(point: readonly [number, number, number], seconds: number) {
        if (disposed) requireAdopted()
        return registry.coverageAt(d.owner.objectId, d.surfaceId, d.owner.resultName, point, seconds, 'environment')
      },
      sampleStatic(point: readonly [number, number, number], seconds: number) {
        if (disposed)
          throw new Error('E_MASK_MISSING: ' + instancePath + '/' + d.surfaceId + '/' + staticKey + ' released')
        return registry.coverageAt(d.owner.objectId, d.surfaceId, staticKey, point, seconds, 'static')
      },
      shelterPosesAt(seconds: number) {
        requireAdopted()
        return coverage.shelterPosesAt(seconds)
      },
      at(seconds: number) {
        requireAdopted()
        if (!Number.isFinite(seconds)) throw new Error('E_COVERAGE_TIME')
        const present = seconds >= d.validWindow.fromSeconds && seconds < d.validWindow.toSeconds
        if (coverage.animated && present && seconds !== preparedAt) {
          const texels = copyCoverageUpload(coverage, seconds)
          if (lit) lit.update(texels)
          else {
            if (texels.some((value, i) => value !== texture.image.data[i])) {
              texture.image.data.set(texels)
              texture.needsUpdate = true
            }
          }
          preparedAt = seconds
        }
        const staticPresent = activeBase?.(seconds) ?? false
        if (lit) lit.setPresent(present, staticPresent)
        else {
          material.uniforms.present.value = present ? 1 : 0
          material.uniforms.staticAmount.value = staticPresent ? staticAmount : 0
        }
      }
    }
  } catch (error) {
    // Keep the construction diagnostic. A partially allocated backend object
    // must neither retain its claim nor prevent other allocations being freed.
    for (const cleanup of [() => geometry?.dispose(), () => material?.dispose(), dispose]) {
      try {
        cleanup()
      } catch {
        // The original construction failed independently of cleanup.
      }
    }
    throw error
  }
}

function litMaterial(
  T: any,
  data: Float32Array,
  width: number,
  height: number,
  footprint: ReturnType<typeof coverageTexelBounds>,
  tint: { dry: string; wet: string },
  roughness: { dry: number; wet: number },
  ownMaterial: (material: any) => void,
  ownTexture: (texture: any) => void,
  staticMask?: { color: string; cell(x: number, z: number): number }
) {
  const material = new T.MeshStandardMaterial({ roughness: 1, metalness: 0 })
  ownMaterial(material)
  const dry = new T.Color(tint.dry),
    wet = new T.Color(tint.wet),
    color = new T.Color()
  const staticColor = staticMask && new T.Color(staticMask.color)
  const [x0, z0, w, h] = footprint
  function writeSample(amount: number, offset: number, albedo: Float32Array, rough: Float32Array) {
    color.copy(dry).lerp(wet, amount)
    albedo[offset] = color.r
    albedo[offset + 1] = color.g
    albedo[offset + 2] = color.b
    albedo[offset + 3] = 1
    rough[offset + 1] = amount === 1 ? roughness.wet : roughness.dry + (roughness.wet - roughness.dry) * amount
    rough[offset + 3] = 1
  }
  function writeFootprint(samples: Float32Array, albedo: Float32Array, rough: Float32Array, previous?: Float32Array) {
    for (let z = 0; z < h; z++)
      for (let x = 0; x < w; x++) {
        const i = z * w + x
        if (previous && samples[i] === previous[i]) continue
        // Plane UV V increases toward -Z; source samples increase along world Z.
        const offset = ((height - 1 - z0 - z) * width + x0 + x) * 4
        writeSample(samples[i]!, offset, albedo, rough)
      }
  }
  function maps(w: number, h: number, cropped?: Float32Array) {
    const albedo = new Float32Array(w * h * 4)
    const rough = new Float32Array(w * h * 4)
    for (let i = 0; i < albedo.length; i += 4) writeSample(0, i, albedo, rough)
    if (cropped?.length) writeFootprint(cropped, albedo, rough)
    const tex = (values: Float32Array, space: string) => {
      const texture = new T.DataTexture(values, w, h, T.RGBAFormat, T.FloatType)
      ownTexture(texture)
      texture.colorSpace = space
      texture.minFilter = texture.magFilter = T.NearestFilter
      texture.generateMipmaps = false
      texture.needsUpdate = true
      return texture
    }
    return { map: tex(albedo, T.LinearSRGBColorSpace), roughnessMap: tex(rough, T.NoColorSpace) }
  }
  const covered = maps(width, height, data)
  const absent = maps(1, 1)
  let present = false
  let selected = absent
  let samples = data
  const composite = staticMask ? maps(width, height) : null
  let compositeState: { wet: boolean; samples: Float32Array } | undefined
  function setPresent(active: boolean, staticActive = false) {
    present = active && !staticActive
    if (!composite || !staticMask || !staticColor || !staticActive) {
      selected = active ? covered : absent
      Object.assign(material, selected)
      return
    }
    selected = composite
    Object.assign(material, selected)
    if (compositeState?.wet === active && compositeState.samples === samples) return
    const albedo = composite.map.image.data as Float32Array
    const rough = composite.roughnessMap.image.data as Float32Array
    for (let z = 0; z < height; z++)
      for (let x = 0; x < width; x++) {
        const offset = ((height - 1 - z) * width + x) * 4
        const wetAmount = active && x >= x0 && x < x0 + w && z >= z0 && z < z0 + h ? samples[(z - z0) * w + x - x0]! : 0
        writeSample(wetAmount, offset, albedo, rough)
        const baseAmount = staticMask.cell(x, z)
        if (baseAmount !== 0) {
          color.copy(dry).lerp(staticColor, baseAmount).lerp(wet, wetAmount)
          albedo[offset] = color.r
          albedo[offset + 1] = color.g
          albedo[offset + 2] = color.b
        }
      }
    composite.map.needsUpdate = composite.roughnessMap.needsUpdate = true
    compositeState = { wet: active, samples }
  }
  setPresent(false)
  // A sparse upload is only safe against this texture's last upload in the same
  // live renderer. The property record is replaced on context restore/disposal.
  type Receipt = { renderer: unknown; record: object; samples: Float32Array }
  const receipts = new Map<unknown, Receipt>()
  function prepareForDraw(renderer: any) {
    if (material.map !== selected.map || material.roughnessMap !== selected.roughnessMap)
      throw new Error('E_COVERAGE_SCOPE: adopted wet material maps were replaced')
    if (!present) return
    for (const texture of [covered.map, covered.roughnessMap]) {
      const receipt = receipts.get(texture)
      const record = renderer.properties?.get?.(texture)
      texture.clearUpdateRanges()
      if (receipt && receipt.renderer === renderer && receipt.record === record) {
        if (receipt.samples !== samples) {
          const ranges = changedCoverageRows(receipt.samples, samples, width, height, footprint)
          if (ranges) {
            for (const { start, count } of ranges) texture.addUpdateRange(start * 4, count * 4)
            texture.needsUpdate = true
          }
        }
      } else {
        // First draw, different renderer, or rebuilt GPU state: seed all texels.
        texture.needsUpdate = true
      }
      const drawnSamples = samples
      texture.onUpdate = () => {
        const uploaded = renderer.properties?.get?.(texture)
        if (uploaded && uploaded === record)
          receipts.set(texture, { renderer, record: uploaded, samples: drawnSamples })
      }
    }
  }
  return {
    material,
    setPresent,
    prepareForDraw,
    update(next: Float32Array) {
      if (next.every((amount, i) => amount === samples[i])) return
      writeFootprint(next, covered.map.image.data, covered.roughnessMap.image.data, samples)
      samples = next
    }
  }
}

function changedCoverageRows(
  previous: Float32Array,
  current: Float32Array,
  width: number,
  height: number,
  [x0, z0, cropWidth, cropHeight]: ReturnType<typeof coverageTexelBounds>
) {
  const ranges: Array<{ start: number; count: number }> = []
  let covered = 0
  for (let y = cropHeight - 1; y >= 0; y--) {
    let lo = cropWidth,
      hi = -1
    for (let x = 0; x < cropWidth; x++) {
      const i = y * cropWidth + x
      if (previous[i] !== current[i]) {
        lo = Math.min(lo, x)
        hi = x
      }
    }
    if (hi < lo) continue
    const count = hi - lo + 1
    ranges.push({ start: (height - y - z0 - 1) * width + x0 + lo, count })
    covered += count
  }
  // A span per row is required by Three's RGBA upload. When spans approach
  // the full grid, one full upload avoids a long sequence of driver calls.
  if (covered === 0) return undefined
  return covered + ranges.length * width < width * height ? ranges : []
}
