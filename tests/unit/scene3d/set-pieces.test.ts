import { createPlanarSurface } from '../../../packages/engine/scene3d/src/materials/planar-surface.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { createSurface } from '../../../packages/engine/scene3d/src/materials/surface.ts'
import { createScenery } from '../../../packages/engine/scene3d/src/scenery.ts'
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
const scenery = createScenery(T)
const mirrors: string[] = []
const staging = createStaging(T, scenery.staticGroup)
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
    playback.drawAt(seconds)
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
  assert.throws(() => playback.drawAt(1), /E_PROP_WINDOW/)
  const other = new T.Group()
  other.add(prop)
  assert.throws(() => playback.drawAt(0.5), /E_PROP_OWNER/)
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
