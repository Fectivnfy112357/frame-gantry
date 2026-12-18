import test from 'node:test'
import assert from 'node:assert/strict'
import { prepareVehicleCapture } from '../../packages/engine/compiler/src/vehicle-capture.ts'

const instances = [
  { p: 'past', cid: 'shot.game-race', s: 0, e: 30 },
  { p: 'race', cid: 'shot.game-race', s: 37, e: 110 },
  { p: 'overlay', cid: 'layout.title', s: 0, e: 160 }
]
const owner = { instancePath: 'race', objectId: 'kart' }
const json = (checkpoint: unknown[]) => JSON.stringify({ from: 50, to: 75, checkpoints: checkpoint })

test('捕获宿主按合成区间求实际实例源帧，只有准备成功后才能取检查点', () => {
  const checkpoint = { owner, state: { nextFrame: 13 } }
  const job = prepareVehicleCapture(json([checkpoint]), 160, instances)
  assert.equal(job.forVehicle('past', 'other'), undefined)
  assert.equal(job.forVehicle('overlay', 'title'), undefined)
  assert.throws(() => job.receipts(), /not all selected vehicle windows/)
  const vehicle = job.forVehicle('race', 'kart')!
  assert.deepEqual(
    { from: vehicle.from, to: vehicle.to, checkpoints: vehicle.checkpoints },
    { from: 13, to: 38, checkpoints: [checkpoint] }
  )
  assert.throws(() => vehicle.stage({ owner, state: { nextFrame: 37 } }, 24), /invalid vehicle preparation receipt/)
  vehicle.stage({ owner, state: { nextFrame: 38 } }, 25)
  assert.deepEqual(job.receipts(), [{ checkpoint: { owner, state: { nextFrame: 38 } }, steps: 25, contacts: [] }])
  assert.throws(() => job.forVehicle('race', 'kart'), /duplicate vehicle preparation/)
})

test('窗口起点不匹配、错误来源、超界范围不会准备或报告成功', () => {
  assert.equal(prepareVehicleCapture(json([]), 160, instances).forVehicle('race', 'kart')!.checkpoints, undefined)
  assert.throws(
    () => prepareVehicleCapture(json([{ owner, state: { nextFrame: 14 } }]), 160, instances),
    /checkpoint extends outside the prefix/
  )
  const checkpoint = { owner, state: { nextFrame: 13 } }
  assert.throws(
    () => prepareVehicleCapture(json([checkpoint, checkpoint]), 160, instances),
    /unexpected checkpoint owner/
  )
  assert.throws(
    () => prepareVehicleCapture(json([{ ...checkpoint, owner: { ...owner, instancePath: 'past' } }]), 160, instances),
    /unexpected checkpoint owner/
  )
  assert.throws(() => prepareVehicleCapture(json([checkpoint]), 60, instances), /invalid render window/)
  const job = prepareVehicleCapture(json([checkpoint]), 160, instances)
  assert.throws(() => job.forVehicle('race', 'racer'), /checkpoint object mismatch/)
})

test('私有捕获任务按独立物理步数验收，不能把输出帧数当物理步数', () => {
  const sourceClock = { instancePath: 'race', authoredFps: 24, physicsFps: 120, maxStepsPerOutputFrame: 3 }
  const checkpoint = { owner, state: { nextFrame: 13 } }
  const raw = JSON.stringify({ from: 50, to: 75, checkpoints: [checkpoint], sourceClock })
  const job = prepareVehicleCapture(raw, 160, instances, 50)
  const capture = job.forVehicle('race', 'kart')!
  assert.deepEqual(capture.sourceClock, sourceClock)
  const next = { owner, state: { nextFrame: 38 } }
  assert.throws(() => capture.stage(next, 25), /invalid vehicle preparation receipt/)
  // Published through local output 37 = ceil(88.8) source steps;
  // the older checkpoint stores the completed step at output 12 = floor(28.8).
  capture.stage(next, 61)
  assert.equal(job.receipts()[0]?.steps, 61)
  assert.throws(() => prepareVehicleCapture(raw, 160, instances, 24), /step budget/)
  const aligned = prepareVehicleCapture(raw, 160, instances, 60).forVehicle('race', 'kart')!
  assert.throws(() => aligned.stage(next, 50), /invalid vehicle preparation receipt/)
  aligned.stage(next, 51)
})

test('宿主收据同时发布末态与已提交事件，并拒绝重放前缀或未提交的预读', () => {
  const checkpoint = { owner, state: { nextFrame: 13 } }
  const job = prepareVehicleCapture(json([checkpoint]), 160, instances, 24)
  const vehicle = job.forVehicle('race', 'kart')!
  const next = { owner, state: { nextFrame: 38 } }
  const first = { step: 12, order: 0, seconds: 0.5, contact: { ownerId: 'post', seconds: 0 } }
  const last = { step: 36, order: 0, seconds: 1.5, contact: { ownerId: 'kerb', seconds: 0 } }
  assert.throws(() => vehicle.stage(next, 25, [{ ...first, step: 11 }]), /invalid committed contact sequence/)
  assert.throws(() => vehicle.stage(next, 25, [{ ...last, step: 37 }]), /invalid committed contact sequence/)
  assert.throws(() => vehicle.stage(next, 25, [first, first]), /invalid committed contact sequence/)
  assert.throws(() => vehicle.stage(next, 25, [{ ...first, seconds: 12.5 / 24 }]), /invalid committed contact sequence/)
  assert.throws(
    () => vehicle.stage(next, 25, [{ ...first, seconds: 13 / 24, contact: { seconds: 1 / 24 } }]),
    /invalid committed contact sequence/
  )
  assert.throws(() => job.receipts(), /not all selected vehicle windows/)
  vehicle.stage(next, 25, [first, last])
  assert.deepEqual(job.receipts(), [{ checkpoint: next, steps: 25, contacts: [first, last] }])
})

test('重叠车辆分别烘焙各自局部源窗；最后一个未准备前不返回部分收据', () => {
  const second = { p: 'second-race', cid: 'shot.game-race', s: 59, e: 70 }
  const job = prepareVehicleCapture(json([]), 160, [second, ...instances], 24)
  const race = job.forVehicle('race', 'kart')!
  const other = job.forVehicle(second.p, 'kart')!
  assert.deepEqual([race.from, race.to, other.from, other.to], [13, 38, 0, 11])
  race.stage({ owner, state: { nextFrame: 38 } }, 37)
  assert.throws(() => job.receipts(), /not all selected vehicle windows/)
  other.stage({ owner: { instancePath: second.p, objectId: 'kart' }, state: { nextFrame: 11 } }, 10)
  assert.deepEqual(
    job.receipts().map((item) => item.checkpoint.owner.instancePath),
    [second.p, 'race']
  )
  assert.throws(() => prepareVehicleCapture(json([]), 160, [second, second], 24), /duplicate vehicle owner/)
})

test('同一段只让指定车辆采用独立步长，其他车辆保留自己的项目时钟', () => {
  const second = { p: 'other-race', cid: 'shot.game-race', s: 37, e: 110 }
  const sourceClock = { instancePath: 'race', authoredFps: 24, physicsFps: 120, maxStepsPerOutputFrame: 5 }
  const window = JSON.stringify({ from: 37, to: 49, checkpoints: [], sourceClock })
  const capture = prepareVehicleCapture(window, 160, [...instances, second], 24)
  const selected = capture.forVehicle('race', 'kart')!
  const other = capture.forVehicle(second.p, 'kart')!
  assert.deepEqual(selected.sourceClock, sourceClock)
  assert.equal(other.sourceClock, undefined)
  selected.stage({ owner, state: { nextFrame: 12 } }, 56)
  other.stage({ owner: { instancePath: second.p, objectId: 'kart' }, state: { nextFrame: 12 } }, 11)
  assert.deepEqual(
    capture.receipts().map(({ steps }) => steps),
    [56, 11]
  )
})
