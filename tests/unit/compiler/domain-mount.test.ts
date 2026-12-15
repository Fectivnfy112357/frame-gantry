import test from 'node:test'
import assert from 'node:assert/strict'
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
  await assert.rejects(() => missing.prepare(), /E_DOMAIN_OUTPUT/)
})
