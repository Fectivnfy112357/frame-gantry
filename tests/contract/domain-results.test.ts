import { sampleWake } from '../../packages/engine/scene3d/src/environment/wake.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  PLAN_VERSION,
  SCHEMA_VERSION,
  assemblyNodeSchema,
  domainContactSchema,
  resultRefSchema,
  screenProjectionSchema,
  surfaceHitSchema
} from '@framegantry/schema'
import { buildInstanceTree, resolveComposition } from '@framegantry/registry'
import { diffContract, isAdditiveOnly, liveContract, resultSchemas } from '@framegantry/schema'

test('结果引用只包含实例路径、对象和结果名，拒绝多余字段', () => {
  const ref = { instancePath: 'shot/children[0]', objectId: 'person', resultName: 'hand' }
  assert.deepEqual(resultRefSchema.parse(ref), ref)
  assert.equal(resultRefSchema.safeParse({ ...ref, version: '1' }).success, false)
  assert.equal(resultRefSchema.safeParse({ ...ref, resultName: '' }).success, false)
})

test('接触事件与表面命中具有独立的世界坐标、身份及速度', () => {
  const contact = {
    subjectId: 'stone',
    partId: 'body',
    surfaceId: 'water',
    kind: 'enter',
    seconds: 1.5,
    worldPoint: [1, 0, 2],
    worldNormal: [0, 1, 0],
    relativeVelocity: [0, -3, 0],
    crossingIndex: 0
  }
  assert.deepEqual(domainContactSchema.parse(contact), contact)
  assert.equal(domainContactSchema.safeParse({ ...contact, frame: 36 }).success, false)
  assert.equal(
    surfaceHitSchema.safeParse({
      surfaceId: 'ground',
      faceId: 2,
      worldPoint: [0, 0, 0],
      worldNormal: [0, 1, 0],
      worldNormalSmooth: [0, 1, 0],
      distance: 1
    }).success,
    true
  )
  assert.equal(
    surfaceHitSchema.safeParse({
      surfaceId: 'ground',
      faceId: 2,
      point: [0, 0, 0],
      worldNormal: [0, 1, 0],
      worldNormalSmooth: [0, 1, 0],
      distance: 1
    }).success,
    false
  )
})

test('共享结果与计划版本同时切换到 0.4.0', () => {
  assert.equal(SCHEMA_VERSION, '0.4.0')
  assert.equal(PLAN_VERSION, '0.4.0')
})

test('作者结果引用保持三段，从声明传到规范实例树且非法字段被拒绝', () => {
  const ref = { instancePath: 'producer', objectId: 'person', resultName: 'hand' }
  const declaration = {
    path: 'hud',
    component: { id: 'hud.status', version: '1.0.0' },
    stage: 'dom',
    resultRefs: { target: ref }
  }
  const parsed = assemblyNodeSchema.parse(declaration)
  assert.deepEqual(parsed.resultRefs?.target, ref)
  assert.equal(
    assemblyNodeSchema.safeParse({ ...declaration, resultRefs: { target: { ...ref, optional: true } } }).success,
    false
  )
  const tree = buildInstanceTree(
    [{ id: 'hud', component: declaration.component, resultRefs: parsed.resultRefs }],
    {} as any,
    { fps: 24, durationFrames: 48, projectSeed: 1 }
  )
  assert.deepEqual(tree.instances[0]!.resultRefs?.target, ref)
  const resolved = resolveComposition(
    {
      id: 'c',
      width: 320,
      height: 240,
      fps: 24,
      durationFrames: 48,
      seed: 1,
      renderMode: 'standard',
      thresholds: {} as any,
      timeline: [{ id: 'hud', component: declaration.component, resultRefs: parsed.resultRefs }]
    },
    { root: process.cwd(), envDrift: false, gates: [] }
  )
  assert.deepEqual(resolved.plan.components[0]!.resultRefs?.target, ref)
})

test('结果契约的冻结快照记录嵌套字段与枚举，删除字段不可冒充只增', () => {
  const live = liveContract('results')
  assert.ok(live.fields.includes('domainContact.relativeVelocity'))
  assert.ok(live.fields.includes('resultRef.objectId'))
  assert.deepEqual(live.enums['domainContact.kind'], ['enter', 'exit', 'persist'])
  const registry = resultSchemas as unknown as Record<string, unknown>
  const original = registry.domainContact
  try {
    registry.domainContact = domainContactSchema.omit({ relativeVelocity: true })
    const altered = liveContract('results')
    assert.deepEqual(diffContract(live, altered).removedFields, ['domainContact.relativeVelocity'])
    assert.equal(isAdditiveOnly(diffContract(live, altered)), false)
  } finally {
    registry.domainContact = original
  }
})

test('共享结果的联合枚举删值或引用字段改类型均被冻结检查识别', () => {
  const before = liveContract('results')
  const registry = resultSchemas as unknown as Record<string, unknown>
  const projection = registry.screenProjection
  const ref = registry.resultRef
  try {
    registry.screenProjection = screenProjectionSchema.extend({
      visibility: z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('visible') }),
        z.strictObject({ kind: z.literal('unknown'), reason: z.enum(['no-occluder-set', 'frustum-only']) })
      ])
    })
    registry.resultRef = resultRefSchema.extend({ objectId: z.number() })
    const diff = diffContract(before, liveContract('results'))
    assert.ok(
      diff.removedEnumValues.some(
        (item) => item.field === 'screenProjection.visibility.kind' && item.values.includes('occluded')
      )
    )
    assert.ok(
      diff.changedTypes.some(
        (item) => item.field === 'resultRef.objectId' && item.from === 'string' && item.to === 'number'
      )
    )
    assert.equal(isAdditiveOnly(diff), false)
  } finally {
    registry.screenProjection = projection
    registry.resultRef = ref
  }
})

test('两个主体入水保留身份、重入增加序号、半开窗口可重复查询', async () => {
  const { waterTrack } = await import('../../packages/engine/scene3d/src/motion/water-contact-track.ts')
  const keys = [
    { frame: 0, position: [1, 1, 0] as [number, number, number] },
    { frame: 24, position: [1, -1, 0] as [number, number, number] },
    { frame: 48, position: [1, 1, 0] as [number, number, number] },
    { frame: 72, position: [1, -1, 0] as [number, number, number] }
  ]
  const a = waterTrack('a', 'body', 'pool', keys, 0, 24)
  const b = waterTrack('b', 'body', 'pool', keys, 0, 24)
  assert.deepEqual(
    a.entries.map((e) => [e.subjectId, e.seconds, e.crossingIndex]),
    [
      ['a', 0.5, 0],
      ['a', 2.5, 1]
    ]
  )
  assert.equal(b.entries[0]!.subjectId, 'b')
  assert.deepEqual(
    a.eventsIn(0.5, 2.5).map((e) => [e.kind, e.crossingIndex]),
    [
      ['enter', 0],
      ['exit', 0]
    ]
  )
  assert.deepEqual(a.eventsIn(0.5, 2.5), a.eventsIn(0.5, 2.5))
  assert.deepEqual(a.eventsIn(2.5, 3), [a.entries[1]])
  assert.deepEqual(a.eventsIn(3, 4), [])
})

test('独立轨迹中同名对象互不串用，未穿越表面不产生事件', async () => {
  const { waterTrack } = await import('../../packages/engine/scene3d/src/motion/water-contact-track.ts')
  const crossing = waterTrack(
    'stone',
    'body',
    'pool',
    [
      { frame: 0, position: [0, 1, 0] },
      { frame: 24, position: [0, -1, 0] }
    ],
    0,
    24
  )
  const missing = waterTrack(
    'stone',
    'body',
    'pool',
    [
      { frame: 0, position: [0, 2, 0] },
      { frame: 24, position: [0, 1, 0] }
    ],
    0,
    24
  )
  assert.equal(crossing.eventsIn(0, 1).length, 1)
  assert.deepEqual(missing.eventsIn(0, 1), [])
  assert.throws(() => missing.contactSource('shot').isInitialOverlap(crossing.entries[0]!), /E_WATER_EVENT_ORIGIN/)
})

test('轨迹仅瞬时擦到表面又返回时不虚构进入和离开事件', async () => {
  const { waterTrack } = await import('../../packages/engine/scene3d/src/motion/water-contact-track.ts')
  const touch = waterTrack(
    'stone',
    'body',
    'pool',
    [
      { frame: 0, position: [0, 1, 0] },
      { frame: 10, position: [0, 0, 0] },
      { frame: 20, position: [0, 1, 0] }
    ],
    0,
    10
  )
  assert.deepEqual(touch.eventsIn(0, 3), [])
  const slide = waterTrack(
    'stone',
    'body',
    'pool',
    [
      { frame: 0, position: [0, 1, 0] },
      { frame: 10, position: [0, 0, 0] },
      { frame: 20, position: [1, 0, 0] },
      { frame: 30, position: [2, 1, 0] }
    ],
    0,
    10
  )
  assert.deepEqual(slide.eventsIn(0, 4), [])
  const crossing = waterTrack(
    'stone',
    'body',
    'pool',
    [
      { frame: 0, position: [0, 1, 0] },
      { frame: 10, position: [0, 0, 0] },
      { frame: 20, position: [0, -1, 0] }
    ],
    0,
    10
  )
  assert.equal(crossing.eventsIn(0, 3)[0]?.kind, 'enter')
  assert.equal(crossing.eventsIn(0, 3)[0]?.seconds, 1)
})

test('接触相对速度减去平移与旋转导致的表面点速度', async () => {
  const { waterTrack } = await import('../../packages/engine/scene3d/src/motion/water-contact-track.ts')
  const keys = [
    { frame: 0, position: [1, 1, 0] as [number, number, number] },
    { frame: 24, position: [1, -1, 0] as [number, number, number] }
  ]
  const track = waterTrack('stone', 'body', 'pool', keys, 0, 24, {
    origin: [0, 0, 0],
    linearVelocity: [1, 0, 0],
    angularVelocity: [0, 2, 0]
  })
  assert.deepEqual(track.entries[0]!.relativeVelocity, [-1, -2, 2])
  assert.throws(
    () =>
      waterTrack('stone', 'body', 'pool', keys, 0, 24, {
        origin: [0, 0, 0],
        linearVelocity: [0, 0, 0],
        angularVelocity: [1, 0, 0]
      }),
    /E_WATER_SURFACE_MOTION/
  )
})

test('共享结果示例按 schema 序列化往返', () => {
  const p = [0, 1, 2],
    n = [0, 1, 0],
    q = [0, 0, 0, 1]
  const ref = { instancePath: 'shot', objectId: 'actor', resultName: 'hand' }
  const samples = {
    resultRef: ref,
    attachPoint: { objectId: 'actor', pointId: 'hand', localPosition: p, localNormal: n, localForward: [0, 0, 1] },
    surfaceHit: { surfaceId: 'floor', faceId: 0, worldPoint: p, worldNormal: n, worldNormalSmooth: n, distance: 1 },
    worldBounds: { objectId: 'actor', seconds: 1, min: [0, 0, 0], max: p },
    routeSample: { seconds: 1, arcLength: 2, position: p, tangent: n, arrivalSeconds: 1 },
    screenProjection: {
      objectId: 'actor',
      resultName: 'hand',
      viewId: 'camera',
      seconds: 1,
      point: [1, 2],
      edgeDirection: null,
      viewport: { width: 320, height: 240 },
      depth: 2,
      clip: 'inside',
      visibility: { kind: 'visible' }
    },
    releaseState: { objectId: 'prop', seconds: 1, position: p, quaternion: q, linearVelocity: p, angularVelocity: n },
    rootSample: { objectId: 'actor', seconds: 1, position: p, quaternion: q, worldVelocity: p },
    poseSample: {
      objectId: 'actor',
      seconds: 1,
      joints: [{ jointId: 'wrist', localPosition: p, localRotation: q }],
      endpoints: [{ pointId: 'hand', worldPoint: p, worldVelocity: n }]
    },
    coverageDescriptor: {
      owner: ref,
      surfaceId: 'floor',
      space: 'world-xz',
      rect: { origin: p, size: [2, 3] },
      resolution: [16, 16],
      validWindow: { fromSeconds: 0, toSeconds: 1 }
    },
    domainContact: {
      subjectId: 'actor',
      partId: 'foot',
      surfaceId: 'floor',
      kind: 'enter',
      seconds: 1,
      worldPoint: p,
      worldNormal: n,
      relativeVelocity: p,
      crossingIndex: 0
    }
  }
  for (const [name, schema] of Object.entries(resultSchemas)) {
    const sample = samples[name as keyof typeof samples]
    assert.deepEqual(schema.parse(JSON.parse(JSON.stringify(sample))), sample, name)
  }
})

test('尾迹从入水时刻起按周期发射，重入后重新计时', async () => {
  const { waterTrack } = await import('../../packages/engine/scene3d/src/motion/water-contact-track.ts')
  const track = waterTrack(
    'swimmer',
    'body',
    'pool',
    [
      { frame: 0, position: [0, 1, 0] },
      { frame: 20, position: [20, -1, 0] },
      { frame: 40, position: [40, 1, 0] },
      { frame: 60, position: [60, -1, 0] },
      { frame: 80, position: [80, -1, 0] }
    ],
    0,
    20
  )
  const wakes = sampleWake(track.surfaceTimeline, 6 / 20, 1, () => true)
  assert.deepEqual(
    wakes.map((event) => event.seconds * 20),
    [16, 22, 28, 56, 62, 68, 74, 80]
  )
  assert.deepEqual(
    sampleWake(track.surfaceTimeline, 6 / 20, 1, () => true),
    wakes
  )
  assert.deepEqual(
    wakes.map((sample) => sample.emissionIndex),
    [1, 2, 3, 1, 2, 3, 4, 5]
  )
  assert.equal(wakes[0]!.contact, track.entries[0])
  assert.equal(wakes[3]!.contact, track.entries[1])
  assert.equal(domainContactSchema.safeParse(wakes[0]).success, false)
  assert.throws(() => track.contactSource('shot').isInitialOverlap(wakes[0] as any), /E_WATER_EVENT_ORIGIN/)
})

test('分数帧入水后首个尾迹不因浮点回算落到水面上方而丢失', async () => {
  const { waterTrack } = await import('../../packages/engine/scene3d/src/motion/water-contact-track.ts')
  const end = 11 / 97
  for (const fps of [24, 25, 30, 60, 120]) {
    const track = waterTrack(
      'swimmer',
      'body',
      'pool',
      [
        { frame: 0, position: [0, 1, 0] },
        { frame: end, position: [1, -1, 0] }
      ],
      0,
      fps
    )
    assert.equal(sampleWake(track.surfaceTimeline, end / 10 / fps, 1, () => true)[0]?.emissionIndex, 1, `fps ${fps}`)
  }
})

test('尾迹周期小于浮点时间分辨率时拒绝而不是无限循环', async () => {
  const { waterTrack } = await import('../../packages/engine/scene3d/src/motion/water-contact-track.ts')
  const start = Number.MAX_SAFE_INTEGER - 2
  const track = waterTrack(
    'swimmer',
    'body',
    'pool',
    [
      { frame: start, position: [0, 0, 0] },
      { frame: start + 2, position: [1, 0, 0] }
    ],
    0,
    24
  )
  assert.throws(() => sampleWake(track.surfaceTimeline, Number.MIN_VALUE, 1, () => true), /E_WAKE_SAMPLE/)
})

test('全轨迹前缀重算和序列化恢复在重叠窗口保留事件身份及时间', async () => {
  const { waterTrack } = await import('../../packages/engine/scene3d/src/motion/water-contact-track.ts')
  const keys: Array<{ frame: number; position: [number, number, number] }> = [
    { frame: 0, position: [0, 1, 0] },
    { frame: 24, position: [0, -1, 0] },
    { frame: 48, position: [1, 1, 0] },
    { frame: 72, position: [2, -1, 0] },
    { frame: 96, position: [3, -1, 0] }
  ]
  const original = waterTrack('stone', 'body', 'pool', keys, 0, 24)
  const rebuilt = waterTrack('stone', 'body', 'pool', keys, 0, 24)
  const saved = JSON.parse(
    JSON.stringify({ version: original.contactSource('shot').version, events: original.eventsIn(0, 4) })
  )
  const reader = rebuilt.bindContactSource('shot', saved.version)
  assert.deepEqual(
    rebuilt.eventsIn(2, 4),
    saved.events.filter((e: { seconds: number }) => e.seconds >= 2 && e.seconds < 4)
  )
  assert.deepEqual(
    rebuilt.eventsIn(1, 3),
    saved.events.filter((e: { seconds: number }) => e.seconds >= 1 && e.seconds < 3)
  )
  assert.deepEqual(
    saved.events.map((e: any) => [e.kind, e.crossingIndex, e.seconds, reader.isInitialOverlap(e)]),
    [
      ['enter', 0, 0.5, false],
      ['exit', 0, 1.5, false],
      ['enter', 1, 2.5, false]
    ]
  )
  assert.deepEqual(
    sampleWake(rebuilt.surfaceTimeline, 12 / 24, 2, () => true),
    sampleWake(original.surfaceTimeline, 12 / 24, 2, () => true)
  )
})

test('起点恰在水面且向内穿越是新入水，不是初始重叠', async () => {
  const { waterTrack } = await import('../../packages/engine/scene3d/src/motion/water-contact-track.ts')
  const track = waterTrack(
    'stone',
    'body',
    'pool',
    [
      { frame: 0, position: [0, 0, 0] },
      { frame: 24, position: [0, -1, 0] }
    ],
    0,
    24
  )
  const [event] = track.eventsIn(0, 1)
  assert.equal(event?.kind, 'enter')
  assert.equal(track.contactSource('shot').isInitialOverlap(event!), false)
  const separating = waterTrack(
    'stone',
    'body',
    'pool',
    [
      { frame: 0, position: [0, 0, 0] },
      { frame: 24, position: [0, 1, 0] }
    ],
    0,
    24
  )
  assert.deepEqual(separating.eventsIn(0, 1), [])
  const tangentThenEnter = waterTrack(
    'stone',
    'body',
    'pool',
    [
      { frame: 0, position: [0, 0, 0] },
      { frame: 12, position: [1, 0, 0] },
      { frame: 24, position: [2, -1, 0] }
    ],
    0,
    24
  )
  const entered = tangentThenEnter.entries[0]!
  assert.equal(entered.seconds, 0.5)
  assert.equal(tangentThenEnter.contactSource('shot').isInitialOverlap(entered), false)
})

test('初始重叠只在真实轨迹起点建立，其他轨迹事件不能冒充该状态', async () => {
  const { waterTrack } = await import('../../packages/engine/scene3d/src/motion/water-contact-track.ts')
  const keys = [
    { frame: 0, position: [0, -0.5, 0] as [number, number, number] },
    { frame: 24, position: [0, 1, 0] as [number, number, number] },
    { frame: 48, position: [0, -1, 0] as [number, number, number] }
  ]
  const a = waterTrack('stone', 'body', 'pool', keys, 0, 24)
  const b = waterTrack('stone', 'body', 'pool', keys, 0, 24)
  const source = a.contactSource('shot/a')
  const saved = JSON.parse(JSON.stringify({ version: source.version, events: a.eventsIn(0, 3) }))
  const restored = b.bindContactSource('shot/a', saved.version)
  const initial = saved.events[0]!
  assert.equal(initial.kind, 'enter')
  assert.equal(restored.isInitialOverlap(initial), true)
  assert.equal(restored.isInitialOverlap(saved.events[2]!), false)
  assert.equal(a.entries[1]!.crossingIndex, 1)
  assert.throws(() => b.bindContactSource('shot/b', saved.version), /E_WATER_EVENT_ORIGIN/)
  assert.throws(() => b.bindContactSource('shot/a', ''), /E_WATER_EVENT_ORIGIN/)
  for (const change of [
    { subjectId: 'other' },
    { partId: 'other' },
    { surfaceId: 'other' },
    { kind: 'exit' },
    { crossingIndex: 9 },
    { seconds: 9 }
  ]) {
    assert.throws(() => restored.isInitialOverlap({ ...initial, ...change }), /E_WATER_EVENT_ORIGIN/)
  }
  const changed = waterTrack(
    'stone',
    'body',
    'pool',
    [...keys.slice(0, 2), { ...keys[2]!, position: [1, -1, 0] }],
    0,
    24
  )
  assert.throws(() => changed.bindContactSource('shot/a', saved.version), /E_WATER_EVENT_ORIGIN/)
  assert.throws(() => restored.isInitialOverlap(null as any), /E_WATER_EVENT_ORIGIN/)
  assert.deepEqual(a.eventsIn(0.1, 0.2), [])
})

test('编译拒绝重复装配地址，包括顶层 ID 与派生子地址相撞', () => {
  const component = { id: 'hud.status', version: '1.0.0' }
  const nested = { id: 'overlay', component, children: [{ id: 'text', component }] }
  const alias = { id: 'overlay/children[0]', component }
  const build = (nodes: Parameters<typeof buildInstanceTree>[0]) =>
    buildInstanceTree(nodes, {} as any, { fps: 24, durationFrames: 48, projectSeed: 1 })
  const tree = build([nested])
  assert.deepEqual(
    tree.instances.map(({ instancePath, children }) => [instancePath, children]),
    [
      ['overlay', ['overlay/children[0]']],
      ['overlay/children[0]', []]
    ]
  )
  for (const nodes of [
    [nested, alias],
    [alias, nested],
    [nested, nested]
  ])
    assert.throws(() => build(nodes), /E_INSTANCE_ADDRESS_DUPLICATE: overlay/)
})
