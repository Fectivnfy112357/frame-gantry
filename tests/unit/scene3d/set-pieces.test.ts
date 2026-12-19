import { createPlanarSurface } from '../../../packages/engine/scene3d/src/materials/planar-surface.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { createSurface } from '../../../packages/engine/scene3d/src/materials/surface.ts'
import { staticGroup } from '../../../packages/engine/scene3d/src/geometry/batching.ts'
import { createStaging } from '../../../packages/engine/scene3d/src/staging.ts'
import {
  createSetPieces,
  setPieceWorldSupportFrame,
  type SetPiecesSpec
} from '../../../packages/engine/scene3d/src/set-pieces.ts'
import { createDomainClock } from '../../../packages/engine/det/src/index.ts'
import { mountMovingSupport } from '../../../packages/engine/scene3d/examples/moving-support.ts'
import { preparePropPlayback } from '../../../packages/engine/scene3d/src/character/prop-playback.ts'
import { attachedRigidFrame, releaseFromLeft } from '../../../packages/engine/scene3d/src/character/rigid-attachment.ts'

const resolve = (key: string) => (key === 'color.text' ? '#ffffff' : null)
const mirrors: string[] = []
const staging = createStaging(T, (meshes) => staticGroup(T, meshes))
const floor = createPlanarSurface(T, {
  planarReflection: ({ id }) => mirrors.push(id),
  shader: () => new T.ShaderMaterial()
})
const { setPieces } = createSetPieces(T, { ...staging, ...floor, surface: createSurface(T, resolve) }, resolve)
const clock = (frame: number, validFrames = 11, fps = 24) =>
  createDomainClock({
    fps,
    projectSeconds: frame / fps,
    instanceStartFrame: 0,
    localFrame: frame,
    validFrames
  })
function spec(): SetPiecesSpec {
  return {
    materials: {
      bright: { kind: 'luminous', color: 'color.text', power: 2 },
      rim: { kind: 'metal', color: 'color.text' }
    },
    groups: [
      {
        parts: [
          {
            kind: 'beam',
            from: [1, 0, 0],
            to: [1, 2, 0],
            section: [0.1, 0.1],
            material: 'rim',
            repeat: { count: 3, step: [0, 0, -2] }
          }
        ]
      },
      {
        from: [0, 2, 0],
        to: [4, 0, -2],
        spin: [0.1, 0.2, 0],
        parts: [
          { kind: 'box', at: [0, 0, 0], size: [1, 2, 1], material: 'bright' },
          { kind: 'box', at: [0, 1, 0], size: [1, 0.2, 1], material: 'rim' }
        ]
      }
    ]
  }
}
test('构件按组独立合批，重复梁使用步进，运动只影响自身并支持倒序定位', () => {
  const { root, setFrame } = setPieces(spec())
  const [stationary, moving] = root.children
  const batch = stationary.children[0]
  assert.equal(batch.count, 3)
  assert.equal(batch.isInstancedMesh, true)
  const m = new T.Matrix4()
  batch.getMatrixAt(2, m)
  assert.deepEqual(new T.Vector3().setFromMatrixPosition(m).toArray(), [1, 1, -4])
  assert.equal(moving.children[1].material, batch.material)
  assert.equal(moving.children[0].material.color.r, 2)
  setFrame(clock(10))
  assert.deepEqual(moving.position.toArray(), [4, 0, -2])
  setFrame(clock(5))
  assert.deepEqual(moving.position.toArray(), [2, 1, -1])
  // spin 是弧度/秒：5 帧在 24 fps 下只有 5/24 秒，转角不再等于 spin × 帧号
  const rotation = moving.rotation.toArray().slice(0, 3) as number[]
  assert.ok(Math.abs(rotation[0]! - (0.1 * 5) / 24) < 1e-12)
  assert.ok(Math.abs(rotation[1]! - (0.2 * 5) / 24) < 1e-12)
  assert.ok(Math.abs(rotation[2]!) < 1e-12)
  setFrame(clock(0))
  assert.deepEqual(moving.position.toArray(), [0, 2, 0])
  assert.deepEqual(stationary.position.toArray(), [0, 0, 0])
  assert.deepEqual(mirrors, [])
  const withFloor = setPieces({ ...spec(), floor: { id: 'mirror', size: [5, 9], tint: 'color.text' } })
  assert.deepEqual(mirrors, ['mirror'])
  assert.ok(withFloor.root.children.at(-1).material.isShaderMaterial)
})

test('未定义的材质、主题色或非法阵列输入在构建时拒绝', () => {
  const bad = spec()
  bad.groups[0]!.parts[0]!.material = 'missing'
  assert.throws(() => setPieces(bad), /E_PIECE_MATERIAL/)
  const palette = spec()
  palette.materials.bright!.color = 'missing'
  assert.throws(() => setPieces(palette), /E_MODEL_TOKEN_MISSING/)
  const array = spec()
  const repeat = array.groups[0]!.parts[0]!.repeat!
  repeat.count = 1.5
  assert.throws(() => setPieces(array), /E_PIECE_COUNT/)
  repeat.count = 2
  repeat.step[1] = NaN
  assert.throws(() => setPieces(array), /E_PIECE_VECTOR/)
})

test('移动旋转构件的局部附着跟随实际绘制，释放速度取边界左导数', () => {
  const input = spec()
  input.groups[1]!.spin = [0.2, -0.7, 1.3]
  const { root, setFrame } = setPieces(input)
  const support = root.children[1]!
  const local = {
    position: [0.5, 0.25, -0.2] as [number, number, number],
    quaternion: [0, 0, 0, 1] as [number, number, number, number],
    velocity: [0, 0, 0] as [number, number, number],
    angularVelocity: [0, 0, 0] as [number, number, number]
  }
  const shown = (frame: number) => {
    setFrame(clock(frame))
    return support.localToWorld(new T.Vector3(...local.position))
  }
  const identityRoot: Parameters<typeof setPieceWorldSupportFrame>[3] = {
    root,
    at: () =>
      ({
        position: [0, 0, 0],
        quaternion: [0, 0, 0, 1],
        worldVelocity: [0, 0, 0],
        worldAngularVelocity: [0, 0, 0]
      }) as const
  }
  const at = (frame: number, side: 'left' | 'right') =>
    attachedRigidFrame(T, setPieceWorldSupportFrame(support, clock(frame), side, identityRoot), local)
  const boundary = shown(10)
  const before = shown(10 - 1e-5)
  const behind = shown(10 + 1e-5)
  shown(1)
  assert.ok(new T.Vector3(...at(10, 'left').position).distanceTo(boundary) < 1e-12)
  const release = releaseFromLeft('attachment', 10 / 24, (seconds, side) => {
    assert.equal(seconds, 10 / 24)
    return at(10, side)
  })
  assert.ok(
    new T.Vector3(...release.linearVelocity).distanceTo(
      boundary
        .clone()
        .sub(before)
        .multiplyScalar(24 / 1e-5)
    ) < 1e-5
  )
  assert.ok(
    new T.Vector3(...at(10, 'right').worldVelocity).distanceTo(behind.sub(boundary).multiplyScalar(24 / 1e-5)) < 1e-5
  )
  assert.throws(() => setPieceWorldSupportFrame(root, clock(10), 'left', identityRoot), /E_PIECE_SUPPORT/)
})

test('移动构件按根所有者同一时刻和同侧的刚体状态组合世界导数', () => {
  const { root, setFrame } = setPieces(spec())
  const support = root.children[1]!
  const owner = {
    root,
    at(c: ReturnType<typeof clock>, side: 'left' | 'right') {
      assert.equal(side, 'left')
      const s = c.localFrame / c.fps
      return {
        position: [s, 2 * s, 3 * s] as [number, number, number],
        quaternion: new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), 0.9 * s).toArray(),
        worldVelocity: [1, 2, 3] as [number, number, number],
        worldAngularVelocity: [0, 0.9, 0] as [number, number, number]
      }
    }
  }
  const shown = (frame: number) => {
    const c = clock(frame)
    const state = owner.at(c, 'left')
    root.position.set(...state.position)
    root.quaternion.set(...state.quaternion)
    setFrame(c)
    return support.getWorldPosition(new T.Vector3())
  }
  const at = shown(7)
  const earlier = shown(7 - 1e-5)
  shown(2)
  const state = setPieceWorldSupportFrame(support, clock(7), 'left', owner)
  assert.ok(new T.Vector3(...state.position).distanceTo(at) < 1e-12)
  assert.ok(new T.Vector3(...state.worldVelocity).distanceTo(at.sub(earlier).multiplyScalar(24 / 1e-5)) < 1e-5)
  assert.throws(() => setPieceWorldSupportFrame(support, clock(7), 'left', { ...owner, root: {} }), /wrong root owner/)
  new T.Group().add(support)
  assert.throws(() => setPieceWorldSupportFrame(support, clock(7), 'left', owner), /reparented/)
})

test('释放取采用边界的左侧速度，而不是同位姿的右侧驱动', () => {
  const input = spec()
  input.groups[1] = { ...input.groups[1]!, from: [0, 0, 0], to: [0, 0, 0], spin: [0, 0, 0] }
  const { root, setFrame } = setPieces(input)
  const support = root.children[1]!
  const boundary = clock(6)
  const owner = {
    root,
    at(c: ReturnType<typeof clock>, side: 'left' | 'right') {
      assert.equal(c, boundary)
      return {
        position: [0, 0, 0] as [number, number, number],
        quaternion: [0, 0, 0, 1] as [number, number, number, number],
        worldVelocity: (side === 'left' ? [3, 0, 0] : [0, 1, 0]) as [number, number, number],
        worldAngularVelocity: (side === 'left' ? [0, 0, 2] : [0, 0, -1]) as [number, number, number]
      }
    }
  }
  const anchor = [0, 2, 0] as [number, number, number]
  const grip = (side: 'left' | 'right') =>
    attachedRigidFrame(T, setPieceWorldSupportFrame(support, boundary, side, owner), {
      position: anchor,
      quaternion: [0, 0, 0, 1],
      velocity: [0, 0, 0],
      angularVelocity: [0, 0, 0]
    })
  setFrame(boundary)
  const world = support.localToWorld(new T.Vector3(...anchor)).toArray()
  setFrame(clock(1))
  const released = releaseFromLeft('prop', boundary.projectSeconds, (seconds, side) => {
    assert.equal(seconds, boundary.projectSeconds)
    return grip(side)
  })
  assert.deepEqual(released.position, world)
  assert.deepEqual(released.quaternion, [0, 0, 0, 1])
  assert.deepEqual(released.linearVelocity, [-1, 0, 0])
  assert.deepEqual(released.angularVelocity, [0, 0, 2])
  const right = grip('right')
  assert.deepEqual(right.position, released.position)
  assert.deepEqual(right.worldVelocity, [2, 1, 0])
})

test('显式装配的道具沿真实构件运动，释放后可冷跳且不再读取支撑', () => {
  const scene = new T.Scene()
  const { root, setFrame } = setPieces(spec())
  const prop = new T.Object3D()
  const support = root.children[1]!
  scene.add(root, prop)
  const offset = [0.5, 1, 0] as [number, number, number]
  const fromSource = (seconds: number) => clock(seconds * 24)
  const owner = {
    root,
    at: () => ({
      position: [0, 0, 0] as [number, number, number],
      quaternion: [0, 0, 0, 1] as [number, number, number, number],
      worldVelocity: [0, 0, 0] as [number, number, number],
      worldAngularVelocity: [0, 0, 0] as [number, number, number]
    })
  }
  let reads = 0
  const boundary = 10 / 24
  const playback = preparePropPlayback(T, {
    objectId: 'prop',
    object: prop,
    worldRoot: scene,
    from: 0,
    release: boundary,
    to: 1,
    acceleration: [0, -8, 0],
    attachedAt(seconds, side) {
      reads++
      const base = setPieceWorldSupportFrame(support, fromSource(seconds), side, owner)
      return attachedRigidFrame(T, base, {
        position: offset,
        quaternion: [0, 0, 0, 1],
        velocity: [0, 0, 0],
        angularVelocity: [0, 0, 0]
      })
    }
  })
  const step = (seconds: number) => {
    setFrame(fromSource(seconds))
    playback.prepareFrame(playback.sample(seconds))()
  }
  step(0.2)
  assert.ok(prop.position.distanceTo(support.localToWorld(new T.Vector3(...offset))) < 1e-12)
  step(boundary)
  const start = prop.position.clone()
  const spinStart = prop.quaternion.clone()
  const finiteLeft = support.localToWorld(new T.Vector3(...offset)).clone()
  setFrame(clock(10 - 1e-5))
  finiteLeft.sub(support.localToWorld(new T.Vector3(...offset))).multiplyScalar(24 / 1e-5)
  const countBeforeFlight = reads
  step(boundary + 0.25)
  const expected = start.addScaledVector(finiteLeft, 0.25).add(new T.Vector3(0, -0.25, 0))
  assert.ok(expected.distanceTo(prop.position) < 1e-5)
  assert.ok(prop.quaternion.angleTo(spinStart) > 0)
  const late = prop.position.clone()
  step(0.1)
  step(boundary + 0.25)
  assert.deepEqual(prop.position.toArray(), late.toArray())
  assert.equal(reads, countBeforeFlight + 1)
  assert.throws(() => playback.prepareFrame(playback.sample(1))(), /E_PROP_WINDOW/)
  const other = new T.Group()
  other.add(prop)
  assert.throws(() => playback.prepareFrame(playback.sample(0.5))(), /E_PROP_OWNER/)
  assert.deepEqual(prop.position.toArray(), late.toArray())
})

test('独立运动根的双关节骨架以平台局部点锁脚并发布最终末端', () => {
  const Tscene = new T.Scene()
  const input = spec()
  input.groups[1] = { ...input.groups[1]!, from: [0, 0, 0], to: [1, 0, 0], spin: [0, 0, 0] }
  const platform = setPieces(input)
  Tscene.add(platform.root)
  const support = platform.root.children[1]!
  const top = new T.BufferGeometry().setAttribute(
    'position',
    new T.Float32BufferAttribute([-1, 0, -1, 0, 0, 1, 1, 0, -1], 3)
  )
  top.computeVertexNormals()
  const surfaceMesh = new T.Mesh(top, new T.MeshBasicMaterial())
  support.add(surfaceMesh)
  const clockAt = (seconds: number) => clock(seconds * 24, 25)
  platform.setFrame(clockAt(0.9)) // mounting must use phase start, not last displayed group pose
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

test('named mounted box reports continuous translating crossings at source seconds, independent of painted time', () => {
  const pieces = setPieces(
    {
      materials: spec().materials,
      groups: [
        {
          id: 'translating',
          from: [-2, 0, 0],
          to: [2, 0, 0],
          parts: [{ kind: 'box', at: [0, 0, 0], size: [2, 2, 2], material: 'rim' }]
        }
      ]
    },
    ['translating']
  )
  const scene = new T.Scene()
  scene.add(pieces.root)
  const authoredClock = clock(0, 25)
  pieces.setFrame(clock(18, 25))
  const group = scene.getObjectByName('landing-surface:translating')!
  const adopted = group.position.toArray()
  const source = { from: 0, to: 1 }
  const read = pieces.movingBoxContact(authoredClock, 'translating', 0, {
    subjectId: 'fixed-point',
    partId: 'origin',
    point: [0, 0, 0],
    source,
    maxRoots: 16
  })
  const result = read(source)
  assert.deepEqual(
    result.map(({ event }) => [
      event.kind,
      event.seconds,
      event.surfaceId,
      event.worldPoint,
      event.worldNormal,
      event.relativeVelocity
    ]),
    [
      ['enter', 0.25, '["translating",0]', [0, 0, 0], [1, 0, 0], [-4, 0, 0]],
      ['exit', 0.75, '["translating",0]', [0, 0, 0], [-1, 0, 0], [-4, 0, 0]]
    ]
  )
  assert.deepEqual(read({ from: 0, to: 0.25 }), [])
  assert.deepEqual(read({ from: 0.75, to: 1 }), [result[1]])
  assert.deepEqual(read({ from: 0.25, to: 0.75 }), [result[0]])
  assert.deepEqual(group.position.toArray(), adopted)
  assert.deepEqual(read(source), result)
  assert.throws(
    () =>
      pieces.movingBoxContact(authoredClock, 'translating', 0, {
        subjectId: 'fixed-point',
        partId: 'origin',
        point: [0, 0, 0],
        source: { from: 0.75, to: 1.02 },
        maxRoots: 16
      }),
    /E_CONTACT_MOTION.*change of velocity/
  )
  group.children[0]!.position.y += 0.5
  assert.throws(() => read(source), /E_PIECE_SUPPORT.*moving contact geometry changed/)
})

test('an apparent rotating-box terminal root cannot silently discard an unresolved interior crossing', () => {
  const source = { from: 0, to: 1 }
  const pieces = setPieces(
    {
      materials: spec().materials,
      groups: [
        {
          id: 'late-root',
          spin: [0.2282093302723215, 0, 0],
          parts: [{ kind: 'box', at: [0, -4.5, 0], size: [2, 11, 20], material: 'rim' }]
        }
      ]
    },
    ['late-root']
  )
  const scene = new T.Scene()
  scene.add(pieces.root)
  // With exact represented rate and coordinates, y_local(1) - 1 is
  // negative (~-9.36e-17), but both rounded predicates call this a tail hit.
  assert.throws(
    () =>
      pieces.movingBoxContact(clock(0, 25), 'late-root', 0, {
        source,
        point: [0, 1.375, -1.5],
        subjectId: 'stationary',
        partId: 'origin',
        maxRoots: 16
      }),
    /E_CONTACT_MOTION.*late-root.*unresolved source boundary/
  )
})

test('named mounted box resolves off-axis rotation roots and samples the actual face and angular velocity', () => {
  const make = (spin: [number, number, number]) => {
    const pieces = setPieces(
      {
        materials: spec().materials,
        groups: [
          {
            id: 'tilting',
            from: [4, 2, -3],
            spin,
            parts: [
              { kind: 'box', at: [0, 0, 0], size: [2, 2, 4], material: 'rim' },
              { kind: 'box', at: [0, 0.25, 0], size: [2, 2, 4], material: 'rim' }
            ]
          }
        ]
      },
      ['tilting']
    )
    const scene = new T.Scene()
    scene.add(pieces.root)
    pieces.setFrame(clock(21, 25))
    return { pieces, scene }
  }
  const source = { from: 0, to: 1 }
  const probe = {
    subjectId: 'stationary',
    partId: 'origin',
    point: [4, 3.5, -3] as [number, number, number],
    source,
    maxRoots: 16
  }
  const { pieces, scene } = make([Math.PI, 0, 0])
  const group = scene.getObjectByName('landing-surface:tilting')!
  const afterPaint = group.rotation.toArray()
  const read = pieces.movingBoxContact(clock(0, 25), 'tilting', 0, probe)
  const all = read(source)
  const first = Math.acos(2 / 3) / Math.PI
  assert.deepEqual(
    all.map(({ event }) => event.kind),
    ['enter', 'exit']
  )
  for (const [i, expected] of [
    [0, first],
    [1, 1 - first]
  ] as const) {
    const event = all[i]!.event
    const angle = Math.PI * expected
    const side = i === 0 ? 1 : -1
    assert.ok(Math.abs(event.seconds - expected) < 1e-13)
    assert.ok(new T.Vector3(...event.worldPoint).distanceTo(new T.Vector3(...probe.point)) < 1e-13)
    assert.ok(
      new T.Vector3(...event.worldNormal).distanceTo(new T.Vector3(0, side * Math.cos(angle), side * Math.sin(angle))) <
        1e-13
    )
    assert.ok(new T.Vector3(...event.relativeVelocity).distanceTo(new T.Vector3(0, 0, -1.5 * Math.PI)) < 1e-13)
  }
  assert.deepEqual(read({ from: all[1]!.event.seconds, to: 1 }), [all[1]])
  assert.deepEqual(read({ from: 0, to: all[1]!.event.seconds }), [all[0]])
  assert.deepEqual(group.rotation.toArray(), afterPaint)
  assert.deepEqual(pieces.movingBoxContact(clock(0, 61, 60), 'tilting', 0, probe)(source), all)
  const offset = pieces.movingBoxContact(clock(0, 25), 'tilting', 1, probe)(source)
  assert.deepEqual(
    offset.map(({ event }) => event.surfaceId),
    ['["tilting",1]', '["tilting",1]']
  )
  assert.ok(Math.abs(offset[0]!.event.seconds - Math.acos(1.25 / 1.5) / Math.PI) < 1e-13)
  assert.ok(Math.abs(offset[1]!.event.seconds - Math.acos(-0.75 / 1.5) / Math.PI) < 1e-13)
  const inverse = make([-Math.PI, 0, 0]).pieces.movingBoxContact(clock(0, 25), 'tilting', 0, probe)(source)
  assert.ok(Math.abs(inverse[0]!.event.seconds - first) < 1e-13)
  assert.ok(Math.abs(inverse[0]!.event.relativeVelocity[2] - 1.5 * Math.PI) < 1e-13)

  assert.deepEqual(pieces.movingBoxContact(clock(0, 25), 'tilting', 0, { ...probe, point: [7, 3.5, -3] })(source), [])
  assert.throws(
    () => pieces.movingBoxContact(clock(0, 25), 'tilting', 0, { ...probe, maxRoots: 1 }),
    /E_CONTACT_MOTION_BUDGET.*tilting/
  )
  const cap = (point: [number, number, number], to: number, host = pieces) => {
    const range = { from: 0, to }
    return host.movingBoxContact(clock(0, 25), 'tilting', 0, { ...probe, source: range, point })(range)
  }
  const boundary = [4, 3, -3.5] as [number, number, number]
  const entered = cap(boundary, 0.1)
  assert.deepEqual(
    entered.map(({ event, isInitialOverlap }) => [event.kind, event.seconds, event.worldNormal, isInitialOverlap]),
    [['enter', 0, [0, 1, 0], false]]
  )
  assert.deepEqual(entered[0]!.event.worldPoint, boundary)
  assert.ok(Math.abs(entered[0]!.event.relativeVelocity[1] + Math.PI / 2) < 1e-14)
  assert.deepEqual(cap(boundary, 0.1, make([-Math.PI, 0, 0]).pieces), [], 'outward at the first instant has no history')
  assert.deepEqual(cap([4, 3, -1], 0.1), [], 'simultaneous adjacent faces do not admit a noninterior corner')
  assert.deepEqual(cap([4, 3, -3], 1), [], 'exact tangents are not crossings')
  assert.throws(() => cap([4, 3 + Number.EPSILON * 2, -3], 1), /E_CONTACT_MOTION.*tangent/)
  assert.throws(() => cap([4, 3 + Number.EPSILON * 2, -3.5], 0.1), /E_CONTACT_MOTION.*unresolved source boundary/)
  const terminal = [4, 1, -2.5] as [number, number, number]
  assert.throws(() => cap(terminal, 1), /E_CONTACT_MOTION.*unresolved source boundary/)
  const longer = { from: 0, to: 1.02 }
  const terminalRead = pieces.movingBoxContact(clock(0, 25), 'tilting', 0, {
    ...probe,
    point: terminal,
    source: longer
  })
  const included = terminalRead(longer)
  const excluded = terminalRead({ from: 0, to: 1 })
  assert.deepEqual(
    excluded.map(({ event }) => event.kind),
    ['enter', 'exit']
  )
  assert.deepEqual(included.slice(0, -1), excluded)
  assert.deepEqual([included.at(-1)!.event.kind, included.at(-1)!.event.seconds], ['enter', 1])
  assert.deepEqual(terminalRead({ from: 1, to: longer.to }), [included.at(-1)])
  assert.throws(() => cap(terminal, 1 + Number.EPSILON), /E_CONTACT_MOTION.*unresolved source boundary/)
  assert.throws(
    () => make([Math.PI, 0.2, 0]).pieces.movingBoxContact(clock(0, 25), 'tilting', 0, probe),
    /E_CONTACT_MOTION.*single-axis/
  )
  group.removeFromParent()
  assert.throws(() => read(source), /E_SCENE_BINDING_STALE/)
})
