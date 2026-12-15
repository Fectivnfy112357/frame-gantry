import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { deriveInstanceSeed } from '@framegantry/registry'
import { renderHostHtml } from '@framegantry/compiler'
import type { RenderPlan } from '@framegantry/schema'
import { createScenery } from '../../../packages/engine/scene3d/src/scenery.ts'
import { createPerformers, groundCast, type GroundActor } from '../../../packages/engine/scene3d/src/performers.ts'
import type { Vec3 } from '../../../packages/engine/scene3d/src/model-doc.ts'

const { performers } = createPerformers(T, createScenery(T))
const clockAt = (frame: number, fps = 30, validFrames = 100) => ({
  fps,
  projectSeconds: (60 + frame) / fps,
  instanceStartFrame: 60,
  localFrame: frame,
  validFrames
})
const spec = {
  clock: clockAt(0),
  level: 0.4,
  surface: 'basin',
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
  assert.ok(!Number.isInteger(e.frame))
  assert.ok(e.velocity[1] < 0)
  a.setFrame(clockAt(e.frame))
  const point = new T.Vector3(...e.position)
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
  assert.ok(Math.abs(moved.impacts[0]!.frame - e.frame - 4) < 1e-7)
  assert.ok(Math.abs(moved.impacts[0]!.position[0] - e.position[0] - 4) < 1e-7)
  const doubled = performers({ ...spec, clock: clockAt(0, 60, 200), dives: [{ ...dive, takeoff: 18 }] })
  assert.ok(Math.abs(doubled.impacts[0]!.frame - e.frame * 2) < 1e-7)
  assert.deepEqual(doubled.impacts[0]!.position, e.position)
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
    group.entries.map((e) => e.subject),
    ['one', 'two']
  )
  assert.equal(group.contacts.length, 3)
  assert.throws(() => performers({ ...spec, dives: [dive, dive] }), /E_PERFORMER_ID/)
  assert.throws(() => performers({ ...spec, dives: [{ ...dive, launch: [0, -1, 0] }] }), /E_DIVE_LAUNCH/)
})

test('自由泳与蛙泳四肢不同，同一条路线重建位置和尾迹，逆序定位不受上一帧影响', () => {
  const swim = { id: 'moving', from: [0, 0.4, 2] as Vec3, to: [1, 0.4, 4] as Vec3 }
  const first = performers({ ...spec, swimmers: [swim] })
  const second = performers({ ...spec, swimmers: [{ ...swim, stroke: 'breast' }] })
  assert.deepEqual(first.impacts, [])
  assert.deepEqual(first.entries, second.entries)
  assert.ok(first.entries.length > 1)
  for (const entry of first.entries) {
    first.setFrame(clockAt(entry.frame))
    assert.deepEqual(first.contacts[0]!.object.position.toArray(), entry.position)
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
  let group: any
  let records: GroundActor[] = []
  const build = createPerformers(T, {
    crowd(actors) {
      records = actors
      group = groundCast(T, actors)
      return group
    }
  }).performers
  const cast = build({ ...spec, spectators: [{ ...row, spread: 0.38 }] })
  assert.equal(records.length, row.count)
  assert.ok(records.some((a) => a.bottoms !== a.outfit))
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
    cast.setFrame(clockAt(f))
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
  build({ ...spec, spectators: [row] })
  assert.ok(lateral().every((v: number) => Math.abs(v) < 1e-6))
  assert.throws(() => build({ ...spec, spectators: [{ ...row, spread: -1 }] }), /E_CAST_ROW/)
})

test('角色身高、触水时间和位置不受无关输入影响，自身种子变化生效', async () => {
  const role = { ...spec, clock: clockAt(0, 24, 96), level: 0, seed: deriveInstanceSeed(42, 'shot/athlete') }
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
    const impact = group.impacts.find((e) => e.subject === 'athlete')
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
    assert.equal(current.impact.frame, base.impact.frame)
    assert.deepEqual(current.impact.position, base.impact.position)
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
          state.cast = performers({
            ...role,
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
  assert.notEqual(hostReseeded.impact.frame, hostBase.impact.frame)
  const reseeded = read(
    performers({ ...role, seed: deriveInstanceSeed(43, 'shot/athlete'), dives: [athlete] }),
    clothing
  )
  assert.notEqual(reseeded.height, base.height)
  assert.notEqual(reseeded.impact.frame, base.impact.frame)
  const tall = read(performers({ ...role, dives: [{ ...athlete, height: 1.8 }] }), clothing)
  assert.ok(Math.abs(tall.height - 1.8) < 1e-6)
  assert.ok(Math.abs(tall.impact.frame - 23.758133) < 1e-5)
  assert.ok(Math.abs(tall.impact.position[0] - 2.327328) < 1e-5)
  assert.notEqual(tall.impact.frame, base.impact.frame)
})

test('同一秒的尾迹数与位置不随 24、25、30、60、120 fps 变化', () => {
  const swim = { id: 'moving', from: [0, 0.4, 2] as Vec3, to: [1, 0.4, 4] as Vec3 }
  const samples = [24, 25, 30, 60, 120].map(
    (fps) => performers({ ...spec, clock: clockAt(0, fps, fps * 4 + 1), swimmers: [swim] }).entries
  )
  for (const entries of samples) {
    assert.equal(entries.length, samples[0]!.length, 'wake count at the same seconds')
    for (const [i, entry] of entries.entries()) {
      const want = samples[0]![i]!.position
      for (const [axis, value] of entry.position.entries()) {
        assert.ok(Math.abs(value - want[axis]!) < 1e-12, 'wake ' + i + ' position at the same seconds')
      }
    }
  }
})
