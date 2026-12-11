import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AUTHORING_CATALOG } from '../../../packages/engine/authoring/src/catalog.ts'
import { validateParams } from '../../../packages/engine/authoring/src/spec.ts'
import { describe } from '@framegantry/sdk'

const errorsFor = (name: keyof typeof AUTHORING_CATALOG, input: unknown): string[] =>
  validateParams(AUTHORING_CATALOG[name].params, input)

test('UT-SDK-DESCRIBE-BRANCH-01 authoring mutually exclusive sources require exactly one', () => {
  const params = AUTHORING_CATALOG['form.path'].params
  assert.deepEqual(
    params.branchGroups?.find((group) => group.id === 'path-source'),
    {
      id: 'path-source',
      relation: 'exactly-one',
      members: ['cmds', 'bezier']
    }
  )
  const neither = errorsFor('form.path', { closed: false })
  assert.ok(neither.some((message) => message.includes('requires exactly one of cmds, bezier')))
  const both = errorsFor('form.path', {
    cmds: [
      ['M', 0, 0],
      ['L', 1, 1]
    ],
    bezier: { points: [] }
  })
  assert.ok(both.some((message) => message.includes('requires exactly one of cmds, bezier')))
  assert.deepEqual(
    errorsFor('form.path', {
      cmds: [
        ['M', 0, 0],
        ['L', 1, 1]
      ]
    }),
    []
  )
})

test('UT-SDK-DESCRIBE-BRANCH-02 conditional requirements are enforced from source metadata', () => {
  assert.ok(
    errorsFor('form.offset', {
      path: [
        { x: 0, y: 0 },
        { x: 2, y: 0 }
      ],
      width: 1
    }).some((message) => message.includes('/role: required by branch group stroke-role'))
  )
  assert.deepEqual(
    errorsFor('form.offset', {
      path: [
        { x: 0, y: 0 },
        { x: 2, y: 0 }
      ],
      width: 1,
      role: 'edge'
    }),
    []
  )
  assert.ok(
    errorsFor('geo.array', { count: 3, step: [1, 0, 0], kind: 'ring' }).some((message) =>
      message.includes('/radius: required by branch group ring-radius')
    )
  )
  assert.deepEqual(errorsFor('geo.array', { count: 3, step: [1, 0, 0], kind: 'linear' }), [])
})

test('UT-SDK-DESCRIBE-BRANCH-03 describe passes through the generated source branch groups', () => {
  const source = AUTHORING_CATALOG['path.at'].params.branchGroups
  const described = describe().namespaces.find((entry) => entry.namespace === 'path' && entry.member === 'at')
  assert.deepEqual((described?.params as { branchGroups?: unknown }).branchGroups, source)
})
