import assert from 'node:assert/strict'
import test from 'node:test'
import type { AssemblyCameraPlan } from '@framegantry/schema'
import { prepareSubjectFocus } from '../../../packages/engine/compiler/src/subject-focus.ts'

test('subject priority is bound to declared Three outputs in one live view, not assumed from names', () => {
  const ref = (id: string) => ({ instancePath: 'subject', objectId: id, resultName: 'view' })
  const plan: AssemblyCameraPlan = {
    id: 'demo',
    unit: 'declared-scene-unit',
    shots: [{ span: [0, 8], rig: 'dolly', dof: { subjects: [ref('rear'), ref('front')], aperture: 4, range: 2 } }]
  }
  const instance = { instancePath: 'subject', startFrame: 0, endFrame: 8, capabilities: { requiresThree: true } }
  const output = { subject: { view: { kind: 'screenProjection' as const, objectIds: ['front', 'rear'] } } }
  const prepared = prepareSubjectFocus(plan, [instance], output)
  assert.deepEqual(
    prepared[0]!.ordered.map(({ ref }) => ref.objectId),
    ['rear', 'front']
  )
  for (const changed of [
    { ...instance, endFrame: 7 },
    { ...instance, capabilities: { requiresThree: false } }
  ])
    assert.throws(() => prepareSubjectFocus(plan, [changed], output), /E_DOMAIN_CAMERA_FOCUS_SOURCE/)
  assert.throws(() => prepareSubjectFocus(plan, [instance], {}), /E_DOMAIN_CAMERA_FOCUS_SOURCE/)
  const shot = plan.shots[0]!
  for (const subjects of [[ref('rear'), ref('rear')], [{ ...ref('rear'), instancePath: 'other' }], [ref('unbound')]])
    assert.throws(
      () =>
        prepareSubjectFocus(
          { ...plan, shots: [{ ...shot, dof: { aperture: 4, range: 2, subjects } }] },
          [instance],
          output
        ),
      /E_DOMAIN_CAMERA_FOCUS_SOURCE/
    )
})
