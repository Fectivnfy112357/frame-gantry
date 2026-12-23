import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { createDomainClock } from '@framegantry/det'
import { staticGroup } from '../../src/geometry/batching.ts'
import { createPlanarSurface } from '../../src/materials/planar-surface.ts'
import { createSurface } from '../../src/materials/surface.ts'
import { createSetPieces } from '../../src/set-pieces.ts'
import { createStaging } from '../../src/staging.ts'
import { mountMovingSupport } from '../moving-support.ts'

test('独立运动根的双关节骨架以平台局部点锁脚并发布最终末端', () => {
  const Tscene = new T.Scene()
  const { setPieces } = createSetPieces(T, {
    ...createStaging(T, (meshes) => staticGroup(T, meshes)),
    ...createPlanarSurface(T),
    surface: createSurface(T, () => '#ffffff')
  })
  const platform = setPieces({
    materials: { rim: { kind: 'metal', color: 'color.text' } },
    groups: [
      {
        from: [0, 0, 0],
        to: [1, 0, 0],
        parts: [{ kind: 'box', at: [0, -0.1, 0], size: [2, 0.2, 2], material: 'rim' }]
      }
    ]
  })
  Tscene.add(platform.root)
  const support = platform.root.children[0]!
  const top = new T.BufferGeometry().setAttribute(
    'position',
    new T.Float32BufferAttribute([-1, 0, -1, 0, 0, 1, 1, 0, -1], 3)
  )
  top.computeVertexNormals()
  const surfaceMesh = new T.Mesh(top, new T.MeshBasicMaterial())
  support.add(surfaceMesh)
  const clockAt = (seconds: number) =>
    createDomainClock({
      fps: 24,
      projectSeconds: seconds,
      instanceStartFrame: 0,
      localFrame: seconds * 24,
      validFrames: 25
    })
  // 挂载应以阶段起点定位，不能沿用上一次显示的平台姿态。
  platform.setFrame(clockAt(0.9))
  const options: Parameters<typeof mountMovingSupport>[1] = {
    scene: Tscene,
    support,
    supportOwner: {
      root: platform.root,
      at: () => ({
        position: [0, 0, 0],
        quaternion: [0, 0, 0, 1],
        worldVelocity: [0, 0, 0],
        worldAngularVelocity: [0, 0, 0]
      })
    },
    surface: { mesh: surfaceMesh, id: 'rigid-platform', faceId: 0 },
    entryRay: { origin: [0.25, 1, 0], direction: [0, -1, 0], distance: 1 },
    phase: [0, 1],
    boneLength: 0.8,
    clockAt,
    rootAt: (seconds) => ({
      objectId: 'leg',
      seconds,
      position: [seconds * 0.25, 1.2, 0],
      quaternion: [0, 0, 0, 1],
      worldVelocity: [0.25, 0, 0]
    })
  }
  assert.throws(
    () => mountMovingSupport(T, { ...options, entryRay: { ...options.entryRay, distance: 0.5 } }),
    /not hit/
  )
  assert.throws(() => mountMovingSupport(T, { ...options, surface: { ...options.surface, faceId: 1 } }), /not hit/)
  const leg = mountMovingSupport(T, options)
  for (const seconds of [0.3, 0.8, 0.3]) {
    platform.setFrame(clockAt(seconds))
    const expected = support.localToWorld(new T.Vector3(0.25, 0, 0))
    const pose = leg.drawAt(seconds)
    assert.ok(leg.foot.getWorldPosition(new T.Vector3()).distanceTo(expected) < 1e-12)
    assert.ok(new T.Vector3(...pose.endpoints[0]!.worldPoint).distanceTo(expected) < 1e-12)
    assert.ok(new T.Vector3(...pose.endpoints[0]!.worldVelocity).distanceTo(new T.Vector3(1, 0, 0)) < 1e-12)
    assert.deepEqual(leg.root.position.toArray(), [seconds * 0.25, 1.2, 0])
  }
  assert.throws(() => leg.drawAt(1), /E_SUPPORT_PHASE/)
  const committed = leg.foot.getWorldPosition(new T.Vector3())
  top.setDrawRange(0, 0)
  assert.throws(() => leg.drawAt(0.7), /changed or lost/)
  assert.deepEqual(leg.foot.getWorldPosition(new T.Vector3()).toArray(), committed.toArray())
  leg.dispose()
  top.dispose()
  surfaceMesh.material.dispose()
  assert.equal(leg.root.parent, null)
})
