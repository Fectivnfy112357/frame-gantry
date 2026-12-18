import assert from 'node:assert/strict'
import { test } from 'node:test'
import { prepareRotatingFootprintContacts } from '../../packages/engine/scene3d/src/motion/rotating-contact.ts'
import { bindComponentDomains } from '../../packages/engine/scene3d/src/domains.ts'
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

test('the source-start tangent owns a right-side entry and later exit, but does not duplicate on split', () => {
  const solve = prepareRotatingFootprintContacts({
    ...input,
    point: [1, -1, 0],
    halfSize: [1, 0.5],
    radiansPerSecond: 1,
    level: 0,
    maxRoots: 50
  })
  const rows = solve(input.source)
  assert.deepEqual(
    rows.map(({ event, isInitialOverlap }) => [event.kind, isInitialOverlap]),
    [
      ['enter', false],
      ['exit', false]
    ]
  )
  assert.equal(rows[0]!.event.seconds, 0)
  assert.deepEqual(rows[0]!.event.worldNormal, [1, 0, -0])
  const exit = rows[1]!.event.seconds
  assert.ok(Math.abs(exit - Math.PI / 6) < 1e-15)
  assert.deepEqual([...solve({ from: 0, to: exit }), ...solve({ from: exit, to: 1 })], rows)
})

test('full interior touching a tangent is not another enter; a source remaining on the boundary never enters', () => {
  const inner = prepareRotatingFootprintContacts({
    ...input,
    point: [0, -1, 1],
    halfSize: [1, 2],
    radiansPerSecond: Math.PI
  })(input.source)
  assert.deepEqual(
    inner.map(({ event }) => event.kind),
    ['enter']
  )
  const edge = prepareRotatingFootprintContacts({
    ...input,
    point: [1, -1, 0],
    halfSize: [1, 2],
    radiansPerSecond: 0
  })(input.source)
  assert.deepEqual(edge, [])
  const corner = prepareRotatingFootprintContacts({
    ...input,
    point: [1, -1, 1],
    halfSize: [1, 1],
    radiansPerSecond: 1
  })(input.source)
  assert.deepEqual(corner, [])
})

test('unmodelled motion keys and malformed records are refused instead of producing plausible wrong contacts', () => {
  const malformed = [
    { ...input, axis: [1, 0, 0] },
    { ...input, velocity: [1, 0, 0] },
    { ...input, point: [1, 0, 0, 0] },
    { ...input, pivot: [0, 0] },
    { ...input, halfSize: [1, 2, 3] },
    { ...input, source: { ...input.source, step: 0.01 } },
    { ...input, identity: { ...input.identity, kind: 'persist' } },
    { ...input, identity: { ...input.identity, subjectId: 2 } }
  ]
  for (const candidate of malformed)
    assert.throws(() => prepareRotatingFootprintContacts(candidate as typeof input), /E_CONTACT_MOTION/)
  for (const radiansPerSecond of [0, 1]) {
    const read = prepareRotatingFootprintContacts({ ...input, radiansPerSecond })
    const extra = { ...input.source, samples: 1000 }
    assert.throws(() => read(extra), /E_CONTACT_TIME/)
  }
})

test('author coordinates, not inverse-trig rounding, decide an exact oblique source fence', () => {
  for (const [x, z] of [
    [1, 1],
    [4, 3],
    [1, -1],
    [4, -3]
  ] as const) {
    const source = { from: 10, to: 11 }
    const setup = { ...input, source, point: [x, -1, z] as Vec3, halfSize: [x, 10] as const, level: 0 }
    const entering = prepareRotatingFootprintContacts({ ...setup, radiansPerSecond: Math.sign(z) })
    const rows = entering(source)
    assert.deepEqual(
      rows.map(({ event }) => [event.kind, event.seconds]),
      [['enter', 10]]
    )
    assert.equal(rows[0]!.isInitialOverlap, false)
    assert.deepEqual(entering({ from: 10.5, to: 11 }), [])
    const leaving = prepareRotatingFootprintContacts({ ...setup, radiansPerSecond: -Math.sign(z) })
    assert.deepEqual(leaving(source), [])
  }
  const source = { from: 10, to: 11 }
  const zSide = prepareRotatingFootprintContacts({
    ...input,
    source,
    point: [1, -1, 1],
    halfSize: [10, 1],
    level: 0,
    radiansPerSecond: -1
  })(source)
  assert.deepEqual(
    zSide.map(({ event }) => [event.kind, event.seconds]),
    [['enter', 10]]
  )
})

test('exact diagonal grazing has no interior at any scale, but nearby interior still yields an interval', () => {
  for (const scale of [2 ** -500, 1, 2 ** 500]) {
    const source = { from: 0, to: 1.5 }
    const setup = { ...input, source, halfSize: [5 * scale, 12 * scale] as const, radiansPerSecond: 1 }
    const exact = prepareRotatingFootprintContacts({ ...setup, point: [13 * scale, -1, 0] })
    assert.deepEqual(exact(source), [])
    const outside = prepareRotatingFootprintContacts({ ...setup, point: [13.0000000001 * scale, -1, 0] })
    assert.deepEqual(outside(source), [])
    const inward = prepareRotatingFootprintContacts({ ...setup, point: [12.9999999999 * scale, -1, 0] })
    const contacts = inward(source)
    assert.deepEqual(
      contacts.map(({ event }) => event.kind),
      ['enter', 'exit']
    )
    assert.ok(contacts[0]!.event.seconds < contacts[1]!.event.seconds)
    assert.ok(contacts[1]!.event.seconds - contacts[0]!.event.seconds < 1e-9)
  }
})

test('integer right triangles graze the rotated footprint without entering', () => {
  for (let m = 2; m <= 24; m++)
    for (let n = 1; n < m; n++) {
      const source = { from: 0, to: 7 }
      const a = m * m - n * n,
        b = 2 * m * n,
        diagonal = m * m + n * n
      for (const radiansPerSecond of [-1, 1]) {
        const read = prepareRotatingFootprintContacts({
          ...input,
          source,
          halfSize: [a, b],
          point: [diagonal, -1, 0],
          radiansPerSecond
        })
        assert.deepEqual(read(source), [])
      }
    }
})

test('component contact preserves initial-face ownership across rotation modes at the identical source pose', () => {
  const { rotatingContacts } = bindComponentDomains({}).motion
  const candidates = [
    { halfSize: [1, 2] as const, point: [0, -4, 0] as Vec3, normal: [-1, 0, 0] },
    { halfSize: [2, 1] as const, point: [0, -4, 0] as Vec3, normal: [0, 0, -1] },
    { halfSize: [1, 1] as const, point: [0, 0, 0] as Vec3, normal: [0, 1, 0] }
  ]
  for (const { halfSize, point, normal } of candidates) {
    const bound = { ...input, point, halfSize }
    const first = rotatingContacts({ ...bound, radiansPerSecond: 0 })(input.source)[0]!
    assert.deepEqual(first.event.worldNormal, normal)
    for (const radiansPerSecond of [-1, 1]) {
      const query = rotatingContacts({ ...bound, radiansPerSecond })
      const [initial] = query({ from: 0, to: 0.5 })
      assert.equal(initial!.isInitialOverlap, true)
      assert.equal(initial!.event.crossingIndex, first.event.crossingIndex)
      assert.deepEqual(initial!.event.worldPoint, first.event.worldPoint)
      assert.deepEqual(initial!.event.worldNormal, first.event.worldNormal)
      const [x, , z] = initial!.event.worldPoint
      const reverseSurface = [-radiansPerSecond * z, 0, radiansPerSecond * x].map((v) => (v === 0 ? 0 : v))
      assert.deepEqual(initial!.event.relativeVelocity, reverseSurface)
      assert.deepEqual(query({ from: 0.5, to: 1 }), [])
    }
  }
})

test('component contact refuses distinct crossings collapsed to one source second', () => {
  const { rotatingContacts } = bindComponentDomains({}).motion
  const source = { from: 0, to: 2 }
  const ordinary = { ...input, source, radiansPerSecond: Math.PI / 2 }
  const records = rotatingContacts(ordinary)(source)
  assert.equal(records.length, 2)
  assert.ok(records[0]!.event.seconds > 0.5 && records[1]!.event.seconds < 1.5)
  const from = 2 ** 52
  assert.throws(
    () => rotatingContacts({ ...ordinary, source: { from, to: from + 2 } }),
    /E_CONTACT_TIME: aliased rotating crossing/
  )
})

test('component contact keeps reentry ordinals under exact split and reverse queries', () => {
  const { rotatingContacts } = bindComponentDomains({}).motion
  const source = { from: 3, to: 4 }
  const read = rotatingContacts({ ...input, source, radiansPerSecond: 2 * Math.PI })
  const whole = read(source)
  assert.deepEqual(
    whole.map(({ event }) => [event.kind, event.crossingIndex]),
    [
      ['enter', 0],
      ['exit', 0],
      ['enter', 1],
      ['exit', 1]
    ]
  )
  const split = whole[2]!.event.seconds
  const tail = read({ from: split, to: source.to })
  assert.deepEqual(tail, whole.slice(2))
  assert.deepEqual([...read({ from: source.from, to: split }), ...tail], whole)
  assert.deepEqual(read(source), whole)
})
