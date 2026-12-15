import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { rootSampleSchema, poseSampleSchema } from '@framegantry/schema'
import { waterTrack, rootSampleAt, solveLocalPose } from '@framegantry/scene3d'

test('运动轨迹按秒生产根位姿与速度，实际三维对象读取同一结果', () => {
  const path = waterTrack(
    'actor',
    'body',
    'floor',
    [
      { frame: 0, position: [0, 1, 0] },
      { frame: 20, position: [2, -1, 0] }
    ],
    0,
    20
  )
  const root = rootSampleAt('actor', 0.25, path.trajectoryAt, [0, 0, 0, 1])
  assert.deepEqual(rootSampleSchema.parse(root), root)
  assert.deepEqual(root.position, [0.5, 0.5, 0])
  assert.deepEqual(root.worldVelocity, [2, -2, 0])
  const object = new THREE.Object3D()
  object.position.set(...root.position)
  object.quaternion.set(...root.quaternion)
  assert.deepEqual(object.position.toArray(), [0.5, 0.5, 0])
  const pose = solveLocalPose(
    THREE,
    root,
    [0, 0, 0],
    [
      {
        id: 'wrist',
        parent: null,
        localPosition: [0, 0, 0],
        localRotation: [0, 0, 0, 1],
        localVelocity: [0, 0, 0],
        angularVelocity: [0, 0, 1]
      }
    ],
    [{ id: 'hand', joint: 'wrist', localPosition: [1, 0, 0], localVelocity: [0, 0, 0] }]
  )
  assert.deepEqual(poseSampleSchema.parse(pose), pose)
  assert.deepEqual(pose.endpoints[0]!.worldPoint, [1.5, 0.5, 0])
  assert.deepEqual(pose.endpoints[0]!.worldVelocity, [2, -1, 0])
  const wrist = new THREE.Object3D()
  wrist.position.set(...pose.joints[0]!.localPosition)
  wrist.quaternion.set(...pose.joints[0]!.localRotation)
  object.add(wrist)
  const hand = new THREE.Object3D()
  hand.position.set(1, 0, 0)
  wrist.add(hand)
  object.updateMatrixWorld(true)
  assert.deepEqual(hand.getWorldPosition(new THREE.Vector3()).toArray(), pose.endpoints[0]!.worldPoint)
  assert.throws(() => rootSampleAt('actor', 1, path.trajectoryAt, [0, 0, 0, 1]), /E_TRAJECTORY_TIME/)
  assert.throws(() => rootSampleAt('actor', 1.1, path.trajectoryAt, [0, 0, 0, 1]), /E_TRAJECTORY_TIME/)
  for (const fps of [24, 30, 60, 120]) {
    const same = waterTrack(
      'actor',
      'body',
      'floor',
      [
        { frame: 0, position: [0, 1, 0] },
        { frame: fps, position: [2, -1, 0] }
      ],
      0,
      fps
    )
    assert.deepEqual(rootSampleAt('actor', 0.25, same.trajectoryAt, [0, 0, 0, 1]), root)
  }
})

test('关节依赖可先引用后声明，循环与缺失必须拒绝', () => {
  const root = {
    objectId: 'actor',
    seconds: 0,
    position: [0, 0, 0] as [number, number, number],
    quaternion: [0, 0, 0, 1] as [number, number, number, number],
    worldVelocity: [0, 0, 0] as [number, number, number]
  }
  const joint = {
    id: 'child',
    parent: 'parent',
    localPosition: [1, 0, 0] as [number, number, number],
    localRotation: [0, 0, 0, 1] as [number, number, number, number],
    localVelocity: [0, 0, 0] as [number, number, number],
    angularVelocity: [0, 0, 0] as [number, number, number]
  }
  const parent = { ...joint, id: 'parent', parent: null, localPosition: [0, 1, 0] as [number, number, number] }
  const endpoint = {
    id: 'hand',
    joint: 'child',
    localPosition: [0, 1, 0] as [number, number, number],
    localVelocity: [0, 0, 0] as [number, number, number]
  }
  assert.deepEqual(
    solveLocalPose(THREE, root, [0, 0, 0], [joint, parent], [endpoint]).endpoints[0]!.worldPoint,
    [1, 2, 0]
  )
  assert.throws(() => solveLocalPose(THREE, root, [0, 0, 0], [joint], [endpoint]), /E_POSE_JOINT_MISSING/)
  assert.throws(
    () => solveLocalPose(THREE, root, [0, 0, 0], [joint, { ...parent, parent: 'child' }], [endpoint]),
    /E_POSE_CYCLE/
  )
  const huge = { ...root, position: [1e308, 0, 0] as [number, number, number] }
  assert.throws(
    () => solveLocalPose(THREE, huge, [0, 0, 0], [{ ...parent, localPosition: [1e308, 0, 0] }], []),
    /E_POSE_INPUT/
  )
})
