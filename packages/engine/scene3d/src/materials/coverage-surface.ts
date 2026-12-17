import { coverageTexelBounds, createWetCoverage } from '../environment/wet-coverage.ts'
import { createMaskRegistry } from './masks.ts'

/** Bounded horizontal world-XZ surface. The material owns its single-channel coverage texture. */
export function buildCoverageSurface(
  T: any,
  input: Parameters<typeof createWetCoverage>[0],
  tint: { dry: string; wet: string; roughness?: { dry: number; wet: number } }
) {
  const response = tint.roughness
  if (
    response !== undefined &&
    (!response || ![response.dry, response.wet].every((v) => Number.isFinite(v) && v >= 0 && v <= 1))
  )
    throw new Error('E_COVERAGE_ROUGHNESS: expected two endpoints within [0,1]')
  const coverage = createWetCoverage(input)
  const d = coverage.descriptor
  const registry = createMaskRegistry(d.owner.instancePath)
  registry.registerEnvironment(d.owner.resultName, coverage)
  const [width, height] = d.resolution
  const lit = response ? litMaterial(T, coverage.copyTexels(), width, height, tint, response) : null
  // Three's partial-upload path only supports RGBA. Keep a single-channel
  // texture, but do not transfer texels that can never contain rain.
  const [cropX, cropZ, cropWidth, cropHeight] = coverageTexelBounds(coverage)
  const crop = (values: Float32Array) => {
    const output = new Float32Array(Math.max(1, cropWidth * cropHeight))
    for (let z = 0; z < cropHeight; z++) {
      const start = (z + cropZ) * width + cropX
      output.set(values.subarray(start, start + cropWidth), z * cropWidth)
    }
    return output
  }
  const texture = lit
    ? null
    : new T.DataTexture(crop(coverage.copyTexels()), cropWidth || 1, cropHeight || 1, T.RedFormat, T.FloatType)
  if (texture) {
    texture.minFilter = texture.magFilter = T.NearestFilter
    texture.generateMipmaps = false
    texture.needsUpdate = true
  }
  const material =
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
  if (texture) material.addEventListener('dispose', () => texture.dispose())
  const [sizeX, sizeZ] = d.rect.size
  const [x, y, z] = d.rect.origin
  const geometry = new T.PlaneGeometry(sizeX, sizeZ)
  geometry.rotateX(-Math.PI / 2)
  const mesh = new T.Mesh(geometry, material)
  mesh.position.set(x + sizeX / 2, y, z + sizeZ / 2)
  mesh.updateMatrix()
  const placed = [...mesh.matrix.elements]
  // This adapter owns the single committed world-space placement; it must not
  // be attached under a moving/scaled transform while using a static grid.
  const sample = (point: readonly [number, number, number], seconds: number) =>
    registry.apply(d.owner.objectId, d.surfaceId, d.owner.resultName, point, seconds, 0, 1)
  if (lit) mesh.onBeforeRender = (renderer: unknown) => lit.prepareForDraw(renderer)
  let preparedAt = d.validWindow.fromSeconds
  return {
    mesh,
    sample,
    shelterPosesAt: coverage.shelterPosesAt,
    at(seconds: number) {
      mesh.updateWorldMatrix(true, false)
      if (
        !mesh.parent?.isScene ||
        mesh.matrixWorld.elements.some((value: number, index: number) => value !== placed[index])
      )
        throw new Error('E_COVERAGE_TRANSFORM: ground must stay in its authored world placement')
      if (!Number.isFinite(seconds)) throw new Error('E_COVERAGE_TIME')
      const present = seconds >= d.validWindow.fromSeconds && seconds < d.validWindow.toSeconds
      if (coverage.animated && present && seconds !== preparedAt) {
        const texels = coverage.copyTexels(seconds)
        if (lit) lit.update(texels)
        else {
          const next = crop(texels)
          if (next.some((value, i) => value !== texture.image.data[i])) {
            texture.image.data.set(next)
            texture.needsUpdate = true
          }
        }
        preparedAt = seconds
      }
      if (lit) lit.setPresent(present)
      else material.uniforms.present.value = present ? 1 : 0
    }
  }
}

function litMaterial(
  T: any,
  data: Float32Array,
  width: number,
  height: number,
  tint: { dry: string; wet: string },
  roughness: { dry: number; wet: number }
) {
  const material = new T.MeshStandardMaterial({ roughness: 1, metalness: 0 })
  const dry = new T.Color(tint.dry),
    wet = new T.Color(tint.wet),
    color = new T.Color()
  function write(samples: Float32Array, w: number, h: number, albedo: Float32Array, rough: Float32Array) {
    for (let i = 0; i < samples.length; i++) {
      const amount = samples[i]!
      // Plane UV V increases toward -Z; array records increasing world Z.
      const offset = ((h - 1 - Math.floor(i / w)) * w + (i % w)) * 4
      color.copy(dry).lerp(wet, amount)
      albedo.set([color.r, color.g, color.b, 1], offset)
      rough[offset + 1] = amount === 1 ? roughness.wet : roughness.dry + (roughness.wet - roughness.dry) * amount
      rough[offset + 3] = 1
    }
  }
  function maps(samples: Float32Array, w: number, h: number) {
    const albedo = new Float32Array(samples.length * 4)
    const rough = new Float32Array(samples.length * 4)
    write(samples, w, h, albedo, rough)
    const tex = (values: Float32Array, space: string) => {
      const texture = new T.DataTexture(values, w, h, T.RGBAFormat, T.FloatType)
      texture.colorSpace = space
      texture.minFilter = texture.magFilter = T.NearestFilter
      texture.generateMipmaps = false
      texture.needsUpdate = true
      return texture
    }
    return { map: tex(albedo, T.LinearSRGBColorSpace), roughnessMap: tex(rough, T.NoColorSpace) }
  }
  const covered = maps(data, width, height)
  const absent = maps(new Float32Array(1), 1, 1)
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
          const ranges = changedCoverageRows(receipt.samples, samples, width, height)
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
  material.addEventListener('dispose', () => {
    for (const texture of [covered.map, covered.roughnessMap, absent.map, absent.roughnessMap]) texture.dispose()
  })
  return {
    material,
    setPresent,
    prepareForDraw,
    update(next: Float32Array) {
      if (next.every((amount, i) => amount === samples[i])) return
      samples = next
      write(samples, width, height, covered.map.image.data, covered.roughnessMap.image.data)
    }
  }
}

function changedCoverageRows(previous: Float32Array, current: Float32Array, width: number, height: number) {
  const ranges: Array<{ start: number; count: number }> = []
  let covered = 0
  for (let y = height - 1; y >= 0; y--) {
    let lo = width,
      hi = -1
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (previous[i] !== current[i]) {
        lo = Math.min(lo, x)
        hi = x
      }
    }
    if (hi < lo) continue
    const count = hi - lo + 1
    ranges.push({ start: (height - y - 1) * width + lo, count })
    covered += count
  }
  // A span per row is required by Three's RGBA upload. When spans approach
  // the full grid, one full upload avoids a long sequence of driver calls.
  if (covered === 0) return undefined
  return covered + ranges.length * width < width * height ? ranges : []
}
