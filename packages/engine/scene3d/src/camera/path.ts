import { progressOf } from '@framegantry/det'
import type { Vec3 } from '@framegantry/schema'
import { pathSampler, type PathCoefficients } from './path-coefficients.ts'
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
  const curve = new THREE.Curve()
  curve.getPoint = (parameter: number, out = new THREE.Vector3()) => out.set(...positionAt(parameter))
  // Keep Three's resolution per polynomial span so short portions of a long
  // rail still receive arc samples. Straight two-knot rails need no lookup.
  if ('segments' in path.position) curve.arcLengthDivisions *= path.position.segments.length
  if (!(curve.getLength() > 0) || !Number.isFinite(curve.getLength()))
    throw new Error('E_DOMAIN_CAMERA_PATH_DEGENERATE: path has no finite positive length')
  return (frame) => {
    if (!Number.isFinite(frame)) throw new Error('E_DOMAIN_CAMERA_PATH: expected a finite local frame')
    const phase = progressOf({ localFrame: frame, validFrames: durationFrames })
    const fraction = ease === 'linear' ? phase : phase < 0.5 ? 2 * phase * phase : 1 - (-2 * phase + 2) ** 2 / 2
    const parameter =
      fraction === 0 || fraction === 1 || 'line' in path.position ? fraction : curve.getUtoTmapping(fraction)
    const position = positionAt(parameter)
    const lookAt = targetAt(parameter)
    const forward = unitDirection(new THREE.Vector3(...lookAt).sub(new THREE.Vector3(...position)))
    if (!forward) throw new Error('E_DOMAIN_CAMERA_PATH_DEGENERATE: no finite direction at requested sample')
    return { position, lookAt }
  }
}
