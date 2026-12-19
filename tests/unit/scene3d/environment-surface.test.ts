import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { createWaterSurface, parseWaterAsset } from '../../../packages/engine/scene3d/src/environment/water.ts'
import { createAtmosphere } from '../../../packages/engine/scene3d/src/environment/atmosphere.ts'
import { createSceneDoc, validateSceneDoc } from '../../../packages/engine/scene3d/src/scene-doc.ts'

test('a still water reference plane reads a source-time parent transform without extending its footprint', () => {
  const pose = (seconds: number, yaw = Math.PI / 6) =>
    new THREE.Matrix4().compose(
      new THREE.Vector3(10 + seconds, 12, -4),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
      new THREE.Vector3(2, 1, 0.5)
    )
  const ground = (xz: readonly [number, number]) => (xz[0] < 11 ? 14 : 9)
  for (const yaw of [Math.PI / 6, Math.PI / 2]) {
    const water = createWaterSurface({
      size: [4, 10],
      angularSpeed: 1.44,
      poseAt: (t) => pose(t, yaw),
      groundAt: ground
    })
    const world = (x: number, z: number, t: number): [number, number] => {
      const p = new THREE.Vector3(x, 0, z).applyMatrix4(pose(t, yaw))
      return [p.x, p.z]
    }
    assert.equal(water.heightModel, 'still-level')
    assert.equal(water.heightAt(world(0, 0, 2), 2), 12)
    assert.equal(water.depthAt(world(0, 0, 0), 0), 0)
    assert.equal(water.depthAt(world(0, 0, 3), 3), 3)
    assert.equal(water.heightAt(world(2.01, 0, 2), 2), null)
    assert.equal(water.heightAt(world(0, 5.01, 2), 2), null)
    assert.equal(water.heightAt(world(0, 0, 100), 0), null)
    assert.equal(water.phaseAt(0.5), 0.72)
  }
  const level = createWaterSurface({ size: [2, 2], angularSpeed: 0, poseAt: () => new THREE.Matrix4() })
  assert.equal(level.heightAt([1, 0], 0), 0)
  assert.equal(level.heightAt([-1, 0], 0), 0)
  assert.equal(level.depthAt([0, 0], 0), null)
  const invalid = createWaterSurface({
    size: [2, 2],
    angularSpeed: 0,
    poseAt: () => new THREE.Matrix4().makeRotationX(0.1)
  })
  assert.throws(() => invalid.heightAt([0, 0], 0), /horizontal nonsingular/)
})

test('the actual scene uses one primary sun for the sky, directional light and water', () => {
  const api = createSceneDoc({
    THREE,
    resolveToken: (name) => (name.endsWith('intensity') || name.startsWith('material.') ? '0.5' : '#ffffff'),
    buildModel: () => {
      throw new Error('no models are needed')
    }
  })
  const draft = {
    units: 'm',
    timeline: { durationFrames: 24 },
    terrain: {
      size: [12, 12],
      segments: 16,
      heightScale: 1,
      seed: 1,
      colorBand: { low: 'color.low', mid: 'color.mid', high: 'color.high' }
    },
    water: { level: 2, angularSpeed: 1.44, size: [14, 14], color: 'color.water' },
    sky: { kind: 'gradient', zenith: 'color.sky', horizon: 'color.horizon', sun: { elevation: 35, azimuth: 76 } },
    lights: [
      { id: 'key', type: 'sun', direction: [0, 3, -4] },
      { id: 'rim', type: 'sun', direction: [1, 0, 0] }
    ],
    entities: [],
    camera: { type: 'fixed', position: [10, 4, 10], lookAt: [0, 0, 0], fov: 45 }
  }
  const withMirror = { ...draft.water, reflection: { kind: 'planar', id: 'mirror', scale: 0.5 } }
  assert.deepEqual(parseWaterAsset(withMirror, '/water'), {
    body: draft.water,
    channelDemands: { reflection: withMirror.reflection }
  })
  const authored = { ...draft, water: withMirror }
  assert.deepEqual(JSON.parse(JSON.stringify(validateSceneDoc(authored).water)), withMirror)
  for (const [size, axis] of [
    [[0, 14], 0],
    [[14, -1], 1]
  ] as const) {
    assert.throws(() => api.build({ ...draft, water: { ...draft.water, size } }), new RegExp('/water/size/' + axis))
  }
  const built = api.build(draft, {
    clock: { fps: 24, instanceStartFrame: 0, localFrame: 0, projectSeconds: 0, validFrames: 24 }
  })
  const expected = new THREE.Vector3(0, 0.6, -0.8)
  const sky = built.sky.mesh.material.uniforms.uSunDir.value
  const water = built.water!.mesh.material.uniforms.uSun.value
  const key = built.lights
    .find(({ id }) => id === 'key')!
    .light.position.clone()
    .normalize()
  const rim = built.lights
    .find(({ id }) => id === 'rim')!
    .light.position.clone()
    .normalize()
  for (const direction of [sky, water, key]) assert.ok(direction.distanceTo(expected) < 1e-12)
  assert.deepEqual(rim.toArray(), [1, 0, 0])
  const hit = built.terrain!.raySurface([0, 4, 0], [0, -1, 0], 10)[0]!
  assert.ok(Math.abs(built.water!.surface.depthAt([0, 0], 0)! - (2 - hit.worldPoint[1])) < 1e-12)
  assert.equal(built.water!.surface.depthAt([6.5, 0], 0), null)
  assert.equal(built.water!.surface.heightAt([7.1, 0], 0), null)
  const priorDepth = built.water!.surface.depthAt([0, 0], 0)
  built.water!.mesh.position.y = -2
  assert.equal(built.water!.surface.depthAt([0, 0], 0), 0, 'the same high point is dry at the lower still level')
  built.water!.mesh.position.y = 2
  assert.equal(built.water!.surface.depthAt([0, 0], 0), priorDepth)
  built.root.position.set(10, 10, -4)
  built.root.rotation.y = Math.PI / 6
  assert.equal(built.water!.surface.heightAt([10, -4], 0), 12, 'read the adopted water parent transform once')
  assert.equal(built.water!.surface.depthAt([10, -4], 0), priorDepth, 'read the same adopted terrain under water')
  built.water!.mesh.removeFromParent()
  assert.throws(() => built.water!.surface.heightAt([10, -4], 0), /E_/)
})

test('atmosphere transmits distant light less than nearby light without changing sun direction', () => {
  const input = { sun: { elevation: 45, azimuth: 0 }, fog: { kind: 'linear' as const, near: 10, far: 40 } }
  const a = createAtmosphere(input)
  assert.equal(a.transmittanceAt(5), 1)
  assert.equal(a.transmittanceAt(25), 0.5)
  assert.equal(a.transmittanceAt(40), 0)
  const b = createAtmosphere({ ...input, fog: { kind: 'exp', density: 0.04 } })
  assert.ok(b.transmittanceAt(45) < b.transmittanceAt(15))
  assert.deepEqual(a.sunDirection, b.sunDirection)
})
