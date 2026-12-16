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
    { from: vehicle.from, to: vehicle.to, checkpoint: vehicle.checkpoint },
    { from: 13, to: 38, checkpoint }
  )
  assert.throws(() => vehicle.stage({ owner, state: { nextFrame: 37 } }, 24), /invalid vehicle preparation receipt/)
  vehicle.stage({ owner, state: { nextFrame: 38 } }, 25)
  assert.deepEqual(job.receipts(), [{ checkpoint: { owner, state: { nextFrame: 38 } }, steps: 25 }])
  assert.throws(() => job.forVehicle('race', 'kart'), /duplicate vehicle preparation/)
})

test('窗口起点不匹配、错误来源、超界范围不会准备或报告成功', () => {
  assert.throws(() => prepareVehicleCapture(json([]), 160, instances), /checkpoint does not cover/)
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
