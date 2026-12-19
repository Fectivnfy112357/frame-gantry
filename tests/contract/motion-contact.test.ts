import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sweepAabb } from '../../packages/engine/game/src/collide.ts'
import { prepareAffineContacts, reflectContactVelocity } from '../../packages/engine/scene3d/src/motion/contact.ts'
import type { Vec3 } from '@framegantry/schema'

const zero: Vec3 = [0, 0, 0]
const source = { from: 0, to: 1 }
const subject = { identity: { subjectId: 'stone', partId: 'origin' }, source }
const box = { id: 'box', mode: 'permeable', min: [1, -1, -1] as Vec3, max: [3, 1, 1] as Vec3, velocity: zero } as const
test('continuous crossing detects what integer overlap intentionally misses', () => {
  assert.equal(
    sweepAabb({ x: 0, y: 0, width: 1, height: 1 }, { x: 4, y: 0 }, { x: 2, y: 0, width: 1, height: 1 }, 1),
    null
  )
  const contacts = prepareAffineContacts({ ...subject, position: zero, velocity: [4, 0, 0], surfaces: [box] })
  assert.deepEqual(
    contacts(source).map(({ event }) => [event.kind, event.seconds, event.worldNormal]),
    [
      ['enter', 0.25, [-1, 0, 0]],
      ['exit', 0.75, [1, 0, 0]]
    ]
  )
  const a = contacts({ from: 0, to: 0.25 })
  const b = contacts({ from: 0.25, to: 0.75 })
  const c = contacts({ from: 0.75, to: 1 })
  assert.deepEqual(a, [])
  assert.deepEqual([...b, ...c], contacts(source))
  assert.deepEqual([...b, ...c], contacts(source))
  assert.throws(() => contacts({ from: -1, to: 1 }), /E_CONTACT_TIME/)
})

test('both endpoints can be outside a moving bounded medium and tangent paths never enter', () => {
  const water = {
    id: 'pool',
    mode: 'permeable',
    min: [-3, null, -1] as const,
    max: [-1, 1, 1] as Vec3,
    velocity: [4, 0, 0] as Vec3
  } as const
  const contacts = prepareAffineContacts({
    ...subject,
    position: zero,
    velocity: zero,
    surfaces: [water, { ...water, id: 'other' }]
  })
  assert.deepEqual(
    contacts(source).map(({ event }) => [event.surfaceId, event.seconds, event.worldNormal, event.relativeVelocity]),
    [
      ['other', 0.25, [1, 0, 0], [-4, 0, 0]],
      ['pool', 0.25, [1, 0, 0], [-4, 0, 0]],
      ['other', 0.75, [-1, 0, 0], [-4, 0, 0]],
      ['pool', 0.75, [-1, 0, 0], [-4, 0, 0]]
    ]
  )
  assert.deepEqual(
    prepareAffineContacts({ ...subject, position: [0, 1, 0], velocity: zero, surfaces: [water] })(source),
    []
  )
  assert.deepEqual(
    prepareAffineContacts({ ...subject, position: [0, 0, 0], velocity: [4, 4, 0], surfaces: [box] })(source),
    []
  )
})

test('source overlap is separate from boundary crossing and only the first window owns it', () => {
  for (const v of [-2, 2]) {
    const initial = prepareAffineContacts({ ...subject, position: [2, 0, 0], velocity: [0, v, 0], surfaces: [box] })
    assert.equal(initial(source)[0]?.isInitialOverlap, true)
    assert.equal(initial(source)[0]?.event.seconds, 0)
    assert.ok(initial({ from: 0.1, to: 1 }).every((contact) => !contact.isInitialOverlap))
  }
  assert.throws(
    () =>
      prepareAffineContacts({
        ...subject,
        position: [2, 0, 0],
        velocity: zero,
        surfaces: [{ ...box, mode: 'blocking' }]
      }),
    /E_CONTACT_PENETRATION/
  )
  const atEdge = { ...subject, position: [1, 0, 0] as Vec3, surfaces: [box] }
  const inward = prepareAffineContacts({ ...atEdge, velocity: [1, 0, 0] })(source)
  assert.equal(inward[0]?.event.seconds, 0)
  assert.equal(inward[0]?.isInitialOverlap, false)
  assert.deepEqual(prepareAffineContacts({ ...atEdge, velocity: [-1, 0, 0] })(source), [])
  assert.throws(
    () =>
      prepareAffineContacts({ ...subject, position: zero, velocity: zero, surfaces: [{ ...box, min: [1, -1, NaN] }] }),
    /E_CONTACT_BOUNDS.*box/
  )
})

test('reflection preserves the world translation of a moving surface and the relative tangent', () => {
  for (const restitution of [0, 0.5, 1]) {
    assert.deepEqual(reflectContactVelocity([1, -2, 0], [0, 1, 0], [3, 4, 5], restitution), [4, 4 + 2 * restitution, 5])
  }
  assert.deepEqual(reflectContactVelocity([1, 0, 0], [0, 1, 0], [3, 4, 5], 1), [4, 4, 5])
  const tiny = 2 ** -54
  assert.deepEqual(reflectContactVelocity([2, -3, 1e10], [0, 0, -7], [5, 6, 0], tiny), [7, 3, -1e10 * tiny])
  const oblique = reflectContactVelocity([-2, -2, 3], [1, 1, 0], [5, -5, 0], 0.5)
  for (const [axis, expected] of [6, -4, 3].entries()) assert.ok(Math.abs(oblique[axis]! - expected) < 2e-15)

  assert.throws(() => reflectContactVelocity([1, -2, 0], zero, zero, 1), /E_CONTACT_RESPONSE/)
})

test('affine contacts refuse different sides collapsing to one source second without rejecting different surfaces', () => {
  const from = 2 ** 52
  const source = { from, to: from + 2 }
  const medium = { ...box, min: [0.75, -1, -1] as Vec3, max: [1.25, 1, 1] as Vec3 }
  const path = { ...subject, source, position: zero, velocity: [1, 0, 0] as Vec3 }
  assert.throws(() => prepareAffineContacts({ ...path, surfaces: [medium] }), /E_CONTACT_TIME: aliased affine crossing/)
  const blocking = { ...medium, mode: 'blocking' } as const
  const stops = prepareAffineContacts({ ...path, surfaces: [{ ...blocking, id: 'other' }, blocking] })(source)
  assert.deepEqual(
    stops.map(({ event }) => [event.seconds, event.surfaceId]),
    [
      [from + 1, 'box'],
      [from + 1, 'other']
    ]
  )
})
