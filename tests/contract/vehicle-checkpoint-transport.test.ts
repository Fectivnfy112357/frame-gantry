import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { encodeCheckpointJson } from '../../packages/engine/authoring/src/levels.ts'
import { sha256Hex, type BuildArtifact } from '@framegantry/schema'
import { appendSourceEvents, EMPTY_SOURCE_EVENTS } from '@framegantry/det'
import {
  liveVehicleCheckpoints,
  vehicleCapturePage,
  vehicleReceiptsIn
} from '../../packages/engine/runtime/src/vehicle-checkpoint.ts'

import { readVehicleCaptureClock } from '../../packages/engine/compiler/src/vehicle-capture.ts'

const nonce = '0123456789abcdef0123456789abcdef'
const checkpoint = {
  owner: { instancePath: 'race', objectId: 'kart' },
  state: {
    nextFrame: 16,
    sourceStep: 15,
    source: 'test',
    inputPrefix: 'test-controls',
    motion: { steerNow: -0 },
    contactPrefix: EMPTY_SOURCE_EVENTS
  }
}
test('segmented carry releases ended owners but does not mutate the durable trace', () => {
  const live = liveVehicleCheckpoints([
    { instancePath: 'race', endFrame: 24 },
    { instancePath: 'other-race', endFrame: 48 }
  ])
  const trace = { from: 0, data: 'separate durable trace' }
  const first = { ...checkpoint, state: { ...checkpoint.state, viewTrace: trace } }
  const other = { ...first, owner: { ...first.owner, instancePath: 'other-race' } }
  live.adopt(first, 16)
  live.adopt(other, 16)
  live.advance(16)
  assert.deepEqual(live.get('race'), checkpoint)
  assert.strictEqual(first.state.viewTrace, trace)
  live.advance(24)
  assert.equal(live.get('race'), undefined)
  live.adopt(first, 24)
  assert.equal(live.get('race'), undefined)
  assert.deepEqual(live.get('other-race'), { ...checkpoint, owner: other.owner })
  live.adopt(other, 48)
  assert.equal(live.get('other-race'), undefined)
})

const previous = { ...checkpoint, state: { ...checkpoint.state, nextFrame: 7, sourceStep: 6 } }
const record = {
  nonce,
  from: 7,
  to: 16,
  receipts: [{ checkpoint, steps: 10, contacts: [], adopted: previous.state }]
}
function vehicleReceiptIn(
  log: string,
  nonceValue: string,
  from: number,
  to: number,
  instancePath: string,
  opts?: Parameters<typeof vehicleReceiptsIn>[4] & {
    instance?: { startFrame: number; endFrame: number }
    previous?: Parameters<typeof vehicleReceiptsIn>[5][number]['previous']
  }
) {
  const { outputFps = 24, sourceClock, instance = { startFrame: 0, endFrame: 100 }, previous } = opts ?? {}
  return vehicleReceiptsIn(log, nonceValue, from, to, { outputFps, sourceClock }, [
    { instancePath, ...instance, previous }
  ])?.[0]
}
function logOf(record: unknown): string {
  const bytes = Buffer.from(encodeCheckpointJson(record))
  const count = Math.ceil(bytes.length / 97)
  return Array.from(
    { length: count },
    (_, index) =>
      '[Browser] __renderSdk:vehicle-prepared ' +
      JSON.stringify({ nonce, index, count, data: bytes.subarray(index * 97, (index + 1) * 97).toString('base64') })
  )
    .reverse()
    .join('\n')
}

test('只复用实际捕获同一边界与拥有者的检查点；完整步数和有符号零必须保留', () => {
  const duplicate = logOf(record) + '\n' + logOf(record)
  const known = { outputFps: 24, previous: [previous] }
  const revived = vehicleReceiptIn(duplicate, nonce, 7, 16, 'race', known)
  assert.equal(
    vehicleReceiptIn(duplicate, nonce, 7, 16, 'race'),
    undefined,
    'a short pass needs an admitted source prefix'
  )
  assert.ok(revived)
  assert.equal(vehicleReceiptIn(logOf(record).split('\n').slice(1).join('\n'), nonce, 7, 16, 'race'), undefined)
  assert.deepEqual(revived, { checkpoint, contacts: [], adopted: previous.state })
  assert.deepEqual(
    vehicleReceiptIn(
      logOf({ ...record, receipts: [{ checkpoint, steps: 16, contacts: [], adopted: null }] }),
      nonce,
      7,
      16,
      'race'
    ),
    { checkpoint, contacts: [], adopted: null },
    'replay from the initial state can count unpublished prefix steps'
  )
  assert.equal(
    vehicleReceiptIn(
      logOf({ ...record, receipts: [{ checkpoint, steps: 9, contacts: [], adopted: previous.state }] }),
      nonce,
      7,
      16,
      'race'
    ),
    undefined,
    'an incomplete suffix cannot publish a checkpoint'
  )
  assert.equal(vehicleReceiptIn(duplicate, nonce, 7, 16, 'other'), undefined)
  assert.equal(vehicleReceiptIn(duplicate, nonce, 7, 17, 'race'), undefined)
  assert.equal(vehicleReceiptIn(duplicate, 'f'.repeat(32), 7, 16, 'race'), undefined)
  assert.equal(
    vehicleReceiptIn(
      logOf({ ...record, receipts: [{ checkpoint, steps: 17, contacts: [], adopted: null }] }),
      nonce,
      7,
      16,
      'race'
    ),
    undefined
  )
  assert.equal(
    vehicleReceiptIn(
      duplicate +
        '\n' +
        logOf({
          ...record,
          receipts: [
            {
              checkpoint: { ...checkpoint, state: { ...checkpoint.state, motion: { steerNow: 0 } } },
              steps: 10,
              contacts: [],
              adopted: previous.state
            }
          ]
        }),
      nonce,
      7,
      16,
      'race'
    ),
    undefined
  )
})

test('派生捕获页仅填入已校验模板的数据槽，并且清理时不改原始编译产物', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fg-vehicle-capture-'))
  try {
    const entry = join(dir, 'index.html')
    const html = '<head></head><script type="application/json" id="__fgVehicleCapture"></script>'
    writeFileSync(entry, html)
    const artifact = { entry, hostHtmlDigest: sha256Hex(html) } as BuildArtifact
    const special = '<' + '/script>'
    const job = vehicleCapturePage(artifact, 16, 20, [
      {
        ...checkpoint,
        state: { ...checkpoint.state, inputPrefix: special }
      }
    ])
    assert.ok(job)
    assert.equal(dirname(job.page), dir)
    assert.notEqual(job.page, entry)
    const derived = readFileSync(job.page, 'utf8')
    assert.ok(derived.includes('\\u003c/script>'))
    assert.equal(derived.split('</script>').length, 2)
    assert.equal(
      JSON.parse(derived.split('id="__fgVehicleCapture">')[1]!.split('</script>')[0]!).checkpoints[0].state.inputPrefix,
      special
    )
    assert.equal(readFileSync(entry, 'utf8'), html)
    job.dispose()
    assert.deepEqual(readdirSync(dir), ['index.html'])
    writeFileSync(entry, html + '<!-- changed -->')
    assert.throws(() => vehicleCapturePage(artifact, 0, 10), /original page identity changed/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('物理时钟配置必须与捕获收据一致，物理步数独立于交付帧数', () => {
  const sourceClock = { instancePath: 'race', authoredFps: 24, physicsFps: 120, maxStepsPerOutputFrame: 3 }
  const candidate = (sourceStep: number) => ({ ...previous, state: { ...previous.state, sourceStep } })
  const output = (sourceStep: number) => ({ ...checkpoint, state: { ...checkpoint.state, sourceStep } })
  const log = (steps: number, sourceStep = 36, adopted = candidate(14).state) =>
    logOf({ ...record, sourceClock, receipts: [{ checkpoint: output(sourceStep), steps, contacts: [], adopted }] })
  const expected = { outputFps: 50, sourceClock, previous: [candidate(14)] }
  // Output frame 6 adopted through tick 14; frame 15 needs 36 and a right sample.
  assert.deepEqual(vehicleReceiptIn(log(23), nonce, 7, 16, 'race', expected), {
    checkpoint: output(36),
    contacts: [],
    adopted: candidate(14).state
  })
  for (const steps of [22, 9]) assert.equal(vehicleReceiptIn(log(steps), nonce, 7, 16, 'race', expected), undefined)
  assert.equal(vehicleReceiptIn(log(23), nonce, 7, 16, 'race'), undefined)
  const aligned = { ...expected, outputFps: 60, previous: [candidate(12)] }
  assert.equal(vehicleReceiptIn(log(18, 30, candidate(12).state), nonce, 7, 16, 'race', aligned), undefined)
  assert.deepEqual(vehicleReceiptIn(log(19, 30, candidate(12).state), nonce, 7, 16, 'race', aligned), {
    checkpoint: output(30),
    contacts: [],
    adopted: candidate(12).state
  })
  assert.equal(
    vehicleReceiptIn(log(22), nonce, 7, 16, 'race', {
      ...expected,
      sourceClock: { ...sourceClock, authoredFps: 30 }
    }),
    undefined
  )
})

test('片段恢复要求已提交接触和检查点来自同一完整收据', () => {
  const contact = {
    kind: 'enter',
    seconds: 0.02,
    ownerId: 'wall',
    proxySurfaceXZ: [3, 0],
    centreAtContact: [5, 0],
    normal: [1, 0],
    incoming: [-8, 0],
    outgoing: [0, 0]
  }
  const event = { step: 6, order: 0, seconds: 0.27, contact }
  const accepted = {
    ...checkpoint,
    state: { ...checkpoint.state, contactPrefix: appendSourceEvents(EMPTY_SOURCE_EVENTS, 6, [contact])! }
  }
  function read(contacts: unknown, cp = accepted) {
    return vehicleReceiptIn(
      logOf({
        ...record,
        receipts: [
          { checkpoint: cp, steps: 10, adopted: previous.state, ...(contacts === undefined ? {} : { contacts }) }
        ]
      }),
      nonce,
      7,
      16,
      'race',
      { outputFps: 24, previous: [previous] }
    )
  }
  assert.deepEqual(read([event]), { checkpoint: accepted, contacts: [event], adopted: previous.state })
  assert.equal(read([event], checkpoint), undefined)
  assert.equal(read([{ ...event, contact: { ...contact, ownerId: 'other-wall' } }]), undefined)
  assert.equal(read(undefined), undefined)
  assert.equal(read([{ ...event, step: 5 }]), undefined)
  assert.equal(read([{ ...event, step: 15 }]), undefined)
  assert.equal(read([event, event]), undefined)
  assert.equal(read([{ ...event, seconds: 0.23 }]), undefined)
  assert.equal(read([{ ...event, seconds: 7 / 24, contact: { ...contact, seconds: 1 / 24 } }]), undefined)
  assert.equal(read([{ ...event, contact: { ...contact, proxySurfaceXZ: [3, 0, 0] } }]), undefined)
})

test('绝对捕获窗内的非零实例起点按局部帧检查源步，不能冒充全片纪元', () => {
  const from = 21,
    to = 39
  const receipt = logOf({ ...record, from, to, receipts: [{ checkpoint, steps: 16, contacts: [], adopted: null }] })
  const clock = { outputFps: 24, instance: { startFrame: 23, endFrame: 70 } }
  assert.deepEqual(vehicleReceiptIn(receipt, nonce, from, to, 'race', clock), {
    checkpoint,
    contacts: [],
    adopted: null
  })
  assert.equal(
    vehicleReceiptIn(receipt, nonce, from, to, 'race', {
      ...clock,
      instance: { ...clock.instance, startFrame: 22 }
    }),
    undefined
  )
  assert.equal(vehicleReceiptIn(receipt, nonce, from, to, 'race', { outputFps: 24 }), undefined)
})

test('重叠车辆实例按各自源窗验收；缺席、重复、调换或篡改任何一份都不发布批次', () => {
  const first = { ...checkpoint, state: { ...checkpoint.state, nextFrame: 16 } }
  const second = {
    ...checkpoint,
    owner: { instancePath: 'race-2', objectId: 'kart' },
    state: { ...checkpoint.state, nextFrame: 7, sourceStep: 6, source: 'second-source' }
  }
  const owners = [
    { instancePath: 'race', startFrame: 0, endFrame: 40 },
    { instancePath: 'race-2', startFrame: 9, endFrame: 25 }
  ]
  const a = { checkpoint: first, steps: 16, contacts: [], adopted: null }
  const b = { checkpoint: second, steps: 7, contacts: [], adopted: null }
  const decode = (rows: unknown[]) =>
    vehicleReceiptsIn(logOf({ ...record, receipts: rows }), nonce, 7, 16, { outputFps: 24 }, owners)
  assert.deepEqual(decode([b, a]), [
    { checkpoint: first, contacts: [], adopted: null },
    { checkpoint: second, contacts: [], adopted: null }
  ])
  assert.equal(decode([b]), undefined)
  assert.equal(decode([a, a]), undefined)
  assert.equal(decode([a, { ...b, steps: 8 }]), undefined)
  assert.equal(decode([a, { ...b, checkpoint: { ...second, state: first.state } }]), undefined)
})

test('运行宿主只接纳带实例路径的调用时钟、独立帧率和可用步预算', () => {
  const profile = { instancePath: 'race', authoredFps: 24, physicsFps: 120, maxStepsPerOutputFrame: 5 }
  assert.deepEqual(readVehicleCaptureClock(profile, 24), profile)
  assert.deepEqual(readVehicleCaptureClock(profile, 60), profile)
  for (const invalid of [
    { ...profile, maxStepsPerOutputFrame: 4 },
    { ...profile, source: 'author' },
    { authoredFps: 24, physicsFps: 120, maxStepsPerOutputFrame: 5 },
    [],
    JSON.stringify(profile),
    undefined
  ])
    assert.throws(() => readVehicleCaptureClock(invalid, 24), /invalid vehicle clock or step budget/)
})

test('同一步的旧输入和旧事件不可冒充所选检查点', () => {
  const old = { ...previous, state: { ...previous.state, inputPrefix: 'stale' } }
  const conflicting = {
    ...previous,
    state: {
      ...previous.state,
      contactPrefix: appendSourceEvents(EMPTY_SOURCE_EVENTS, 2, [{ contact: 1 }])!
    }
  }
  const log = logOf(record)
  assert.equal(vehicleReceiptIn(log, nonce, 7, 16, 'race', { outputFps: 24, previous: [old, conflicting] }), undefined)
  assert.deepEqual(
    vehicleReceiptIn(log, nonce, 7, 16, 'race', { outputFps: 24, previous: [old, conflicting, previous] })?.adopted,
    previous.state
  )
})
