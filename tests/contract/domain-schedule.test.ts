import test from 'node:test'
import { waterTrack } from '@framegantry/scene3d'
import { dropletSample } from '../../packages/engine/scene3d/src/environment/spray.ts'
import assert from 'node:assert/strict'
import { cameraPath } from '../../packages/engine/authoring/src/motion/camera.ts'
import {
  createDomainScheduler,
  replayDomainCheckpoint,
  type ResolvedDomainNode
} from '../../packages/engine/authoring/src/levels.ts'

const inputContext: ResolvedDomainNode['cache'] = {
  seed: 0,
  units: 'm',
  stepSeconds: null,
  assets: [],
  solverVersion: 'test-v1'
}

test('检查点从最近有效前缀恢复，过期版本重算并记录存储、步数和耗时', () => {
  let clock = 0
  const replay = (version: string) =>
    replayDomainCheckpoint({
      version,
      initial: 0,
      targetStep: 8,
      checkpoints: [{ version: 'v1', step: 4, state: 4 }],
      maxCheckpointBytes: 1024,
      maxReplaySteps: 8,
      budgetMs: 20,
      now: () => clock,
      step: (state: number) => {
        clock++
        return state + 1
      }
    })
  const restored = replay('v1')
  assert.equal(restored.value, 8)
  assert.equal(restored.record.replaySteps, 4)
  assert.equal(restored.record.elapsedMs, 4)
  assert.equal(
    restored.record.checkpointBytes,
    new TextEncoder().encode(JSON.stringify([{ version: 'v1', step: 4, state: 4 }])).length
  )
  const stale = replay('v2')
  assert.equal(stale.value, 8)
  assert.equal(stale.record.replaySteps, 8)
  assert.equal(stale.record.elapsedMs, 8)
  assert.throws(
    () =>
      replayDomainCheckpoint({
        version: 'v1',
        initial: Number.NaN,
        targetStep: 1,
        checkpoints: [],
        maxCheckpointBytes: 1024,
        maxReplaySteps: 1,
        budgetMs: 20,
        step: (v: number) => v
      }),
    /E_DOMAIN_CHECKPOINT_INPUT/
  )
})

test('检查点的存储、最远步数和恢复耗时超预算均拒绝', () => {
  let clock = 0
  const input = {
    version: 'v1',
    initial: 0,
    targetStep: 4,
    checkpoints: [{ version: 'v1', step: 1, state: 1 }],
    maxCheckpointBytes: 1024,
    maxReplaySteps: 4,
    budgetMs: 10,
    now: () => clock,
    step: (value: number) => {
      clock++
      return value + 1
    }
  }
  assert.throws(() => replayDomainCheckpoint({ ...input, maxCheckpointBytes: 1 }), /E_DOMAIN_CHECKPOINT_CAPACITY/)
  assert.throws(() => replayDomainCheckpoint({ ...input, maxReplaySteps: 2 }), /E_DOMAIN_CHECKPOINT_STEPS/)
  assert.throws(() => replayDomainCheckpoint({ ...input, budgetMs: 2 }), /E_DOMAIN_CHECKPOINT_TIMEOUT/)
  assert.equal(replayDomainCheckpoint({ ...input, budgetMs: 10 }).value, 4)
})

test('L0 对同一实例输入只准备一次，换视图不重建，改局部输入重建', async () => {
  let builds = 0
  const scheduler = createDomainScheduler()
  const node = (inputVersion: string, cache = inputContext) => ({
    identity: { instancePath: 'shot/actor', objectId: 'rail', resultName: 'mesh' },
    inputVersion,
    cache,
    dependencies: [],
    control: [],
    window: { fromSeconds: 0, toSeconds: 4 },
    execution: { level: 'L0' as const, prepare: () => ({ outline: ++builds }) }
  })
  const sample = async (version: string, view: string, seconds: number) => {
    const prepared = await scheduler.prepare([node(version)])
    return prepared.sample(
      seconds,
      (results) => ({ view, outline: results[0] }),
      (frame) => frame
    )
  }
  assert.deepEqual(await sample('section-a', 'left', 0), { view: 'left', outline: { outline: 1 } })
  assert.deepEqual(await sample('section-a', 'right', 1.5), { view: 'right', outline: { outline: 1 } })
  assert.equal(builds, 1)
  assert.deepEqual(await sample('section-b', 'right', 1.5), { view: 'right', outline: { outline: 2 } })
  for (const cache of [
    { ...inputContext, seed: 1 },
    { ...inputContext, units: 'cm' },
    { ...inputContext, stepSeconds: 0.1 },
    { ...inputContext, assets: [{ id: 'mesh', digest: 'v2' }] },
    { ...inputContext, solverVersion: 'test-v2' }
  ]) {
    await scheduler.prepare([node('section-b', cache)])
  }
  assert.equal(builds, 7)
})

test('已准备结果在同步 seek 返回前完成求值、锁定和绘制', async () => {
  const prepared = await createDomainScheduler().prepare([
    {
      identity: { instancePath: 'shot', objectId: 'actor', resultName: 'position' },
      cache: inputContext,
      inputVersion: 'v1',
      dependencies: [],
      control: [],
      window: { fromSeconds: 0, toSeconds: 2 },
      execution: { level: 'L0', prepare: () => 7 }
    }
  ])
  const order: string[] = []
  const result = prepared.sample(
    0.5,
    (values) => {
      order.push('view')
      return values[0]
    },
    (view) => {
      order.push('draw')
      return view
    }
  )
  assert.deepEqual(order, ['view', 'draw'])
  assert.equal(result, 7)
})

test('依赖先于消费者准备，依赖输入变化使消费者失效', async () => {
  const scheduler = createDomainScheduler()
  const order: string[] = []
  const producer = { instancePath: 'shot', objectId: 'a', resultName: 'path' }
  const consumer = { instancePath: 'shot', objectId: 'b', resultName: 'pose' }
  const run = async (version: string) => {
    const prepared = await scheduler.prepare([
      {
        identity: consumer,
        cache: inputContext,
        inputVersion: 'pose-v1',
        dependencies: [producer],
        control: [],
        window: { fromSeconds: 0, toSeconds: 2 },
        execution: {
          level: 'L0',
          prepare: ([v]: readonly unknown[]) => {
            order.push('consumer')
            return Number(v) + 1
          }
        }
      },
      {
        identity: producer,
        cache: inputContext,
        inputVersion: version,
        dependencies: [],
        control: [],
        window: { fromSeconds: 0, toSeconds: 2 },
        execution: {
          level: 'L0',
          prepare: () => {
            order.push('producer')
            return Number(version)
          }
        }
      }
    ])
    return prepared.sample(
      0.5,
      (results) => results,
      (results) => results
    )
  }
  assert.deepEqual(await run('1'), [1, 2])
  assert.deepEqual(await run('2'), [2, 3])
  assert.deepEqual(order, ['producer', 'consumer', 'producer', 'consumer'])
})

test('写入同一对象同一通道的重叠硬约束必须冲突，互不重叠可共存', async () => {
  const scheduler = createDomainScheduler()
  const make = (resultName: string, fromSeconds: number, toSeconds: number) => ({
    identity: { instancePath: 'shot', objectId: 'actor', resultName },
    cache: inputContext,
    inputVersion: resultName,
    dependencies: [],
    control: [{ objectId: 'actor', channel: 'rotation', mode: 'hard' as const, fromSeconds, toSeconds }],
    window: { fromSeconds: 0, toSeconds: 4 },
    execution: { level: 'L0' as const, prepare: () => resultName }
  })
  await assert.rejects(() => scheduler.prepare([make('a', 0, 2), make('b', 1, 3)]), /E_DOMAIN_CONTROL.*rotation/)
  const prepared = await scheduler.prepare([make('a', 0, 2), make('b', 2, 3)])
  assert.deepEqual(
    await prepared.sample(
      1,
      (v) => v,
      (v) => v
    ),
    ['a', 'b']
  )
})

test('预测命中只参与约束，最终末端避开表面时不向下游发事件', async () => {
  const identity = (resultName: string) => ({ instancePath: 'shot', objectId: 'actor', resultName })
  const node = (name: string, deps: string[], query: (values: readonly unknown[]) => unknown): ResolvedDomainNode => ({
    identity: identity(name),
    inputVersion: 'v1',
    cache: inputContext,
    dependencies: deps.map(identity),
    control: [],
    window: { fromSeconds: 0, toSeconds: 1 },
    execution: { level: 'L0', prepare: query }
  })
  const track = (height: number) =>
    waterTrack(
      'actor',
      'hand',
      'surface',
      [
        { frame: 0, position: [0, 1, 0] },
        { frame: 12, position: [0, height, 0] }
      ],
      0,
      24
    ).entries
  for (const avoid of [true, false]) {
    const plan = await createDomainScheduler().prepare([
      node('downstream', ['actual'], ([events]) => events),
      node('actual', ['final'], ([height]) => track(Number(height))),
      node('final', ['candidate'], ([candidate]) => (avoid && (candidate as unknown[]).length ? 0.5 : -1)),
      node('candidate', ['predicted'], ([height]) => track(Number(height))),
      node('predicted', ['root'], ([root]) => Number(root) - 2),
      node('root', [], () => 1)
    ])
    assert.equal((plan.readPrepared(identity('candidate')) as unknown[]).length, 1)
    assert.equal((plan.readPrepared(identity('downstream')) as unknown[]).length, avoid ? 0 : 1)
  }
})

test('L1 在子帧纯查询，误差承诺无法满足时拒绝', async () => {
  const scheduler = createDomainScheduler()
  const node = {
    identity: { instancePath: 'shot', objectId: 'stone', resultName: 'height' },
    cache: inputContext,
    inputVersion: 'gravity-v1',
    dependencies: [],
    control: [],
    window: { fromSeconds: 0, toSeconds: 2 },
    execution: {
      level: 'L1' as const,
      error: {
        bound: 0.01,
        unit: 'm',
        reference: 'analytic-parabola',
        metric: 'absolute',
        fromSeconds: 0,
        toSeconds: 2
      },
      maxError: 0.02,
      query: (seconds: number) => 2 - seconds * seconds
    }
  }
  const prepared = await scheduler.prepare([node])
  for (const [time, expected] of [
    [0, 2],
    [0.5, 1.75],
    [1.5, -0.25]
  ]) {
    assert.equal(
      await prepared.sample(
        time!,
        (values) => values[0],
        (value) => value
      ),
      expected
    )
  }
  await assert.rejects(
    () => scheduler.prepare([{ ...node, execution: { ...node.execution, maxError: 0.005 } }]),
    /E_DOMAIN_ERROR_BOUND/
  )
})

test('L0 不接受依赖采样时间的上游结果', async () => {
  const scheduler = createDomainScheduler()
  const trajectory = { instancePath: 'shot', objectId: 'actor', resultName: 'trajectory' }
  const dynamic = {
    identity: trajectory,
    cache: inputContext,
    inputVersion: 'v1',
    dependencies: [],
    control: [],
    window: { fromSeconds: 0, toSeconds: 2 },
    execution: {
      level: 'L1' as const,
      error: { bound: 0, unit: 'm', reference: 'exact', metric: 'absolute', fromSeconds: 0, toSeconds: 2 },
      maxError: 0,
      query: (seconds: number) => seconds
    }
  }
  const invalid = {
    identity: { ...trajectory, resultName: 'final-pose' },
    cache: inputContext,
    inputVersion: 'v1',
    dependencies: [trajectory],
    control: [],
    window: { fromSeconds: 0, toSeconds: 2 },
    execution: { level: 'L0' as const, prepare: (dependencies: readonly unknown[]) => dependencies[0] }
  }
  await assert.rejects(() => scheduler.prepare([invalid, dynamic]), /E_DOMAIN_STATIC_DEPENDENCY/)
})

test('求值后才锁定视图和绘制，求值失败不得复用上一帧', async () => {
  const scheduler = createDomainScheduler()
  const stages: string[] = []
  const node = {
    identity: { instancePath: 'shot', objectId: 'actor', resultName: 'pose' },
    cache: inputContext,
    inputVersion: 'v1',
    dependencies: [],
    control: [],
    window: { fromSeconds: 0, toSeconds: 2 },
    execution: {
      level: 'L1' as const,
      error: { bound: 0, unit: 'm', reference: 'exact', metric: 'absolute', fromSeconds: 0, toSeconds: 2 },
      maxError: 0,
      query: (seconds: number) => {
        stages.push('evaluate')
        if (seconds === 1) throw new Error('bad sample')
        return seconds
      }
    }
  }
  const prepared = await scheduler.prepare([node])
  assert.equal(
    await prepared.sample(
      0,
      (values) => {
        stages.push('view')
        return values[0]
      },
      (view) => {
        stages.push('draw')
        return view
      }
    ),
    0
  )
  assert.throws(
    () =>
      prepared.sample(
        1,
        () => {
          stages.push('view')
          return 1
        },
        () => {
          stages.push('draw')
          return 1
        }
      ),
    /bad sample/
  )
  assert.deepEqual(stages, ['evaluate', 'view', 'draw', 'evaluate'])
})

test('L2 两个读取方共享烘焙表，超时结果拒用且输入改变重算', async () => {
  let now = 0,
    bakes = 0
  const scheduler = createDomainScheduler({ now: () => now })
  const node = (version: string, delay: number) => ({
    identity: { instancePath: 'shot', objectId: 'stone', resultName: 'trajectory' },
    cache: inputContext,
    inputVersion: version,
    dependencies: [],
    control: [],
    window: { fromSeconds: 0, toSeconds: 1 },
    execution: {
      level: 'L2' as const,
      fps: 2,
      budgetMs: 5,
      maxTableBytes: 64,
      maxBytesPerFrame: 16,
      bake: async () => {
        bakes++
        now += delay
        return { values: [[bakes], [bakes + 10]] }
      }
    }
  })
  const trajectory = node('v1', 1)
  const reader = (name: string, factor: number) => ({
    identity: { instancePath: 'shot', objectId: name, resultName: 'sample' },
    cache: inputContext,
    inputVersion: 'v1',
    dependencies: [trajectory.identity],
    control: [],
    window: { fromSeconds: 0, toSeconds: 1 },
    execution: {
      level: 'L1' as const,
      error: { bound: 0, unit: 'm', reference: 'table', metric: 'absolute', fromSeconds: 0, toSeconds: 1 },
      maxError: 0,
      query: (_seconds: number, dependencies: readonly unknown[]) => (dependencies[0] as number[])[0]! * factor
    }
  })
  const prepared = await scheduler.prepare([reader('a', 1), reader('b', 2), trajectory])
  assert.deepEqual(prepared.records[0], {
    identity: { instancePath: 'shot', objectId: 'stone', resultName: 'trajectory' },
    inputVersion: 'v1',
    consumers: [
      { instancePath: 'shot', objectId: 'a', resultName: 'sample' },
      { instancePath: 'shot', objectId: 'b', resultName: 'sample' }
    ],
    level: 'L2',
    budgetMs: 5,
    elapsedMs: 1,
    tableBytes: 16,
    stage: 'prepare'
  })
  assert.deepEqual(
    await prepared.sample(
      0,
      (values) => values.slice(1),
      (view) => view
    ),
    [1, 2]
  )
  assert.deepEqual(
    await prepared.sample(
      0.5,
      (values) => values[0],
      (view) => view
    ),
    [11]
  )
  assert.equal(bakes, 1)
  await assert.rejects(() => scheduler.prepare([node('v2', 6)]), /E_DOMAIN_L2_TIMEOUT.*shot/)
  assert.throws(
    () =>
      prepared.sample(
        0,
        (v) => v,
        (v) => v
      ),
    /E_DOMAIN_STALE/
  )
  const recovered = await scheduler.prepare([node('v2', 1)])
  assert.deepEqual(
    await recovered.sample(
      0,
      (values) => values[0],
      (view) => view
    ),
    [3]
  )
  assert.equal(bakes, 3)
})

test('并发读者等待同一份准备，旧版本异步完成不得覆盖新版本', async () => {
  const scheduler = createDomainScheduler()
  let builds = 0,
    disposed = 0,
    release!: () => void
  const waiting = new Promise<void>((resolve) => {
    release = resolve
  })
  const node = (version: string) => ({
    identity: { instancePath: 'shot', objectId: 'stone', resultName: 'mesh' },
    cache: inputContext,
    inputVersion: version,
    dependencies: [],
    control: [],
    window: { fromSeconds: 0, toSeconds: 1 },
    execution: {
      level: 'L0' as const,
      prepare: async () => {
        builds++
        if (version === 'old') await waiting
        return version
      },
      release: () => {
        disposed++
      }
    }
  })
  const first = scheduler.prepare([node('old')])
  const same = scheduler.prepare([node('old')])
  const newer = await scheduler.prepare([node('new')])
  release()
  await assert.rejects(first, /E_DOMAIN_STALE/)
  await assert.rejects(same, /E_DOMAIN_STALE/)
  assert.equal(builds, 2)
  assert.equal(disposed, 1)
  assert.equal(
    await newer.sample(
      0,
      (v) => v[0],
      (v) => v
    ),
    'new'
  )
})

test('L2 准备中记录检查点重放，采样只读完成的表', async () => {
  let steps = 0
  const scheduler = createDomainScheduler()
  const prepared = await scheduler.prepare([
    {
      identity: { instancePath: 'shot', objectId: 'stone', resultName: 'baked' },
      cache: inputContext,
      inputVersion: 'v1',
      dependencies: [],
      control: [],
      window: { fromSeconds: 0, toSeconds: 1 },
      execution: {
        level: 'L2',
        fps: 2,
        budgetMs: 100,
        maxTableBytes: 64,
        maxBytesPerFrame: 8,
        bake: () => {
          const replayed = replayDomainCheckpoint({
            version: 'v1',
            initial: 0,
            targetStep: 4,
            checkpoints: [{ version: 'v1', step: 2, state: 2 }],
            maxCheckpointBytes: 1024,
            maxReplaySteps: 4,
            budgetMs: 100,
            step: (state: number) => {
              steps++
              return state + 1
            }
          })
          return { values: [[replayed.value], [replayed.value + 1]], checkpoint: replayed.record }
        }
      }
    }
  ])
  assert.equal(steps, 2)
  assert.equal(prepared.records[0]!.checkpoint?.replaySteps, 2)
  assert.ok(prepared.records[0]!.checkpoint!.checkpointBytes > 0)
  assert.deepEqual(
    await prepared.sample(
      0.5,
      (values) => values[0],
      (value) => value
    ),
    [5]
  )
  assert.equal(steps, 2)
})

test('可中断烘焙超时发送中止信号并拒绝结果', async () => {
  const scheduler = createDomainScheduler()
  let aborted = false
  await assert.rejects(
    () =>
      scheduler.prepare([
        {
          identity: { instancePath: 'shot', objectId: 'stone', resultName: 'baked' },
          cache: inputContext,
          inputVersion: 'v1',
          dependencies: [],
          control: [],
          window: { fromSeconds: 0, toSeconds: 1 },
          execution: {
            level: 'L2',
            fps: 2,
            budgetMs: 10,
            maxTableBytes: 64,
            maxBytesPerFrame: 8,
            abortable: true,
            bake: (_deps: readonly unknown[], signal: AbortSignal) =>
              new Promise((_resolve, reject) => {
                if (!signal) return reject(new Error('missing signal'))
                signal.addEventListener(
                  'abort',
                  () => {
                    aborted = true
                    reject(new Error('aborted'))
                  },
                  { once: true }
                )
              })
          }
        }
      ]),
    /E_DOMAIN_L2_TIMEOUT/
  )
  assert.equal(aborted, true)
})

test('L2 超容量、空表与子帧分别拒绝且不静默降级', async () => {
  const scheduler = createDomainScheduler()
  const node = {
    identity: { instancePath: 'shot', objectId: 'stone', resultName: 'trajectory' },
    cache: inputContext,
    inputVersion: 'v1',
    dependencies: [],
    control: [],
    window: { fromSeconds: 0, toSeconds: 1 },
    execution: {
      level: 'L2' as const,
      fps: 2,
      budgetMs: 100,
      maxTableBytes: 8,
      maxBytesPerFrame: 16,
      bake: () => ({ values: [[1], [2]] })
    }
  }
  await assert.rejects(() => scheduler.prepare([node]), /E_DOMAIN_L2_CAPACITY.*stone/)
  await assert.rejects(
    () => scheduler.prepare([{ ...node, execution: { ...node.execution, bake: () => ({ values: [] }) } }]),
    /E_DOMAIN_L2_NO_TABLE.*stone/
  )
  await assert.rejects(
    () =>
      scheduler.prepare([
        { ...node, execution: { ...node.execution, maxTableBytes: 16, bake: () => ({ values: [[1]] }) } }
      ]),
    /E_DOMAIN_L2_NO_TABLE.*stone/
  )
  const prepared = await scheduler.prepare([{ ...node, execution: { ...node.execution, maxTableBytes: 16 } }])
  assert.throws(
    () =>
      prepared.sample(
        0.25,
        (v) => v,
        (v) => v
      ),
    /E_DOMAIN_L2_SUBFRAME/
  )
})

test('输入回到旧版本时，不能复活旧批次的句柄或让迟到的异步结果替换新批次', async () => {
  const scheduler = createDomainScheduler()
  const identity = { instancePath: 'scene', objectId: 'part', resultName: 'shape' }
  const freed: object[] = []
  const node = (inputVersion: string, prepare: () => object | Promise<object>): ResolvedDomainNode => ({
    identity,
    inputVersion,
    cache: inputContext,
    dependencies: [],
    control: [],
    window: { fromSeconds: 0, toSeconds: 1 },
    execution: {
      level: 'L0',
      prepare,
      release: (value) => {
        freed.push(value as object)
      }
    }
  })
  let deliver!: (value: object) => void
  const oldValue = { mesh: 'already published A' }
  const freshValue = { mesh: 'current A' }
  const supersededValue = { mesh: 'stale C' }
  try {
    const old = await scheduler.prepare([node('A', () => oldValue)])
    await scheduler.prepare([node('B', () => ({}))])
    await scheduler.releaseRetired()
    const current = await scheduler.prepare([node('A', () => freshValue)])
    assert.deepEqual(freed, [oldValue])
    assert.throws(() => old.readPrepared(identity), /E_DOMAIN_STALE/)
    assert.equal(current.readPrepared(identity), freshValue)
    const pending = scheduler.prepare([
      node(
        'C',
        () =>
          new Promise((resolve) => {
            deliver = resolve
          })
      )
    ])
    const stale = assert.rejects(pending, /E_DOMAIN_STALE/)
    await scheduler.prepare([node('D', () => ({}))])
    const newest = await scheduler.prepare([node('C', () => freshValue)])
    deliver(supersededValue)
    await stale
    assert.equal(newest.readPrepared(identity), freshValue)
    const reused = await scheduler.prepare([node('C', () => assert.fail('fresh completion must be cached'))])
    assert.equal(reused.readPrepared(identity), freshValue)
    assert.equal(freed.filter((value) => value === supersededValue).length, 1)
  } finally {
    await scheduler.dispose()
  }
})

test('依赖回到原输入时，隔离迟到生产者并保护它仍借用的资源', async () => {
  const scheduler = createDomainScheduler()
  const source = { instancePath: 'shot', objectId: 'part', resultName: 'source' }
  const consumer = { ...source, resultName: 'derived' }
  const a = { id: 'old', released: false }
  const b = { id: 'interim', released: false }
  const fresh = { id: 'fresh', released: false }
  const freed: unknown[] = []
  let start!: () => void, unblock!: () => void
  const started = new Promise<void>((resolve) => {
    start = resolve
  })
  const waiting = new Promise<void>((resolve) => {
    unblock = resolve
  })
  const node = (
    identity: typeof source,
    inputVersion: string,
    dependencies: (typeof source)[],
    prepare: (values: readonly unknown[]) => unknown | Promise<unknown>
  ): ResolvedDomainNode => ({
    identity,
    inputVersion,
    dependencies,
    cache: inputContext,
    control: [],
    window: { fromSeconds: 0, toSeconds: 1 },
    execution: {
      level: 'L0',
      prepare,
      release: (value) => {
        freed.push(value)
        if (value === a || value === b || value === fresh) (value as typeof a).released = true
      }
    }
  })
  const sourceA = (value: typeof a) => node(source, 'A', [], () => value)
  try {
    const slow = scheduler.prepare([
      sourceA(a),
      node(consumer, 'stable', [source], async ([parent]) => {
        start()
        await waiting
        assert.equal(a.released, false)
        return { parent }
      })
    ])
    const rejected = assert.rejects(slow, /E_DOMAIN_STALE/)
    await started
    await scheduler.prepare([node(source, 'B', [], () => b)])
    await scheduler.releaseRetired()
    // If the assertion was to fail, still allow the pending owner to settle.
    const releasedWhileRunning = a.released
    await scheduler.prepare([sourceA(fresh)])
    unblock()
    await rejected
    assert.equal(releasedWhileRunning, false)
    assert.equal(a.released, true)
    assert.equal(freed.filter((value) => value === a).length, 1)
    const current = await scheduler.prepare([
      sourceA(fresh),
      node(consumer, 'stable', [source], ([parent]) => ({ parent }))
    ])
    assert.equal((current.readPrepared(consumer) as { parent: unknown }).parent, fresh)
    assert.equal(fresh.released, false)
    await scheduler.prepare([node(source, 'B', [], () => ({ id: 'B2' }))])
    const third = { id: 'third', released: false }
    const again = await scheduler.prepare([
      sourceA(third),
      node(consumer, 'stable', [source], ([parent]) => ({ parent }))
    ])
    assert.equal((again.readPrepared(consumer) as { parent: unknown }).parent, third)
  } finally {
    unblock()
    await scheduler.dispose()
  }
})

test('同一对象再次发布后，旧释放批准不能抢在新绑定提交前回收它', async () => {
  const scheduler = createDomainScheduler()
  const source = { instancePath: 'scene', objectId: 'part', resultName: 'mesh' }
  const reader = { ...source, resultName: 'dependent' }
  const object = {}
  let released = 0
  let ready!: () => void
  let finish!: () => void
  const started = new Promise<void>((resolve) => {
    ready = resolve
  })
  const gate = new Promise<void>((resolve) => {
    finish = resolve
  })
  const node = (inputVersion: string, value: object): ResolvedDomainNode => ({
    identity: source,
    inputVersion,
    cache: inputContext,
    dependencies: [],
    control: [],
    window: { fromSeconds: 0, toSeconds: 1 },
    execution: {
      level: 'L0',
      prepare: () => value,
      release: () => {
        if (value === object) released++
      }
    }
  })
  try {
    const first = node('A', object)
    const pending = scheduler.prepare([
      first,
      {
        ...first,
        identity: reader,
        dependencies: [source],
        execution: {
          level: 'L0',
          prepare: async () => {
            ready()
            await gate
            return {}
          }
        }
      }
    ])
    const rejected = assert.rejects(pending, /E_DOMAIN_STALE/)
    await started
    await scheduler.prepare([node('B', {})])
    await scheduler.releaseRetired()
    await scheduler.prepare([node('A', object)])
    await scheduler.releaseRetired()
    await scheduler.prepare([node('C', {})])
    finish()
    await rejected
    assert.equal(released, 0, 'last host commit still draws A')
    await scheduler.releaseRetired()
    assert.equal(released, 1)
  } finally {
    finish()
    await scheduler.dispose()
  }
})

test('排他终点刚越过一个项目帧时，在准备阶段要求它的表行', async () => {
  const fps = 30
  const endFrame = 31
  const onGrid = endFrame / fps
  const justAfter = onGrid + Number.EPSILON
  const base = {
    identity: { instancePath: 'shot', objectId: 'probe', resultName: 'trajectory' },
    cache: inputContext,
    inputVersion: 'strict-window',
    dependencies: [],
    control: [],
    window: { fromSeconds: 1, toSeconds: onGrid },
    execution: {
      level: 'L2' as const,
      fps,
      budgetMs: 1000,
      maxTableBytes: 16,
      maxBytesPerFrame: 8,
      bake: () => ({ values: [[3]] })
    }
  }
  const scheduler = createDomainScheduler()
  await scheduler.prepare([base])
  const input = { ...base, window: { ...base.window, toSeconds: justAfter } }
  await assert.rejects(() => scheduler.prepare([input]), /E_DOMAIN_L2_NO_TABLE/)
  const ready = await scheduler.prepare([
    { ...input, execution: { ...input.execution, bake: () => ({ values: [[3], [7]] }) } }
  ])
  const result = (seconds: number) =>
    ready.sample(
      seconds,
      (v) => v,
      (v) => v
    )
  assert.deepEqual(result(onGrid), [[7]])
  assert.throws(() => result(justAfter), /E_DOMAIN_TIME/)
  await scheduler.dispose()
})

test('烘焙前拒绝无法区分中间整帧的时间窗，精确的同尺度项目格仍可读', async () => {
  const startFrame = 9007199254740942
  const rows = 10
  const fps = 3
  assert.ok((startFrame + 1) / fps > startFrame / fps, '只检查第一步会判错')
  assert.equal((startFrame + 1) / fps, (startFrame + 2) / fps, '独立项目时钟的中间帧发生舍入碰撞')
  const scheduler = createDomainScheduler()
  let bakes = 0
  const node = {
    identity: { instancePath: 'shot', objectId: 'late', resultName: 'trajectory' },
    cache: inputContext,
    inputVersion: 'clock-resolution',
    dependencies: [],
    control: [],
    window: { fromSeconds: startFrame / fps, toSeconds: (startFrame + rows) / fps },
    execution: {
      level: 'L2' as const,
      fps,
      budgetMs: 1000,
      maxTableBytes: rows * 8,
      maxBytesPerFrame: 8,
      bake: () => {
        bakes++
        return { values: Array.from({ length: rows }, (_, i) => [i]) }
      }
    }
  }
  await assert.rejects(() => scheduler.prepare([node]), /E_DOMAIN_INPUT.*L2 frame window/)
  assert.equal(bakes, 0)
  const at = (i: number) => (startFrame + i) / 2
  const proven = await scheduler.prepare([
    {
      ...node,
      window: { fromSeconds: at(0), toSeconds: at(rows) },
      execution: { ...node.execution, fps: 2 }
    }
  ])
  for (const i of [9, 2, 1, 0, 5])
    assert.deepEqual(
      proven.sample(
        at(i),
        (v) => v,
        (v) => v
      ),
      [[i]]
    )
  assert.equal(bakes, 1)
  await scheduler.dispose()
})

function signalGate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const reviewNode = (
  objectId: string,
  inputVersion: string,
  prepare: () => unknown | Promise<unknown>,
  release?: (value: unknown) => void
): ResolvedDomainNode => ({
  identity: { instancePath: 'shot', objectId, resultName: 'shape' },
  inputVersion,
  cache: inputContext,
  dependencies: [],
  control: [],
  window: { fromSeconds: 0, toSeconds: 1 },
  execution: { level: 'L0', prepare, ...(release ? { release } : {}) }
})

test('旧批次尚未执行的结果不能覆盖后来已准备的版本，无关批次继续完成', async () => {
  const scheduler = createDomainScheduler()
  const wait = signalGate(),
    ready = signalGate()
  const foreignWait = signalGate(),
    foreignReady = signalGate()
  const delay = reviewNode('delay', 'old', async () => {
    ready.resolve()
    await wait.promise
    return 'ready'
  })
  const foreign = reviewNode('foreign', 'one', async () => {
    foreignReady.resolve()
    await foreignWait.promise
    return 9
  })
  let oldWrites = 0
  const old = reviewNode('obj', 'a', () => {
    oldWrites++
    return 1
  })
  const recent = reviewNode('obj', 'b', () => 2)
  try {
    const previous = assert.rejects(scheduler.prepare([reviewNode('base', 'a', () => 1), delay, old]), /E_DOMAIN_STALE/)
    const independent = scheduler.prepare([foreign])
    await Promise.all([ready.promise, foreignReady.promise])
    const latest = await scheduler.prepare([reviewNode('base', 'b', () => 2), recent])
    assert.equal(latest.readPrepared(recent.identity), 2)
    wait.resolve()
    foreignWait.resolve()
    await previous
    assert.equal(oldWrites, 0)
    assert.equal(latest.readPrepared(recent.identity), 2)
    assert.equal((await independent).readPrepared(foreign.identity), 9)
  } finally {
    wait.resolve()
    foreignWait.resolve()
    await scheduler.dispose()
  }
})

test('可取消烘焙超时先报告，实际取消清理期间仍持有借用', async () => {
  const scheduler = createDomainScheduler()
  const cleanup = signalGate(),
    cleaned = signalGate(),
    released = signalGate()
  const state = { releases: 0 }
  const base = reviewNode(
    'base',
    'a',
    () => state,
    () => {
      state.releases++
      released.resolve()
    }
  )
  let observed: number | undefined
  const task: ResolvedDomainNode = {
    ...reviewNode('async', 'a', () => null),
    dependencies: [base.identity],
    execution: {
      level: 'L2',
      fps: 1,
      budgetMs: 5,
      maxTableBytes: 100,
      maxBytesPerFrame: 10,
      abortable: true,
      async bake([value], signal) {
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
        await cleanup.promise
        observed = (value as typeof state).releases
        cleaned.resolve()
        // Rejection during cancellation must not be unhandled or skip release.
        throw new Error('cancel cleanup complete')
      }
    }
  }
  try {
    await assert.rejects(scheduler.prepare([base, task]), /E_DOMAIN_L2_TIMEOUT/)
    await scheduler.dispose()
    assert.equal(state.releases, 0)
    cleanup.resolve()
    await cleaned.promise
    await released.promise
    assert.equal(observed, 0)
    assert.equal(state.releases, 1)
  } finally {
    cleanup.resolve()
    await scheduler.dispose()
  }
})

test('过期结果若别名指向待退役对象，等待宿主批准且只释放一次', async () => {
  const scheduler = createDomainScheduler()
  const ready = signalGate(),
    wait = signalGate()
  const x = { releases: 0 }
  const release = (value: unknown) => {
    if (value === x) x.releases++
  }
  try {
    await scheduler.prepare([reviewNode('res', 'a', () => x, release)])
    const previous = assert.rejects(
      scheduler.prepare([
        reviewNode(
          'res',
          'b',
          async () => {
            ready.resolve()
            await wait.promise
            return x
          },
          release
        )
      ]),
      /E_DOMAIN_STALE/
    )
    await ready.promise
    await scheduler.prepare([reviewNode('res', 'c', () => ({}), release)])
    wait.resolve()
    await previous
    assert.equal(x.releases, 0)
    await scheduler.releaseRetired()
    await scheduler.releaseRetired()
    assert.equal(x.releases, 1)
  } finally {
    wait.resolve()
    await scheduler.dispose()
  }
})

test('新批次尚未轮到共同对象时，旧生产者也不能抢先发布', async () => {
  const scheduler = createDomainScheduler()
  const oldReady = signalGate(),
    oldWait = signalGate()
  const newReady = signalGate(),
    newWait = signalGate()
  const late = reviewNode('subject', 'old', async () => {
    oldReady.resolve()
    await oldWait.promise
    return 1
  })
  const current = reviewNode('subject', 'new', () => 2)
  try {
    const stale = assert.rejects(scheduler.prepare([late]), /E_DOMAIN_STALE/)
    await oldReady.promise
    const next = scheduler.prepare([
      reviewNode('pause', 'new', async () => {
        newReady.resolve()
        await newWait.promise
        return 0
      }),
      current
    ])
    await newReady.promise
    oldWait.resolve()
    await stale
    newWait.resolve()
    assert.equal((await next).readPrepared(current.identity), 2)
  } finally {
    oldWait.resolve()
    newWait.resolve()
    await scheduler.dispose()
  }
})

test('后批尚在准备无关节点时，保留前批同输入结果并复用资源', async () => {
  const scheduler = createDomainScheduler()
  const identity = { instancePath: 'shot', objectId: 'a', resultName: 'mesh' }
  const value = { freed: false }
  let finishA!: () => void
  let finishB!: () => void
  const gateA = new Promise<void>((resolve) => {
    finishA = resolve
  })
  const gateB = new Promise<void>((resolve) => {
    finishB = resolve
  })
  let builds = 0
  const a: ResolvedDomainNode = {
    identity,
    inputVersion: 'A',
    cache: inputContext,
    window: { fromSeconds: 0, toSeconds: 1 },
    control: [],
    dependencies: [],
    execution: {
      level: 'L0',
      prepare: async () => {
        builds++
        await gateA
        return value
      },
      release: () => {
        value.freed = true
      }
    }
  }
  try {
    const first = scheduler.prepare([a])
    const oldResult = first.catch((e: unknown) => e)
    const newer = scheduler.prepare([
      { ...a, identity: { ...identity, objectId: 'b' }, execution: { level: 'L0', prepare: () => gateB } },
      a
    ])
    finishA()
    await oldResult
    finishB()
    assert.equal((await newer).readPrepared(identity), value)
    assert.equal(value.freed, false)
    assert.equal(builds, 1)
    assert.equal((await first).readPrepared(identity), value)
  } finally {
    finishA()
    finishB()
    await scheduler.dispose()
  }
})

test('缺失或循环依赖的后批不抢占正在运行的合法批次', async () => {
  const scheduler = createDomainScheduler()
  const identity = { instancePath: 'shot', objectId: 'a', resultName: 'mesh' }
  let finish!: () => void
  const gate = new Promise<void>((resolve) => {
    finish = resolve
  })
  const a: ResolvedDomainNode = {
    identity,
    inputVersion: 'A',
    cache: inputContext,
    window: { fromSeconds: 0, toSeconds: 1 },
    control: [],
    dependencies: [],
    execution: {
      level: 'L0',
      prepare: async () => {
        await gate
        return 'valid'
      }
    }
  }
  try {
    const first = scheduler.prepare([a])
    void first.catch(() => {})
    const b = { ...a, inputVersion: 'B' }
    await assert.rejects(
      scheduler.prepare([{ ...b, dependencies: [{ ...identity, objectId: 'missing' }] }]),
      /E_DOMAIN_DEPENDENCY/
    )
    await assert.rejects(scheduler.prepare([{ ...b, dependencies: [identity] }]), /E_DOMAIN_DEPENDENCY/)
    finish()
    assert.equal((await first).readPrepared(identity), 'valid')
  } finally {
    finish()
    await scheduler.dispose()
  }
})

test('不同输入的生产者不能发布已释放的对象', async () => {
  const scheduler = createDomainScheduler()
  const identity = { instancePath: 'shot', objectId: 'a', resultName: 'mesh' }
  const disposed = {}
  let releases = 0
  const node = (inputVersion: string, value: object): ResolvedDomainNode => ({
    identity,
    inputVersion,
    cache: inputContext,
    window: { fromSeconds: 0, toSeconds: 1 },
    control: [],
    dependencies: [],
    execution: {
      level: 'L0',
      prepare: () => value,
      release: () => {
        if (value === disposed) releases++
      }
    }
  })
  try {
    await scheduler.prepare([node('first', disposed)])
    await scheduler.prepare([node('second', {})])
    await scheduler.releaseRetired()
    assert.equal(releases, 1)
    await assert.rejects(scheduler.prepare([node('third', disposed)]), /E_DOMAIN_STALE.*released/)
    const live = {}
    const fresh = await scheduler.prepare([node('third', live)])
    assert.equal(fresh.readPrepared(identity), live)
  } finally {
    await scheduler.dispose()
    assert.equal(releases, 1)
  }
})

test('接触有效窗使相关结果局部失效，热重算与独立冷准备一致', async () => {
  const contactTrack = waterTrack(
    'actor',
    'hand',
    'surface',
    [
      { frame: 0, position: [0, 1, 0] },
      { frame: 16, position: [0, -1, 0] }
    ],
    0,
    8
  )
  const buildGraph = () => {
    const scheduler = createDomainScheduler()
    const counts = { contacts: 0, spray: 0, camera: 0 }
    const id = (resultName: keyof typeof counts) => ({ instancePath: 'shot', objectId: resultName, resultName })
    async function evaluate(toSeconds: number, cameraX: number) {
      const node = (
        resultName: keyof typeof counts,
        inputVersion: string,
        prepare: (values: readonly unknown[]) => unknown,
        dependencies: Array<keyof typeof counts> = [],
        window = { fromSeconds: 0, toSeconds: 2 }
      ): ResolvedDomainNode => ({
        identity: id(resultName),
        cache: inputContext,
        inputVersion,
        dependencies: dependencies.map(id),
        control: [],
        window,
        execution: {
          level: 'L0',
          prepare(values) {
            counts[resultName]++
            return prepare(values)
          }
        }
      })
      const prepared = await scheduler.prepare([
        node(
          'spray',
          'spray',
          ([contacts]) => {
            const [contact] = contacts as typeof contactTrack.entries
            return contact ? dropletSample(contact, 0, 0) : null
          },
          ['contacts']
        ),
        node('contacts', 'same cast', () => contactTrack.eventsIn(0, toSeconds), [], { fromSeconds: 0, toSeconds }),
        node('camera', String(cameraX), () =>
          cameraPath({
            spline: {
              points: [
                [cameraX, 2, 4],
                [cameraX, 2, 8]
              ]
            },
            lookAt: { kind: 'point', at: [0, 0, 0] },
            s: 0.5
          })
        )
      ])
      await scheduler.releaseRetired()
      return {
        contacts: prepared.readPrepared(id('contacts')),
        spray: prepared.readPrepared(id('spray')),
        camera: prepared.readPrepared(id('camera'))
      }
    }
    return { scheduler, counts, evaluate }
  }
  const warm = buildGraph()
  const cold = buildGraph()
  const cameraCold = buildGraph()
  try {
    const before = await warm.evaluate(1, 0)
    assert.deepEqual(before.contacts, [])
    assert.equal(before.spray, null)
    const widened = await warm.evaluate(2, 0)
    const fresh = await cold.evaluate(2, 0)
    assert.deepEqual(widened, fresh)
    assert.equal(fresh.contacts instanceof Array && fresh.contacts.length, 1)
    assert.deepEqual(fresh.spray && (fresh.spray as { position: number[] }).position, [0, 0, 0])
    assert.deepEqual(warm.counts, { contacts: 2, spray: 2, camera: 1 })
    const newCamera = await warm.evaluate(2, 1)
    assert.deepEqual(newCamera, await cameraCold.evaluate(2, 1))
    assert.notDeepEqual(newCamera.camera, widened.camera)
    assert.equal(newCamera.contacts, widened.contacts)
    assert.equal(newCamera.spray, widened.spray)
    assert.deepEqual(warm.counts, { contacts: 2, spray: 2, camera: 2 })
  } finally {
    await Promise.all([warm.scheduler.dispose(), cold.scheduler.dispose(), cameraCold.scheduler.dispose()])
  }
})

test('deep result versions are fixed-length digests and only actual dependencies propagate replacement', async () => {
  const scheduler = createDomainScheduler()
  const counts = new Map<string, number>()
  const key = (name: string) => ({ instancePath: 'shot', objectId: name, resultName: 'geometry' })
  const make = (name: string, version: string, dependencies: string[]): ResolvedDomainNode => ({
    identity: key(name),
    inputVersion: version,
    cache: inputContext,
    dependencies: dependencies.map(key),
    control: [],
    window: { fromSeconds: 0, toSeconds: 1 },
    execution: {
      level: 'L0',
      prepare() {
        counts.set(name, 1 + (counts.get(name) ?? 0))
        return name
      }
    }
  })
  const graph = (base: string) => [
    make('a0', base, []),
    ...Array.from({ length: 63 }, (_, i) => make('a' + (i + 1), 'same', ['a' + i])),
    make('independent', 'unchanged', []),
    make('merge', 'unchanged', ['a63', 'independent'])
  ]
  try {
    const first = await scheduler.prepare(graph('first'))
    for (const identity of first.identities) assert.match(first.versionOf(identity)!, /^[0-9a-f]{64}$/)
    const repeat = await scheduler.prepare(graph('first').reverse())
    for (const identity of first.identities) assert.equal(first.versionOf(identity), repeat.versionOf(identity))
    assert.ok([...counts.values()].every((count) => count === 1))
    const changed = await scheduler.prepare(graph('second'))
    assert.notEqual(changed.versionOf(key('a63')), first.versionOf(key('a63')))
    assert.notEqual(changed.versionOf(key('merge')), first.versionOf(key('merge')))
    assert.equal(changed.versionOf(key('independent')), first.versionOf(key('independent')))
    assert.equal(counts.get('merge'), 2)
    assert.equal(counts.get('independent'), 1)
    assert.throws(() => first.readPrepared(key('merge')), /E_DOMAIN_STALE/)
  } finally {
    await scheduler.dispose()
  }
})

test('异步准备不读取用户在途中改写的依赖或污染原关系的缓存', async () => {
  const scheduler = createDomainScheduler()
  const identity = (objectId: string) => ({ instancePath: 'root', objectId, resultName: 'value' })
  const node = (
    id: string,
    prepare: Extract<ResolvedDomainNode['execution'], { level: 'L0' }>['prepare']
  ): ResolvedDomainNode => ({
    identity: identity(id),
    inputVersion: 'stable',
    cache: inputContext,
    dependencies: [],
    window: { fromSeconds: 0, toSeconds: 4 },
    control: [],
    execution: { level: 'L0', prepare }
  })
  const a = node('a', () => 11)
  let resume!: () => void
  let entered!: () => void
  const hold = new Promise<void>((resolve) => {
    resume = resolve
  })
  const inB = new Promise<void>((resolve) => {
    entered = resolve
  })
  const b = node('b', async () => {
    entered()
    await hold
    return 22
  })
  const dependent = node('out', ([value]) => value)
  dependent.dependencies = [identity('a')]
  const sequence = [a, b, dependent]
  const preparing = scheduler.prepare(sequence)
  await inB
  dependent.dependencies[0]!.objectId = 'b'
  resume()
  const first = await preparing
  assert.equal(first.readPrepared(identity('out')), 11)
  const alternate = await scheduler.prepare(sequence)
  assert.equal(alternate.readPrepared(identity('out')), 22)
  dependent.dependencies[0]!.objectId = 'a'
  const back = await scheduler.prepare(sequence)
  assert.equal(back.readPrepared(identity('out')), 11)
  assert.equal(back.versionOf(identity('out')), first.versionOf(identity('out')))
})

test('disposal observes an already started asynchronous retirement and its own release exactly once', async () => {
  for (const failing of [false, true]) {
    const scheduler = createDomainScheduler()
    const started = signalGate()
    const finish = signalGate()
    const oldFailure = new Error('already retiring')
    const newFailure = new Error('closed live result')
    const releases = { old: 0, current: 0 }
    await scheduler.prepare([
      reviewNode(
        'res',
        'old',
        () => ({}),
        async () => {
          releases.old++
          started.resolve()
          await finish.promise
          if (failing) throw oldFailure
        }
      )
    ])
    await scheduler.prepare([
      reviewNode(
        'res',
        'current',
        () => ({}),
        () => {
          releases.current++
          if (failing) throw newFailure
        }
      )
    ])
    const retiring = scheduler.releaseRetired()
    const prior = Promise.allSettled([retiring])
    await started.promise
    let disposed = false
    const close = scheduler.dispose()
    const outcome = Promise.allSettled([close])
    void close.then(
      () => {
        disposed = true
      },
      () => {
        disposed = true
      }
    )
    try {
      assert.equal(close, scheduler.dispose())
      await new Promise<void>((resolve) => setImmediate(resolve))
      assert.equal(disposed, false, 'cannot close while an earlier retirement is running')
    } finally {
      finish.resolve()
      await Promise.all([prior, outcome])
    }
    assert.equal(scheduler.dispose(), close)
    assert.deepEqual(releases, { old: 1, current: 1 })
    const [old] = await prior
    const [closed] = await outcome
    if (failing) {
      assert.equal(old!.status, 'rejected')
      assert.equal(closed!.status, 'rejected')
      assert.deepEqual(
        (old as PromiseRejectedResult).reason.errors,
        [oldFailure],
        'original caller owns its own report'
      )
      assert.deepEqual((closed as PromiseRejectedResult).reason.errors, [oldFailure, newFailure])
    } else {
      assert.equal(old!.status, 'fulfilled')
      assert.equal(closed!.status, 'fulfilled')
    }
  }
})

test('close synchronously owns retirement; a same-stack public drain observes its pending failure', async () => {
  const scheduler = createDomainScheduler()
  const started = signalGate()
  const finish = signalGate()
  const rejected = new Error('current release failed')
  const releases = { old: 0, current: 0 }
  await scheduler.prepare([
    reviewNode(
      'res',
      'old',
      () => ({}),
      () => {
        releases.old++
      }
    )
  ])
  await scheduler.prepare([
    reviewNode(
      'res',
      'new',
      () => ({}),
      async () => {
        releases.current++
        started.resolve()
        await finish.promise
        throw rejected
      }
    )
  ])
  const close = scheduler.dispose()
  const drain = scheduler.releaseRetired()
  const outcome = Promise.allSettled([close, drain])
  let settled = false
  void close.then(
    () => {
      settled = true
    },
    () => {
      settled = true
    }
  )
  try {
    assert.equal(drain, close)
    await started.promise
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(settled, false)
    assert.equal(scheduler.dispose(), close)
  } finally {
    finish.resolve()
    await outcome
  }
  const [one, two] = await outcome
  assert.equal(one!.status, 'rejected')
  assert.equal(two!.status, 'rejected')
  assert.equal((one as PromiseRejectedResult).reason, (two as PromiseRejectedResult).reason)
  assert.deepEqual((one as PromiseRejectedResult).reason.errors, [rejected])
  assert.deepEqual(releases, { old: 1, current: 1 })
})

test(
  'release can observe a closing handle but directly returning it refuses the dependency cycle',
  { timeout: 1000 },
  async () => {
    for (const returning of [false, true]) {
      const scheduler = createDomainScheduler()
      let seen: Promise<void> | undefined
      let releases = 0
      await scheduler.prepare([
        reviewNode(
          'res',
          'same',
          () => ({}),
          () => {
            releases++
            seen = scheduler.dispose()
            if (returning) return seen
          }
        )
      ])
      const close = scheduler.dispose()
      if (returning) {
        await assert.rejects(close, (error: unknown) => {
          assert.ok(error instanceof AggregateError)
          assert.equal(error.errors.length, 1)
          assert.match(String(error.errors[0]), /E_DOMAIN_RELEASE_CYCLE/)
          return true
        })
      } else await close
      assert.equal(seen, close)
      assert.equal(releases, 1)
    }
  }
)

test('release failure after a timed-out borrower returns its lease remains separately observable after close', async () => {
  const scheduler = createDomainScheduler()
  const unblock = signalGate()
  const started = signalGate()
  const error = new Error('late lease release failed')
  const base = reviewNode(
    'res',
    'old',
    () => ({}),
    () => {
      started.resolve()
      throw error
    }
  )
  const task: ResolvedDomainNode = {
    ...reviewNode('async', 'old', () => null),
    dependencies: [base.identity],
    execution: {
      level: 'L2',
      fps: 1,
      budgetMs: 5,
      maxTableBytes: 100,
      maxBytesPerFrame: 10,
      abortable: true,
      async bake(_, signal) {
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
        await unblock.promise
        throw new Error('cancelled')
      }
    }
  }
  try {
    await assert.rejects(scheduler.prepare([base, task]), /E_DOMAIN_L2_TIMEOUT/)
    const close = scheduler.dispose()
    await close
    unblock.resolve()
    await started.promise
    await new Promise<void>((resolve) => setImmediate(resolve))
    await assert.rejects(scheduler.releaseRetired(), (failure: unknown) => {
      assert.ok(failure instanceof AggregateError)
      assert.deepEqual((failure.errors[0] as AggregateError).errors, [error])
      return true
    })
    assert.equal(scheduler.dispose(), close)
    assert.equal(scheduler.releaseRetired(), close)
  } finally {
    unblock.resolve()
  }
})

test('a late release can return the scheduler close after it has already settled', { timeout: 1000 }, async () => {
  for (const failing of [false, true]) {
    const scheduler = createDomainScheduler()
    const unblock = signalGate()
    const returned = signalGate()
    const failure = new Error('unborrowed close release failed')
    let observed: Promise<void> | undefined
    const base = reviewNode(
      'res',
      'old',
      () => ({}),
      () => {
        observed = scheduler.dispose()
        returned.resolve()
        return observed
      }
    )
    const task: ResolvedDomainNode = {
      ...reviewNode('async', 'old', () => null),
      dependencies: [base.identity],
      execution: {
        level: 'L2',
        fps: 1,
        budgetMs: 5,
        maxTableBytes: 100,
        maxBytesPerFrame: 10,
        abortable: true,
        async bake(_, signal) {
          await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
          await unblock.promise
          throw new Error('cancelled')
        }
      }
    }
    const independent = reviewNode(
      'other',
      'old',
      () => ({}),
      () => {
        if (failing) throw failure
      }
    )
    try {
      await scheduler.prepare([base, independent])
      await assert.rejects(scheduler.prepare([base, independent, task]), /E_DOMAIN_L2_TIMEOUT/)
      const close = scheduler.dispose()
      const [outcome] = await Promise.allSettled([close])
      unblock.resolve()
      await returned.promise
      await new Promise<void>((resolve) => setImmediate(resolve))
      assert.equal(observed, close)
      const drain = scheduler.releaseRetired()
      if (failing) {
        assert.ok(outcome?.status === 'rejected')
        assert.deepEqual(outcome.reason.errors, [failure])
        assert.notEqual(drain, close, 'a late error has a separate report')
        await assert.rejects(drain, (error: unknown) => {
          assert.ok(error instanceof AggregateError)
          assert.deepEqual((error.errors[0] as AggregateError).errors, [outcome.reason])
          return true
        })
      } else {
        assert.equal(outcome?.status, 'fulfilled')
        assert.equal(drain, close, 'returning a fulfilled handle adds no late error')
        await drain
      }
      assert.equal(scheduler.dispose(), close)
      assert.equal(scheduler.releaseRetired(), close)
    } finally {
      unblock.resolve()
    }
  }
})
