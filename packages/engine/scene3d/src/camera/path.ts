import { buildArcLength, locateArcLength } from '@framegantry/authoring/internal'
import { progressOf, type DomainClock } from '@framegantry/det'
import type { Vec3, SurfaceHit } from '@framegantry/schema'
import { pathSampler, type PathCoefficients } from './path-coefficients.ts'
import type { createAuthoredCurveQuery } from '../geometry/route.ts'
import { unitDirection } from '../geometry/unit-direction.ts'

type PositionSample = { position: Vec3; lookAt: Vec3 }

/**
 * Takes a local authored path and prepares its spatial timing once. Position
 * determines arc progress; target motion uses the corresponding knot
 * parameter, so it does not race ahead on an unrelated target length table.
 */
export function bindSceneCameraPath(
  THREE: any,
  options: { durationFrames: number; ease?: 'linear' | 'inOut'; target?: Vec3 },
  path: PathCoefficients
): (frame: number) => PositionSample {
  const { durationFrames, ease = 'inOut', target } = options
  if (
    !Number.isSafeInteger(durationFrames) ||
    durationFrames < 1 ||
    (ease !== 'linear' && ease !== 'inOut') ||
    (!path.lookAt && (!target || target.length !== 3 || !target.every(Number.isFinite)))
  )
    throw new Error('E_DOMAIN_CAMERA_PATH: invalid path time or fixed target')
  const positionAt = pathSampler(path.position)
  const targetAt = path.lookAt ? pathSampler(path.lookAt) : () => [...target!] as Vec3
  // Retain the established Three sampling density and authored spline, but
  // use the same cumulative-distance and inverse lookup as 03 routes and
  // the assembly camera. The target still rides on the position parameter.
  const divisions = 'line' in path.position ? 1 : new THREE.Curve().arcLengthDivisions * path.position.segments.length
  const previous = new THREE.Vector3(...positionAt(0))
  const next = new THREE.Vector3()
  const arc = buildArcLength(divisions, (index) => {
    next.set(...positionAt((index + 1) / divisions))
    const length = next.distanceTo(previous)
    previous.copy(next)
    return length
  })
  if (!arc) throw new Error('E_DOMAIN_CAMERA_PATH_DEGENERATE: path has no finite positive length')
  return (frame) => {
    if (!Number.isFinite(frame)) throw new Error('E_DOMAIN_CAMERA_PATH: expected a finite local frame')
    const phase = progressOf({ localFrame: frame, validFrames: durationFrames })
    const fraction = ease === 'linear' ? phase : phase < 0.5 ? 2 * phase * phase : 1 - (-2 * phase + 2) ** 2 / 2
    let parameter = fraction
    if (fraction !== 0 && fraction !== 1 && 'segments' in path.position) {
      const { index, t } = locateArcLength(arc, fraction)
      parameter = (index + t) / divisions
    }
    const position = positionAt(parameter)
    const lookAt = targetAt(parameter)
    const forward = unitDirection(new THREE.Vector3(...lookAt).sub(new THREE.Vector3(...position)))
    if (!forward) throw new Error('E_DOMAIN_CAMERA_PATH_DEGENERATE: no finite direction at requested sample')
    return { position, lookAt }
  }
}

type Selection = { from?: number; to?: number }
type InlineRail = { curve: Vec3[]; tension?: number; closed?: boolean; curveId?: never }
type LinkedRail = { curveId: string; curve?: never; tension?: never; closed?: never }
export type CameraRail = (InlineRail | LinkedRail) &
  Selection & {
    ground: 'terrain'
    metric: 'local' | 'world'
    clearance: number
    roll: number
  }

export function bindTerrainCameraRail(
  THREE: any,
  rail: CameraRail,
  ease: 'linear' | 'inOut' | undefined,
  clock: DomainClock,
  curve: ReturnType<typeof createAuthoredCurveQuery>,
  rayTerrain: (origin: Vec3, direction: Vec3, maxDistance: number) => readonly SurfaceHit[]
) {
  return (localFrame: number): PositionSample & { roll: number } => {
    if (!Number.isFinite(localFrame)) throw new Error('E_DOMAIN_CAMERA_PATH: expected a finite local frame')
    const phase = progressOf({ localFrame, validFrames: clock.validFrames })
    const fraction = ease === 'linear' ? phase : phase < 0.5 ? 2 * phase * phase : 1 - (-2 * phase + 2) ** 2 / 2
    const seconds = (clock.instanceStartFrame + localFrame) / clock.fps
    const start = rail.from ?? 0
    const end = rail.to ?? 1
    const advance = fraction === 0 ? start : fraction === 1 ? end : start + (end - start) * fraction
    let adopted: ReturnType<typeof curve.sampleAt>
    try {
      adopted = curve.sampleAt(advance, seconds, rail.metric, ([x, , z]) => x !== 0 || z !== 0)
    } catch (err) {
      if (err instanceof Error && 'code' in err && err.code === 'E_ROUTE_DIRECTION')
        throw new Error('E_DOMAIN_CAMERA_PATH_DEGENERATE: no same-rail direction outside world up', { cause: err })
      throw err
    }
    const { worldPoint: position, worldTangent: tangent } = adopted
    const ground = [
      ...rayTerrain(position, [0, -1, 0], Number.MAX_VALUE),
      ...rayTerrain(position, [0, 1, 0], Number.MAX_VALUE)
    ]
    if (!ground.length)
      throw new Error('E_DOMAIN_CAMERA_PATH_GROUND: no adopted terrain below rail sample at ' + seconds)
    const groundY = Math.max(...ground.map(({ worldPoint }) => worldPoint[1]))
    const minimum = groundY + rail.clearance
    if (!Number.isFinite(minimum) || (rail.clearance > 0 && minimum === groundY))
      throw new Error('E_DOMAIN_CAMERA_PATH_CLEARANCE: clearance is not representable at ' + seconds)
    position[1] = Math.max(position[1], minimum)
    const lookAt = position.map((v, i) => v + tangent[i]!) as Vec3
    if (!lookAt.every(Number.isFinite) || (lookAt[0] === position[0] && lookAt[2] === position[2]))
      throw new Error('E_DOMAIN_CAMERA_PATH_DEGENERATE: rail direction is parallel to world up or unrepresentable')
    return { position, lookAt, roll: rail.roll % 360 }
  }
}
