import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { validatePlan } from '@framegantry/schema'
import type { Project } from '@framegantry/schema'
import { normalizeProject } from '../../../packages/sdk/api/src/normalize.ts'
import { resolveProject } from '../../../packages/sdk/api/src/resolve.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const rect = { x: 16, y: 24, w: 160, h: 90 }

function resolve(rectValue?: Project['timeline'][number]['rect']) {
  const project: Project = {
    id: 'project-rect',
    fps: 24,
    width: 320,
    height: 180,
    durationFrames: 24,
    seed: 3,
    theme: { base: 'dark-grid' },
    timeline: [
      {
        id: 'open',
        component: { id: 'shot.open', version: '1.0.0' },
        durationFrames: 24,
        ...(rectValue === undefined ? {} : { rect: rectValue })
      }
    ]
  }
  return resolveProject(normalizeProject(project).project, { root, envDrift: false, gates: [] })
}

test('UT-SDK-PROJECT-RECT-01 timeline rect survives normalize/tree/resolve into PlanComponent', () => {
  const resolved = resolve(rect)
  assert.deepEqual(resolved.instances[0]?.rect, rect)
  assert.deepEqual(resolved.plan.components[0]?.rect, rect)
  const checked = validatePlan(resolved.plan)
  assert.equal(checked.ok, true, checked.ok ? '' : JSON.stringify(checked.errors))
})

test('UT-SDK-PROJECT-RECT-02 absent rect remains absent and preserves full-frame default', () => {
  const resolved = resolve()
  assert.equal(resolved.instances[0]?.rect, undefined)
  assert.equal(resolved.plan.components[0]?.rect, undefined)
})
