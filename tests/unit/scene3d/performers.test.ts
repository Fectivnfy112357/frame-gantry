import test from 'node:test'
import { createDomainMount } from '../../../packages/engine/compiler/src/domain-mount.ts'
import assert from 'node:assert/strict'
import * as T from 'three'
import { deriveInstanceSeed } from '@framegantry/registry'
import { renderHostHtml } from '@framegantry/compiler'
import type { RenderPlan } from '@framegantry/schema'
import { bindCharacter, createCharacterMount } from '../../../packages/engine/scene3d/src/character/index.ts'
import {
  bindGroundCrowd,
  layoutCrowdRows,
  type CrowdRow
} from '../../../packages/engine/scene3d/src/character/crowd.ts'
import type { Vec3 } from '../../../packages/engine/scene3d/src/model-doc.ts'

const performers = createCharacterMount(T)
const character = bindCharacter(T)
const clockAt = (frame: number, fps = 30, validFrames = 100) => ({
  fps,
  projectSeconds: (60 + frame) / fps,
  instanceStartFrame: 60,
  localFrame: frame,
  validFrames
})
const spec = {
  instancePath: 'shot/test',
  clock: clockAt(0),
  water: { level: 0.4, id: 'basin', size: [100, 100] as const },
  seed: 67,
  skin: new T.MeshStandardMaterial(),
  hair: new T.MeshStandardMaterial(),
  trim: new T.MeshStandardMaterial(),
  outfits: [new T.MeshStandardMaterial(), new T.MeshStandardMaterial()]
}
const dive = { id: 'one', height: 1.74, launch: [-2, 2.2, 1] as Vec3, velocity: [2.2, 2.9, 0.5] as Vec3, takeoff: 9 }
type Group = ReturnType<typeof performers>
function snapshot(group: Group, f: number) {
  group.setFrame(clockAt(f))
  return (group.root.children as any[]).flatMap((obj) =>
    obj instanceof T.InstancedMesh ? Array.from(obj.instanceMatrix.array) : obj.position.toArray()
  )
}

test('两只手的真实网格末端与入水事件重合，改变跳台和起跳时刻后共同移动', () => {
  const a = performers({ ...spec, dives: [dive] })
  assert.equal(a.impacts.length, 1)
  const e = a.impacts[0]!
  assert.ok(!Number.isInteger(e.seconds * 30))
  assert.ok(e.relativeVelocity[1] < 0)
  a.setFrame(clockAt(e.seconds * 30))
  const point = new T.Vector3(...e.worldPoint)
  assert.ok(a.contacts[0]!.object.position.distanceTo(point) < 1e-6)
  const tips: Array<InstanceType<typeof T.Vector3>> = []
  for (const batch of a.root.children as any[]) {
    if (
      !(batch instanceof T.InstancedMesh) ||
      batch.material !== spec.skin ||
      !batch.geometry.isBufferGeometry ||
      batch.geometry.type !== 'SphereGeometry'
    )
      continue
    for (let i = 0; i < batch.count; i++) {
      const m = new T.Matrix4()
      batch.getMatrixAt(i, m)
      const tip = new T.Vector3(0, -1, 0).applyMatrix4(m)
      if (tip.distanceTo(point) < 0.045) tips.push(tip)
    }
  }
  assert.equal(tips.length, 2)
  assert.ok(tips[0]!.lerp(tips[1]!, 0.5).distanceTo(point) < 1e-5)
  const moved = performers({ ...spec, dives: [{ ...dive, launch: [2, 2.2, 1], takeoff: 13 }] })
  assert.ok(Math.abs(moved.impacts[0]!.seconds - e.seconds - 4 / 30) < 1e-7)
  assert.ok(Math.abs(moved.impacts[0]!.worldPoint[0] - e.worldPoint[0] - 4) < 1e-7)
  const doubled = performers({ ...spec, clock: clockAt(0, 60, 200), dives: [{ ...dive, takeoff: 18 }] })
  assert.ok(Math.abs(doubled.impacts[0]!.seconds - e.seconds) < 1e-7)
  assert.deepEqual(doubled.impacts[0]!.worldPoint, e.worldPoint)
})

test('the adopted dive publishes each real palm and toe velocity, but no invented derivative at the takeoff', () => {
  const check = (fps: number) => {
    const clock = (t: number) => clockAt(t * fps, fps, fps * 4)
    const group = performers({ ...spec, clock: clock(0), dives: [{ ...dive, takeoff: fps / 2 }] })
    const source = (t: number) => clock(t).projectSeconds - clock(0).projectSeconds
    function point(t: number) {
      group.setFrame(clock(t))
      return group.adoptedPoint(dive.id, source(t))
    }
    function read(t: number) {
      const marker = point(t)
      const adopted = group.adoptedCharacter(dive.id, source(t))!
      const palms = adopted.sample.endpoints.slice(0, 2)
      assert.deepEqual(
        palms.map(({ pointId }) => pointId),
        ['palmL', 'palmR']
      )
      assert.deepEqual(
        marker,
        palms[0]!.worldPoint.map((v, axis) => v / 2 + palms[1]!.worldPoint[axis]! / 2)
      )
      assert.equal(adopted.sample.objectId, adopted.root.objectId)
      return adopted
    }
    const moving = read(0.75)
    assert.equal(moving.phase, 'flight')
    assert.deepEqual(
      moving.sample.endpoints.map(({ pointId }) => pointId),
      ['palmL', 'palmR', 'toeL', 'toeR']
    )
    assert.ok(
      new T.Vector3(...moving.root.worldVelocity).distanceTo(
        new T.Vector3(dive.velocity[0], dive.velocity[1] - 9.81 * 0.25, dive.velocity[2])
      ) < 1e-12
    )
    assert.notDeepEqual(moving.sample.endpoints[0]!.worldVelocity, moving.root.worldVelocity)
    const dt = 0.00001
    const before = read(0.75 - dt),
      after = read(0.75 + dt)
    for (const [i, endpoint] of moving.sample.endpoints.entries()) {
      const a = new T.Vector3(...before.sample.endpoints[i]!.worldPoint)
      const b = new T.Vector3(...after.sample.endpoints[i]!.worldPoint)
      assert.ok(
        b
          .sub(a)
          .multiplyScalar(1 / (2 * dt))
          .distanceTo(new T.Vector3(...endpoint.worldVelocity)) < 1e-7
      )
    }
    assert.equal(read(0.25).phase, 'prelaunch')
    assert.deepEqual(read(0.75), moving)
    const marker = point(0.5)
    assert.equal(group.adoptedCharacter(dive.id, source(0.5)), null)
    // The same output remains valid at a velocity kink, and is not a second
    // read of the mutable ripple/contact marker.
    group.contacts[0]!.object.position.x += 5
    assert.deepEqual(group.adoptedPoint(dive.id, source(0.5)), marker)
    const event = group.impacts[0]!
    const entry = read(event.seconds)
    const average = entry.sample.endpoints[0]!.worldVelocity.map(
      (v, axis) => v / 2 + entry.sample.endpoints[1]!.worldVelocity[axis]! / 2
    ) as Vec3
    assert.ok(new T.Vector3(...event.relativeVelocity).distanceTo(new T.Vector3(...average)) < 1e-12)
    group.root.scale.y = 0.8
    assert.equal(group.adoptedCharacter(dive.id, source(event.seconds)), null)
    return moving
  }
  assert.deepEqual(check(24), check(60))
})

test('character mount dive clip boundaries preserve drawn joints and palm contact under cold and reverse seeks', () => {
  const at = (fps: number) => {
    const group = performers({ ...spec, clock: clockAt(0, fps, 4 * fps), dives: [{ ...dive, takeoff: 0.6 * fps }] })
    return {
      impact: group.impacts[0]!,
      read(seconds: number) {
        group.setFrame(clockAt(seconds * fps, fps, 4 * fps))
        return (group.root.children as InstanceType<typeof T.Object3D>[]).flatMap((item) =>
          item instanceof T.InstancedMesh ? Array.from(item.instanceMatrix.array) : item.position.toArray()
        )
      }
    }
  }
  const a = at(24)
  const b = at(60)
  const close = (x: readonly number[], y: readonly number[], limit: number) => {
    assert.equal(x.length, y.length)
    assert.ok(x.every((v, i) => Math.abs(v - y[i]!) <= limit))
  }
  assert.deepEqual(a.impact.worldPoint, b.impact.worldPoint)
  const times = [0.1, 0.22, 0.6, 0.78, a.impact.seconds, 2.7]
  const cold = times.map((seconds) => at(24).read(seconds))
  for (const i of [5, 1, 4, 0, 3, 2]) {
    const t = times[i]!
    assert.deepEqual(a.read(t), cold[i])
    close(b.read(t), cold[i]!, 1e-6)
    close(a.read(t - 0.000001), a.read(t + 0.000001), 0.0002)
  }
})

test('最终双掌速度来自当前关节与主动旋转，不能把根速度或屏幕采样差当作接触速度', () => {
  const inputs = { ...dive, height: 1.81, launch: [0, 0.42, 0] as Vec3, velocity: [0.8, 2.2, 2.4] as Vec3 }
  for (const seed of [5, 123]) {
    const a = performers({ ...spec, water: { ...spec.water, level: 0 }, seed, dives: [inputs] })
    const event = a.impacts[0]!
    assert.ok(event)
    const span = 0.00001
    a.setFrame(clockAt((event.seconds - span) * 30))
    const before = a.contacts[0]!.object.position.clone()
    a.setFrame(clockAt((event.seconds + span) * 30))
    const after = a.contacts[0]!.object.position.clone()
    const secant = after.sub(before).multiplyScalar(0.5 / span)
    assert.ok(secant.distanceTo(new T.Vector3(...event.relativeVelocity)) < 1e-6)
    const t = event.seconds - inputs.takeoff / 30
    const ballistic = new T.Vector3(inputs.velocity[0], inputs.velocity[1] - 9.81 * t, inputs.velocity[2])
    assert.ok(ballistic.distanceTo(new T.Vector3(...event.relativeVelocity)) > 0.3)
  }
})

test('角色采样使用宿主的非零起点与分数帧时钟', () => {
  const clock = { fps: 30, projectSeconds: 2, instanceStartFrame: 60, localFrame: 0, validFrames: 100 }
  const group = performers({ ...spec, clock, dives: [dive] })
  group.setFrame({ ...clock, projectSeconds: 2.05, localFrame: 1.5 })
  const position = group.contacts[0]!.object.position.clone()
  group.setFrame({ ...clock, projectSeconds: 2.1, localFrame: 3 })
  group.setFrame({ ...clock, projectSeconds: 2.05, localFrame: 1.5 })
  assert.deepEqual(group.contacts[0]!.object.position.toArray(), position.toArray())
})

test('同位两人各自触发一次入水，岸边演员和镜头外事件不触发', () => {
  const group = performers({
    ...spec,
    dives: [dive, { ...dive, id: 'two' }, { ...dive, id: 'later', takeoff: 200 }],
    spectators: [{ from: [-1, 1, 1], to: [2, 1, 1], count: 2, facing: 1, walk: 1 }]
  })
  assert.deepEqual(
    group.impacts.map((e) => e.subjectId),
    ['one', 'two']
  )
  assert.equal(group.contacts.length, 3)
  assert.throws(() => performers({ ...spec, dives: [dive, dive] }), /E_PERFORMER_ID/)
  assert.throws(() => performers({ ...spec, dives: [{ ...dive, launch: [0, -1, 0] }] }), /E_DIVE_LAUNCH/)
})

test('两个角色实例含同名对象时事件和采样状态互不串扰', () => {
  const a = performers({ ...spec, dives: [dive] })
  const b = performers({ ...spec, dives: [{ ...dive, launch: [2, 2.2, 1] }] })
  const eventA = a.impacts[0]!
  const eventB = b.impacts[0]!
  assert.equal(eventA.subjectId, eventB.subjectId)
  assert.ok(Math.abs(eventB.worldPoint[0] - eventA.worldPoint[0] - 4) < 1e-7)
  a.setFrame(clockAt(eventA.seconds * 30))
  const before = a.contacts[0]!.object.position.toArray()
  b.setFrame(clockAt(eventB.seconds * 30))
  assert.deepEqual(a.contacts[0]!.object.position.toArray(), before)
  assert.notDeepEqual(b.contacts[0]!.object.position.toArray(), before)
})

test('自由泳与蛙泳四肢不同，同一条路线重建位置和尾迹，逆序定位不受上一帧影响', () => {
  const swim = { id: 'moving', from: [0, 0.4, 2] as Vec3, to: [1, 0.4, 4] as Vec3 }
  const first = performers({ ...spec, swimmers: [swim] })
  const second = performers({ ...spec, swimmers: [{ ...swim, stroke: 'breast' }] })
  assert.deepEqual(first.impacts, [])
  assert.deepEqual(first.wakes, second.wakes)
  assert.ok(first.wakes.length > 1)
  for (const entry of first.wakes) {
    first.setFrame(clockAt(entry.seconds * 30))
    assert.deepEqual(first.contacts[0]!.object.position.toArray(), entry.worldPoint)
  }
  const pose = snapshot(first, 19.5)
  assert.notDeepEqual(snapshot(second, 19.5), pose)
  assert.notDeepEqual(snapshot(first, 86), pose)
  assert.deepEqual(snapshot(first, 19.5), pose)
  assert.throws(() => first.setFrame(clockAt(NaN)), /E_TIME_/)
})

test('群体按共享材质与几何实例化，显式种子在逐帧与随机定位间重建同一姿态', () => {
  const row = { from: [-3, 1, 1] as Vec3, to: [6, 1, 1] as Vec3, count: 6, walk: 0.7, facing: 0 }
  const cast = {
    ...spec,
    spectators: [row, { ...row, sit: true, from: [-3, 2, 2] as Vec3, to: [6, 2, 2] as Vec3 }],
    dives: [dive]
  }
  const a = performers(cast)
  const b = performers(cast)
  const ordered = new Map<number, number[]>()
  for (let f = 0; f < 72; f++) ordered.set(f, snapshot(a, f))
  for (const f of [34, 0, 71, 7, 18, 35, 34]) {
    const actual = snapshot(b, f)
    assert.ok(actual.every(Number.isFinite))
    assert.deepEqual(actual, ordered.get(f))
  }
  assert.notDeepEqual(snapshot(performers({ ...cast, seed: 8 }), 7), ordered.get(7))
  const meshes = (a.root.children as any[]).filter((o) => o instanceof T.InstancedMesh)
  assert.ok(meshes.length < 24)
  assert.ok(meshes.reduce((n, o) => n + o.count, 0) > 300)
  assert.throws(() => performers({ ...cast, spectators: [{ ...row, count: -1 }] }), /E_CAST_ROW/)
})

test('对角栈道上组间留空、伙伴相向，双向步行不超出横向和纵向边界', () => {
  const row = {
    from: [-2, 1, -1] as Vec3,
    to: [16, 1, 23] as Vec3,
    count: 18,
    walk: 0.38,
    facing: Math.atan2(-0.8, 0.6)
  }
  const build = (row: CrowdRow) => {
    const records = layoutCrowdRows(T, spec.seed, [row])
    const group = character.crowd(
      records.map(({ appearanceKey, garment, ...motion }) => ({
        ...motion,
        label: appearanceKey,
        seed: spec.seed,
        height: 1.7,
        skin: spec.skin,
        outfit: spec.outfits[0]!,
        bottoms: spec.outfits[Math.floor(garment * spec.outfits.length)]
      }))
    )
    return { records, group }
  }
  const { records, group } = build({ ...row, spread: 0.38 })
  assert.equal(records.length, row.count)
  assert.ok(records.some((a) => a.path && a.path[1]![0] < 0))
  assert.ok(records.some((a) => a.path && a.path[1]![0] > 0))
  assert.ok(
    records.some((a, i) => a.facing! > row.facing + 0.9 && (records[i + 1]?.facing ?? row.facing) < row.facing - 0.9)
  )
  const origin = new T.Vector3(...row.from)
  const lateral = () =>
    group.root.children.map((g: any) =>
      g.position
        .clone()
        .sub(origin)
        .dot(new T.Vector3(-0.8, 0, 0.6))
    )
  const offsets = lateral()
  assert.ok(Math.max(...offsets) - Math.min(...offsets) > 0.35)
  for (const f of [0, 71, 9, 43, 18]) {
    group.setTime(f / 30)
    const distances = group.root.children.map((g: any) =>
      g.position
        .clone()
        .sub(origin)
        .dot(new T.Vector3(0.6, 0, 0.8))
    )
    for (const [i, offset] of lateral().entries()) {
      assert.ok(Math.abs(offset) <= 0.38)
      assert.ok(Math.abs(offset - offsets[i]) < 1e-6)
      assert.ok(distances[i] >= 0 && distances[i] <= 30)
      if (i) assert.ok(distances[i] - distances[i - 1] > 0.63)
    }
  }
  const plain = build(row)
  assert.ok(
    plain.group.root.children.every(
      (actor: any) =>
        Math.abs(
          actor.position
            .clone()
            .sub(origin)
            .dot(new T.Vector3(-0.8, 0, 0.6))
        ) < 1e-6
    )
  )
  assert.throws(() => build({ ...row, spread: -1 }), /E_CAST_ROW/)
})

test('coincident standing and sitting rows keep actor identities and bone phase across order and count edits', () => {
  const walk = { from: [0, 0, 0] as Vec3, to: [10, 0, 0] as Vec3, count: 4, facing: 0, walk: 1 }
  const sit = { ...walk, sit: true }
  const added = { ...walk, from: [0, 0, 1] as Vec3, to: [10, 0, 1] as Vec3 }
  const at = (rows: readonly CrowdRow[]) => {
    const members = layoutCrowdRows(T, spec.seed, rows)
    const group = bindGroundCrowd(
      T,
      members.map(({ appearanceKey, garment, ...motion }) => ({
        ...motion,
        label: appearanceKey,
        seed: spec.seed,
        height: 1.72,
        skin: spec.skin,
        outfit: spec.outfits[0]!,
        bottoms: spec.outfits[Math.floor(garment * spec.outfits.length)]
      })),
      members.map(({ memberId }) => memberId)
    )
    // Capacity changes placement and may shorten the path; check the initial phase, before time runs along that path.
    group.setTime(0)
    group.root.updateMatrixWorld(true)
    return new Map(
      (group.root.children as InstanceType<typeof T.Object3D>[]).map(
        (actor, i) =>
          [
            actor.name,
            {
              pose: members[i]!.pose,
              seedKey: members[i]!.appearanceKey,
              rotation: actor.getObjectByName('chest')!.quaternion.toArray(),
              length: actor
                .getObjectByName('thighL')!
                .getWorldPosition(new T.Vector3())
                .distanceTo(actor.getObjectByName('kneeL')!.getWorldPosition(new T.Vector3()))
            }
          ] as const
      )
    )
  }
  const original = at([walk, sit])
  assert.equal(original.size, 8)
  const beforeOverlap = at([walk])
  assert.equal(beforeOverlap.size, 4)
  for (const [id, actor] of beforeOverlap) assert.deepEqual(original.get(id), actor)
  assert.equal([...original.values()].filter(({ pose }) => pose === 'sit').length, 4)
  for (const [id, actor] of at([sit, walk])) assert.deepEqual(actor, original.get(id))
  const changed = at([sit, added, { ...walk, count: 5 }])
  for (const [id, actor] of original) {
    const same = changed.get(id)!
    assert.equal(same.seedKey, actor.seedKey)
    assert.equal(same.pose, actor.pose)
    assert.ok(Math.abs(same.length - actor.length) < 1e-12)
    assert.deepEqual(same.rotation, actor.rotation)
  }
  assert.equal(at([sit, sit]).size, 8, 'exact anonymous twins remain interchangeable, not duplicated IDs')
})

test('角色身高、触水时间和位置不受无关输入影响，自身种子变化生效', async () => {
  const role = {
    ...spec,
    clock: clockAt(0, 24, 96),
    water: { ...spec.water, level: 0 },
    seed: deriveInstanceSeed(42, 'shot/athlete')
  }
  const clothing = new T.MeshStandardMaterial()
  const otherClothing = new T.MeshStandardMaterial({ color: '#ff0000' })
  const athlete = {
    id: 'athlete',
    outfit: clothing,
    launch: [0, 2, 0] as Vec3,
    velocity: [2, 3, 0] as Vec3,
    takeoff: 0
  }
  const other = { ...athlete, outfit: spec.outfits[1], id: 'other', launch: [1.2, 2, 0] as Vec3 }
  const row = { from: [-5, 1, 1] as Vec3, to: [5, 1, 1] as Vec3, count: 1, facing: 0 }
  const read = (group: Group, material: InstanceType<typeof T.Material>) => {
    const impact = group.impacts.find((e) => e.subjectId === 'athlete')
    assert.ok(impact)
    // 可见躯干的实例矩阵包含模型身高缩放；不用生产状态暴露测试字段。
    const lengths: number[] = []
    for (const mesh of group.root.children as any[]) {
      if (!(mesh instanceof T.InstancedMesh) || mesh.material !== material || mesh.geometry.type !== 'CylinderGeometry')
        continue
      const matrix = new T.Matrix4()
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix)
        lengths.push(new T.Vector3().setFromMatrixScale(matrix).y)
      }
    }
    assert.ok(lengths.length)
    return { impact, height: (Math.max(...lengths) * 1.74) / 0.425 }
  }
  const base = read(performers({ ...role, dives: [athlete] }), clothing)
  assert.ok(base.height > 1.5 && base.height < 1.86)
  const variants = [
    [performers({ ...role, dives: [other, athlete] }), clothing],
    [performers({ ...role, dives: [athlete, other] }), clothing],
    [performers({ ...role, dives: [athlete], spectators: [row] }), clothing],
    [performers({ ...role, dives: [athlete], spectators: [{ ...row, count: 5 }] }), clothing],
    [performers({ ...role, dives: [{ ...athlete, outfit: otherClothing }] }), otherClothing]
  ] as const
  for (const [variant, material] of variants) {
    const current = read(variant, material)
    assert.equal(current.height, base.height)
    assert.equal(current.impact.seconds, base.impact.seconds)
    assert.deepEqual(current.impact.worldPoint, base.impact.worldPoint)
  }
  // 通过实例种子派生入口构造两实例；只改变另一个实例的种子。
  const withOtherInstance = (otherSeed: number) => {
    performers({ ...role, seed: otherSeed, dives: [other] })
    return read(performers({ ...role, dives: [athlete] }), clothing)
  }
  const firstOther = withOtherInstance(deriveInstanceSeed(42, 'shot/other'))
  const changedOther = withOtherInstance(deriveInstanceSeed(43, 'shot/other'))
  assert.deepEqual(changedOther, firstOther)
  assert.deepEqual(firstOther, base)
  // 经编译宿主 mount 注入两实例种子，只改变不相干实例。
  const fromHost = async (otherSeed: number, targetSeed = role.seed) => {
    const plan = {
      fps: 24,
      durationFrames: 144,
      compositionId: 'seed',
      compositionWidth: 320,
      compositionHeight: 240,
      outputWidth: 320,
      outputHeight: 240,
      components: [],
      assets: [],
      gates: [],
      thresholds: {},
      cuts: [],
      expectedBlack: [],
      frameAttribution: {},
      roundingLog: [],
      envDrift: false,
      encodeSpec: {},
      seed: 42,
      renderMode: 'standard',
      reproStrategy: 'none'
    } as unknown as RenderPlan
    const common = {
      componentId: 'actor',
      globalName: '__actor',
      startFrame: 24,
      endFrame: 120,
      slots: {},
      allowedTokens: [],
      layer: 1
    }
    const html = renderHostHtml({
      plan,
      scriptFiles: [],
      extraCss: '',
      instances: [
        { ...common, instancePath: 'shot/athlete', instanceSeed: targetSeed, slots: { actor: 'athlete' } },
        { ...common, instancePath: 'shot/other', instanceSeed: otherSeed, slots: { actor: 'other' } }
      ]
    })
    const roots = [
      { id: '__inst_0', style: {} },
      { id: '__inst_1', style: {} }
    ]
    let observed: ReturnType<typeof read> | undefined
    const win = {
      __actor: {
        mount(state: any, options: any) {
          const target = options.slots.actor === 'athlete'
          assert.equal(options.instancePath, target ? 'shot/athlete' : 'shot/other')
          state.cast = performers({
            ...role,
            instancePath: options.instancePath,
            clock: options.clock,
            seed: options.instanceSeed,
            dives: [target ? athlete : other]
          })
        },
        drawAt(ctx: any) {
          ctx.el.cast.setFrame(ctx.clock)
          if (ctx.slots.actor === 'athlete') observed = read(ctx.el.cast, clothing)
        }
      },
      __renderSdkDomainMount: { createDomainMount },
      __renderSdkPrimitives: { createPagePrimitives: () => ({ ns: {} }) }
    } as Record<string, any>
    let frame = 0
    let update = () => {}
    const gsap = {
      timeline({ onUpdate }: { onUpdate: () => void }) {
        update = onUpdate
        return { time: () => frame / 24, to() {} }
      }
    }
    const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'))
    new Function('window', 'document', 'console', 'gsap', script)(
      win,
      { getElementById: (id: string) => roots.find((r) => r.id === id) },
      { info() {}, error() {} },
      gsap
    )
    await win.__ready
    frame = 24
    update()
    assert.ok(observed)
    return observed
  }
  const otherSeed = deriveInstanceSeed(42, 'shot/other')
  const hostBase = await fromHost(otherSeed)
  assert.deepEqual(await fromHost(deriveInstanceSeed(43, 'shot/other')), hostBase)
  const hostReseeded = await fromHost(otherSeed, deriveInstanceSeed(43, 'shot/athlete'))
  assert.notEqual(hostReseeded.height, hostBase.height)
  assert.notEqual(hostReseeded.impact.seconds, hostBase.impact.seconds)
  const reseeded = read(
    performers({ ...role, seed: deriveInstanceSeed(43, 'shot/athlete'), dives: [athlete] }),
    clothing
  )
  assert.notEqual(reseeded.height, base.height)
  assert.notEqual(reseeded.impact.seconds, base.impact.seconds)
  const tall = read(performers({ ...role, dives: [{ ...athlete, height: 1.8 }] }), clothing)
  assert.ok(Math.abs(tall.height - 1.8) < 1e-6)
  const scale = 1.8 / 1.74
  const launchHeight = 2 + 0.89 * scale
  const flight = (3 + Math.sqrt(9 + 2 * 9.81 * launchHeight)) / 9.81
  const t = tall.impact.seconds
  const angle = Math.PI * 0.91 * Math.min(1, t / (flight * 0.88))
  const span = (0.43 + (0.3 + 0.314 + 0.076) * Math.cos(0.24)) * scale
  assert.ok(Math.abs(launchHeight + 3 * t - (9.81 * t ** 2) / 2 + span * Math.cos(angle)) < 1e-12)
  assert.ok(Math.abs(tall.impact.worldPoint[0] - (2 * t + span * Math.sin(angle))) < 1e-12)
  assert.notEqual(tall.impact.seconds, base.impact.seconds)
})

test('同一秒的尾迹数与位置不随 24、25、30、60、120 fps 变化', () => {
  const swim = { id: 'moving', from: [0, 0.4, 2] as Vec3, to: [1, 0.4, 4] as Vec3 }
  const samples = [24, 25, 30, 60, 120].map(
    (fps) => performers({ ...spec, clock: clockAt(0, fps, fps * 4 + 1), swimmers: [swim] }).wakes
  )
  for (const entries of samples) {
    assert.equal(entries.length, samples[0]!.length, 'wake count at the same seconds')
    for (const [i, entry] of entries.entries()) {
      const want = samples[0]![i]!.worldPoint
      for (const [axis, value] of entry.worldPoint.entries()) {
        assert.ok(Math.abs(value - want[axis]!) < 1e-12, 'wake ' + i + ' position at the same seconds')
      }
    }
  }
})

test('解析手轨迹跨越真实片尾时不提前发布入水，延长片段后共享同一根与速度', () => {
  const nearFence = { ...dive, launch: [0, 6.702825, 0] as Vec3, velocity: [1, 3, 0] as Vec3, takeoff: 0 }
  const short = performers({
    ...spec,
    water: { ...spec.water, level: 0 },
    clock: clockAt(0, 24, 36),
    dives: [nearFence]
  })
  short.setFrame(clockAt(35.999999, 24, 36))
  assert.ok(short.contacts[0]!.object.position.y > 0, 'the analytic hand is still above water')
  assert.deepEqual(short.impacts, [])
  const span = 0.43 + (0.3 + 0.314 + 0.076) * Math.cos(0.24)
  const height = (t: number) => 6.702825 + 0.89 + 3 * t - (9.81 * t * t) / 2 + span * Math.cos(Math.PI * 0.91)
  // This root is after rotation stops; quadratic and derivative are independent of the solver.
  const exact = (3 + Math.sqrt(3 ** 2 + 2 * 9.81 * height(0))) / 9.81
  assert.ok(exact > 1.5 && exact < 1.50001)
  for (const fps of [24, 60]) {
    const long = performers({
      ...spec,
      water: { ...spec.water, level: 0 },
      clock: clockAt(0, fps, 2 * fps),
      dives: [nearFence]
    })
    assert.equal(long.impacts.length, 1)
    const event = long.impacts[0]!
    assert.ok(Math.abs(event.seconds - exact) < 1e-12)
    assert.ok(Math.abs(event.relativeVelocity[1] - (3 - 9.81 * exact)) < 1e-12)
    assert.equal(event.crossingIndex, 0)
    assert.equal(long.waveSources.at(-1)!.source.isInitialOverlap(event), false)
    long.setFrame(clockAt(event.seconds * fps, fps, 2 * fps))
    assert.ok(long.contacts[0]!.object.position.distanceTo(new T.Vector3(...event.worldPoint)) < 1e-10)
  }
})

test('静止水域按实际尺寸接纳跳水事件，不夹取域外落点', () => {
  const { x, z } = { x: 4, z: 0 }
  const offCenter = {
    ...dive,
    launch: [x, 2, z] as [number, number, number],
    velocity: [0, 2, 0] as [number, number, number]
  }
  const cast = { ...spec, water: { ...spec.water, level: 0 }, dives: [offCenter] }
  const outside = performers({ ...cast, water: { ...cast.water, size: [4, 8] } })
  const inside = performers({ ...cast, water: { ...cast.water, size: [12, 8] } })
  assert.equal(outside.impacts.length, 0)
  assert.deepEqual(
    outside.waveSources.flatMap((s) => s.contacts),
    []
  )
  assert.equal(inside.impacts.length, 1)
  assert.ok(inside.impacts[0]!.worldPoint[0] >= 3)
  const atEdge = performers({
    ...cast,
    water: { ...cast.water, size: [2 * Math.abs(inside.impacts[0]!.worldPoint[0]), 8] }
  })
  assert.deepEqual(atEdge.impacts, inside.impacts)
})

test('moving and turning carriers keep actual soles locked across replay and reject incomplete stance frames', () => {
  const anchorFor = (objectId: string, seconds: number) => {
    const first = objectId === 'ramp'
    const spin = first ? Math.PI : -Math.PI
    const yaw = spin * seconds
    const offset = first ? 0.7 : -0.45
    const x = Math.cos(yaw) * offset
    const z = -Math.sin(yaw) * offset
    const yawRotation = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), yaw)
    const tiltRotation = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), first ? -0.25 : 0.32)
    return {
      position: [(first ? 2 + seconds : -3 - seconds) + x, (first ? 0.3 : 1.1) + seconds * 0.2, z] as Vec3,
      quaternion: yawRotation.multiply(tiltRotation).toArray(),
      worldVelocity: [(first ? 1 : -1) + spin * z, 0.2, -spin * x] as Vec3,
      worldAngularVelocity: [0, spin, 0] as Vec3
    }
  }
  let unavailable = false
  const casts = [24, 60].map((fps) => {
    const clock = (t: number) => clockAt(t * fps, fps, fps * 2)
    const group = performers(
      {
        ...spec,
        clock: clock(0),
        stances: ['ramp', 'lift'].map((objectId, i) => ({
          id: objectId,
          height: i ? 1.93 : 1.56,
          support: { instancePath: 'shot/test', objectId, resultName: 'foot' },
          fromSeconds: 0.25,
          toSeconds: 0.75,
          foot: i ? ('right' as const) : ('left' as const),
          pelvis: [0.66, 0.04],
          ...(i
            ? {}
            : {
                gaze: {
                  target: { instancePath: 'shot/test', objectId: 'moving-look', resultName: 'point' },
                  window: [0.3, 0.625],
                  rig: {
                    head: [
                      [-0.1, 0.1],
                      [-0.18, 0.18],
                      [-0.02, 0.02]
                    ]
                  }
                }
              })
        }))
      },
      (ref) => (t) => {
        if (ref.objectId === 'moving-look') return { ...anchorFor('ramp', t), position: [9 + t, 5, 3] }
        if (unavailable && ref.objectId === 'lift') throw Error('support snapshot unavailable')
        return anchorFor(ref.objectId, t)
      }
    )
    const read = (t: number) =>
      group.root.children
        .filter((node: any) => node.name.startsWith('support-actor:'))
        .map((body: any) => {
          const id = body.name.split(':')[1]
          const marker = group.root.getObjectByName('support-endpoint:' + id)
          const foot = body.getObjectByName(id === 'ramp' ? 'footL' : 'footR')
          const shoe = foot.children[0]
          const sole = foot.localToWorld(new T.Vector3(0, shoe.position.y - shoe.scale.y, shoe.position.z))
          const bound = new T.Vector3(...anchorFor(id, t).position)
          return { body, marker, sole, bound }
        })
    assert.ok(read(0).every(({ body, marker }: any) => !body.visible && !marker.visible))
    group.setFrame(clock(0.5))
    const half = read(0.5).map(({ body, marker, sole, bound }: any) => {
      const id = body.name.split(':')[1]
      const sourceSeconds = clock(0.5).projectSeconds - clock(0).projectSeconds
      const physical = anchorFor(id, 0.5)
      const adopted = group.adoptedCharacter(id, sourceSeconds)!
      const actual = adopted.sample.endpoints[0]!
      const foot = body.getObjectByName(id === 'ramp' ? 'footL' : 'footR')
      assert.equal(adopted.phase, 'planted')
      if (id === 'ramp') {
        const head = body.getObjectByName('head')
        const applied = new T.Euler().setFromQuaternion(head.quaternion, 'YXZ')
        assert.ok(Math.abs(applied.x) <= 0.1000000001 && Math.abs(applied.y) <= 0.1800000001)
        const center = head.getWorldPosition(new T.Vector3())
        const arrived = new T.Vector3(0, 0, 1).applyMatrix4(head.matrixWorld).sub(center).normalize()
        const desired = new T.Vector3(9.5, 5, 3).sub(center).normalize()
        assert.ok(adopted.gaze && !adopted.gaze.satisfied)
        assert.deepEqual(adopted.gaze.target, [9.5, 5, 3])
        assert.ok(adopted.gaze.axisResidual.some((delta) => delta !== 0))
        assert.ok(Math.abs(adopted.gaze.radians - arrived.angleTo(desired)) < 1e-12)
        assert.ok(adopted.residuals[0]!.distance < 1e-12)
      } else assert.equal(adopted.gaze, undefined)
      assert.equal(adopted.sample.objectId, id)
      assert.equal(adopted.sample.seconds, 0.5)
      assert.ok(new T.Vector3(...actual.worldVelocity).distanceTo(new T.Vector3(...physical.worldVelocity)) < 1e-12)
      assert.notDeepEqual(adopted.root.worldVelocity, actual.worldVelocity)
      assert.deepEqual(actual.worldPoint, sole.toArray())
      const freeSide = id === 'ramp' ? 'R' : 'L'
      const freeToe = adopted.sample.endpoints.find(({ pointId }) => pointId === 'toe' + freeSide)!
      const free = body.getObjectByName('foot' + freeSide)
      const freeShoe = free.children[0]
      const freeWorld = free.localToWorld(new T.Vector3(0, freeShoe.position.y - freeShoe.scale.y, freeShoe.position.z))
      assert.deepEqual(freeToe.worldPoint, freeWorld.toArray())
      const freeOffset = freeWorld.sub(new T.Vector3(...physical.position))
      const freeVelocity = new T.Vector3(...physical.worldAngularVelocity)
        .cross(freeOffset)
        .add(new T.Vector3(...physical.worldVelocity))
      assert.ok(new T.Vector3(...freeToe.worldVelocity).distanceTo(freeVelocity) < 1e-12)
      for (const side of ['L', 'R']) {
        const receipt = adopted.sample.endpoints.find((sample) => sample.pointId === 'palm' + side)!
        const hand = body.getObjectByName('hand' + side)
        const point = hand.localToWorld(new T.Vector3(0, hand.children[0].position.y, 0))
        assert.deepEqual(receipt.worldPoint, point.toArray())
        // Independent carrier-anchor lever, not a copy of the root velocity.
        const dx = point.x - physical.position[0]
        const dz = point.z - physical.position[2]
        const spin = physical.worldAngularVelocity[1]
        const [vx, vy, vz] = physical.worldVelocity
        assert.ok(
          new T.Vector3(...receipt.worldVelocity).distanceTo(new T.Vector3(vx + spin * dz, vy, vz - spin * dx)) < 1e-12
        )
      }
      const joint = adopted.sample.joints.find(({ jointId }) => jointId === foot.name)!
      assert.deepEqual(joint.localPosition, foot.position.toArray())
      assert.deepEqual(joint.localRotation, foot.quaternion.toArray())
      assert.throws(() => group.adoptedPoint(id, 0.51), /E_CHARACTER_SAMPLE_TIME/)
      assert.deepEqual(group.adoptedPoint(id, sourceSeconds), actual.worldPoint)
      const original = foot.quaternion.clone()
      foot.rotateX(0.15)
      assert.throws(() => group.adoptedPoint(id, sourceSeconds), /E_CHARACTER_SAMPLE_STALE/)
      foot.quaternion.copy(original)
      assert.ok(body.visible && marker.visible)
      assert.ok(sole.distanceTo(bound) < 1e-12)
      assert.ok(marker.position.distanceTo(sole) < 1e-12)
      const expected = body.name.endsWith(':ramp') ? [2.5, 0.4, -0.7] : [-3.5, 1.2, -0.45]
      assert.ok(sole.distanceTo(new T.Vector3(...expected)) < 1e-12)
      return { root: body.position.toArray(), sole: sole.toArray() }
    })
    unavailable = true
    assert.throws(() => group.setFrame(clock(0.6)), /snapshot unavailable/)
    for (const [i, { body }] of read(0.5).entries()) assert.deepEqual(body.position.toArray(), half[i]!.root)
    unavailable = false
    group.setFrame(clock(0.375))
    assert.deepEqual(group.adoptedCharacter('ramp', 0.375)?.gaze?.target, [9.375, 5, 3])
    group.setFrame(clock(0.625))
    assert.equal(group.adoptedCharacter('ramp', 0.625)?.gaze, undefined)
    assert.deepEqual(
      group.root.getObjectByName('support-actor:ramp')!.getObjectByName('head')!.quaternion.toArray(),
      [0, 0, 0, 1]
    )
    group.setFrame(clock(0.75))
    assert.equal(group.adoptedCharacter('ramp', 0.75), null)
    assert.throws(() => group.adoptedPoint('ramp', 0.75), /E_CHARACTER_SAMPLE_WINDOW/)
    assert.ok(read(0.75).every(({ body, marker }: any) => !body.visible && !marker.visible))
    group.setFrame(clock(0.5))
    assert.deepEqual(
      read(0.5).map(({ sole }: any) => sole.toArray()),
      half.map(({ sole }: { sole: number[] }) => sole)
    )
    const movingFoot = group.root.getObjectByName('support-actor:ramp')!.getObjectByName('footL')!
    const parent = movingFoot.parent!
    parent.remove(movingFoot)
    parent.add(movingFoot)
    assert.throws(() => group.adoptedPoint('ramp', 0.5), /E_CHARACTER_POSE_OWNERSHIP/)
    return half
  })
  assert.deepEqual(casts[0], casts[1])
})

test('swim reports the adopted painted root and its source-time derivative, not the water center', () => {
  const swimmers = [{ id: 'swim', from: [0, 0.4, 2] as Vec3, to: [2, 0.4, 4] as Vec3 }]
  for (const stroke of ['crawl', 'breast'] as const) {
    const mount = (fps: number) => {
      const group = performers({
        ...spec,
        clock: clockAt(0, fps, 4 * fps + 1),
        swimmers: [{ ...swimmers[0]!, stroke }]
      })
      const read = (seconds: number) => {
        const clock = clockAt(seconds * fps, fps, 4 * fps + 1)
        group.setFrame(clock)
        return group.adoptedCharacter('swim', clock.projectSeconds - 60 / fps)
      }
      return { group, read }
    }
    const { group, read } = mount(24)
    const adopted = read(1)!
    assert.ok(adopted)
    assert.equal(adopted.phase, 'swimming')
    assert.equal(adopted.sample.endpoints.length, 4)
    assert.notEqual(adopted.root.position[1], group.contacts[0]!.object.position.y)
    assert.deepEqual(group.adoptedPoint('swim', adopted.seconds), adopted.root.position)
    const left = read(1 - 1e-5)!
    const right = read(1 + 1e-5)!
    const checkVelocity = (velocity: Vec3, before: Vec3, after: Vec3) =>
      velocity.forEach((v, i) => assert.ok(Math.abs(v - (after[i]! - before[i]!) / 2e-5) < 1e-7))
    checkVelocity(adopted.root.worldVelocity, left.root.position, right.root.position)
    adopted.sample.endpoints.forEach((e, i) =>
      checkVelocity(e.worldVelocity, left.sample.endpoints[i]!.worldPoint, right.sample.endpoints[i]!.worldPoint)
    )
    assert.deepEqual(read(1)!.root, mount(60).read(1)!.root)
    assert.equal(read(0), null)
    assert.equal(read(4), null)
    group.root.position.y = 3
    for (const seconds of [0, 4]) {
      const clock = clockAt(seconds * 24, 24, 4 * 24 + 1)
      group.setFrame(clock)
      const sourceSeconds = clock.projectSeconds - 60 / 24
      const point = group.adoptedPoint('swim', sourceSeconds)
      const center = group.contacts[0]!.object.getWorldPosition(new T.Vector3()).toArray()
      assert.equal(point[0], center[0])
      assert.equal(point[2], center[2])
      assert.notEqual(point[1], center[1])
      assert.throws(() => group.adoptedPoint('swim', sourceSeconds + 0.1), /E_CHARACTER_SAMPLE_TIME/)
    }
  }
})

test('a fixed mounted aquatic placement carries painted roots, FK endpoints and derivatives exactly once', () => {
  const fps = 24
  const clock = (seconds: number) => clockAt(seconds * fps, fps, 4 * fps + 1)
  const make = () =>
    performers({
      ...spec,
      clock: clock(0),
      dives: [{ ...dive, takeoff: 12 }],
      swimmers: [{ id: 'swim', from: [0, 0.4, 2], to: [2, 0.4, 4] }]
    })
  const ordinary = make()
  const placed = make()
  const scene = new T.Scene()
  const holder = new T.Group()
  holder.position.set(4, 3, -2)
  holder.rotation.y = Math.PI / 3
  holder.scale.setScalar(1.75)
  holder.add(placed.root)
  scene.add(holder)
  const seconds = 0.75
  ordinary.setFrame(clock(seconds))
  placed.setFrame(clock(seconds))
  const source = clock(seconds).projectSeconds - clock(0).projectSeconds
  const point = (v: Vec3) => new T.Vector3(...v).applyMatrix4(holder.matrixWorld)
  const linear = new T.Matrix3().setFromMatrix4(holder.matrixWorld)
  const delta = (v: Vec3) => new T.Vector3(...v).applyMatrix3(linear)
  const near = (a: Vec3, b: InstanceType<typeof T.Vector3>) => {
    assert.ok(new T.Vector3(...a).distanceTo(b) < 1e-10, JSON.stringify({ a, b: b.toArray() }))
  }
  for (const id of ['swim', dive.id]) {
    const original = ordinary.adoptedCharacter(id, source)!
    const actual = placed.adoptedCharacter(id, source)!
    assert.ok(actual && original)
    assert.equal(actual.phase, original.phase)
    assert.deepEqual(actual.sample.joints, original.sample.joints)
    near(actual.root.position, point(original.root.position))
    near(actual.root.worldVelocity, delta(original.root.worldVelocity))
    near(placed.adoptedPoint(id, source), point(ordinary.adoptedPoint(id, source)))
    assert.ok(
      new T.Quaternion(...actual.root.quaternion).angleTo(
        holder.quaternion.clone().multiply(new T.Quaternion(...original.root.quaternion))
      ) < 1e-7
    )
    assert.ok(original.sample.endpoints.length > 1)
    original.sample.endpoints.forEach((endpoint, i) => {
      const moved = actual.sample.endpoints[i]!
      assert.equal(moved.pointId, endpoint.pointId)
      near(moved.worldPoint, point(endpoint.worldPoint))
      near(moved.worldVelocity, delta(endpoint.worldVelocity))
    })
  }
  assert.deepEqual(placed.impacts, ordinary.impacts, 'presentation placement is not the water contact author')
  placed.setFrame(clock(0.5))
  assert.equal(placed.adoptedCharacter(dive.id, 0.5), null, 'a source derivative kink remains unavailable')
  placed.setFrame(clock(seconds))
  holder.position.x += 2
  assert.equal(placed.adoptedCharacter('swim', source), null, 'unknown parent motion cannot own a velocity')
  placed.setFrame(clock(seconds))
  assert.equal(placed.adoptedCharacter(dive.id, source), null)
  const sheared = make()
  const stretched = new T.Group()
  stretched.scale.set(2, 1, 1)
  sheared.root.rotation.y = Math.PI / 4
  stretched.add(sheared.root)
  scene.add(stretched)
  sheared.setFrame(clock(seconds))
  assert.equal(sheared.adoptedCharacter('swim', source), null, 'shear cannot be represented as a world quaternion')
})

test('a high-scale projective placement cannot claim affine aquatic velocity', () => {
  const fps = 24
  const clock = (time: number) => clockAt(time * fps, fps, 4 * fps + 1)
  const time = 0.75
  const source = clock(time).projectSeconds - clock(0).projectSeconds
  const scene = new T.Scene()
  function nativeOwner(scale: number, perspective = 0) {
    const group = performers({
      ...spec,
      clock: clock(0),
      dives: [{ ...dive, takeoff: 12 }],
      swimmers: [{ id: 'swim', from: [0, 0.4, 2], to: [2, 0.4, 4] }]
    })
    const mount = new T.Group()
    mount.matrixAutoUpdate = false
    mount.matrix.makeScale(scale, scale, scale).setPosition(4e12, 3e12, -2e12)
    mount.matrix.elements[11] = perspective
    mount.matrixWorldNeedsUpdate = true
    mount.add(group.root)
    scene.add(mount)
    group.setFrame(clock(time))
    return { group, mount }
  }
  const before = nativeOwner(1)
  const far = nativeOwner(1e10)
  const projective = nativeOwner(1e10, 1e-5)
  for (const id of ['swim', dive.id]) {
    const a = before.group.adoptedCharacter(id, source)!
    const b = far.group.adoptedCharacter(id, source)!
    assert.ok(a && b)
    assert.deepEqual(
      b.root.worldVelocity,
      a.root.worldVelocity.map((v) => v * 1e10)
    )
    assert.deepEqual(
      b.sample.endpoints.map((e) => e.worldVelocity),
      a.sample.endpoints.map((e) => e.worldVelocity.map((v) => v * 1e10))
    )
    assert.equal(projective.group.adoptedCharacter(id, source), null)
  }
  assert.deepEqual(far.group.impacts, projective.group.impacts)
})

test('bound gait publishes real sole velocities for planted and swinging feet on the source clock', () => {
  const mount = (fps: number) => {
    const clock = (s: number) => clockAt(s * fps, fps, 2 * fps + 1)
    const group = performers({
      ...spec,
      clock: clock(0),
      gait: {
        id: 'walker',
        terrain: {
          size: [3, 3],
          segments: 8,
          heightScale: 0,
          seed: 19,
          colorBand: { low: '#000000', mid: '#888888', high: '#ffffff' }
        },
        fromSeconds: 0.25,
        toSeconds: 1.75,
        root: { from: [0, 0.85, 0], to: [0, 0.85, 0.3], yaw: 0 },
        rayDistance: 3,
        lift: 0.09,
        feet: {
          left: [
            { fromSeconds: 0.25, toSeconds: 0.5, ground: [-0.1, 2, -0.1] },
            { fromSeconds: 1, toSeconds: 1.75, ground: [-0.1, 2, 0.25] }
          ],
          right: [{ fromSeconds: 0.25, toSeconds: 1.75, ground: [0.1, 2, 0.13] }]
        }
      }
    })
    group.bindGait(([x, , z]) => [
      {
        hit: {
          surfaceId: 'ground',
          faceId: 0,
          worldPoint: [x, 0, z],
          worldNormal: [0, 1, 0],
          worldNormalSmooth: [0, 1, 0],
          distance: 2
        }
      }
    ])
    return (s: number) => {
      const now = clock(s)
      group.setFrame(now)
      return group.adoptedCharacter('walker', now.projectSeconds - 60 / fps)
    }
  }
  const read = mount(24)
  const current = read(0.625)!
  const left = read(0.625 - 1e-5)!
  const right = read(0.625 + 1e-5)!
  assert.equal(current.phase, 'gait')
  assert.deepEqual(
    current.sample.endpoints.map((e) => e.pointId),
    ['toeL', 'toeR', 'palmL', 'palmR']
  )
  assert.deepEqual(current.sample.endpoints[1]!.worldVelocity, [0, 0, 0])
  current.sample.endpoints[0]!.worldVelocity.forEach((v, i) =>
    assert.ok(
      Math.abs(v - (right.sample.endpoints[0]!.worldPoint[i]! - left.sample.endpoints[0]!.worldPoint[i]!) / 2e-5) < 1e-7
    )
  )
  for (const endpoint of current.sample.endpoints.slice(2)) {
    const prior = left.sample.endpoints.find(({ pointId }) => pointId === endpoint.pointId)!
    const future = right.sample.endpoints.find(({ pointId }) => pointId === endpoint.pointId)!
    const measured = new T.Vector3(...future.worldPoint).sub(new T.Vector3(...prior.worldPoint)).multiplyScalar(5e4)
    assert.ok(measured.distanceTo(new T.Vector3(...endpoint.worldVelocity)) < 1e-7)
  }
  assert.deepEqual(read(0.625), current)
  assert.deepEqual(mount(60)(0.625), current)
  assert.deepEqual(
    read(0.5)!.sample.endpoints.map((e) => e.pointId),
    ['toeR']
  )
  assert.equal(read(1.75), null)
})
