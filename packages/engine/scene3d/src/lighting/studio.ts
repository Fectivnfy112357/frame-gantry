import type { Vec3 } from '@framegantry/schema'
import { unitDirection } from '../geometry/unit-direction.ts'
import { boundsCorners, type LightBounds } from './exposure.ts'

export { daylightShadowMask as privateShadowLayer } from './daylight.ts'

export type StudioRole = 'key' | 'fill' | 'rim'
export type StudioIntent = Readonly<{
  /** Direction towards the key, expressed in the adopted main view's right/up/back basis. */
  keyDirection: Readonly<Vec3>
  /** Permitted world-space distances from the subject centre, inclusive. */
  sourceRange: readonly [minimum: number, maximum: number]
  fillRatio?: number
  rimRatio?: number
}>
export type StudioLightPlan = Readonly<{
  role: StudioRole
  position: Vec3
  target: Vec3
  direction: Vec3
  intensity: number
  color: string
  castShadow: boolean
}>

type StudioView = Readonly<{ right: Vec3; up: Vec3; back: Vec3 }>
type StudioPalette = Readonly<{ key: string; fill: string; rim: string }>

function refuse(code: string, detail: string): never {
  throw Object.assign(new Error(code + ': ' + detail), { code })
}

const finite = Number.isFinite

function vector(T: typeof import('three'), input: Readonly<Vec3>, name: string) {
  if (!Array.isArray(input) || input.length !== 3 || !input.every(finite))
    refuse('E_DOMAIN_STUDIO_DIRECTION', name + ' must be a finite vector')
  const v = unitDirection(new T.Vector3(...input))
  if (!v) refuse('E_DOMAIN_STUDIO_DIRECTION', name + ' must be nonzero')
  return v
}

export function prepareStudioIntent(intent: StudioIntent): StudioIntent {
  if (!intent || typeof intent !== 'object' || Array.isArray(intent))
    refuse('E_DOMAIN_STUDIO_INTENT', 'expected a studio lighting declaration')
  if (Object.keys(intent).some((key) => !['keyDirection', 'sourceRange', 'fillRatio', 'rimRatio'].includes(key)))
    refuse('E_DOMAIN_STUDIO_INTENT', 'unknown studio lighting field')
  const { keyDirection, sourceRange, fillRatio, rimRatio } = intent
  if (
    !Array.isArray(keyDirection) ||
    keyDirection.length !== 3 ||
    !keyDirection.every(finite) ||
    keyDirection[0] === 0 ||
    keyDirection[2] <= 0
  )
    refuse('E_DOMAIN_STUDIO_DIRECTION', 'the key must have a declared side and be in front of the subject')
  if (
    !Array.isArray(sourceRange) ||
    sourceRange.length !== 2 ||
    !sourceRange.every(finite) ||
    sourceRange[0] < 0 ||
    sourceRange[1] <= 0 ||
    sourceRange[0] > sourceRange[1]
  )
    refuse('E_DOMAIN_STUDIO_RANGE', 'expected a finite ordered source distance range')
  if ([fillRatio, rimRatio].some((ratio) => ratio !== undefined && (!finite(ratio) || ratio < 0)))
    refuse('E_DOMAIN_STUDIO_INTENSITY', 'fill and rim must be nonnegative key ratios')
  return Object.freeze({
    keyDirection: Object.freeze([keyDirection[0], keyDirection[1], keyDirection[2]] as const),
    sourceRange: Object.freeze([sourceRange[0], sourceRange[1]] as const),
    ...(fillRatio === undefined ? {} : { fillRatio }),
    ...(rimRatio === undefined ? {} : { rimRatio })
  })
}

/** The world-position readback is authoritative. Allow only a few ULPs
 * at the measured distance for the subtraction/norm, never at world origin. */
export function requireStudioSourceDistance(role: StudioRole, range: StudioIntent['sourceRange'], distance: number) {
  const tolerance = 8 * Number.EPSILON * distance
  if (!finite(distance) || !(distance > 0) || range[0] - distance > tolerance || distance - range[1] > tolerance)
    refuse('E_DOMAIN_STUDIO_RANGE', role + ' realized source distance is outside the declared range')
}

// For two unit directions, squared chord length is 2 * (1 - dot).
// Compare the chord without subtracting near-equal dots, at the rounding scale
// of a normalized dot product. This is numerical precision, not an authored
// angle tolerance or an error scaled by absolute world coordinates.
const directionChordSquared = 16 * Number.EPSILON
export const studioRelativePosePrecision = Math.sqrt(directionChordSquared)
export function preservesStudioDirection(actual: Readonly<Vec3>, expected: Readonly<Vec3>) {
  const x = actual[0] - expected[0]
  const y = actual[1] - expected[1]
  const z = actual[2] - expected[2]
  return x * x + y * y + z * z <= directionChordSquared
}

/** Produce light descriptions only. The host installs them once per main-view
 * sample; a mirror or a secondary render never solves a competing light rig. */
export function solveStudioLights(
  T: typeof import('three'),
  intent: StudioIntent,
  subject: LightBounds,
  view: StudioView,
  keyIntensity: number,
  palette: StudioPalette,
  keyCastsShadow: boolean
): StudioLightPlan[] {
  if (!finite(keyIntensity) || keyIntensity < 0)
    refuse('E_DOMAIN_STUDIO_INTENSITY', 'the resolved key intensity must be finite and nonnegative')

  const corners = boundsCorners(subject)
  const span: Vec3 = [0, 1, 2].map((axis) => subject.max[axis]! - subject.min[axis]!) as Vec3
  if (!span.every(finite) || !span.some((n) => n > 0))
    refuse('E_DOMAIN_LIGHT_BOUNDS', 'the studio subject has no representable extent')
  const center = new T.Vector3(...subject.min).add(new T.Vector3(...span).multiplyScalar(0.5))
  const right = vector(T, view.right, 'view right')
  const up = vector(T, view.up, 'view up')
  const back = vector(T, view.back, 'view back')
  const key = vector(T, intent.keyDirection, 'key direction')
  const roles: readonly [StudioRole, number, number, number][] = [
    ['key', key.x, key.z, 1],
    ['fill', -key.x, key.z, intent.fillRatio ?? 0],
    ['rim', -key.x, -key.z, intent.rimRatio ?? 0]
  ]
  const [minimum, maximum] = intent.sourceRange
  const plan: StudioLightPlan[] = []
  for (const [role, x, z, ratio] of roles) {
    if (ratio === 0) continue
    const intensity = ratio * keyIntensity
    if (!finite(intensity)) refuse('E_DOMAIN_STUDIO_INTENSITY', role + ' intensity is not representable')
    const direction = unitDirection(right.clone().multiplyScalar(x).addScaledVector(up, key.y).addScaledVector(back, z))
    if (!direction) refuse('E_DOMAIN_STUDIO_DIRECTION', role + ' has no representable source direction')
    const extent = Math.max(...corners.map((point) => new T.Vector3(...point).sub(center).dot(direction)))
    // Choose the interior of the feasible span when possible, rather than
    // risking roundoff at an authored endpoint on ordinary translated scenes.
    const lower = Math.max(minimum, extent)
    const distance = lower + (maximum - lower) / 2
    if (!finite(extent) || !(distance > extent && distance >= minimum && distance <= maximum))
      refuse('E_DOMAIN_STUDIO_RANGE', role + ' source range does not clear the subject')
    const position = center.clone().addScaledVector(direction, distance)
    const target = center.toArray()
    const actualDelta = position.clone().sub(center)
    const actualDirection = unitDirection(actualDelta.clone())
    requireStudioSourceDistance(role, intent.sourceRange, Math.hypot(actualDelta.x, actualDelta.y, actualDelta.z))
    if (
      !position.toArray().every(finite) ||
      !actualDirection ||
      !(actualDelta.dot(direction) > extent) ||
      Math.sign(actualDirection.dot(right)) !== Math.sign(x) ||
      Math.sign(actualDirection.dot(back)) !== Math.sign(z)
    )
      refuse('E_DOMAIN_STUDIO_RANGE', role + ' source position cannot be represented in the adopted world')
    const authored = direction.toArray()
    if (!preservesStudioDirection(actualDirection.toArray(), authored))
      refuse('E_DOMAIN_STUDIO_DIRECTION', role + ' source cannot preserve the authored direction in the adopted world')
    plan.push({
      role,
      position: position.toArray(),
      target,
      direction: authored,
      intensity,
      color: palette[role],
      castShadow: role === 'key' && keyCastsShadow && intensity > 0
    })
  }
  return plan
}
