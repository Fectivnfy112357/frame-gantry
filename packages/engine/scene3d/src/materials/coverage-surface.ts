import { copyCoverageUpload, coverageTexelBounds, createWetCoverage } from '../environment/wet-coverage.ts'
import { coverageMasksOf } from './masks.ts'

/** Bounded horizontal world-XZ surface. The material owns its single-channel coverage texture. */
export function buildCoverageSurface(
  T: any,
  input: Parameters<typeof createWetCoverage>[0],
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
  const coverage = createWetCoverage(input)
  const d = coverage.descriptor
  const registry = coverageMasksOf(scene as object, instancePath)
  let material: any, geometry: any, mesh: any
  let placed: readonly number[] = []
  // Any material reader of the shared registry must observe the same live
  // geometry binding as direct reads and draws.
  const release = registry.registerEnvironment(d.owner.resultName, coverage, requireAdopted)
  const ownedTextures = new Set<any>()
  let disposed = false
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
      release()
    }
    if (errors.length === 1) throw errors[0]
    if (errors.length) throw new AggregateError(errors, 'coverage texture disposal failed')
  }
  try {
    const [width, height] = d.resolution
    const footprint = coverageTexelBounds(coverage)
    const [cropX, cropZ, cropWidth, cropHeight] = footprint
    const initial = copyCoverageUpload(coverage)
    const lit = response
      ? litMaterial(
          T,
          initial,
          width,
          height,
          footprint,
          tint,
          response,
          (value) => {
            material = value
          },
          (value) => ownedTextures.add(value)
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
          wet: { value: new T.Color(tint.wet) }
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
      uniform vec3 dry, wet;
      varying vec2 coverageUV;
      void main() {
        vec2 cell = clamp(floor(coverageUV * fullGrid), vec2(0.), fullGrid - vec2(1.)) - cropGrid.xy;
        float amount = 0.;
        if (present > 0. && all(greaterThanEqual(cell, vec2(0.))) && all(lessThan(cell, cropGrid.zw))) {
          amount = texture2D(coverage, (cell + vec2(.5)) / cropGrid.zw).r;
        }
        gl_FragColor = vec4(mix(dry, wet, amount), 1.);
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
      lit?.prepareForDraw(renderer)
    }
    let preparedAt = d.validWindow.fromSeconds
    return {
      mesh,
      sample(point: readonly [number, number, number], seconds: number) {
        if (disposed) requireAdopted()
        return registry.coverageAt(d.owner.objectId, d.surfaceId, d.owner.resultName, point, seconds, 'environment')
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
        if (lit) lit.setPresent(present)
        else material.uniforms.present.value = present ? 1 : 0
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
  ownTexture: (texture: any) => void
) {
  const material = new T.MeshStandardMaterial({ roughness: 1, metalness: 0 })
  ownMaterial(material)
  const dry = new T.Color(tint.dry),
    wet = new T.Color(tint.wet),
    color = new T.Color()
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
  let samples = data
  function setPresent(active: boolean) {
    present = active
    Object.assign(material, active ? covered : absent)
  }
  setPresent(false)
  // A sparse upload is only safe against this texture's last upload in the same
  // live renderer. The property record is replaced on context restore/disposal.
  type Receipt = { renderer: unknown; record: object; samples: Float32Array }
  const receipts = new Map<unknown, Receipt>()
  function prepareForDraw(renderer: any) {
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
