import type { Vec3 } from '@framegantry/schema'
import { boundsCorners, type LightBounds, towardsLight } from './exposure.ts'

/** Daylight reads the existing environment direction; it does not infer it from a lamp. */
export function daylightIncidence(
  THREE: any,
  input: {
    towardsSun: Vec3
    opening: LightBounds
    receiver: { point: Vec3; normal: Vec3 }
  }
): { direction: Vec3; footprint: Vec3[] } {
  const light = towardsLight(THREE, input.towardsSun).negate()
  const normal = towardsLight(THREE, input.receiver.normal)
  if (input.receiver.point.length !== 3 || !input.receiver.point.every(Number.isFinite))
    throw new Error('E_DOMAIN_LIGHT_BOUNDS: invalid receiving plane')
  const plane = new THREE.Vector3(...input.receiver.point)
  const corners = boundsCorners(input.opening).map((point) => new THREE.Vector3(...point))
  if (corners.every((corner) => corner.equals(corners[0])))
    throw new Error('E_DOMAIN_LIGHT_BOUNDS: opening must have a nonempty footprint')
  const denominator = light.dot(normal)
  // An aligned or back-facing surface receives no direct light.
  if (!(denominator < 0)) return { direction: light.toArray(), footprint: [] }
  const footprint: Vec3[] = []
  const distances = corners.map((corner) => plane.clone().sub(corner).dot(normal) / denominator)
  if (!distances.every(Number.isFinite)) throw new Error('E_DOMAIN_LIGHT_BOUNDS: incidence is unrepresentable')
  // Clip the opening bounds at the receiver instead of extrapolating rays
  // backwards. Corner order follows the three binary axes in boundsCorners.
  for (let index = 0; index < corners.length; index++) {
    const distance = distances[index]!
    if (distance >= 0) {
      const point = corners[index].clone().addScaledVector(light, distance).toArray() as Vec3
      if (!point.every(Number.isFinite)) throw new Error('E_DOMAIN_LIGHT_BOUNDS: incidence is unrepresentable')
      if (!footprint.some((p) => p.every((value, axis) => value === point[axis]))) footprint.push(point)
    }
    for (const bit of [1, 2, 4]) {
      const other = index ^ bit
      if (other <= index || distances[other]! < 0 === distance < 0 || !distance || !distances[other]) continue
      const point = corners[index]
        .clone()
        .lerp(corners[other], distance / (distance - distances[other]!))
        .toArray() as Vec3
      if (!point.every(Number.isFinite)) throw new Error('E_DOMAIN_LIGHT_BOUNDS: incidence is unrepresentable')
      if (!footprint.some((p) => p.every((value, axis) => value === point[axis]))) footprint.push(point)
    }
  }
  return { direction: light.toArray(), footprint }
}
