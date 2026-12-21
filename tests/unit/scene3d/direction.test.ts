import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { prepareSupportedDrop } from '../../../packages/engine/scene3d/src/motion/supported-drop.ts'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'
import { createDomainMount } from '../../../packages/engine/compiler/src/domain-mount.ts'
import { fixtureTheme } from '../../helpers/engine-fixtures.ts'
import { domainContactSchema, type DomainContact } from '@framegantry/schema'
import type { GazeReport } from '../../../packages/engine/scene3d/src/character/gaze.ts'

const sdk = install({ THREE: T })
const theme = fixtureTheme().semantic
theme['light.shadow.softness'] = '0.35'
const camera = {
  type: 'path',
  points: [
    [0, 2, 5],
    [1, 2, 5]
  ],
  lookAt: [0, 1, 0],
  ease: 'linear'
}
const sky = { kind: 'gradient', zenith: 'color.surface', horizon: 'color.text', sun: { elevation: 30, azimuth: 90 } }
const clockAt = (frame: number, frames = 5) => ({
  fps: 24,
  projectSeconds: (60 + frame) / 24,
  instanceStartFrame: 60,
  localFrame: frame,
  validFrames: frames
})
function host() {
  const viewConsumers: Array<(view: { position: { x: number; y: number; z: number } }) => void> = []
  return {
    onBeforePaintFromView(read: (view: { position: { x: number; y: number; z: number } }) => void) {
      viewConsumers.push(read)
    },
    paintFrom(x: number, y: number, z: number) {
      for (const consume of viewConsumers) consume({ position: { x, y, z } })
    },
    scene: new T.Scene(),
    camera: new T.PerspectiveCamera(),
    fps: 24,
    frames: 5,
    clock: clockAt(0),
    instanceSeed: 7,
    instancePath: 'shot/test'
  }
}
test('独立镜头按实例首尾和子帧求相机与水面，太阳和高光共用方向', () => {
  const o = host()
  const scene = sdk.bind(theme)
  const water = { angularSpeed: 1.44, size: [10, 10], level: 0, color: 'color.accent', segments: 256 }
  const shot = scene.direct(o, { camera, sky, water })
  const backdrop = o.scene.getObjectByName('sky')!
  const mesh = o.scene.getObjectByName('water') as InstanceType<typeof T.Mesh>
  assert.equal(mesh.geometry.attributes.position!.count, 257 * 257)
  assert.ok(mesh.material.uniforms.uSun!.value.distanceTo(new T.Vector3(Math.sqrt(0.75), 0.5, 0)) < 1e-6)
  for (const f of [4, 2.5, 0, 4]) {
    shot.setFrame(clockAt(f))
    assert.equal(o.camera.position.x, f / 4)
    o.paintFrom(20 + f, 10, 40)
    assert.deepEqual(backdrop.position.toArray(), [20 + f, 10, 40])
    assert.equal(mesh.material.uniforms.uPhase!.value, 0.06 * f)
  }
  assert.throws(() => shot.setFrame(clockAt(5)), /E_SHOT_FRAME/)
  assert.throws(() => scene.direct(host(), { camera, sky, water: { ...water, segments: 257 } }), /E_SCENE_NUMBER/)
  assert.throws(
    () => scene.direct(host(), { camera, sky, platforms: [{ center: [0, 0, 0], size: [2, 3], base: 1 }] }),
    /E_SHOT_INPUT: unknown \/platforms/
  )
})
test('direct 在挂载合法布景或分配水面和喷溅之前拒绝无效水面角速度', () => {
  let allocations = 0
  const scene = install({
    THREE: {
      ...T,
      Mesh: class extends T.Mesh {
        constructor(...args: ConstructorParameters<typeof T.Mesh>) {
          super(...args)
          allocations++
        }
      },
      InstancedMesh: class extends T.InstancedMesh {
        constructor(...args: ConstructorParameters<typeof T.InstancedMesh>) {
          super(...args)
          allocations++
        }
      }
    }
  }).bind(theme)
  const water = { size: [4, 3], level: 0, color: 'color.accent' }
  const intent = {
    camera,
    sky,
    samples: 4,
    pieces: {
      materials: { wood: { kind: 'wood', color: 'color.accent' } },
      groups: [
        {
          id: 'pad',
          from: [0, 0, 0],
          to: [0, 0, 0],
          parts: [{ kind: 'box', at: [0, 0, 0], size: [0.4, 0.2, 0.3], material: 'wood' }]
        }
      ]
    },
    spray: { count: 2, radius: 0.01 }
  }
  const observe = () => {
    const callbacks: string[] = []
    const o = {
      ...host(),
      multisample: (n: number) => callbacks.push('samples:' + n),
      onBeforePaintFromView: () => callbacks.push('view')
    }
    const sentinel = new T.Group()
    o.scene.add(sentinel)
    return { o, sentinel, callbacks }
  }
  for (const [input, error] of [
    [water, /E_SCENE_NUMBER.*angularSpeed/],
    [{ ...water, angularSpeed: 0 }, /E_SCENE_NUMBER.*angularSpeed/],
    [{ ...water, speed: 1.44 }, /E_SCENE_UNKNOWN.*speed/],
    [{ ...water, angularSpeed: 1.44, speed: 1.44 }, /E_SCENE_UNKNOWN.*speed/]
  ] as const) {
    const { o, sentinel, callbacks } = observe()
    const before = allocations
    assert.throws(() => scene.direct(o, { ...intent, water: input }), error)
    assert.deepEqual(o.scene.children, [sentinel])
    assert.deepEqual(callbacks, [])
    assert.equal(allocations, before)
  }
  const { o, callbacks } = observe()
  const before = allocations
  scene.direct(o, { ...intent, water: { ...water, angularSpeed: 1.44 } })
  assert.deepEqual(callbacks, ['samples:4', 'view'])
  assert.ok(allocations > before)
  assert.ok(o.scene.getObjectByName('water'))
})

test('无水的陆地走坐正常，仅主动声明的水动作或喷溅因缺水报错', async () => {
  const scene = sdk.bind(theme)
  const newTake = () => {
    const domain = createDomainMount([
      { instancePath: 'shot/test', declaredPath: 'shot/test', pointer: '/components/0/solve', solve: { level: 'L0' } }
    ])
    const interaction: unknown[] = []
    const o = {
      ...host(),
      domain: domain.forInstance('shot/test'),
      entityGroup: (s: unknown) => interaction.push(s)
    }
    return { domain, o, interaction }
  }
  const dry = newTake()
  try {
    const walk = { from: [-1, 0, 1], to: [1, 0, 1], count: 2, walk: 1, facing: 0 }
    const take = scene.direct(dry.o, { camera, sky, cast: { spectators: [walk, { ...walk, sit: true }] } })
    await dry.domain.prepare()
    const groups: Array<{ children: Array<InstanceType<typeof T.InstancedMesh>> }> = dry.o.scene.children
    const geometry = groups.flatMap(({ children }) => children).filter((node) => node instanceof T.InstancedMesh)
    assert.ok(geometry.length > 0)
    const transforms = () => geometry.map(({ instanceMatrix }) => [...instanceMatrix.array])
    const first = transforms()
    take.setFrame(clockAt(4))
    assert.notDeepEqual(transforms(), first)
    take.setFrame(clockAt(0))
    assert.deepEqual(transforms(), first)
    assert.equal(dry.o.scene.getObjectByName('water'), undefined)
    assert.deepEqual(dry.interaction, [])
    assert.deepEqual(take.impacts, [])
  } finally {
    await dry.domain.dispose()
  }
  const missing = newTake()
  try {
    scene.direct(missing.o, {
      camera,
      sky,
      cast: { swimmers: [{ id: 'swimmer', from: [0, 0, 0], to: [2, 0, 0] }] }
    })
    await assert.rejects(missing.domain.prepare(), {
      code: 'E_DOMAIN_WATER_NO_SURFACE',
      message: /shot\/test \/cast.*requires \/water/
    })
    assert.deepEqual(missing.interaction, [])
  } finally {
    await missing.domain.dispose()
  }
  assert.throws(() => scene.direct(host(), { camera, sky, spray: { count: 2, radius: 0.01 } }), {
    code: 'E_DOMAIN_WATER_NO_SURFACE'
  })
})
test('物理接触面互斥，同高或异高都在任何资源挂载前拒绝', () => {
  const scene = sdk.bind(theme)
  for (const [waterLevel, floorLevel] of [
    [0, 0],
    [0, 0.4],
    [0.4, 0]
  ]) {
    const o = host()
    assert.throws(
      () =>
        scene.direct(o, {
          camera,
          sky,
          water: { angularSpeed: 1.44, size: [4, 3], level: waterLevel, color: 'color.accent', segments: 24 },
          contactFloor: {
            id: 'yard',
            level: floorLevel,
            size: [4, 3],
            wetness: {
              radius: 0.3,
              lifetimeSeconds: 0.5,
              resolution: [16, 16],
              dry: 'color.warning',
              wet: 'color.accent'
            }
          }
        }),
      /E_PROP_CONTACT/
    )
    assert.equal(o.scene.children.length, 0)
  }
})

test('真实镜头的命名演员运动随机流不随装配地址或外观流变动', async () => {
  async function build(
    path: string,
    decorationSeed: number,
    worldSeed: number,
    ownerKey: string | null = 'lead-entity'
  ) {
    const domain = createDomainMount([
      { instancePath: path, declaredPath: path, pointer: '/components/0/solve', solve: { level: 'L0' } }
    ])
    const o = {
      ...host(),
      instancePath: path,
      instanceSeed: decorationSeed,
      domain: domain.forInstance(path),
      frames: 72,
      clock: clockAt(0, 72),
      entityGroup: () => {}
    }
    const runtime = install(
      { THREE: T },
      {
        performanceSeed: {
          worldSeed,
          worldKey: 'workshop',
          ...(ownerKey === null ? {} : { bindings: [{ instancePath: path, ownerKey }] })
        }
      }
    )
    const scene = runtime.bind(theme, {
      planarReflection: () => {},
      shader: () => new T.ShaderMaterial()
    })
    const actor = scene.direct(o, {
      camera,
      sky,
      water: { angularSpeed: 1.44, size: [10, 10], level: 0, color: 'color.accent' },
      cast: { dives: [{ id: 'lead', launch: [0, 1, 0], velocity: [1, 2, 0], takeoff: 2 }] }
    })
    await domain.prepare()
    const event = actor.impacts[0]
    assert.ok(event)
    await domain.dispose()
    return event
  }
  const original = await build('shot/children[0]', 7, 42)
  assert.deepEqual(await build('shot/children[1]', 11, 42), original)
  assert.notEqual((await build('shot/children[1]', 11, 43)).seconds, original.seconds)
  assert.notEqual((await build('shot/children[1]', 11, 42, 'other-entity')).seconds, original.seconds)

  const local = await build('shot/children[0]', 7, 42, null)
  assert.deepEqual(await build('shot/children[0]', 7, 43, null), local, 'unbound local actor never reads world scope')
  assert.notEqual((await build('shot/children[1]', 11, 42, null)).seconds, local.seconds, 'local names cannot alias')
})

test('one real rig takes adjacent grasp targets exactly once, in either declaration order', async () => {
  const runtime = sdk.bind(theme)
  function mount(
    reverse: boolean,
    overlap = false,
    mode?:
      | 'partial'
      | 'nested'
      | 'same-target'
      | 'unreachable'
      | 'clip-first'
      | 'base-first'
      | 'turn'
      | 'turn-unreachable'
      | 'turn-out-of-plane'
  ) {
    const frames = 48
    const domain = createDomainMount([
      { instancePath: 'shot/test', declaredPath: 'shot/test', pointer: '/components/0/solve', solve: { level: 'L0' } }
    ])
    const opts = {
      ...host(),
      frames,
      clock: clockAt(0, frames),
      domain: domain.forInstance('shot/test')
    }
    const root = new T.Group()
    const shoulder = new T.Bone(),
      elbow = new T.Bone(),
      hand = new T.Bone(),
      tip = new T.Bone()
    shoulder.name = 'shoulder'
    elbow.name = 'elbow'
    hand.name = 'hand'
    tip.name = 'tip'
    shoulder.position.y = 1.2
    elbow.position.y = -0.5
    hand.position.y = -0.55
    tip.position.y = -0.2
    const frameA = new T.Group()
    const frameB = new T.Group()
    const fixedBase = new T.Group()
    const intermediate = new T.Group()
    root.add(frameA, frameB)
    frameA.add(intermediate)
    intermediate.add(fixedBase)
    fixedBase.add(shoulder)
    shoulder.add(elbow)
    elbow.add(hand)
    hand.add(tip)
    const marker = new T.Mesh(new T.BoxGeometry(0.1, 0.1, 0.1), new T.MeshBasicMaterial())
    hand.add(marker)
    opts.scene.add(root)
    const skeleton = new T.Skeleton([shoulder, elbow, hand, tip])
    const rig = { root, skeleton, joints: ['shoulder', 'elbow', 'hand'], asset: 'inline-cpu-rig' }
    const nested = [new T.Bone(), new T.Bone(), new T.Bone()]
    for (const [i, bone] of nested.entries()) {
      bone.name = 'nested-' + i
      bone.position.y = -0.25
      ;(i === 0 ? hand : nested[i - 1]!).add(bone)
    }
    const nestedRig = { ...rig, skeleton: new T.Skeleton(nested), joints: nested.map((bone) => bone.name) }
    const ref = (objectId: string) => ({ instancePath: opts.instancePath, objectId, resultName: 'grasp' })
    const first = { id: 'first', rig, support: ref('low'), fromSeconds: 0.25, toSeconds: 0.75 }
    const second = {
      id: 'second',
      rig: mode === 'partial' ? { ...rig, joints: ['elbow', 'hand', 'tip'] } : mode === 'nested' ? nestedRig : rig,
      support: ref(mode === 'same-target' ? 'low' : 'high'),
      fromSeconds: overlap ? 0.5 : 0.75,
      toSeconds: 1.5
    }
    const pad = (id: string, y: number, z: number) => ({
      id,
      from: [0, y, z],
      to: [0, y, z + 0.1],
      parts: [{ kind: 'box', at: [0, 0, 0], size: [0.3, 0.1, 0.1], material: 'wood', topAnchors: { grasp: [0, 0] } }]
    })
    const turn = mode?.startsWith('turn')
    const angularRate = (reverse ? -1 : 1) * 4 * Math.PI
    const pivot = mode === 'turn-unreachable' ? [0, 1.2, 0.99] : [0, 0.55, 0.42]
    const low = turn
      ? {
          ...pad('low', 0, 0),
          from: pivot,
          to: pivot,
          spin: mode === 'turn-out-of-plane' ? [0, angularRate, 0] : [angularRate, 0, 0],
          parts: pad('low', 0, 0).parts.map((part) => ({ ...part, at: [0, 0, 0.15] }))
        }
      : pad('low', 0.45, 0.23)
    const intent = {
      camera,
      sky,
      planarGrasps: reverse ? [second, first] : [first, second],
      pieces: {
        materials: { wood: { kind: 'wood', color: 'color.accent' } },
        groups: [low, pad('high', 0.55, mode === 'unreachable' ? 1.8 : 0.58)]
      }
    }
    const get = (seconds: number) => {
      take.setFrame(clockAt(seconds * 24, frames))
      return marker.getWorldPosition(new T.Vector3()).toArray()
    }
    function clips(name: string, nodes: Record<string, InstanceType<typeof T.Object3D>>) {
      return runtime.character.bindClips(name, nodes, [
        {
          id: 'staged',
          from: 0,
          to: 1.5,
          mode: 'override',
          joints: Object.keys(nodes),
          weight: () => 1,
          sample: () => Object.fromEntries(Object.keys(nodes).map((joint) => [joint, new T.Quaternion(0, 0, 1, 0)]))
        }
      ])
    }
    shoulder.name = 'shoulder'
    root.name = 'carrier-base'
    const initialOwner =
      mode === 'clip-first'
        ? clips('actor', { shoulder })
        : mode === 'base-first'
          ? clips('actor', { base: root })
          : undefined
    const take = runtime.direct(opts, intent)
    return { domain, get, clips, initialOwner, shoulder, root, marker, frameA, frameB, fixedBase, intermediate }
  }
  const readPoints = async (reverse: boolean) => {
    const { domain, get } = mount(reverse)
    const expected = (t: number) =>
      t < 0.75 ? [0, 0.5, 0.23 + (0.1 * t) / (47 / 24)] : [0, 0.6, 0.58 + (0.1 * t) / (47 / 24)]
    try {
      await domain.prepare()
      const sequence = [1.25, 0.25, 0.75, 0.749, 0.75, 1.5, 0.1, 1.25]
      return sequence.map((t) => {
        const actual = get(t)
        const target = t >= 0.25 && t < 1.5 ? expected(t) : [0, 0.15, 0]
        assert.ok(
          new T.Vector3(...actual).distanceTo(new T.Vector3(...target)) < 1e-10,
          JSON.stringify({ t, actual, target })
        )
        return actual
      })
    } finally {
      await domain.dispose()
    }
  }
  assert.deepEqual(await readPoints(false), await readPoints(true))
  for (const reverse of [false, true]) {
    const { domain, get } = mount(reverse, false, 'turn')
    const angularRate = (reverse ? -1 : 1) * 4 * Math.PI
    try {
      await domain.prepare()
      const desired = (time: number) =>
        new T.Vector3(0, 0.05, 0.15)
          .applyAxisAngle(new T.Vector3(1, 0, 0), angularRate * time)
          .add(new T.Vector3(0, 0.55, 0.42))
      for (const t of [0.63, 0.25, 0.51, 0.749, 0.25]) {
        assert.ok(new T.Vector3(...get(t)).distanceTo(desired(t)) < 1e-10)
        const h = 1e-6
        const after = get(t + h)
        const before = get(t)
        const independentlySampled = new T.Vector3(...after).sub(new T.Vector3(...before)).divideScalar(h)
        const expected = new T.Vector3(angularRate, 0, 0).cross(desired(t).sub(new T.Vector3(0, 0.55, 0.42)))
        assert.ok(independentlySampled.distanceTo(expected) < 2e-5)
      }
    } finally {
      await domain.dispose()
    }
  }
  for (const mode of ['turn-unreachable', 'turn-out-of-plane'] as const) {
    const { domain } = mount(false, false, mode)
    try {
      await assert.rejects(
        domain.prepare(),
        mode === 'turn-unreachable'
          ? /E_POSE_GRASP_REACH.*phase is unreachable/
          : /E_POSE_GRASP_REACH.*rotating target leaves the binding plane/
      )
    } finally {
      await domain.dispose()
    }
  }

  function conflict(reverse: boolean) {
    try {
      mount(reverse, true)
    } catch (error) {
      return String(error)
    }
    assert.fail('shared-chain overlapping windows were accepted')
  }
  const issue = conflict(false)
  assert.equal(conflict(true), issue)
  assert.match(issue, /multiple writers.*low.*high.*overlap.*0\.5,0\.75/)
  const failAtDistance = async (reverse: boolean) => {
    const { domain } = mount(reverse, false, 'unreachable')
    try {
      await assert.rejects(domain.prepare(), (error: unknown) => {
        const reason = String(error)
        assert.match(reason, /E_POSE_GRASP_REACH.*second.*phase is unreachable/)
        const json = reason.slice(reason.lastIndexOf('{'))
        const { seconds, actualKind, space, satisfied, target, actual, distance } = JSON.parse(json)
        assert.equal(actualKind, 'nearest-geometric-candidate')
        assert.equal(space, 'world')
        assert.equal(satisfied, false)
        assert.equal(seconds, 1.5)
        const expected = new T.Vector3(0, 0.6, 1.8 + (0.1 * 1.5) / (47 / 24))
        const shoulder = new T.Vector3(0, 1.2, 0)
        assert.ok(expected.distanceTo(new T.Vector3(...target)) < 1e-12)
        assert.ok(Math.abs(shoulder.distanceTo(new T.Vector3(...actual)) - 1.05) < 1e-12)
        assert.ok(Math.abs(distance - (expected.distanceTo(shoulder) - 1.05)) < 1e-12)
        return true
      })
    } finally {
      await domain.dispose()
    }
  }
  await failAtDistance(false)
  await failAtDistance(true)
  for (const reverse of [false, true]) {
    assert.throws(() => mount(reverse, false, 'partial'), /partially shared chains/)
    assert.throws(() => mount(reverse, false, 'nested'), /writes a fixed-base ancestor/)
    assert.throws(() => mount(reverse, true, 'same-target'), /multiple writers/)
  }

  for (const mode of ['clip-first', 'base-first'] as const) {
    const { domain, initialOwner, shoulder, root } = mount(false, false, mode)
    try {
      const q = [root.quaternion.toArray(), shoulder.quaternion.toArray()]
      await assert.rejects(domain.prepare(), /E_CHARACTER_POSE_OWNERSHIP.*actor\/clips.*planarGrasps/)
      assert.deepEqual([root.quaternion.toArray(), shoulder.quaternion.toArray()], q)
      // Rejected grasp leaves the existing clip claim and its output coherent.
      initialOwner(0.3)
      assert.ok((mode === 'clip-first' ? shoulder : root).quaternion.z !== 0)
    } finally {
      await domain.dispose()
    }
  }
  {
    const { domain, clips, get, shoulder, root, marker } = mount(false)
    try {
      await domain.prepare()
      const before = get(1)
      const q = shoulder.quaternion.toArray()
      assert.throws(
        () => clips('actor', { marker, shoulder }),
        /E_CHARACTER_POSE_OWNERSHIP.*actor\/clips.*planarGrasps/
      )
      assert.throws(() => clips('actor', { base: root }), /E_CHARACTER_POSE_OWNERSHIP.*carrier-base/)
      assert.deepEqual(shoulder.quaternion.toArray(), q)
      assert.deepEqual(get(1), before)
      // The first rejected mixed claim cannot reserve marker, and on a
      // distinct actual object a clip can coexist with the prepared grasp.
      clips('actor', { marker })(0.3)
      assert.notEqual(marker.quaternion.z, 0)
      assert.deepEqual(get(1), before)
      root.removeFromParent()
      const replay = clips('actor', { shoulder })
      replay(0.2)
      assert.notDeepEqual(shoulder.quaternion.toArray(), q)
    } finally {
      await domain.dispose()
    }
  }
  {
    const { domain, clips, shoulder } = mount(false)
    await domain.prepare()
    assert.throws(() => clips('actor', { shoulder }), /E_CHARACTER_POSE_OWNERSHIP/)
    await domain.dispose()
    clips('actor', { shoulder })(0.3)
    assert.notEqual(shoulder.quaternion.z, 0, 'disposed preparation may not reserve a live object')
  }
  for (const beforePrepare of [true, false]) {
    const { domain, get, clips, frameA, frameB, fixedBase, intermediate, shoulder } = mount(false)
    try {
      if (!beforePrepare) {
        await domain.prepare()
        get(1)
      }
      const held = shoulder.quaternion.toArray()
      const world = fixedBase.getWorldPosition(new T.Vector3()).toArray()
      assert.equal(intermediate.parent, frameA)
      assert.equal(fixedBase.parent, intermediate)
      frameB.add(intermediate)
      assert.equal(fixedBase.parent, intermediate)
      assert.deepEqual(fixedBase.getWorldPosition(new T.Vector3()).toArray(), world)
      if (beforePrepare) await assert.rejects(domain.prepare(), /E_SCENE_BINDING_STALE.*fixed-base/)
      else assert.throws(() => get(1.2), /E_CHARACTER_POSE_OWNERSHIP.*retired/)
      assert.deepEqual(shoulder.quaternion.toArray(), held, 'equal world transforms cannot revive the old owner')
      clips('replacement', { shoulder })(0.3)
      assert.notDeepEqual(shoulder.quaternion.toArray(), held)
    } finally {
      await domain.dispose()
    }
  }
  {
    const { domain, clips, shoulder } = mount(false, false, 'unreachable')
    try {
      await assert.rejects(domain.prepare(), /E_POSE_GRASP_REACH/)
      clips('actor', { shoulder })(0.3)
      assert.notEqual(shoulder.quaternion.z, 0)
    } finally {
      await domain.dispose()
    }
  }
})

test('different bodies plant on adopted terrain and swing onto distinct moving supports', async () => {
  async function mount(fps: number, miss = false, unreachable: false | 'height' | 'horizontal' = false, tall = false) {
    const bodyHeight = tall ? 1.82 : 1.62
    const rootX = unreachable === 'horizontal' ? 4 : 0
    const rootY = unreachable === 'height' ? 3 : tall ? 0.99 : 0.9
    const carrierY = tall ? 0.16 : 0.05
    const spin = tall ? -0.62 : 0.9
    const o = { ...host(), fps, frames: fps * 2 }
    const clock = (t: number) => ({
      fps,
      projectSeconds: 2 + t,
      instanceStartFrame: 2 * fps,
      localFrame: t * fps,
      validFrames: o.frames
    })
    o.clock = clock(0)
    const domain = createDomainMount([
      {
        instancePath: o.instancePath,
        declaredPath: o.instancePath,
        pointer: '/components/0/solve',
        solve: { level: 'L0' }
      }
    ])
    try {
      const take = sdk.bind({ ...theme, 'material.roughness': '0.6', 'material.metalness': '0' }).direct(
        { ...o, domain: domain.forInstance(o.instancePath) },
        {
          camera,
          sky,
          pieces: {
            materials: { wood: { kind: 'wood', color: 'color.warning' } },
            groups: [
              {
                id: 'carrier',
                from: [0, carrierY, 0.27],
                to: [(0.08 * (o.frames - 1)) / fps, carrierY, 0.27],
                spin: [0, spin, 0],
                parts: [
                  {
                    kind: 'box',
                    at: [0, 0, 0],
                    size: [0.8, 0.1, 0.4],
                    material: 'wood',
                    topAnchors: { foot: [-0.085, 0] }
                  }
                ]
              }
            ]
          },
          cast: {
            gait: {
              id: 'walker',
              height: bodyHeight,
              fromSeconds: 0.25,
              toSeconds: 1.75,
              terrain: {
                size: [3, 3],
                segments: 8,
                heightScale: 0.12,
                seed: 19,
                colorBand: { low: 'color.muted', mid: 'color.accent', high: 'color.surface' }
              },
              root: { from: [rootX, rootY, -0.14], to: [rootX, rootY, 0.32], yaw: 0 },
              rayDistance: 3,
              lift: 0.09,
              feet: {
                left: [
                  { fromSeconds: 0.25, toSeconds: 0.5, ground: [miss ? -99 : -0.085, 2, -0.2] },
                  {
                    fromSeconds: 1,
                    toSeconds: 1.75,
                    support: { instancePath: o.instancePath, objectId: 'carrier', resultName: 'foot' }
                  }
                ],
                right: [
                  { fromSeconds: 0.25, toSeconds: 1, ground: [0.085, 2, -0.03] },
                  { fromSeconds: 1.375, toSeconds: 1.75, ground: [0.085, 2, 0.43] }
                ]
              }
            }
          }
        }
      )
      await domain.prepare()
      const body = o.scene.getObjectByName('gait-actor:walker')!
      const ground = o.scene.getObjectByName('terrain')!
      const solo = (t: number, side: string) => {
        take.setFrame(clock(t))
        o.scene.updateMatrixWorld(true)
        const foot = body.getObjectByName('foot' + side)!
        const shoe = foot.children[0]!
        return foot.localToWorld(new T.Vector3(0, shoe.position.y - shoe.scale.y, shoe.position.z))
      }
      function height(x: number, z: number) {
        o.scene.updateMatrixWorld(true)
        return new T.Raycaster(new T.Vector3(x, 2, z), new T.Vector3(0, -1, 0)).intersectObject(ground, false)[0]!.point
          .y
      }
      assert.equal(body.visible, false)
      const start = solo(0.25, 'L')
      const pelvis = body.getObjectByName('hip')!
      const initialPelvisY = pelvis.position.y
      assert.equal(body.position.y, rootY, 'the 05 root is not lowered')
      assert.ok(initialPelvisY < 0, 'should lower the pelvis when the nominal root overextends a leg')
      const groundY = height(-0.085, -0.2)
      assert.ok(start.distanceTo(new T.Vector3(-0.085, groundY, -0.2)) < 1e-10)
      assert.ok(solo(0.5, 'L').distanceTo(start) < 1e-10, 'swing starts from exactly the planted foot')
      const atLift = pelvis.position.y
      solo(0.5 - 1e-7, 'L')
      assert.ok(Math.abs(pelvis.position.y - atLift) < 1e-6, 'pelvis does not snap at phase change')
      const swing = solo(0.75, 'L')
      assert.ok(swing.y > height(swing.x, swing.z) + 0.05)
      const landed = solo(1, 'L')
      const carried = (t: number) =>
        new T.Vector3(0.08 * t - 0.085 * Math.cos(spin * t), carrierY + 0.05, 0.27 + 0.085 * Math.sin(spin * t))
      assert.ok(landed.distanceTo(carried(1)) < 1e-10)
      const later = solo(1.5, 'L')
      assert.ok(later.distanceTo(carried(1.5)) < 1e-10)
      assert.ok(solo(1.375, 'R').distanceTo(new T.Vector3(0.085, height(0.085, 0.43), 0.43)) < 1e-10)
      assert.ok(solo(0.75, 'L').distanceTo(swing) < 1e-12, 'backwards seek reads no previous pose')
      solo(0.25, 'L')
      assert.equal(pelvis.position.y, initialPelvisY, 'pelvis is reconstructed from rest, never last frame')
      assert.deepEqual(take.impacts, [])
      take.setFrame(clock(1.75))
      assert.equal(body.visible, false)
      const thigh = body.getObjectByName('thighL')!
      const knee = body.getObjectByName('kneeL')!
      const femur = thigh.getWorldPosition(new T.Vector3()).distanceTo(knee.getWorldPosition(new T.Vector3()))
      return { points: [start, swing, landed, later], femur }
    } finally {
      domain.dispose()
    }
  }
  const landedAt = []
  for (const tall of [false, true]) {
    const lowRate = await mount(24, false, false, tall)
    const highRate = await mount(60, false, false, tall)
    lowRate.points.forEach((point, i) => assert.ok(point.distanceTo(highRate.points[i]!) < 1e-10))
    assert.ok(Math.abs(lowRate.femur - highRate.femur) < 1e-10)
    landedAt.push(lowRate)
  }
  assert.ok(landedAt[1]!.points[2]!.y - landedAt[0]!.points[2]!.y > 0.1)
  assert.ok(landedAt[1]!.femur - landedAt[0]!.femur > 0.04)
  await assert.rejects(mount(24, true), /E_TERRAIN_GAIT_MISS.*walker.*-99/)
  const unreachableAt = async (fps: number, axis: 'height' | 'horizontal') => {
    let diagnostic: unknown
    await assert.rejects(mount(fps, false, axis), (error: unknown) => {
      const message = String(error)
      assert.match(message, /E_TERRAIN_GAIT_REACH.*walker.*root.*surface.*seconds/)
      const why = JSON.parse(message.slice(message.indexOf('{')))
      assert.equal(why.reason, axis === 'height' ? 'no common pelvis height' : 'horizontal reach')
      assert.equal(why.seconds, 0.25)
      assert.equal(why.foot, 'left')
      assert.equal(why.root[axis === 'height' ? 1 : 0], axis === 'height' ? 3 : 4)
      assert.equal(why.space, 'world')
      assert.equal(why.satisfied, false)
      assert.equal(why.actualKind, 'nearest-rig-space-candidate-at-pelvis')
      assert.ok(why.distance > 0.5)
      const target = new T.Vector3().fromArray(why.target)
      const actual = new T.Vector3().fromArray(why.actual)
      assert.ok(Math.abs(why.distance - actual.distanceTo(target)) < 1e-12)
      assert.ok(axis === 'height' ? actual.y > target.y : actual.x > target.x)
      diagnostic = why
      return true
    })
    return diagnostic
  }
  for (const axis of ['height', 'horizontal'] as const)
    assert.deepEqual(await unreachableAt(24, axis), await unreachableAt(60, axis))
})

test('an adopted two-level landing ray locks the precise bridge triangle in the moving carrier frame', async () => {
  type Edit = (box: any, group: any, terrain: any) => void
  async function run(
    fps: number,
    selected: string[] = ['bridge'],
    order = [1.25, 0.25, 0.89, 1.25],
    beam = false,
    edit?: Edit
  ) {
    const o = { ...host(), fps, frames: 2 * fps + 1 }
    const initialChildren = [...o.scene.children]
    const inputBad = beam || selected.includes('missing')
    const effects: string[] = []
    const readMaterial = { kind: 'wood', color: 'color.warning' }
    const materials = {
      get wood() {
        if (inputBad) effects.push('material')
        return readMaterial
      }
    }
    const watch = inputBad
      ? {
          multisample() {
            effects.push('multisample')
          },
          light() {
            effects.push('light')
          }
        }
      : {}
    const clock = (t: number) => ({
      fps,
      projectSeconds: 2 + t,
      instanceStartFrame: 2 * fps,
      localFrame: t * fps,
      validFrames: o.frames
    })
    o.clock = clock(0)
    const domain = createDomainMount([
      {
        instancePath: o.instancePath,
        declaredPath: o.instancePath,
        pointer: '/components/0/solve',
        solve: { level: 'L0' }
      }
    ])
    try {
      const read = sdk.bind({ ...theme, 'material.roughness': '0.6', 'material.metalness': '0' }).direct(
        { ...o, ...watch, domain: domain.forInstance(o.instancePath) },
        {
          camera,
          sky,
          ...(inputBad ? { samples: 4, fill: true } : {}),
          pieces: {
            materials,
            groups: [
              {
                id: 'bridge',
                to: [2, 0, 0],
                spin: [0, Math.PI / 2, 0],
                parts: beam
                  ? [{ kind: 'beam', from: [-1, 0.21, 0], to: [1, 0.21, 0], section: [0.12, 0.12], material: 'wood' }]
                  : [
                      { kind: 'box', at: [0, 0.21, 0], size: [1.6, 0.12, 1.6], material: 'wood' },
                      { kind: 'box', at: [-0.1, 0.32, 0.12], size: [0.16, 0.1, 0.16], material: 'wood' }
                    ]
              }
            ]
          },
          cast: {
            gait: {
              id: 'walker',
              height: 1.62,
              fromSeconds: 0.25,
              toSeconds: 1.75,
              terrain: {
                size: [6, 6],
                segments: 8,
                heightScale: 0.05,
                seed: 19,
                colorBand: { low: 'color.muted', mid: 'color.accent', high: 'color.surface' }
              },
              landingGroups: selected,
              root: { from: [0.25, 0.9, 0], to: [1.75, 0.9, 0], yaw: 0 },
              rayDistance: 2,
              lift: 0.1,
              feet: {
                left: [
                  { fromSeconds: 0.25, toSeconds: 1.4, ground: [0.15, 1, 0.04] },
                  { fromSeconds: 1.52, toSeconds: 1.75, ground: [1.41, 1, 0.04] }
                ],
                right: [
                  { fromSeconds: 0.25, toSeconds: 0.7, ground: [0.34, 0.13, 0.13] },
                  { fromSeconds: 0.89, toSeconds: 1.75, ground: [0.98, 1, 0.13] }
                ]
              }
            }
          }
        }
      )
      await domain.prepare()
      const actor = o.scene.getObjectByName('gait-actor:walker')!
      const bridge = o.scene.getObjectByName('landing-surface:bridge')
      const terrain = o.scene.getObjectByName('terrain')!
      const sole = (side: string) => {
        const foot = actor.getObjectByName('foot' + side)!
        const shoe = foot.children[0]!
        return foot.localToWorld(new T.Vector3(0, shoe.position.y - shoe.scale.y, shoe.position.z))
      }
      const down = new T.Vector3(0, -1, 0)
      if (edit) {
        read.setFrame(clock(0.25))
        const before = sole('L').toArray()
        edit(bridge!.children[0], bridge!, terrain)
        assert.throws(() => read.setFrame(clock(0.5)), /adopted landing surface changed|binding_stale/i)
        assert.deepEqual(sole('L').toArray(), before, 'invalidating the foot source never adopts another pose')
        return []
      }
      const targets = order.map((t) => {
        read.setFrame(clock(t))
        o.scene.updateMatrixWorld(true)
        const left = sole('L')
        const right = sole('R')
        if (t === 0.25) {
          const hit = (x: number, y: number, z: number) =>
            new T.Raycaster(new T.Vector3(x, y, z), down).intersectObjects(
              bridge ? [terrain, ...bridge.children] : [terrain]
            )
          const above = hit(0.15, 1, 0.04)
          const below = hit(0.34, 0.13, 0.13)
          assert.ok(left.distanceTo(above[0]!.point) < 1e-10)
          assert.ok(right.distanceTo(below[0]!.point) < 1e-10)
          assert.equal(below[0]!.object, terrain)
          if (bridge) {
            assert.equal(above[0]!.object, bridge.children[0])
            assert.ok(
              above.some(({ object }: { object: unknown }) => object === terrain),
              'the selected ray truly intersects both surfaces'
            )
          } else assert.equal(above[0]!.object, terrain)
        }
        if (t === 0.89 && bridge) {
          const step = new T.Raycaster(new T.Vector3(0.98, 1, 0.13), down).intersectObjects(bridge.children)[0]!
          assert.equal(step.object, bridge.children[1])
          assert.ok(right.distanceTo(step.point) < 1e-10)
        }
        assert.deepEqual(read.impacts, [])
        return { left: left.toArray(), right: right.toArray() }
      })
      return targets
    } finally {
      if (inputBad) {
        assert.deepEqual(effects, [], 'invalid author selections refuse before light, sampling or material work')
        assert.deepEqual(o.scene.children, initialChildren, 'invalid author selections are rejected before mount')
      }
      await domain.dispose()
    }
  }
  const first = await run(24)
  const [turned, planted, , repeated] = first
  assert.deepEqual(turned, repeated)
  const a = planted!.left
  const b = turned!.left
  // A 1 m shift and +90° yaw over exactly one second, independently of 05.
  assert.ok(new T.Vector3(...b).distanceTo(new T.Vector3(1.25 + a[2]!, a[1]!, 0.25 - a[0]!)) < 1e-10)
  const at60 = await run(60)
  first.forEach(({ left, right }, i) => {
    assert.ok(new T.Vector3(...left).distanceTo(new T.Vector3(...at60[i]!.left)) < 1e-10)
    assert.ok(new T.Vector3(...right).distanceTo(new T.Vector3(...at60[i]!.right)) < 1e-10)
  })
  assert.deepEqual((await run(24, ['bridge'], [1.25]))[0], turned, 'separate cold mount into the same gait segment')
  await run(24, [], [0.25])
  await assert.rejects(run(24, ['missing']), /unresolved local box group missing/)
  await assert.rejects(run(24, ['bridge'], [0.25], true), /expected an existing named box group bridge/)
  const edits: Edit[] = [
    (box) => {
      box.visible = false
    },
    (_, group) => {
      group.visible = false
    },
    (box) => {
      box.geometry.setDrawRange(0, 0)
    },
    (box) => {
      box.material.visible = false
    },
    (box) => {
      const positions = box.geometry.attributes.position
      positions.setY(0, positions.getY(0) - 1)
      positions.needsUpdate = true
    },
    (box) => {
      box.geometry.setIndex([])
    },
    (_, __, terrain) => {
      terrain.geometry.setDrawRange(0, 0)
    }
  ]
  for (const edit of edits) await run(24, ['bridge'], [0.25], false, edit)
})

test('the mounted finite floor rebounds a declared drop once, supports its slide, and releases it at the edge', async () => {
  const g = 9.81
  const strikeTime = 1
  const impactSpeed = g * 0.5
  const releaseY = g / 8
  const normal = [0, 1, 0]
  const support = { instancePath: 'shot/test', objectId: 'carrier', resultName: 'landing' }
  type Mounted = {
    domain: ReturnType<typeof createDomainMount>
    movePalmDecoration?(): void
    recipientHead?(): InstanceType<typeof T.Quaternion>
    cornerTarget?(seconds: number): [number, number, number]
    readGaze?(seconds: number): {
      gaze: GazeReport | undefined
      head: number[]
      neck: number[]
      chest: number[]
      forward: number[]
    }
    take: { impacts: readonly DomainContact[] }
    received: DomainContact[][]
    readSpray(seconds: number): { hasWater: boolean; allocated: number; positions: number[][] }
    at(seconds: number): { position: [number, number, number]; quaternion: number[]; visible: boolean }
  }
  const scenes: Mounted[] = []
  async function mount(
    restitution?: number,
    xOffset = -0.75,
    fps = 24,
    invalid?: 'water' | 'duplicate',
    spin = 0,
    held: 'no' | 'valid' | 'missing' = 'no',
    gaze: boolean | 'neck' | 'neck-wide' | 'wrong-neck' | 'absent-neck' = false,
    cornerTarget?: [number, number, number],
    contactSpray = false
  ): Promise<Mounted> {
    const o = host()
    const frames = fps * 5
    const at = (seconds: number) => ({
      fps,
      projectSeconds: 2.5 + seconds,
      instanceStartFrame: 2.5 * fps,
      localFrame: seconds * fps,
      validFrames: frames
    })
    const domain = createDomainMount([
      {
        instancePath: o.instancePath,
        declaredPath: o.instancePath,
        pointer: '/components/0/solve',
        solve: { level: 'L0' }
      }
    ])
    const received: DomainContact[][] = []
    const runtime = sdk.bind(theme, {
      instancePath: o.instancePath,
      readScene: () => o.scene,
      stageContactSound(_asset: string, _gain: number, contacts: readonly DomainContact[]) {
        received.push(contacts.map((event) => domainContactSchema.parse(event)))
      }
    })
    const drop = {
      id: 'sample',
      ...(held === 'no'
        ? { support }
        : {
            hold: {
              actorId: 'source',
              hand: 'left' as const,
              transfers: [
                { actorId: 'source', hand: 'right' as const, seconds: 0.25 },
                { actorId: held === 'missing' ? 'absent' : 'recipient', hand: 'left' as const, seconds: 0.375 }
              ]
            }
          }),
      model: {
        materials: { shell: { base: 'color.success' } },
        nodes: [{ id: 'body', type: 'box', size: [0.16, 0.18, 0.16], material: 'shell' }]
      },
      offset: [xOffset, 0, 0] as [number, number, number],
      fromSeconds: 0.1,
      releaseSeconds: 0.5,
      toSeconds: 4.5,
      ...(restitution === undefined ? {} : { restitution })
    }
    try {
      const take = runtime.direct(
        { ...o, fps, frames, clock: at(0), domain: domain.forInstance(o.instancePath) },
        {
          camera,
          sky,
          ...(contactSpray ? { spray: { count: 4, radius: 0.01 } } : {}),
          pieces: {
            materials: { wood: { kind: 'wood', color: 'color.warning' } },
            groups: [
              {
                id: 'carrier',
                from: [0, releaseY, 0],
                to: [(frames - 1) / fps, releaseY, 0],
                spin: [0, spin, 0],
                parts: [
                  {
                    kind: 'box',
                    at: [0, -0.125, 0],
                    size: [1, 0.25, 1],
                    material: 'wood',
                    topAnchors: { landing: [0, 0], 'look-target': [0.4, 0.3] }
                  }
                ]
              },
              ...(held === 'no'
                ? []
                : [
                    {
                      id: 'recipient-carrier',
                      from: [0.4, releaseY, 0] as [number, number, number],
                      to: [0.4 - (frames - 1) / (2 * fps), releaseY, 0] as [number, number, number],
                      parts: [
                        {
                          kind: 'box' as const,
                          at: [0, -0.125, 0] as [number, number, number],
                          size: [1, 0.25, 1] as [number, number, number],
                          material: 'wood',
                          topAnchors: { landing: [0, 0] as [number, number] }
                        }
                      ]
                    }
                  ])
            ]
          },
          ...(held === 'no'
            ? {}
            : {
                cast: {
                  stances: [
                    {
                      id: 'source',
                      support,
                      foot: 'left' as const,
                      pelvis: [0.63, 0.02] as [number, number],
                      fromSeconds: 0,
                      toSeconds: 0.75
                    },
                    {
                      id: 'recipient',
                      support: { ...support, objectId: 'recipient-carrier' },
                      foot: 'right' as const,
                      pelvis: [0.6, 0] as [number, number],
                      fromSeconds: 0,
                      toSeconds: 0.75,
                      ...(gaze
                        ? {
                            gaze: {
                              target: cornerTarget ?? { ...support, resultName: 'look-target' },
                              window: [0.3, 0.55],
                              rig: {
                                head: [[-0.1, 0.1], cornerTarget ? [-1, 1] : [-0.05, 0.05], [0, 0]],
                                ...(typeof gaze === 'string' && {
                                  neck: {
                                    joint:
                                      gaze === 'wrong-neck'
                                        ? 'chest'
                                        : gaze === 'absent-neck'
                                          ? 'missing-neck'
                                          : 'neck',
                                    limits:
                                      gaze === 'neck-wide'
                                        ? ([
                                            [-1.5, 1.5],
                                            [-1.5, 1.5],
                                            [0, 0]
                                          ] as const)
                                        : ([
                                            cornerTarget ? [-0.5, 0.5] : [-0.25, 0.25],
                                            cornerTarget ? [-0.1, 0.1] : [-0.32, 0.32],
                                            [0, 0]
                                          ] as const)
                                  }
                                })
                              }
                            }
                          }
                        : {})
                    }
                  ]
                }
              }),
          drops: invalid === 'duplicate' ? [drop, { ...drop, id: 'duplicate' }] : [drop],
          ...(invalid === 'water'
            ? { water: { angularSpeed: 1.44, size: [6, 4], level: 0, color: 'color.accent' } }
            : {
                contactFloor: {
                  id: 'finite-floor',
                  level: 0,
                  size: [6, 4],
                  wetness: {
                    radius: 0.31,
                    lifetimeSeconds: 0.42,
                    resolution: [28, 20],
                    dry: 'color.warning',
                    wet: 'color.accent'
                  }
                }
              }),
          contactSound: { asset: 'assets/contact.wav', gain: 0.7 }
        }
      )
      assert.deepEqual(received, [])
      await domain.prepare()
      const prop = o.scene.getObjectByName('supported-drop:sample')!
      const result = {
        domain,
        take,
        received,
        ...(held === 'no'
          ? {}
          : {
              movePalmDecoration() {
                const palm = o.scene.getObjectByName('support-actor:source')!.getObjectByName('handR')!.children[0]!
                assert.ok(palm && 'isMesh' in palm)
                palm.position.x += 0.42
              },
              recipientHead() {
                return o.scene.getObjectByName('support-actor:recipient')!.getObjectByName('head')!.quaternion.clone()
              },
              cornerTarget(seconds: number) {
                take.setFrame(at(seconds))
                const actor = o.scene.getObjectByName('support-actor:recipient')!
                const head = actor.getObjectByName('head')!
                const neck = actor.getObjectByName('neck')!
                neck.parent!.updateWorldMatrix(true, false)
                const local = (joint: typeof head, x: number, y: number) =>
                  new T.Matrix4().compose(
                    joint.position,
                    new T.Quaternion().setFromEuler(new T.Euler(x, y, 0, 'YXZ')),
                    joint.scale
                  )
                const world = neck
                  .parent!.matrixWorld.clone()
                  .multiply(local(neck, -0.5, -0.1))
                  .multiply(local(head, -0.1, -1))
                return new T.Vector3()
                  .setFromMatrixColumn(world, 2)
                  .normalize()
                  .add(new T.Vector3().setFromMatrixPosition(world))
                  .toArray()
              },
              readGaze(seconds: number) {
                take.setFrame(at(seconds))
                const actor = o.scene.getObjectByName('support-actor:recipient')!
                const head = actor.getObjectByName('head')!
                const neck = actor.getObjectByName('neck')!
                const chest = actor.getObjectByName('chest')!
                assert.equal(head.parent, neck)
                head.updateWorldMatrix(true, false)
                return {
                  gaze: take.gazeAt('recipient', at(seconds)),
                  head: head.quaternion.toArray(),
                  neck: neck.quaternion.toArray(),
                  chest: chest.quaternion.toArray(),
                  forward: new T.Vector3().setFromMatrixColumn(head.matrixWorld, 2).normalize().toArray()
                }
              }
            }),
        readSpray(seconds: number) {
          take.setFrame(at(seconds))
          const meshes = o.scene.children.filter(
            (object: { geometry?: { type: string } }) =>
              object instanceof T.InstancedMesh && object.geometry?.type === 'SphereGeometry'
          )
          const matrix = new T.Matrix4()
          return {
            hasWater: Boolean(o.scene.getObjectByName('water')),
            allocated: meshes.length,
            positions: meshes.flatMap((mesh: InstanceType<typeof T.InstancedMesh>) =>
              Array.from({ length: mesh.count }, (_, i) => {
                mesh.getMatrixAt(i, matrix)
                return new T.Vector3().setFromMatrixPosition(matrix).toArray()
              })
            )
          }
        },
        at(seconds: number) {
          take.setFrame(at(seconds))
          return { position: prop.position.toArray(), quaternion: prop.quaternion.toArray(), visible: prop.visible }
        }
      }
      scenes.push(result)
      return result
    } catch (error) {
      await domain.dispose()
      throw error
    }
  }
  const near = (actual: number, expected: number) =>
    assert.ok(Math.abs(actual - expected) < 2e-12, `${actual} ≠ ${expected}`)
  const expectPoint = (scene: Mounted, seconds: number, y: number, xOffset = -0.75) => {
    const row = scene.at(seconds)
    assert.equal(row.visible, true)
    near(row.position[0], xOffset + seconds)
    near(row.position[1], y)
    near(row.position[2], 0)
  }
  try {
    const handoff = await mount(undefined, -0.1, 24, undefined, 0.6, 'valid')
    const coldHandoff = await mount(undefined, -0.1, 60, undefined, 0.6, 'valid')
    for (const t of [0.25, 0.375, 0.5]) {
      const pose = handoff.at(t)
      const before = handoff.at(t - 1e-6)
      assert.ok(Math.hypot(...pose.position.map((v, i) => v - before.position[i]!)) < 1e-5)
      assert.ok(Math.hypot(...pose.quaternion.map((v, i) => v - before.quaternion[i]!)) < 1e-5)
      assert.deepEqual(handoff.at(t), pose)
      const compare = coldHandoff.at(t)
      pose.position.forEach((v, i) => near(v, compare.position[i]!))
      pose.quaternion.forEach((v, i) => near(v, compare.quaternion[i]!))
    }
    const looking = await mount(undefined, -0.1, 24, undefined, 0.6, 'valid', true)
    for (const t of [0.36, 0.375, 0.45, 0.5, 0.50001, 0.56, 0.375]) {
      assert.deepEqual(looking.at(t), handoff.at(t))
      const turn = looking.recipientHead!().angleTo(handoff.recipientHead!())
      if (t < 0.55) assert.ok(turn > 0.01 && turn < 0.12, String(turn))
      else near(turn, 0)
    }
    assert.deepEqual(looking.take.impacts, handoff.take.impacts)
    const twoJoint = await mount(undefined, -0.1, 24, undefined, 0.6, 'valid', 'neck')
    for (const t of [0.5, 0.36, 0.45, 0.5]) {
      const headOnly = looking.readGaze!(t)
      const rotated = twoJoint.readGaze!(t)
      assert.ok(rotated.gaze && headOnly.gaze)
      assert.equal(headOnly.gaze.joints, undefined)
      assert.deepEqual(headOnly.neck, [0, 0, 0, 1])
      assert.deepEqual(rotated.chest, headOnly.chest)
      assert.notDeepEqual(rotated.neck, headOnly.neck)
      assert.deepEqual(
        rotated.gaze.joints?.map(({ joint }) => joint),
        ['neck', 'head']
      )
      rotated.gaze.actualDirection.forEach((value, axis) => near(value, rotated.forward[axis]!))
      const receipt = rotated.gaze.joints!
      for (const [i, angles] of [rotated.neck, rotated.head].entries()) {
        const actual = new T.Euler().setFromQuaternion(new T.Quaternion().fromArray(angles), 'YXZ')
        ;[actual.x, actual.y, actual.z].forEach((angle, axis) => near(angle, receipt[i]!.applied[axis]!))
      }
      assert.ok(rotated.gaze.radians < headOnly.gaze.radians)
      assert.equal(rotated.gaze.satisfied, false)
      assert.deepEqual(twoJoint.at(t), handoff.at(t))
    }
    const reachable = await mount(undefined, -0.1, 24, undefined, 0.6, 'valid', 'neck-wide')
    const reached = reachable.readGaze!(0.375)
    assert.equal(reached.gaze?.satisfied, true, JSON.stringify(reached.gaze))
    assert.ok(reached.gaze!.radians < 1e-10)
    const targetAtBound = handoff.cornerTarget!(0.375)
    const corner = await mount(undefined, -0.1, 24, undefined, 0.6, 'valid', 'neck', targetAtBound)
    const atBound = corner.readGaze!(0.375)
    assert.equal(atBound.gaze?.satisfied, true, JSON.stringify(atBound.gaze))
    assert.ok(atBound.gaze!.radians < 1e-10)
    assert.deepEqual(corner.at(0.375), handoff.at(0.375))
    corner.readGaze!(0.9)
    assert.deepEqual(corner.readGaze!(0.375), atBound)
    const released = twoJoint.readGaze!(0.56)
    assert.equal(released.gaze, undefined)
    assert.deepEqual(released.neck, [0, 0, 0, 1])
    assert.deepEqual(released.head, [0, 0, 0, 1])
    assert.deepEqual(twoJoint.take.impacts, handoff.take.impacts)
    await assert.rejects(
      mount(undefined, -0.1, 24, undefined, 0.6, 'valid', 'wrong-neck'),
      /E_CHARACTER_GAZE.*adopted parent/
    )
    await assert.rejects(
      mount(undefined, -0.1, 24, undefined, 0.6, 'valid', 'absent-neck'),
      /E_CHARACTER_GAZE.*no adopted neck joint/
    )

    const receivedVelocity = (handoff.at(0.5).position[0] - handoff.at(0.49999).position[0]) / 0.00001
    const flightVelocity = (looking.at(0.50001).position[0] - looking.at(0.5).position[0]) / 0.00001
    assert.ok(Math.abs(flightVelocity - receivedVelocity) < 1e-5)
    const beforeDecoration = handoff.at(0.3)
    handoff.movePalmDecoration!()
    assert.deepEqual(handoff.at(0.3), beforeDecoration)
    assert.equal(handoff.take.impacts.length, 1)
    near(handoff.at(0.45).position[0] - handoff.at(0.4).position[0], -0.025)
    near(handoff.take.impacts[0]!.relativeVelocity[0], -0.5)
    await assert.rejects(mount(undefined, 0, 24, undefined, 0, 'missing'), /E_PROP_HAND.*absent/)
    const legacy = await mount()
    expectPoint(legacy, 1.25, releaseY - 0.5 * g * 0.75 ** 2)
    const onDryFloor = await mount(undefined, -0.75, 24, undefined, 0, 'no', false, undefined, true)
    const [contact] = onDryFloor.take.impacts
    assert.ok(contact && contact.surfaceId === 'finite-floor')
    assert.deepEqual(onDryFloor.take.impacts, legacy.take.impacts)
    const beforeBurst = onDryFloor.readSpray(contact.seconds - 0.001)
    const atBirth = onDryFloor.readSpray(contact.seconds)
    const flying = onDryFloor.readSpray(contact.seconds + 0.03125)
    const after = onDryFloor.readSpray(contact.seconds + 1)
    for (const sample of [beforeBurst, atBirth, flying, after]) {
      assert.equal(sample.hasWater, false)
      assert.equal(sample.allocated, 1, 'one adopted spray mesh owns the real event')
    }
    assert.deepEqual(beforeBurst.positions, [])
    assert.deepEqual(after.positions, [])
    assert.equal(atBirth.positions.length, 4)
    for (const position of atBirth.positions) {
      assert.deepEqual(position, contact.worldPoint.map(Math.fround))
    }
    assert.equal(flying.positions.length, 4)
    assert.ok(flying.positions.every((point) => point[1]! > contact.worldPoint[1]))
    assert.deepEqual(onDryFloor.readSpray(contact.seconds + 0.03125), flying)
    const missesFloor = await mount(undefined, 2.001, 24, undefined, 0, 'no', false, undefined, true)
    assert.deepEqual(missesFloor.take.impacts, [])
    assert.deepEqual(missesFloor.readSpray(1.03125), { hasWater: false, allocated: 0, positions: [] })

    const sequences = [2.5, 1.0625, 3.75, 0.75, 1, 1.125, 1.25, 2.125, 3.875]
    for (const e of [0, 0.5, 1]) {
      const scene = await mount(e)
      const cold = await mount(e, -0.75, 60)
      const events = scene.take.impacts.map((event: unknown) => domainContactSchema.parse(event))
      const [impact] = events
      assert.equal(events.length, 1)
      assert.deepEqual(events, legacy.take.impacts)
      near(impact!.seconds, strikeTime)
      assert.deepEqual(impact!.worldNormal, normal)
      near(impact!.relativeVelocity[0], 1)
      near(impact!.relativeVelocity[1], -impactSpeed)
      const out = cold.at(1.125)
      const phase = (t: number) =>
        t < 1
          ? releaseY - 0.5 * g * (t - 0.5) ** 2
          : t > 3.75
            ? -0.5 * g * (t - 3.75) ** 2
            : t < 1 + e
              ? e * impactSpeed * (t - 1) - 0.5 * g * (t - 1) ** 2
              : 0
      near(out.position[1], phase(1.125))
      for (const now of sequences) {
        expectPoint(scene, now, phase(now))
        expectPoint(cold, now, phase(now))
      }
      for (const now of [...sequences].reverse()) expectPoint(scene, now, phase(now))
      assert.deepEqual(scene.received, [events])
      assert.equal(scene.at(4.5).visible, false)
    }
    const edge = await mount(0, 2)
    assert.equal(edge.take.impacts.length, 1)
    expectPoint(edge, 1, 0, 2)
    expectPoint(edge, 1.125, -0.5 * g * 0.125 ** 2, 2)
    const miss = await mount(1, 2.001)
    assert.deepEqual(miss.take.impacts, [])
    expectPoint(miss, 1.125, releaseY - 0.5 * g * 0.625 ** 2, 2.001)
    const farSecond = await mount(1, 1.75)
    assert.equal(farSecond.take.impacts.length, 1)
    expectPoint(farSecond, 2.125, impactSpeed * 1.125 - 0.5 * g * 1.125 ** 2, 1.75)
    const spinning = await mount(0.5, 0, 24, undefined, 1)
    for (const seconds of [2.25, 1.25, 1, 1.5, 3.25]) {
      const actual = spinning.at(seconds).quaternion
      const expected = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), seconds).toArray()
      actual.forEach((value, i) => near(value, expected[i]!))
    }
    for (const invalid of [-1, 1.01, NaN]) await assert.rejects(mount(invalid), /E_PROP_RESTITUTION/)
    await assert.rejects(mount(0.5, 0, 24, 'water'), /E_PROP_RESTITUTION/)
    await assert.rejects(mount(1, 0, 24, 'duplicate'), /E_PROP_RESTITUTION/)
  } finally {
    await Promise.all(scenes.map(({ domain }) => domain.dispose()))
  }
})

test('supported drop rejects a floor phase that collapses on the source clock before publishing motion', () => {
  const world = new T.Group()
  const object = new T.Group()
  world.add(object)
  object.visible = false
  const make = (release: number, restitution: number, startX: number) =>
    prepareSupportedDrop(
      T,
      {
        id: 'test-prop',
        model: null,
        support: { instancePath: 'shot/test', objectId: 'carrier', resultName: 'landing' },
        offset: [0, 0, 0],
        fromSeconds: release - 1,
        releaseSeconds: release,
        toSeconds: release + 1,
        restitution
      },
      object,
      world,
      () => ({
        position: [startX, 0.25 * (1 + (0.25 / 2) * 9.81), 0],
        quaternion: [0, 0, 0, 1],
        worldVelocity: [1, -1, 0],
        worldAngularVelocity: [0, 1, 0]
      }),
      { scope: 'shot/test', surfaceId: 'floor', level: 0, size: [2, 2] }
    )
  // A genuine rebound followed by a landing, and a genuine supported slide
  // followed by edge exit, are both distinguishable at a normal origin.
  const bounce = make(4, 0.01, 0)
  assert.equal(bounce.waveSource.contacts[0]?.seconds, 4.25)
  bounce.prepareSeconds(4.25390625)()
  assert.ok(object.position.y > 0)
  bounce.prepareSeconds(4.28125)()
  assert.equal(object.position.y, 0)
  bounce.retire()
  const slide = make(4, 0, 0.74)
  slide.prepareSeconds(4.25390625)()
  assert.equal(object.position.y, 0)
  slide.prepareSeconds(4.28125)()
  assert.ok(object.position.y < 0)
  slide.retire()
  const position = object.position.toArray()
  for (const [restitution, x] of [
    [0.01, 0],
    [0, 0.74]
  ] as const)
    assert.throws(() => make(2 ** 48, restitution, x), /E_PROP_RESTITUTION: contact phase loses source-time precision/)
  assert.equal(object.visible, false)
  assert.deepEqual(object.position.toArray(), position)
  // True zero-duration support at the edge retains its existing semantics.
  const edge = make(2 ** 48, 0, 0.75)
  assert.equal(edge.waveSource.contacts.length, 1)
  edge.retire()
})
