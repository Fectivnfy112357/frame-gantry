import assert from 'node:assert/strict'
import { test } from 'node:test'
import { distribute, type Point } from '../../../packages/engine/game/src/collective/distribution.ts'
import { assignTargets } from '../../../packages/engine/game/src/collective/assignment.ts'
import { addFields, sampleField } from '../../../packages/engine/game/src/collective/field.ts'
import { prepareFormation } from '../../../packages/engine/game/src/collective/formation.ts'
import { arrivalResidual, prepareSteering, steerOnce } from '../../../packages/engine/game/src/collective/steering.ts'
import { particlesAt } from '../../../packages/engine/game/src/particles.ts'

const zero = [0, 0, 0] as const
test('stable individuals are independent of appearance, partition, traversal and particle lifetime', () => {
  const input = [
    { id: 'b', group: 'one' },
    { id: 'a', group: 'one' },
    { id: 'c', group: 'one' }
  ]
  const regions = new Map([['one', { min: [-1, 2, 0] as Point, max: [1, 3, 2] as Point }]])
  const initial = distribute(input, regions, 123)
  const changed = input.map((member, i) => ({ ...member, color: 'red', batch: i % 2 })).reverse()
  assert.deepEqual(distribute(changed, regions, 123), initial)
  assert.deepEqual(distribute(input.slice(0, 1), regions, 123)[0], initial[1])
  const spec = {
    count: 2,
    originX: 0,
    originY: 0,
    velocityX: 2,
    velocityY: 0,
    gravity: 0,
    lifeFrames: 1,
    seed: 123,
    jitter: 0
  }
  assert.equal(particlesAt(spec, 0)[0]!.life, 1)
  assert.equal(particlesAt(spec, 2)[0]!.life, 0)
  assert.deepEqual(distribute(input, regions, 123), initial)
  assert.notDeepEqual(distribute(input, regions, 124), initial)
})

test('fixed assignment chooses the stable ID on a tie and retains identity through a direct seek', () => {
  const initial = [
    { id: 'B', position: [0, 0, 2] as Point, velocity: zero },
    { id: 'A', position: zero, velocity: [2, 0, 0] as Point }
  ]
  const targets = [
    { id: 'east', position: [2, 0, 0] as Point },
    { id: 'west', position: [-2, 0, 0] as Point }
  ]
  const assignment = assignTargets(initial, targets, 'nearest', 'unique')
  assert.deepEqual(assignment, [
    { individualId: 'A', targetId: 'east' },
    { individualId: 'B', targetId: 'west' }
  ])
  assert.deepEqual(assignTargets([...initial].reverse(), [...targets].reverse(), 'nearest', 'unique'), assignment)
  assert.throws(() => assignTargets(initial, targets.slice(0, 1), 'nearest', 'unique'), /one-to-one/)
  const input = {
    initial,
    targets,
    arrivalSeconds: new Map([
      ['west', 2],
      ['east', 1]
    ]),
    startSeconds: 0,
    mode: 'nearest',
    occupancy: 'unique'
  } as const
  const formation = prepareFormation(input)
  const direct = formation.at(0.5)
  assert.deepEqual(direct[0], { id: 'A', position: [1.25, 0, 0], velocity: [2.5, 0, 0] })
  const sequential = prepareFormation(input)
  sequential.at(0)
  sequential.at(0.25)
  assert.deepEqual(sequential.at(0.5), direct)
  assert.deepEqual(formation.at(2), [
    { id: 'A', position: [2, 0, 0], velocity: zero },
    { id: 'B', position: [-2, 0, 0], velocity: zero }
  ])
  assert.deepEqual(formation.assignments, assignment)
})

test('a runtime-invalid assignment mode or occupancy cannot turn into an ordered or shared formation', () => {
  const initial = [{ id: 'a', position: [0, 0, 0] as const, velocity: [0, 0, 0] as const }]
  const targets = [{ id: 'door', position: [1, 2, 3] as const }]
  const common = { initial, targets, startSeconds: 0, arrivalSeconds: new Map([['door', 1]]) }
  assert.throws(
    () => prepareFormation({ ...common, mode: 'shortest' as never, occupancy: 'unique' }),
    /E_COLLECTIVE_ASSIGNMENT: invalid assignment mode/
  )
  assert.throws(
    () => prepareFormation({ ...common, mode: 'ordered', occupancy: 'bounded' as never }),
    /E_COLLECTIVE_ASSIGNMENT: invalid occupancy/
  )
})

test('center and zero radius are defined, and disabling an external field does not read it', () => {
  const vortex = {
    kind: 'vortex',
    quantity: 'velocity',
    center: zero,
    axis: [0, 1, 0] as Point,
    radius: 3,
    strength: () => 2
  } as const
  assert.deepEqual(sampleField(vortex, zero, 1).vector, zero)
  assert.deepEqual(sampleField(vortex, [1, 0, 0], 1).vector, [0, 0, -2])
  assert.deepEqual(sampleField({ ...vortex, radius: 0 }, [1, 0, 0], 1).vector, zero)
  const wind = {
    kind: 'external',
    quantity: 'acceleration',
    sample: () => {
      throw Error('read disabled wind')
    },
    strength: () => 0
  } as const
  assert.deepEqual(sampleField(wind, [1, 0, 0], 3).vector, zero)
  assert.throws(() => addFields(sampleField(wind, zero, 3), sampleField(vortex, zero, 3)), /E_COLLECTIVE_FIELD_UNIT/)
})

test('steering reads the prior snapshot, seeks without stepping, and identifies missed arrival', () => {
  const initial = [
    { id: 'A', position: zero, velocity: zero },
    { id: 'B', position: zero, velocity: zero }
  ]
  const budget = { maxSteps: 8, maxStateRows: 18 }
  for (const stepSeconds of [0.5, 0.25]) {
    const policy = { stepSeconds, radius: 2, minSeparation: 1, separation: 2, alignment: 0, cohesion: 0 }
    const timeline = prepareSteering({ tick: 0, individuals: initial }, 4, policy, budget)
    const reversed = prepareSteering({ tick: 0, individuals: [...initial].reverse() }, 4, policy, budget)
    assert.deepEqual(timeline.at(4), reversed.at(4))
    const restored = prepareSteering(timeline.at(2), 4, policy, budget)
    assert.deepEqual(restored.at(4), timeline.at(4))
    assert.deepEqual(timeline.at(1).individuals, steerOnce(initial, policy))
    assert.equal(arrivalResidual(timeline.at(1).individuals[0]!, zero), 2 * stepSeconds ** 2)
    assert.throws(() => timeline.at(5), /E_COLLECTIVE_STEERING_WINDOW/)
    assert.throws(
      () => prepareSteering({ tick: 0, individuals: initial }, 6, policy, { ...budget, maxStateRows: 5 }),
      /E_COLLECTIVE_STEERING_BUDGET/
    )
  }
})

test('external acceleration joins the adopted steering tick, resumes on source time and does not use display reads', () => {
  const start = { tick: 0, individuals: [{ id: 'persistent', position: zero, velocity: zero }] }
  const policy = { stepSeconds: 0.5, radius: 1, minSeparation: 0, separation: 0, alignment: 0, cohesion: 0 }
  const budget = { maxSteps: 8, maxStateRows: 12 }
  const calls: number[] = []
  const field = {
    kind: 'external',
    quantity: 'acceleration',
    sample(position: Point, seconds: number): Point {
      assert.ok(Object.isFrozen(position))
      calls.push(seconds)
      return [2, 0, 0]
    },
    strength: (seconds: number) => (seconds < 11 ? 1 : 0)
  } as const
  const driven = { ...policy, acceleration: { epochSeconds: 10, field } }
  const timeline = prepareSteering(start, 4, driven, budget)
  assert.deepEqual(calls, [10, 10.5])
  assert.deepEqual(timeline.at(4).individuals, [{ id: 'persistent', position: [3.5, 0, 0], velocity: [2, 0, 0] }])
  timeline.at(0)
  timeline.at(4)
  assert.deepEqual(calls, [10, 10.5])
  assert.deepEqual(prepareSteering(timeline.at(1), 4, driven, budget).at(4), timeline.at(4))
  assert.deepEqual(calls, [10, 10.5, 10.5])
  assert.deepEqual(prepareSteering(start, 4, policy, budget).at(4).individuals, start.individuals)
  assert.throws(() => steerOnce(start.individuals, driven), /E_COLLECTIVE_FIELD_TIME/)
  assert.throws(
    () => steerOnce(start.individuals, { ...driven, acceleration: { epochSeconds: 1e100, field } }, 0),
    /E_COLLECTIVE_FIELD_TIME/
  )
  assert.throws(
    () =>
      steerOnce(
        start.individuals,
        {
          ...driven,
          acceleration: { epochSeconds: 10, field: { ...field, quantity: 'displacement' as never } }
        },
        0
      ),
    /E_COLLECTIVE_FIELD_UNIT/
  )
})

test('steering continuation is pinned to local immutable state and the same source policy', () => {
  const start = { tick: 0, individuals: [{ id: 'p', position: zero, velocity: zero }] }
  const field = {
    kind: 'external' as const,
    quantity: 'acceleration' as const,
    strength: (seconds: number) => Number(seconds < 11),
    sample: (): Point => [2, 0, 0]
  }
  const policy = {
    stepSeconds: 0.5,
    radius: 1,
    minSeparation: 0,
    separation: 0,
    alignment: 0,
    cohesion: 0,
    acceleration: { epochSeconds: 10, field }
  }
  const budget = { maxSteps: 8, maxStateRows: 12 }
  const run = prepareSteering(start, 4, policy, budget)
  const checkpoint = run.at(1)
  assert.ok(Object.isFrozen(checkpoint))
  assert.deepEqual(prepareSteering(checkpoint, 4, { ...policy }, budget).at(4), run.at(4))
  for (const invalid of [
    { ...policy, stepSeconds: 0.25 },
    { ...policy, acceleration: { ...policy.acceleration, epochSeconds: 0 } },
    { ...policy, acceleration: { ...policy.acceleration, field: { ...field, sample: (): Point => [2, 0, 0] } } },
    { ...policy, acceleration: undefined }
  ]) {
    assert.throws(() => prepareSteering(checkpoint, 4, invalid, budget), /E_COLLECTIVE_STEERING_RESTORE/)
  }
  assert.throws(() => prepareSteering({ ...checkpoint }, 4, policy, budget), /E_COLLECTIVE_STEERING_RESTORE/)
})

test('field discriminants are closed and callbacks cannot mutate the prepared declaration', () => {
  const start = { tick: 0, individuals: [{ id: 'p', position: zero, velocity: zero }] }
  const field = {
    kind: 'external' as const,
    quantity: 'acceleration' as const,
    strength: () => {
      Object.assign(field, { quantity: 'velocity', sample: () => [100, 0, 0] })
      return 1
    },
    sample: (): Point => [2, 0, 0]
  }
  const policy = {
    stepSeconds: 0.5,
    radius: 1,
    minSeparation: 0,
    separation: 0,
    alignment: 0,
    cohesion: 0,
    acceleration: { epochSeconds: 10, field }
  }
  const budget = { maxSteps: 8, maxStateRows: 12 }
  const run = prepareSteering(start, 2, policy, budget)
  assert.deepEqual(run.at(2).individuals[0], { id: 'p', position: [1.5, 0, 0], velocity: [2, 0, 0] })
  assert.throws(() => prepareSteering(run.at(1), 2, policy, budget), /E_COLLECTIVE_FIELD_UNIT/)
  const unknown = {
    kind: 'spin' as never,
    quantity: 'acceleration' as const,
    strength: () => {
      assert.fail('invalid field executed a callback')
    },
    center: zero,
    axis: [0, 1, 0] as Point,
    radius: 2
  }
  assert.throws(() => sampleField(unknown, zero, 0), /E_COLLECTIVE_FIELD: unknown kind/)
})

test('steering does not quantize the world if no neighborhood contribution is enabled', () => {
  const far = 2 ** 60
  const individual = { id: 'far', position: [far, 0, 0] as const, velocity: [0, 4, 0] as const }
  const policy = {
    stepSeconds: 0.5,
    radius: 0.25,
    minSeparation: 0,
    separation: 5,
    alignment: 0,
    cohesion: 0
  }
  assert.deepEqual(steerOnce([individual], policy), [{ id: 'far', position: [far, 2, 0], velocity: [0, 4, 0] }])
  assert.throws(() => steerOnce([individual], { ...policy, cohesion: 1 }), /unrepresentable cell/)
})

test('one enabled neighborhood contribution never reads the disabled force channels', () => {
  const m = Number.MAX_VALUE
  const initial = [
    { id: 'a', position: [0, 0, 0] as const, velocity: [0, m, 0] as const },
    { id: 'b', position: [0.5, 0, 0] as const, velocity: [0, -m, 0] as const }
  ]
  const policy = {
    stepSeconds: 0.5,
    radius: 2,
    minSeparation: 1,
    separation: 4,
    alignment: 0,
    cohesion: 0
  }
  const expected = [
    { id: 'a', position: [-0.5, m / 2, 0], velocity: [-1, m, 0] },
    { id: 'b', position: [1, -m / 2, 0], velocity: [1, -m, 0] }
  ]
  assert.deepEqual(steerOnce(initial, policy), expected)
  assert.deepEqual(steerOnce([...initial].reverse(), policy), expected)
})
