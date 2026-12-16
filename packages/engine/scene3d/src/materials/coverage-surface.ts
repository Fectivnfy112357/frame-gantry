import { createWetCoverage } from '../environment/wet-coverage.ts'
import { createMaskRegistry } from './masks.ts'

/** Bounded horizontal world-XZ surface. The material owns its single-channel coverage texture. */
export function buildCoverageSurface(
  T: any,
  input: Parameters<typeof createWetCoverage>[0],
  tint: { dry: string; wet: string }
) {
  const coverage = createWetCoverage(input)
  const d = coverage.descriptor
  const registry = createMaskRegistry(d.owner.instancePath)
  registry.registerEnvironment(d.owner.resultName, coverage)
  const [width, height] = d.resolution
  const texture = new T.DataTexture(coverage.copyTexels(), width, height, T.RedFormat, T.FloatType)
  texture.minFilter = texture.magFilter = T.NearestFilter
  texture.generateMipmaps = false
  texture.needsUpdate = true
  const material = new T.ShaderMaterial({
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
  material.addEventListener('dispose', () => texture.dispose())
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
      material.uniforms.present.value = sample([x, y, z], seconds) === null ? 0 : 1
    }
  }
}
