import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { validatePlan } from '@framegantry/schema'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'
import { resolveComposition } from '@framegantry/registry'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const rect = { x: 16, y: 24, w: 160, h: 90 }

function resolve(rectValue?: typeof rect) {
  const composition: Parameters<typeof resolveComposition>[0] = {
    id: 'project-rect',
    fps: 24,
    width: 320,
    height: 180,
    durationFrames: 24,
    seed: 3,
    thresholds: DEFAULT_THRESHOLDS,
    renderMode: 'standard',
    timeline: [
      {
        id: 'open',
        component: { id: 'shot.open', version: '1.0.0' },
        durationFrames: 24,
        ...(rectValue === undefined ? {} : { rect: rectValue })
      }
    ]
  }
  return resolveComposition(composition, { root, envDrift: false, gates: [] })
}

test('UT-SDK-PROJECT-RECT-01 timeline rect survives tree/resolve into PlanComponent', () => {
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
