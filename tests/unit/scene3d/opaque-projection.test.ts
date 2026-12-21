import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createOpaqueGeometryIndex } from '../../../packages/engine/scene3d/src/camera/opaque-index.ts'
import { projectOpaqueAnchor } from '../../../packages/engine/scene3d/src/camera/opaque-projection.ts'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'

function fixture(camera = new THREE.PerspectiveCamera(48, 1, 0.5, 20)) {
  const scene = new THREE.Scene()
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial())
  panel.position.z = 1
  panel.name = 'panel'
  panel.frustumCulled = false
  scene.add(panel)
  camera.position.z = 6
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  const sample = (index?: ReturnType<typeof createOpaqueGeometryIndex>) =>
    projectOpaqueAnchor(
      THREE,
      camera,
      scene,
      [0, 0, 0],
      { width: 480, height: 480 },
      {
        objectId: 'target',
        resultName: 'screen',
        viewId: 'shot',
        seconds: 1
      },
      index
    ).visibility
  return { camera, panel, sample, scene }
}

test('限定遮挡沿当前机位的射线读取绘制几何和单双面语义', () => {
  const { panel, sample } = fixture()
  assert.deepEqual(sample(), { kind: 'occluded', by: ['panel'], evidence: 'ray' })
  panel.position.x = 4
  assert.deepEqual(sample(), { kind: 'visible' })
  panel.position.x = 0
  panel.position.z = 5.75
  assert.deepEqual(sample(), { kind: 'visible' }, 'near-plane discarded fragments must not occlude')
  panel.position.z = 1
  panel.rotation.y = Math.PI
  assert.deepEqual(sample(), { kind: 'visible' })
  panel.material.side = THREE.BackSide
  assert.deepEqual(sample(), { kind: 'occluded', by: ['panel'], evidence: 'ray' })
  panel.rotation.y = 0
  panel.scale.x = -1
  panel.material.side = THREE.FrontSide
  assert.deepEqual(sample(), { kind: 'occluded', by: ['panel'], evidence: 'ray' })
})

test('不完整的遮挡证明不升级为可见或遮挡', () => {
  const { panel, sample } = fixture()
  const unknown = { kind: 'unknown', reason: 'no-occluder-set' }
  panel.frustumCulled = true
  assert.deepEqual(sample(), unknown)
  panel.frustumCulled = false
  panel.position.x = 4
  panel.material.transparent = true
  assert.deepEqual(sample(), unknown)
  panel.material.transparent = false
  panel.material.wireframe = true
  assert.deepEqual(sample(), unknown)
  panel.material.wireframe = false
  panel.material.vertexColors = true
  assert.deepEqual(sample(), unknown)
  panel.material.vertexColors = false
  panel.geometry.setDrawRange(0, 3)
  assert.deepEqual(sample(), unknown)
})

test('上传证明允许局部索引复用，缓冲变化使结果退回未知', () => {
  const { camera, panel, sample } = fixture()
  const index = createOpaqueGeometryIndex(THREE, () => true)
  const upload = () => {
    panel.geometry.attributes.position.onUploadCallback()
    panel.geometry.index!.onUploadCallback()
  }
  const unknown = { kind: 'unknown', reason: 'no-occluder-set' }
  index.observe(panel)
  assert.deepEqual(sample(index), unknown)
  upload()
  const tree = index.get(panel)
  assert.ok(tree)
  assert.deepEqual(sample(index), sample())
  panel.scale.x = -2
  assert.deepEqual(sample(index), sample())
  panel.position.x = 4
  camera.position.x = 1
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  assert.deepEqual(sample(index), sample())
  assert.equal(index.get(panel), tree, 'moving and reflecting the mesh and camera do not rebuild local geometry')
  panel.position.x = 0
  const position = panel.geometry.attributes.position
  position.array[0]! += 0.125
  assert.deepEqual(sample(index), unknown, 'unmarked CPU edit is not proof of GPU upload')
  position.array[0]! -= 0.125
  position.needsUpdate = true
  upload()
  assert.deepEqual(sample(index), unknown, 'retired enrolled buffers must be replaced rather than re-approved')
  panel.geometry = new THREE.PlaneGeometry(0.2, 0.2)
  assert.deepEqual(sample(index), unknown, 'replacement must be enlisted before drawing')
  index.observe(panel)
  assert.deepEqual(sample(index), unknown)
  upload()
  assert.ok(index.get(panel))
  assert.notEqual(index.get(panel), tree)
  assert.deepEqual(sample(index), sample())
})

test('显式登记并整批上传后，原有网格的顶点与索引新版可重新用于正式遮挡', () => {
  const { panel, sample } = fixture()
  const index = createOpaqueGeometryIndex(THREE, () => true)
  const position = panel.geometry.attributes.position
  const indices = panel.geometry.index!
  index.observe(panel)
  position.onUploadCallback()
  indices.onUploadCallback()
  const old = index.get(panel)
  assert.ok(old)
  const bytesBefore = [...old.geometry.attributes.position.array]
  const unknown = { kind: 'unknown', reason: 'no-occluder-set' }
  const uploadCallback = position.onUploadCallback

  for (let i = 0; i < position.count; i++) position.setX(i, position.getX(i) + 4)
  position.needsUpdate = true
  index.observe(panel)
  index.observe(panel)
  assert.equal(position.onUploadCallback, uploadCallback, 'no callback cascade from repeated observation')
  assert.deepEqual(sample(index), unknown)
  position.onUploadCallback()
  const moved = index.get(panel)
  assert.ok(moved)
  assert.notEqual(moved, old)
  assert.deepEqual(sample(index), sample())
  assert.deepEqual(sample(index), { kind: 'visible' })
  assert.deepEqual([...old.geometry.attributes.position.array], bytesBefore, 'borrowed snapshots do not change')

  for (let i = 0; i < position.count; i++) position.setX(i, position.getX(i) - 4)
  position.needsUpdate = true
  // Collapse the submitted indices to a point. Checking the old tree would claim occlusion.
  for (let i = 0; i < indices.count; i++) indices.setX(i, 0)
  indices.needsUpdate = true
  index.observe(panel)
  position.onUploadCallback()
  assert.deepEqual(sample(index), unknown, 'both changed attributes must be uploaded')
  indices.onUploadCallback()
  assert.ok(index.get(panel))
  assert.notEqual(index.get(panel), moved)
  assert.deepEqual(sample(index), sample())
  assert.deepEqual(sample(index), { kind: 'visible' })
})

test('只声明部分上传范围，拒绝推断整个 CPU 快照已经提交给 GPU', () => {
  const { panel, sample } = fixture()
  const index = createOpaqueGeometryIndex(THREE, () => true)
  const position = panel.geometry.attributes.position
  index.observe(panel)
  position.onUploadCallback()
  panel.geometry.index!.onUploadCallback()
  assert.equal(sample(index)?.kind, 'occluded')
  position.array[0]! += 2
  position.array[3]! += 4
  position.addUpdateRange(0, 1)
  position.needsUpdate = true
  index.observe(panel)
  position.clearUpdateRanges()
  position.onUploadCallback()
  assert.deepEqual(sample(index), { kind: 'unknown', reason: 'no-occluder-set' })
})

test('登记后追加部分上传范围，Three 清空范围再回调也不生成遮挡索引', () => {
  const { panel, sample } = fixture()
  const index = createOpaqueGeometryIndex(THREE, () => true)
  const position = panel.geometry.attributes.position
  index.observe(panel)
  position.onUploadCallback()
  panel.geometry.index!.onUploadCallback()
  for (let i = 0; i < position.count; i++) position.setX(i, position.getX(i) + 4)
  position.needsUpdate = true
  index.observe(panel)
  position.addUpdateRange(0, 1)
  position.clearUpdateRanges()
  position.onUploadCallback()
  assert.deepEqual(sample(index), { kind: 'unknown', reason: 'no-occluder-set' })
  position.needsUpdate = true
  index.observe(panel)
  position.onUploadCallback()
  assert.deepEqual(sample(index), { kind: 'visible' })
})

test('遮挡提交检查保留 Float32 正负零和末端索引的逐字节判断', () => {
  const { panel } = fixture()
  const index = createOpaqueGeometryIndex(THREE, () => true)
  const position = panel.geometry.attributes.position
  const indices = panel.geometry.index!
  index.observe(panel)
  position.onUploadCallback()
  indices.onUploadCallback()
  const original = index.get(panel)
  assert.ok(original)

  const z = position.array.findIndex((value: number, offset: number) => offset % 3 === 2 && Object.is(value, 0))
  assert.ok(z >= 0)
  position.array[z] = -0
  assert.equal(index.get(panel), null)
  position.array[z] = 0
  assert.equal(index.get(panel), original)

  const last = indices.count - 1
  indices.setX(last, (indices.getX(last) + 1) % position.count)
  assert.equal(index.get(panel), null)
})

test('不同渲染器的上传不能为本画布签发遮挡证明', () => {
  const { panel, sample } = fixture()
  let ownerActive = false
  const index = createOpaqueGeometryIndex(THREE, () => ownerActive)
  const position = panel.geometry.attributes.position
  const indices = panel.geometry.index!
  index.observe(panel)
  position.onUploadCallback()
  indices.onUploadCallback()
  assert.deepEqual(sample(index), { kind: 'unknown', reason: 'no-occluder-set' })
  ownerActive = true
  position.onUploadCallback()
  indices.onUploadCallback()
  ownerActive = false
  assert.equal(sample(index)?.kind, 'occluded')
  for (let i = 0; i < position.count; i++) position.setX(i, position.getX(i) + 4)
  position.needsUpdate = true
  index.observe(panel)
  position.onUploadCallback()
  assert.deepEqual(sample(index), { kind: 'unknown', reason: 'no-occluder-set' })
  ownerActive = true
  position.onUploadCallback()
  ownerActive = false
  assert.deepEqual(sample(index), { kind: 'visible' })
})

test('named painted targets do not change ownership when crossing, hiding or changing name', () => {
  const { camera, panel: target, scene } = fixture()
  const blocker = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial())
  blocker.name = 'blocker'
  blocker.frustumCulled = false
  blocker.position.set(4, 0, 2)
  scene.add(blocker)
  const index = createOpaqueGeometryIndex(THREE, () => true)
  for (const mesh of [target, blocker]) {
    index.observe(mesh)
    mesh.geometry.attributes.position!.onUploadCallback()
    mesh.geometry.index!.onUploadCallback()
  }
  const identity = { objectId: target.name, resultName: 'screen', viewId: 'shot', seconds: 1 }
  const pose = camera.matrixWorld.toArray()
  const project = (painted: object[]) =>
    projectOpaqueAnchor(THREE, camera, scene, [0, 0, 1], { width: 480, height: 480 }, identity, index, {
      target,
      size: () => painted.length,
      contains: (mesh) => painted.includes(mesh)
    }).visibility
  const both = [target, blocker]
  assert.deepEqual(project(both), { kind: 'visible' })
  blocker.position.x = 0
  assert.deepEqual(project(both), { kind: 'occluded', by: ['blocker'], evidence: 'ray' })
  blocker.position.z = 1
  const unknown = { kind: 'unknown', reason: 'no-occluder-set' }
  assert.deepEqual(project(both), unknown, 'coplanar overlap cannot establish paint ownership')
  target.visible = false
  assert.deepEqual(project([blocker]), unknown)
  target.visible = true
  blocker.position.x = 4
  target.name = 'replacement-name'
  assert.deepEqual(project(both), unknown, 'a prior enrolled name may not certify a different subject')
  target.name = identity.objectId
  assert.deepEqual(project(both), { kind: 'visible' })
  assert.deepEqual(camera.matrixWorld.toArray(), pose)
})

test('paint ownership ties are measured against the global nearest hit in every traversal order', () => {
  const { camera, panel: subject, scene } = fixture()
  const near = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial())
  const far = near.clone()
  subject.name = 'subject'
  near.name = 'near'
  far.name = 'far'
  near.frustumCulled = far.frustumCulled = false
  near.position.z = 1 + 0.000004
  far.position.z = 1 - 0.000004
  const index = createOpaqueGeometryIndex(THREE, () => true)
  const meshed = [subject, near, far]
  for (const mesh of meshed) {
    index.observe(mesh)
    mesh.geometry.attributes.position!.onUploadCallback()
    mesh.geometry.index!.onUploadCallback()
  }
  function project(order: typeof meshed) {
    scene.clear()
    scene.add(...order)
    return projectOpaqueAnchor(
      THREE,
      camera,
      scene,
      [0, 0, 1],
      { width: 480, height: 480 },
      { objectId: 'subject', resultName: 'screen', viewId: 'shot', seconds: 1 },
      index,
      { target: subject, size: () => 3, contains: (mesh) => meshed.some((value) => value === mesh) }
    ).visibility
  }
  const orders = [
    [far, subject, near],
    [far, near, subject],
    [subject, far, near],
    [subject, near, far],
    [near, subject, far],
    [near, far, subject]
  ]
  for (const order of orders) assert.deepEqual(project(order), { kind: 'unknown', reason: 'no-occluder-set' })
  subject.position.z = 1 - 0.00002
  for (const order of orders) assert.deepEqual(project(order), { kind: 'occluded', by: ['near'], evidence: 'ray' })
})

test('far overlapping ray hits are not distinguished when the adopted raster depth cannot separate them', () => {
  const { camera, panel: subject, scene } = fixture(new THREE.PerspectiveCamera(45, 1, 0.01, 80))
  camera.position.z = 40
  camera.updateMatrixWorld()
  subject.position.z = 0
  subject.name = 'back-panel'
  const front = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial())
  front.name = 'front-panel'
  front.position.z = 0.0001
  front.frustumCulled = false
  const index = createOpaqueGeometryIndex(THREE, () => true)
  for (const mesh of [subject, front]) {
    index.observe(mesh)
    mesh.geometry.attributes.position!.onUploadCallback()
    mesh.geometry.index!.onUploadCallback()
  }
  const rayMark = { objectId: subject.name, resultName: 'screen', viewId: 'shot', seconds: 1 }
  const read = (bits: number | null | undefined) =>
    projectOpaqueAnchor(THREE, camera, scene, [0, 0, 0], { width: 480, height: 480 }, rayMark, index, {
      target: subject,
      size: () => 2,
      contains: (mesh) => mesh === subject || mesh === front,
      ...(bits === undefined ? {} : { depthBits: bits })
    }).visibility
  for (const meshes of [
    [subject, front],
    [front, subject]
  ]) {
    scene.clear()
    scene.add(...meshes)
    front.position.z = 0.0001
    assert.equal(read(undefined).kind, 'occluded', 'float64 ray sees a real separation')
    assert.equal(read(24).kind, 'unknown')
    assert.equal(read(32).kind, 'unknown')
    assert.equal(read(null).kind, 'unknown')
    front.position.z = 2
    assert.deepEqual(read(24), { kind: 'occluded', by: ['front-panel'], evidence: 'ray' })
  }
})

test('adopted focus depth is measured on the subject draw, not borrowed from the projection anchor', () => {
  const { camera, panel, scene } = fixture()
  const index = createOpaqueGeometryIndex(THREE, () => true)
  index.observe(panel)
  panel.geometry.attributes.position!.onUploadCallback()
  panel.geometry.index!.onUploadCallback()
  let measured
  const result = projectOpaqueAnchor(
    THREE,
    camera,
    scene,
    [0, 0, -1],
    { width: 480, height: 480 },
    { objectId: panel.name, resultName: 'screen', viewId: 'subject', seconds: 1 },
    index,
    {
      target: panel,
      size: () => 1,
      contains: (mesh) => mesh === panel,
      depthBits: 24,
      onVisibleDepth(value) {
        measured = value
      }
    }
  )
  assert.equal(result.visibility.kind, 'visible')
  assert.equal(result.depth, 7)
  assert.ok(Math.abs((measured ?? 0) - 5) < 1e-12)
})

test('tracked mesh bounds find the cropped, still-painted child without reusing a detached or hidden subject', () => {
  const { camera, panel: root, scene } = fixture()
  root.name = 'tracked-root'
  root.position.set(4, 0, 0)
  const detail = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.8), new THREE.MeshBasicMaterial())
  detail.name = 'tracked-detail'
  detail.frustumCulled = false
  detail.position.set(-2.5, 0, 0.1)
  root.add(detail)
  const blocker = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial())
  blocker.name = 'front-screen'
  blocker.frustumCulled = false
  blocker.position.z = 2
  scene.add(blocker)
  const index = createOpaqueGeometryIndex(THREE, () => true)
  for (const mesh of [root, detail, blocker]) {
    index.observe(mesh)
    mesh.geometry.attributes.position!.onUploadCallback()
    mesh.geometry.index!.onUploadCallback()
  }
  let drawn = [root, detail]
  let marks: Array<{ bounds: import('@framegantry/schema').WorldBounds; pixel: [number, number]; depth: number }> = []
  const read = (seconds: number, tracking = true) =>
    projectOpaqueAnchor(
      THREE,
      camera,
      scene,
      root.position.toArray(),
      { width: 480, height: 480 },
      { objectId: root.name, resultName: 'screen', viewId: 'cast', seconds },
      index,
      {
        target: root,
        size: () => drawn.length,
        contains: (mesh) => drawn.some((item) => item === mesh),
        depthBits: 24,
        ...(tracking
          ? {
              tracking: {
                draws: drawn,
                member: (mesh) => mesh === root || mesh === detail,
                witness(bounds, pixel, depth) {
                  marks.push({ bounds, pixel, depth })
                }
              }
            }
          : {})
      }
    )
  assert.equal(read(0, false).clip, 'lateral', 'the ordinary director anchor remains out of frame')
  scene.traverseVisible = () => {
    throw Error('focus must use the adopted draw inventory')
  }
  assert.equal(read(1).visibility.kind, 'visible')
  assert.equal(marks[0]!.bounds.objectId, root.name)
  assert.equal(marks[0]!.bounds.seconds, 1)
  assert.ok(marks[0]!.bounds.min[0] < 2 && marks[0]!.bounds.max[0] > 4)
  assert.ok(Math.abs(marks[0]!.depth - 5.9) < 1e-12)
  root.remove(detail)
  drawn = [root]
  marks = []
  assert.equal(read(2).visibility.kind, 'unknown')
  assert.equal(marks.length, 0)
  root.add(detail)
  drawn = [root, detail, blocker]
  assert.equal(read(3).visibility.kind, 'unknown', 'failing the bounded pixels does not prove whole-subject occlusion')
  blocker.material.transparent = true
  assert.equal(read(4).visibility.kind, 'unknown')
  blocker.material.transparent = false
  drawn = [detail, root]
  assert.equal(read(1).visibility.kind, 'visible')
  assert.equal(marks[0]!.bounds.seconds, 1)
})

test('the scene binding certifies only the published draw membership of an enrolled named group', () => {
  const { scene, camera, panel } = fixture()
  const group = new THREE.Group()
  group.name = 'tracked-parts'
  scene.add(group)
  group.add(panel)
  const detail = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial())
  detail.name = 'detail'
  detail.position.set(0.4, 0, 1.5)
  detail.frustumCulled = false
  group.add(detail)

  let draws = [panel, detail]
  type Visibility = ReturnType<typeof projectOpaqueAnchor>['visibility']
  type Bounds = { min: readonly number[]; max: readonly number[] }
  let observed: Visibility | undefined
  let bounds: Bounds | undefined
  const bound = install({ THREE }).bind(
    {},
    {
      readView: () => camera,
      readScene: () => scene,
      ownsOpaqueUpload: () => true,
      readPaint: (mesh: object) => draws.some((item) => item === mesh),
      paintSize: () => draws.length,
      readTrackingDraws: () => draws,
      paintDepthBits: () => 24,
      certifyProjection(
        _result: ReturnType<typeof projectOpaqueAnchor>,
        visibility: Visibility,
        _target?: object,
        _distance?: number,
        tracked?: { bounds: Bounds }
      ) {
        observed = visibility
        bounds = tracked?.bounds
      }
    }
  )
  const upload = (mesh: typeof panel) => {
    mesh.geometry.attributes.position!.onUploadCallback()
    mesh.geometry.index!.onUploadCallback()
  }
  const read = (): { observed?: Visibility; bounds?: Bounds } => {
    observed = undefined
    bounds = undefined
    scene.updateMatrixWorld(true)
    bound.projectOpaqueAnchor(
      [0, 0, 0],
      { width: 480, height: 480 },
      {
        objectId: group.name,
        resultName: 'screen',
        viewId: 'shot',
        seconds: 1
      }
    )
    return { observed, bounds }
  }

  assert.deepEqual(read().observed, { kind: 'unknown', reason: 'no-occluder-set' })
  bound.observeOpaqueMesh(group)
  upload(panel)
  upload(detail)
  assert.equal(read().observed?.kind, 'visible')
  assert.deepEqual(read().bounds?.min, [-1, -1, 1])
  assert.deepEqual(read().bounds?.max, [1.4, 1, 1.5])

  const newPart = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial())
  newPart.name = 'added-part'
  newPart.position.set(-0.3, 0, 2)
  newPart.frustumCulled = false
  group.add(newPart)
  draws = [panel, detail, newPart]
  assert.equal(read().observed?.kind, 'unknown', 'a drawn but unenrolled child makes the group incomplete')
  assert.equal(read().bounds, undefined)
  bound.observeOpaqueMesh(group)
  upload(newPart)
  assert.equal(read().observed?.kind, 'visible')
  assert.equal(read().bounds?.max[2], 2)

  newPart.name = 'detail'
  bound.observeOpaqueMesh(group)
  assert.equal(read().observed?.kind, 'unknown', 'a duplicate published member name is ambiguous')
  assert.equal(read().bounds, undefined)
})
