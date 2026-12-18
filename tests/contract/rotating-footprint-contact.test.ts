import assert from 'node:assert/strict'
import { test } from 'node:test'
import { prepareRotatingFootprintContacts } from '../../packages/engine/scene3d/src/motion/rotating-contact.ts'
import type { Vec3 } from '@framegantry/schema'
const input = {
  identity: { subjectId: 'marker', partId: 'origin', surfaceId: 'pool' },
  source: { from: 0, to: 1 },
  pivot: [0, 0, 0] as Vec3,
  point: [1.5, 0, 0] as Vec3,
  halfSize: [1, 2] as const,
  level: 1,
  radiansPerSecond: Math.PI,
  maxRoots: 16
}

test('rotation sweeps a bounded pool over a stationary point whose source ends both miss', () => {
  const contacts = prepareRotatingFootprintContacts(input)
  const records = contacts(input.source)
  assert.deepEqual(
    records.map(({ event }) => event.kind),
    ['enter', 'exit']
  )
  const enter = Math.acos(2 / 3) / Math.PI
  assert.equal(records[0]!.event.seconds, enter)
  assert.ok(Math.abs(records[1]!.event.seconds - (1 - enter)) < 1e-15)
  for (const { event } of records) assert.deepEqual(event.relativeVelocity, [0, 0, 1.5 * Math.PI])
  assert.deepEqual(contacts({ from: 0, to: enter }), [])
  assert.deepEqual(contacts({ from: enter, to: 1 }), records)
  assert.deepEqual(contacts(input.source), records)
})

test('constant orientation, outside top, and missing declared motion do not invent entries', () => {
  const noRotation = prepareRotatingFootprintContacts({ ...input, radiansPerSecond: 0 })
  assert.deepEqual(noRotation(input.source), [])
  assert.deepEqual(prepareRotatingFootprintContacts({ ...input, point: [1.5, 1, 0] })(input.source), [])
  assert.throws(() => prepareRotatingFootprintContacts({ ...input, radiansPerSecond: undefined! }), /E_CONTACT_MOTION/)
  assert.throws(() => prepareRotatingFootprintContacts({ ...input, maxRoots: 0 }), /E_CONTACT_MOTION_BUDGET/)
})
