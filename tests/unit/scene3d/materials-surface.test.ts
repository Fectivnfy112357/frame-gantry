import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createSurface, resolveSurface } from '../../../packages/engine/scene3d/src/materials/surface.ts'

const paint = { id: 'carriage-panel', color: 'color.panel', kind: 'wood', seed: 18 }
const token = (key: string) => (key === 'color.panel' ? '#c45531' : null)

test('texture depends on seed and kind, while color and roughness belong to surface response', () => {
  const wood = resolveSurface(paint, token)
  const woodAgain = resolveSurface(paint, token)
  assert.deepEqual(wood.texture.bytes(), woodAgain.texture.bytes())
  assert.notDeepEqual(wood.texture.bytes(), resolveSurface({ ...paint, seed: 19 }, token).texture.bytes())
  assert.notDeepEqual(
    wood.texture.bytes(),
    resolveSurface({ ...paint, id: 'same-material-other-panel' }, token).texture.bytes()
  )
  const stone = resolveSurface({ ...paint, kind: 'stone' }, token)
  assert.notEqual(wood.params.roughness, stone.params.roughness)
  assert.notEqual(wood.params.normalScale, stone.params.normalScale)
  assert.notEqual(wood.texture.repeat, stone.texture.repeat)
  assert.notDeepEqual(wood.texture.bytes(), stone.texture.bytes())
  const blue = resolveSurface({ ...paint, roughness: 0.25 }, () => '#2233cc')
  assert.equal(blue.params.roughness, 0.25)
  assert.notEqual(blue.params.base, wood.params.base)
  assert.deepEqual(blue.texture.bytes(), wood.texture.bytes())
  assert.equal('clearcoat' in wood.params, false)
  assert.equal(resolveSurface({ ...paint, coat: 0 }, token).params.clearcoat, 0)
})

test('registered physical surface transfers texture ownership to its real Three material', () => {
  const material = createSurface(THREE, token)({ ...paint, coat: 0, scale: 3 })
  assert.equal(material.color.getHexString(), 'c45531')
  assert.equal(material.bumpMap.repeat.x, 3)
  assert.equal(material.bumpMap, material.roughnessMap)
  assert.equal(material.bumpMap, material.metalnessMap)
  let releases = 0
  material.bumpMap.addEventListener('dispose', () => releases++)
  material.dispose()
  material.dispose()
  assert.equal(releases, 1)
})

test('unknown preset, missing or literal token and out-of-range inputs reject before allocation', () => {
  assert.throws(
    () => resolveSurface({ ...paint, kind: 'unknown' }, token),
    /E_DOMAIN_MATERIAL_KIND.*carriage-panel\/kind.*wood/
  )
  assert.throws(() => resolveSurface({ ...paint, color: '#ff0000' }, token), /E_DOMAIN_MATERIAL_TOKEN/)
  assert.throws(() => resolveSurface({ ...paint, color: 'color.absent' }, token), /E_MODEL_TOKEN_MISSING.*color.absent/)
  assert.throws(() => resolveSurface({ ...paint, wear: 2 }, token), /E_DOMAIN_MATERIAL_RANGE.*\/wear/)
  assert.throws(() => resolveSurface({ ...paint, coat: NaN }, token), /E_DOMAIN_MATERIAL_RANGE.*\/coat/)
  assert.throws(() => resolveSurface({ ...paint, scale: 0 }, token), /E_DOMAIN_MATERIAL_RANGE.*\/scale/)
})

test('surface receiver explicitly requests only its mirror color and adopted mirror transform', async () => {
  const { createPlanarSurface } = await import('../../../packages/engine/scene3d/src/materials/planar-surface.ts')
  const registered: any[] = []
  const { polishedFloor } = createPlanarSurface(THREE, {
    planarReflection: (request) => registered.push(request),
    shader: (shader) => shader
  })
  const floor = polishedFloor('mirror-deck', [10, 20], 'color.panel')
  assert.deepEqual(registered, [{ id: 'mirror-deck', surface: floor, normal: [0, 1, 0] }])
  assert.deepEqual(floor.material.uniforms, {
    uTint: { source: 'theme.token', key: 'color.panel', type: 'vec3' },
    uReflection: { source: 'pass.color', pass: 'mirror-deck', type: 'sampler2D' },
    uReflectedVP: { source: 'pass.viewProjection', pass: 'mirror-deck', type: 'mat4' }
  })
  assert.throws(() => polishedFloor('invalid-color', [10, 20], '#123456'), /semantic color token/)
  assert.equal(registered.length, 1)
  assert.throws(
    () => createPlanarSurface(THREE).polishedFloor('unbacked', [10, 20], 'color.panel'),
    /reflection source/
  )
})
