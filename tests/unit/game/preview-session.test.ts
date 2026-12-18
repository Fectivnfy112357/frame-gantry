import assert from 'node:assert/strict'
import test from 'node:test'
import { prepareInputReplay } from '@framegantry/game'
import { createPreviewSession } from '../../../packages/engine/game/src/preview-session.ts'

test('预览采用不早于输入时刻的首个未提交步，录制重读不依赖读取次序', () => {
  const session = createPreviewSession(24, 9, 8)
  session.resume(100)
  assert.deepEqual(session.pulse(100), {
    frame: 0,
    input: { left: false, right: false, jump: false },
    debt: 0,
    applied: [],
    complete: false
  })
  session.input(10_000, 'left', true)
  session.input(11_000, 'left', false)
  session.input(12_000, 'jump', true)
  assert.equal(session.pulse(41_766), undefined)
  const frame = session.pulse(41_767)
  assert.equal(frame?.frame, 1)
  assert.deepEqual(
    frame?.applied.map((event) => [event.sequence, event.tick]),
    [
      [0, 1],
      [1, 1],
      [2, 1]
    ]
  )
  assert.deepEqual(frame?.input, { left: false, right: false, jump: true })
  const receipt = session.receipt()
  assert.deepEqual(
    receipt.decisions.map((r) => r.accepted && r.tick),
    [1, 1, 1]
  )
  const sample = prepareInputReplay(receipt.script)
  assert.deepEqual(sample(1), frame?.input)
  assert.deepEqual(sample(0), { left: false, right: false, jump: false })
  assert.deepEqual(sample(1), frame?.input)
})

test('预览保留过载积压，暂停不累加墙钟并且退出不接收输入', () => {
  const session = createPreviewSession(10, 20, 2)
  session.resume(0)
  assert.equal(session.pulse(500_000)?.debt, 4)
  session.pause(500_000)
  session.input(900_000, 'right', true)
  assert.equal(session.pulse(1_000_000), undefined)
  session.resume(1_000_000)
  const remaining = [session.pulse(1_000_000), session.pulse(1_000_000)]
  assert.deepEqual(
    remaining.map((sample) => [sample?.frame, sample?.debt]),
    [
      [3, 2],
      [5, 0]
    ]
  )
  assert.equal(session.pulse(1_099_999), undefined)
  assert.equal(session.pulse(1_100_000)?.frame, 6)
  const prior = session.receipt().decisions
  session.stop(1_100_000)
  session.input(1_150_000, 'right', true)
  assert.equal(session.pulse(1_200_000), undefined)
  assert.deepEqual(session.receipt().decisions, prior)
  assert.deepEqual(prior, [
    { sequence: 0, activeUs: 500_000, action: 'right', pressed: true, accepted: false, reason: 'paused' }
  ])
})

test('停在采用之前的排队输入不会进入已提交重放脚本', () => {
  const session = createPreviewSession(10, 2, 1)
  session.resume(0)
  session.pulse(0)
  session.input(1, 'jump', true)
  session.stop(1)
  assert.equal(session.receipt().decisions[0]?.accepted, true)
  assert.equal(session.receipt().ticksCommitted, 1)
  assert.deepEqual(session.receipt().script, [])
})

test('展示相位跟随有效源时间，积压只读已提交终态，暂停不漂移', () => {
  const session = createPreviewSession(120, 90, 2)
  session.resume(0)
  const first = session.pulse(1200)!
  assert.equal(first.frame, 0)
  assert.equal(session.phaseAt(1200, first.frame), 0.144)
  const timely = session.pulse(13000)!
  assert.equal(timely.frame, 1)
  assert.equal(session.phaseAt(13000, timely.frame), 0.56)
  const late = session.pulse(100000)!
  assert.ok(late.debt > 0)
  assert.equal(session.phaseAt(100000, late.frame), 1)
  assert.throws(() => session.phaseAt(100000, late.frame + 1), /E_PREVIEW_CLOCK/)
  session.pause(100000)
  assert.equal(session.phaseAt(500000, late.frame), 1)
  session.resume(500000)
  while (session.pulse(500000)?.debt) {
    /* bounded debt catches up without moving time */
  }
  assert.equal(session.phaseAt(504000, 12), 0.48)
  session.pause(504000)
  assert.equal(session.phaseAt(804000, 12), 0.48)
})
