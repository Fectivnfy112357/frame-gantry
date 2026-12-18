import { sampleWake } from './wake.ts'
import { waterPhaseAt } from './water.ts'
import { createWindField } from './wind.ts'

/** Operations mounted by one scene3d environment binding; no renderer or asset is allocated here. */
export const environmentOperations = Object.freeze({
  waterPhaseAt,
  sampleWake,
  wind: createWindField
})

/** Authored pure operations proven by built-in scene consumers, not scene files. */
export const ENVIRONMENT_COMPONENT_CAPABILITIES = [
  {
    component: 'shot.water-surface',
    name: 'environment.waterPhaseAt',
    input: 'local seconds and angular speed',
    units: 'seconds, radians/second',
    result: 'phase (rad)',
    phase: 'mount → sample',
    level: 'L1',
    resources: ['requiresThree'],
    constraints: 'finite source seconds and nonnegative angular speed (rad/s)'
  },
  {
    component: 'shot.sky-environment',
    name: 'environment.wind',
    input: 'named bounded wind field and fixed sample point',
    units: 'metres, seconds, radians',
    result: 'velocity (m/s), fixed-point exposure (m), local bend (rad)',
    phase: 'mount → sample',
    level: 'L1',
    resources: ['requiresThree'],
    constraints: 'finite half-open spatial bounds; fixed-point exposure does not solve a moving fluid trajectory'
  }
] as const
