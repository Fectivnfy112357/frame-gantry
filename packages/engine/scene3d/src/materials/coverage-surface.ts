import { createWetCoverage } from '../environment/wet-coverage.ts'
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
  const texture = lit ? null : new T.DataTexture(coverage.copyTexels(), width, height, T.RedFormat, T.FloatType)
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
      uniform vec3 dry, wet;
      varying vec2 coverageUV;
      void main() {
        float amount = present * texture2D(coverage, coverageUV).r;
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
  const moving = input.shelterVelocities?.some(([x, z]) => x !== 0 || z !== 0) ?? false
  let uploadedAt = d.validWindow.fromSeconds
  return {
    mesh,
    sample,
    at(seconds: number) {
      mesh.updateWorldMatrix(true, false)
      if (
        !mesh.parent?.isScene ||
        mesh.matrixWorld.elements.some((value: number, index: number) => value !== placed[index])
      )
        throw new Error('E_COVERAGE_TRANSFORM: ground must stay in its authored world placement')
      if (!Number.isFinite(seconds)) throw new Error('E_COVERAGE_TIME')
      const present = seconds >= d.validWindow.fromSeconds && seconds < d.validWindow.toSeconds
      if (moving && present && seconds !== uploadedAt) {
        const texels = coverage.copyTexels(seconds)
        if (lit) lit.update(texels)
        else {
          texture.image.data.set(texels)
          texture.needsUpdate = true
        }
        uploadedAt = seconds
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
  const setPresent = (present: boolean) => Object.assign(material, present ? covered : absent)
  setPresent(false)
  material.addEventListener('dispose', () => {
    for (const texture of [covered.map, covered.roughnessMap, absent.map, absent.roughnessMap]) texture.dispose()
  })
  return {
    material,
    setPresent,
    update(samples: Float32Array) {
      write(samples, width, height, covered.map.image.data, covered.roughnessMap.image.data)
      covered.map.needsUpdate = true
      covered.roughnessMap.needsUpdate = true
    }
  }
}
