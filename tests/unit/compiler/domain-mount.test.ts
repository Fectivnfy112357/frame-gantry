import type { ResolvedDomainNode } from '@framegantry/authoring/internal'
import test from 'node:test'
import assert from 'node:assert/strict'
import { waterTrack } from '@framegantry/scene3d'
import { createDomainMount } from '../../../packages/engine/compiler/src/domain-mount.ts'

const identity = { instancePath: 'shot', objectId: 'actor', resultName: 'contacts' }
const context = { seed: null, units: 'm', stepSeconds: null, assets: [], solverVersion: 'v1' }

test('挂载完成后先准备领域事件再交给消费者，缺失或失败不提交画面', async () => {
  const order: string[] = []
  const mount = createDomainMount([
    { instancePath: 'shot', declaredPath: 'shot', pointer: '/components/0/solve', solve: { level: 'L0' } }
  ])
  const event = {
    subjectId: 'actor',
    partId: 'hand',
    surfaceId: 'water',
    kind: 'enter',
    seconds: 0.5,
    worldPoint: [0, 0, 0],
    worldNormal: [0, 1, 0],
    relativeVelocity: [0, -2, 0],
    crossingIndex: 0
  }
  mount.add(
    {
      identity,
      cache: context,
      inputVersion: 'one',
      dependencies: [],
      control: [],
      window: { fromSeconds: 0, toSeconds: 1 },
      execution: {
        level: 'L0',
        prepare: () => {
          order.push('prepare')
          return [event]
        }
      }
    },
    (value) => {
      order.push('consume')
      assert.deepEqual(value, [event])
    }
  )
  assert.deepEqual(order, [])
  await mount.prepare()
  assert.deepEqual(order, ['prepare', 'consume'])
  assert.throws(() => mount.add(null as never, () => {}), /E_DOMAIN_MOUNT/)
  const missing = createDomainMount([
    { instancePath: 'missing', declaredPath: 'missing', pointer: '/components/1/solve', solve: { level: 'L0' } }
  ])
  await assert.rejects(
    () => missing.prepare(),
    (error: any) =>
      error.name === 'RefuseError' &&
      error.reason === 'E_DOMAIN_OUTPUT' &&
      error.detail.what.includes('/components/1/solve') &&
      !!error.detail.why &&
      error.detail.alternatives.length > 0
  )
})

test('动态结果只在活动时刻求值，求值后同步交给绘制且区间外不读取', async () => {
  const mount = createDomainMount([
    {
      instancePath: 'shot',
      declaredPath: 'shot',
      pointer: '/components/0/solve',
      solve: { level: 'L1', errorBound: 0.1 }
    }
  ])
  const seen: number[] = []
  mount.add(
    {
      identity,
      cache: context,
      inputVersion: 'dynamic',
      dependencies: [],
      control: [],
      window: { fromSeconds: 1, toSeconds: 2 },
      execution: {
        level: 'L1',
        error: { bound: 0, unit: 'm', reference: 'exact', metric: 'absolute', fromSeconds: 1, toSeconds: 2 },
        maxError: 1,
        query: (seconds) => seconds * 2
      }
    },
    (value) => seen.push(value as number)
  )
  await mount.prepare()
  assert.deepEqual(seen, [])
  mount.sample(0.5)
  assert.deepEqual(seen, [])
  mount.sample(1.25)
  assert.deepEqual(seen, [2.5])
})

test('烘焙结果在挂载期准备，采样仅按帧读取并拒绝子帧', async () => {
  const mount = createDomainMount([
    {
      instancePath: 'shot',
      declaredPath: 'shot',
      pointer: '/components/0/solve',
      solve: { level: 'L2', budgetMs: 1000 }
    }
  ])
  let builds = 0
  const values: unknown[] = []
  mount.add(
    {
      identity,
      cache: context,
      inputVersion: 'table',
      dependencies: [],
      control: [],
      window: { fromSeconds: 1, toSeconds: 2 },
      execution: {
        level: 'L2',
        fps: 2,
        budgetMs: 1000,
        maxTableBytes: 16,
        maxBytesPerFrame: 8,
        bake: () => {
          builds++
          return { values: [[3], [7]] }
        }
      }
    },
    (value) => values.push(value)
  )
  await mount.prepare()
  assert.equal(builds, 1)
  assert.deepEqual(values, [])
  mount.sample(1.5)
  mount.sample(1)
  assert.deepEqual(values, [[7], [3]])
  assert.throws(() => mount.sample(1.25), /E_DOMAIN_L2_SUBFRAME/)
  assert.equal(builds, 1)
})

test('挂载收齐声明后按引用绑定，消费者先登记也能读到生产者同秒投影', async () => {
  const mount = createDomainMount([])
  const ref = { instancePath: 'shot', objectId: 'actor', resultName: 'screen' }
  mount.bind({
    instancePath: 'hud',
    name: 'label',
    ref,
    kind: 'screenProjection',
    space: 'screen',
    window: { fromSeconds: 0, toSeconds: 2 },
    required: true
  })
  mount.publish({
    ref,
    instanceStartSeconds: 0,
    kind: 'screenProjection',
    space: 'screen',
    window: { fromSeconds: 0, toSeconds: 2 },
    dependencies: [],
    sample: (seconds) => ({
      objectId: 'actor',
      resultName: 'screen',
      viewId: 'main',
      seconds,
      point: [1, 2],
      edgeDirection: null,
      viewport: { width: 100, height: 100 },
      depth: 1,
      clip: 'inside',
      visibility: { kind: 'unknown', reason: 'frustum-only' }
    })
  })
  assert.throws(() => mount.read('hud', 'label', 1), /E_DOMAIN_NOT_READY/)
  await mount.prepare()
  const value = mount.read('hud', 'label', 1)
  assert.ok(value && 'seconds' in value)
  assert.equal(value.seconds, 1)
})

test('挂载期异步结果在销毁后到达时释放且不交给消费者', async () => {
  const mount = createDomainMount([])
  let start!: () => void
  let finish!: (value: number) => void
  const started = new Promise<void>((resolve) => {
    start = resolve
  })
  const delayed = new Promise<number>((resolve) => {
    finish = resolve
  })
  let released = 0,
    consumed = 0
  mount.add(
    {
      identity,
      cache: context,
      inputVersion: 'old',
      dependencies: [],
      control: [],
      window: { fromSeconds: 0, toSeconds: 1 },
      execution: {
        level: 'L0',
        prepare: () => {
          start()
          return delayed
        },
        release: () => {
          released++
        }
      }
    },
    () => {
      consumed++
    }
  )
  const preparing = mount.prepare()
  await started
  await mount.dispose()
  finish(1)
  await assert.rejects(preparing, /E_DOMAIN_STALE/)
  assert.equal(released, 1)
  assert.equal(consumed, 0)
})

test('非零起点的整数项目帧换算为秒后仍可读取烘焙表，真实子帧仍拒绝', async () => {
  const mount = createDomainMount([])
  const values: unknown[] = []
  mount.add(
    {
      identity,
      cache: context,
      inputVersion: 'roundtrip',
      dependencies: [],
      control: [],
      window: { fromSeconds: 1, toSeconds: 2 },
      execution: {
        level: 'L2',
        fps: 30,
        budgetMs: 1000,
        maxTableBytes: 240,
        maxBytesPerFrame: 8,
        bake: () => ({ values: Array.from({ length: 30 }, (_, i) => [i]) })
      }
    },
    (value) => values.push(value)
  )
  await mount.prepare()
  mount.sample(31 / 30)
  assert.deepEqual(values, [[1]])
  assert.throws(() => mount.sample(31.5 / 30), /E_DOMAIN_L2_SUBFRAME/)
  await mount.dispose()
})

test('生产者与消费者异步加载次序互换，绑定结果不变', async () => {
  async function run(producerFirst: boolean) {
    const mount = createDomainMount([])
    const ref = { instancePath: 'source', objectId: 'actor', resultName: 'screen' }
    let resolveProducer!: () => void, resolveConsumer!: () => void
    const producerReady = new Promise<void>((resolve) => {
      resolveProducer = resolve
    })
    const consumerReady = new Promise<void>((resolve) => {
      resolveConsumer = resolve
    })
    const producer = producerReady.then(() =>
      mount.publish({
        ref,
        instanceStartSeconds: 0,
        kind: 'screenProjection',
        space: 'screen',
        window: { fromSeconds: 0, toSeconds: 2 },
        dependencies: [],
        sample: (seconds) => ({
          objectId: 'actor',
          resultName: 'screen',
          viewId: 'main',
          seconds,
          point: [5, 7],
          edgeDirection: null,
          viewport: { width: 100, height: 100 },
          depth: 1,
          clip: 'inside',
          visibility: { kind: 'unknown', reason: 'frustum-only' }
        })
      })
    )
    const consumer = consumerReady.then(() =>
      mount.bind({
        instancePath: 'hud',
        name: 'label',
        ref,
        kind: 'screenProjection',
        space: 'screen',
        window: { fromSeconds: 0, toSeconds: 2 },
        required: true
      })
    )
    if (producerFirst) {
      resolveProducer()
      await producer
      resolveConsumer()
    } else {
      resolveConsumer()
      await consumer
      resolveProducer()
    }
    await Promise.all([producer, consumer])
    await mount.prepare()
    return mount.read('hud', 'label', 1)
  }
  assert.deepEqual(await run(true), await run(false))
})

test('实例挂载只取得自己的登记能力，不取得宿主的读写和销毁权', async () => {
  const host = createDomainMount([])
  const port = host.forInstance('shot')
  const window = { fromSeconds: 0, toSeconds: 1 }
  const node = {
    identity,
    cache: context,
    inputVersion: 'scoped',
    dependencies: [],
    control: [],
    window,
    execution: { level: 'L0' as const, prepare: () => 42 }
  }
  const ref = { ...identity, resultName: 'anchor' }
  const value = {
    objectId: 'actor',
    pointId: 'grip',
    localPosition: [0, 0, 0],
    localNormal: [0, 1, 0],
    localForward: [0, 0, 1]
  }
  const producer = {
    ref,
    kind: 'attachPoint' as const,
    space: 'local' as const,
    window,
    instanceStartSeconds: 0,
    dependencies: [],
    sample: () => value
  }
  assert.deepEqual(Object.keys(port).sort(), ['add', 'publish', 'revise'])
  assert.ok(Object.isFrozen(port))
  assert.throws(() => host.forInstance('other').add(node, () => {}), /E_DOMAIN_SCOPE/)
  assert.throws(() => host.forInstance('other').publish(producer), /E_DOMAIN_SCOPE/)
  let prepared: unknown
  port.add(node, (result) => {
    prepared = result
  })
  port.publish(producer)
  host.bind({ instancePath: 'hud', name: 'label', ref, kind: 'attachPoint', space: 'local', window, required: true })
  await host.prepare()
  assert.equal(prepared, 42)
  assert.deepEqual(host.read('hud', 'label', 0), value)
  assert.throws(() => host.read('other', 'label', 0), { code: 'E_DOMAIN_MISSING' })
  assert.throws(() => port.publish(producer), /E_DOMAIN_MOUNT/)
})

test('挂载宿主更新输入时只重建受影响依赖，旧版本未交付前不开放采样', async () => {
  const host = createDomainMount([])
  const window = { fromSeconds: 0, toSeconds: 1 }
  const trace: string[] = []
  function staticNode(
    resultName: string,
    value: number,
    dependencies: ResolvedDomainNode['dependencies'] = []
  ): ResolvedDomainNode {
    return {
      identity: { ...identity, resultName },
      cache: context,
      inputVersion: String(value),
      dependencies,
      control: [],
      window,
      execution: {
        level: 'L0',
        prepare(inputs) {
          trace.push('prepare ' + resultName + ':' + value)
          return { value: value + ((inputs[0] as { value: number } | undefined)?.value ?? 0) }
        },
        release() {
          trace.push('release ' + resultName + ':' + value)
        }
      }
    }
  }
  const geometry = staticNode('geometry', 10)
  const input = staticNode('input', 3)
  const dependent = staticNode('dependent', 1, [input.identity])
  let shown = 0
  host.add(geometry, () => {
    trace.push('show geometry')
  })
  host.add(input, () => {})
  host.add(dependent, (value) => {
    shown = (value as { value: number }).value
    trace.push('show ' + shown)
  })
  await host.prepare()
  assert.equal(shown, 4)
  trace.length = 0
  const next = staticNode('input', 8)
  assert.throws(() => host.forInstance('other').revise([next]), /E_DOMAIN_SCOPE/)
  assert.equal(await host.forInstance('shot').revise([]), undefined)
  assert.throws(
    () => host.forInstance('shot').revise([{ ...next, dependencies: [{ ...identity, instancePath: 'other' }] }]),
    /E_DOMAIN_SCOPE/
  )
  const pending = host.forInstance('shot').revise([next])
  assert.throws(() => host.sample(0), /E_DOMAIN_NOT_READY/)
  assert.equal(await pending, undefined)
  host.sample(0)
  assert.equal(shown, 9)
  assert.deepEqual(trace, [
    'prepare input:8',
    'prepare dependent:1',
    'show 9',
    'release dependent:1',
    'release input:3'
  ])
  const invalid = {
    ...next,
    inputVersion: 'invalid',
    execution: {
      level: 'L0' as const,
      prepare() {
        throw new Error('asset rejected')
      }
    }
  }
  await assert.rejects(() => host.revise([invalid]), /asset rejected/)
  assert.throws(() => host.sample(0), /E_DOMAIN_NOT_READY/)
  await host.revise([next])
  host.sample(0)
  assert.equal(shown, 9)
  await host.dispose()
})

test('结果对象在两个实例共享时，最后一个持有者退出才释放一次', async () => {
  const window = { fromSeconds: 0, toSeconds: 1 }
  for (const mode of ['dispose', 'together', 'successive']) {
    const host = createDomainMount([])
    const shared = { name: 'shared' }
    let releases = 0
    function node(instancePath: string, version: string, value: object, owns = true): ResolvedDomainNode {
      return {
        identity: { ...identity, instancePath },
        cache: context,
        inputVersion: version,
        dependencies: [],
        control: [],
        window,
        execution: {
          level: 'L0',
          prepare: () => value,
          ...(owns
            ? {
                release: (result: unknown) => {
                  if (result === shared) releases++
                }
              }
            : {})
        }
      }
    }
    host.forInstance('A').add(node('A', '1', shared), () => {})
    host.forInstance('B').add(node('B', '1', shared, mode !== 'successive'), () => {})
    await host.prepare()
    if (mode === 'together') await host.revise([node('A', '2', {}), node('B', '2', {})])
    if (mode === 'successive') {
      await host.forInstance('A').revise([node('A', '2', {})])
      assert.equal(releases, 0, 'B still reads the resource')
      await host.forInstance('B').revise([node('B', '2', {}, false)])
    }
    assert.equal(releases, mode === 'dispose' ? 0 : 1)
    await host.dispose()
    assert.equal(releases, 1, mode)
  }
})

test('烘焙窗口拒绝可表示的近邻子帧，并按项目格线读取整数帧', async () => {
  const fps = 30
  const start = 45
  const whole = (start + 1) / fps
  const almost = whole + Number.EPSILON
  assert.ok(almost > whole && almost < (start + 2) / fps)
  const mount = createDomainMount([])
  const seen: unknown[] = []
  let reads = 0
  mount.add(
    {
      identity,
      cache: context,
      inputVersion: 'strict-clock',
      dependencies: [],
      control: [],
      window: { fromSeconds: start / fps, toSeconds: (start + 3) / fps },
      execution: {
        level: 'L2',
        fps,
        budgetMs: 1000,
        maxTableBytes: 24,
        maxBytesPerFrame: 8,
        bake: () => ({
          frames: 3,
          bytes: 24,
          read: (frame) => {
            reads++
            return [frame]
          }
        })
      }
    },
    (value) => seen.push(value)
  )
  await mount.prepare()
  mount.sample((start + 2) / fps)
  mount.sample(whole)
  assert.deepEqual(seen, [[2], [1]])
  assert.throws(() => mount.sample(almost), /E_DOMAIN_L2_SUBFRAME/)
  assert.equal(reads, 2, '真实子帧不能读取或提交整数帧结果')
  mount.sample((start + 3) / fps)
  assert.equal(reads, 2, '排他的结束秒不读取该表')
  await mount.dispose()
})

test('烘焙表沿宿主项目帧格取样，非项目格起点保留局部时间窗', async () => {
  for (const fps of [24, 30, 60, 120, 30000 / 1001]) {
    for (const aligned of [true, false]) {
      const startFrame = 3
      const frameCount = 7
      const from = aligned ? startFrame / fps : (startFrame + 0.25) / fps
      const at = (i: number) => (aligned ? (startFrame + i) / fps : from + i / fps)
      if (fps === 30 && aligned) assert.notEqual(at(2), from + 2 / fps)
      const mount = createDomainMount([])
      const seen: unknown[] = []
      mount.add(
        {
          identity,
          cache: context,
          inputVersion: 'project-or-local-clock',
          dependencies: [],
          control: [],
          window: { fromSeconds: from, toSeconds: at(frameCount) },
          execution: {
            level: 'L2',
            fps,
            budgetMs: 1000,
            maxTableBytes: frameCount * 8,
            maxBytesPerFrame: 8,
            bake: () => ({ values: Array.from({ length: frameCount }, (_, i) => [i]) })
          }
        },
        (value) => seen.push(value)
      )
      await mount.prepare()
      for (const i of [6, 2, 0, 5, 2]) mount.sample(at(i))
      mount.sample(at(frameCount))
      assert.deepEqual(seen, [[6], [2], [0], [5], [2]])
      assert.throws(() => mount.sample((at(1) + at(2)) / 2), /E_DOMAIN_L2_SUBFRAME/)
      await mount.dispose()
    }
  }
})

test('挂载回调部分失败后恢复原输入，重新绑定新对象并与冷挂载一致', async () => {
  type Result = { n: number; released: boolean }
  const host = createDomainMount([])
  const cold = createDomainMount([])
  const calls: number[] = []
  let shown: Result | undefined
  let coldResult: Result | undefined
  const node = (n: number): ResolvedDomainNode => ({
    identity,
    cache: context,
    inputVersion: String(n),
    dependencies: [],
    control: [],
    window: { fromSeconds: 0, toSeconds: 1 },
    execution: {
      level: 'L0',
      prepare() {
        calls.push(n)
        return { n, released: false }
      },
      release(value) {
        ;(value as Result).released = true
      }
    }
  })
  try {
    host.forInstance('shot').add(node(1), (value) => {
      shown = value as Result
      // A component may have already touched its view before throwing.
      if (shown.n === 2) throw new Error('component rejected revision after binding')
    })
    cold.forInstance('shot').add(node(1), (value) => {
      coldResult = value as Result
    })
    await host.prepare()
    const original = shown!
    assert.equal(original.released, false)
    await assert.rejects(host.forInstance('shot').revise([node(2)]), /component rejected revision/)
    assert.equal(shown!.n, 2)
    assert.equal(original.released, false)
    assert.throws(() => host.sample(0), /E_DOMAIN_NOT_READY/)
    const failed = shown!
    await host.forInstance('shot').revise([node(1)])
    await cold.prepare()
    assert.deepEqual(shown, coldResult)
    assert.notEqual(shown, original)
    assert.equal(original.released, true)
    assert.equal(failed.released, true)
    assert.equal(shown!.released, false)
    // An unchanged warm revision neither prepares nor redelivers the result.
    const warm = shown
    calls.length = 0
    await host.forInstance('shot').revise([node(1)])
    assert.equal(shown, warm)
    assert.deepEqual(calls, [])
  } finally {
    await cold.dispose()
    await host.dispose()
  }
})

test('同一接触记录在不同显示帧率、分段、反序和重新准备下保留事件身份', async () => {
  const eventFields = ['subjectId', 'partId', 'surfaceId', 'kind', 'crossingIndex', 'seconds'] as const
  async function mountAt(fps: number) {
    const host = createDomainMount([])
    const queryIdentity = { ...identity, resultName: 'sampledContacts' }
    const track = () =>
      waterTrack(
        'actor',
        'hand',
        'water',
        [
          { frame: 0, position: [0, 3, 0] },
          { frame: fps, position: [1, -5, 0] },
          { frame: 2 * fps, position: [2, 3, 0] }
        ],
        0,
        fps
      )
    type Track = ReturnType<typeof track>
    let version = ''
    let frameEvents: unknown[] = []
    host.add(
      {
        identity,
        cache: context,
        dependencies: [],
        control: [],
        inputVersion: 'fixed-contact-' + fps,
        window: { fromSeconds: 0, toSeconds: 2 },
        execution: { level: 'L0', prepare: track }
      },
      (value) => {
        version = (value as Track).contactSource('shot').version
      }
    )
    host.add(
      {
        identity: queryIdentity,
        cache: context,
        dependencies: [identity],
        control: [],
        inputVersion: 'fixed-window-' + fps,
        window: { fromSeconds: 0, toSeconds: 2 },
        execution: {
          level: 'L1',
          maxError: 0,
          error: {
            fromSeconds: 0,
            toSeconds: 2,
            bound: 0,
            unit: 'identity',
            reference: 'exact events',
            metric: 'identity'
          },
          query: (seconds, [source]) =>
            (source as Track)
              .eventsIn(seconds, (Math.round(seconds * fps) + 1) / fps)
              .map((event) => eventFields.map((key) => event[key]))
        }
      },
      (value) => {
        frameEvents = value as unknown[]
      }
    )
    await host.prepare()
    return {
      version,
      at: (frame: number) => {
        frameEvents = []
        host.sample(frame / fps)
        return frameEvents
      },
      dispose: () => host.dispose()
    }
  }
  const expected = [
    ['actor', 'hand', 'water', 'enter', 0, 0.375],
    ['actor', 'hand', 'water', 'exit', 0, 1.625]
  ]
  for (const fps of [24, 60]) {
    const live = await mountAt(fps)
    const cold = await mountAt(fps)
    try {
      const full = Array.from({ length: fps * 2 }, (_, frame) => live.at(frame))
      assert.deepEqual(full.flat(), expected)
      const cut = Math.ceil(0.375 * fps)
      const split = [
        ...Array.from({ length: cut }, (_, frame) => cold.at(frame)),
        ...Array.from({ length: fps * 2 - cut }, (_, frame) => cold.at(frame + cut))
      ]
      assert.deepEqual(split, full)
      assert.deepEqual(
        Array.from({ length: fps * 2 }, (_, frame) => cold.at(fps * 2 - frame - 1)),
        full.slice().reverse()
      )
      assert.equal(cold.version, live.version)
      if (fps === 24) assert.deepEqual([full[8], full[9]], [[], [expected[0]]])
      if (fps === 60) assert.deepEqual([full[21], full[22], full[23]], [[], [expected[0]], []])
    } finally {
      await cold.dispose()
      await live.dispose()
    }
  }
})

test('接触记录的右端归下一窗口，即使秒乘帧率会落在结束帧内侧', () => {
  const fps = 49
  const fence = 1 / fps
  const path = waterTrack(
    'actor',
    'hand',
    'water',
    [
      { frame: 0, position: [0, 1, 0] },
      { frame: 1, position: [1, 0, 0] },
      { frame: 2, position: [2, -1, 0] }
    ],
    0,
    fps
  )
  const event = path.entries[0]!
  assert.equal(event.seconds, fence)
  assert.ok(event.seconds * fps < 1, 'a frame-space round trip would incorrectly include the right endpoint')
  assert.deepEqual(path.eventsIn(0, fence), [])
  assert.deepEqual(path.eventsIn(fence, 2 / fps), [event])
})

test('首个绑定回调重入销毁时，当前借用仍有效且不把资源交给下一回调', async () => {
  const mount = createDomainMount([])
  const calls: string[] = []
  const freed: string[] = []
  let closing: Promise<void> | undefined
  const node = (resultName: string): ResolvedDomainNode => ({
    identity: { ...identity, resultName },
    cache: context,
    inputVersion: 'v1',
    dependencies: [],
    control: [],
    window: { fromSeconds: 0, toSeconds: 1 },
    execution: {
      level: 'L0',
      prepare: () => ({ freed: false }),
      release: (value) => {
        ;(value as { freed: boolean }).freed = true
        freed.push(resultName)
      }
    }
  })
  const second = node('second')
  mount.add(node('first'), (value) => {
    calls.push('first-start')
    closing = mount.dispose()
    calls.push((value as { freed: boolean }).freed ? 'first-freed' : 'first-live')
  })
  mount.add(second, (value) => {
    calls.push((value as { freed: boolean }).freed ? 'second-freed' : 'second-live')
  })
  await assert.rejects(mount.prepare(), /E_DOMAIN_STALE: mount disposed/)
  await closing
  assert.deepEqual(calls, ['first-start', 'first-live'])
  assert.deepEqual(freed.sort(), ['first', 'second'])
  assert.throws(() => mount.sample(0), /E_DOMAIN_NOT_READY/)
})

test('取样回调重入销毁时停止分发，并使并发销毁调用收到同一个异步释放错误', async () => {
  const mount = createDomainMount([])
  const source = { ...identity, resultName: 'source' }
  const sampleResult = { freed: false }
  let closing: Promise<void> | undefined
  let secondClosing: Promise<void> | undefined
  let releases = 0
  const releaseError = new Error('release failed')
  const views: string[] = []
  mount.add(
    {
      identity: source,
      cache: context,
      inputVersion: 'v1',
      dependencies: [],
      control: [],
      window: { fromSeconds: 0, toSeconds: 1 },
      execution: {
        level: 'L0',
        prepare: () => sampleResult,
        release: async () => {
          releases++
          sampleResult.freed = true
          await Promise.resolve()
          throw releaseError
        }
      }
    },
    () => {}
  )
  for (const resultName of ['first-sample', 'second-sample']) {
    mount.add(
      {
        identity: { ...identity, resultName },
        cache: context,
        inputVersion: 'v1',
        dependencies: [source],
        control: [],
        window: { fromSeconds: 0, toSeconds: 1 },
        execution: {
          level: 'L1',
          maxError: 0,
          error: { bound: 0, unit: 'm', reference: 'source', metric: 'identity', fromSeconds: 0, toSeconds: 1 },
          query: (_, [value]) => value
        }
      },
      (value) => {
        views.push(resultName)
        if (resultName === 'first-sample') {
          closing = mount.dispose()
          void closing.catch(() => {})
          secondClosing = mount.dispose()
          void secondClosing.catch(() => {})
          views.push((value as { freed: boolean }).freed ? 'sample-freed' : 'sample-live')
        }
      }
    )
  }
  await mount.prepare()
  // Record behavior without leaving a rejected cleanup unobserved on the red side.
  let sampledError: unknown
  try {
    mount.sample(0)
  } catch (error) {
    sampledError = error
  }
  const settlements = await Promise.allSettled([closing!, secondClosing!])
  assert.match(String(sampledError), /E_DOMAIN_STALE: mount disposed/)
  assert.deepEqual(views, ['first-sample', 'sample-live'])
  assert.equal(releases, 1)
  assert.equal(sampleResult.freed, true)
  for (const settled of settlements) {
    assert.equal(settled.status, 'rejected')
    assert.deepEqual((settled as PromiseRejectedResult).reason.errors, [releaseError])
  }
})

test('挂载依赖倒序登记时，上游资源先交给生产消费者；仅重排资产清单不重算', async () => {
  const mount = createDomainMount([])
  const upstream = { ...identity, resultName: 'surface' }
  const downstream = { ...identity, resultName: 'material' }
  const seen: string[] = []
  let calls = 0
  const first: ResolvedDomainNode = {
    identity: upstream,
    inputVersion: 'terrain',
    cache: {
      ...context,
      assets: [
        { id: 'mesh', digest: 'm1' },
        { id: 'normal', digest: 'n1' }
      ]
    },
    window: { fromSeconds: 0, toSeconds: 3 },
    dependencies: [],
    control: [],
    execution: { level: 'L0', prepare: () => ++calls }
  }
  const second: ResolvedDomainNode = {
    ...first,
    dependencies: [upstream],
    identity: downstream,
    execution: { level: 'L0', prepare: ([surface]) => surface }
  }
  mount.add(second, (surface) => {
    assert.equal(surface, calls)
    assert.equal(seen.at(-1), 'surface:' + calls)
    seen.push('material:' + calls)
  })
  mount.add(first, (surface) => seen.push('surface:' + surface))
  try {
    await mount.prepare()
    await mount.revise([
      {
        ...first,
        cache: {
          assets: [...first.cache.assets].reverse(),
          solverVersion: 'v1',
          stepSeconds: null,
          units: 'm',
          seed: null
        }
      }
    ])
    assert.equal(calls, 1)
    assert.deepEqual(seen, ['surface:1', 'material:1'])
    await mount.revise([
      {
        ...first,
        cache: {
          ...first.cache,
          assets: [
            { id: 'mesh', digest: 'm2' },
            { id: 'normal', digest: 'n1' }
          ]
        }
      }
    ])
    assert.deepEqual(seen, ['surface:1', 'material:1', 'surface:2', 'material:2'])
  } finally {
    await mount.dispose()
  }
})

test('宿主只在依赖结果采样成功后按同一顺序发布，并拒绝重入改变此帧', async () => {
  const mount = createDomainMount([])
  const source = { ...identity, resultName: 'motion' }
  const view = { ...identity, resultName: 'view' }
  const claims: string[] = []
  let refuseView = true
  const base = {
    cache: context,
    inputVersion: 'v1',
    control: [],
    window: { fromSeconds: 0, toSeconds: 2 }
  }
  const first: ResolvedDomainNode & { execution: Extract<ResolvedDomainNode['execution'], { level: 'L1' }> } = {
    ...base,
    identity: source,
    dependencies: [],
    execution: {
      level: 'L1',
      maxError: 0,
      error: { bound: 0, unit: 'm', reference: 'motion', metric: 'position', ...base.window },
      query: (seconds) => seconds * 2
    }
  }
  const second: ResolvedDomainNode = {
    ...first,
    identity: view,
    dependencies: [source],
    execution: {
      ...first.execution,
      query: (seconds, [motion]) => {
        if (refuseView) throw new Error('cannot sample unrelated generation')
        return Number(motion) + seconds
      }
    }
  }
  mount.add(second, (value) => {
    assert.deepEqual(claims, ['motion:1'])
    claims.push('view:' + value)
  })
  mount.add(first, (value) => {
    assert.throws(() => mount.sample(1.5), /E_DOMAIN_SAMPLE: reentrant/)
    assert.throws(() => mount.revise([first]), /E_DOMAIN_MOUNT: cannot revise now/)
    claims.push('motion:' + value)
  })
  try {
    await mount.prepare()
    assert.throws(() => mount.sample(0.5), /E_DOMAIN_SAMPLE/)
    assert.deepEqual(claims, [], 'partial query batch must not update views')
    refuseView = false
    mount.sample(0.5)
    assert.deepEqual(claims, ['motion:1', 'view:1.5'])
    await mount.revise([first])
  } finally {
    await mount.dispose()
  }
})
