import { unitDirection } from '../geometry/unit-direction.ts'
import type { Vec3 } from '@framegantry/schema'

/** Already-adopted world ranges; the light does not look for meshes or change scene state. */
export interface LightBounds {
  min: Vec3
  max: Vec3
}

export interface DirectionalShadowPlan {
  position: Vec3
  target: Vec3
  up: Vec3
  left: number
  right: number
  bottom: number
  top: number
  near: number
  far: number
  mapSize: readonly [number, number]
}

export function boundsCorners({ min, max }: LightBounds): Vec3[] {
  if (
    min.length !== 3 ||
    max.length !== 3 ||
    !min.every(Number.isFinite) ||
    !max.every((value, axis) => Number.isFinite(value) && value >= min[axis]!)
  )
    throw new Error('E_DOMAIN_LIGHT_BOUNDS: expected an ordered, finite world range')
  return [min[0], max[0]].flatMap((x) => [min[1], max[1]].flatMap((y) => [min[2], max[2]].map((z): Vec3 => [x, y, z])))
}

export function towardsLight(THREE: any, direction: Vec3) {
  if (direction.length !== 3) throw new Error('E_DOMAIN_LIGHT_DIRECTION: expected a finite nonzero source direction')
  const axis = unitDirection(new THREE.Vector3(...direction))
  if (!axis) throw new Error('E_DOMAIN_LIGHT_DIRECTION: expected a finite nonzero source direction')
  return axis
}

/**
 * Fits a single directional shadow camera to actual caster and receiver
 * extents. The map dimensions are an input (renderer budget), not a choice of
 * this solver. Reserve the declared filter footprint in texels, not metres.
 */
export function fitDirectionalShadow(
  THREE: any,
  {
    direction,
    casters,
    receivers,
    mapSize,
    filterRadiusPx
  }: {
    direction: Vec3
    casters: readonly LightBounds[]
    receivers: readonly LightBounds[]
    mapSize: readonly [number, number]
    filterRadiusPx: number
  }
): DirectionalShadowPlan {
  if (!casters.length || !receivers.length)
    throw new Error('E_DOMAIN_LIGHT_BOUNDS: a shadow fit needs a caster and a receiver')
  if (
    mapSize.length !== 2 ||
    !Number.isFinite(filterRadiusPx) ||
    filterRadiusPx < 0 ||
    !mapSize.every((value) => Number.isSafeInteger(value) && value > 2 * filterRadiusPx)
  )
    throw new Error('E_DOMAIN_LIGHT_SHADOW_MAP: map cannot contain the declared filter footprint')
  const back = towardsLight(THREE, direction)
  // Pick the least parallel canonical axis and publish the resulting basis.
  // The adapter must use this same up vector when deriving the shadow camera.
  const abs = [Math.abs(back.x), Math.abs(back.y), Math.abs(back.z)]
  const axis = abs.indexOf(Math.min(...abs))
  const guide = new THREE.Vector3(Number(axis === 0), Number(axis === 1), Number(axis === 2))
  const right = guide.cross(back).normalize()
  const up = new THREE.Vector3().crossVectors(back, right)
  const ranges = [...casters, ...receivers]
  const origin = new THREE.Vector3(...ranges[0]!.min)
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  const axes = [right, up, back]
  for (const bounds of ranges)
    for (const corner of boundsCorners(bounds)) {
      const delta = new THREE.Vector3(...corner).sub(origin)
      axes.forEach((basis, i) => {
        const n = delta.dot(basis)
        low[i] = Math.min(low[i]!, n)
        high[i] = Math.max(high[i]!, n)
      })
    }
  const width = high[0]! - low[0]!
  const height = high[1]! - low[1]!
  const depth = high[2]! - low[2]!
  if (!(width > 0 && height > 0) || ![width, height, depth].every(Number.isFinite))
    throw new Error('E_DOMAIN_LIGHT_BOUNDS: shadow footprint is degenerate or unrepresentable')
  const texelX = width / (mapSize[0] - 2 * filterRadiusPx)
  const texelY = height / (mapSize[1] - 2 * filterRadiusPx)
  const margin = Math.max(texelX, texelY)
  const halfX = width / 2 + texelX * filterRadiusPx
  const halfY = height / 2 + texelY * filterRadiusPx
  const target = origin
    .addScaledVector(right, low[0]! + width / 2)
    .addScaledVector(up, low[1]! + height / 2)
    .addScaledVector(back, low[2]! + depth / 2)
  const position = target.clone().addScaledVector(back, depth / 2 + 2 * margin)
  const near = margin
  const far = depth + 3 * margin
  if (
    ![...position.toArray(), ...target.toArray(), halfX, halfY, near, far].every(Number.isFinite) ||
    ![halfX, halfY, near].every((n) => n > 0) ||
    !(far > near) ||
    position.equals(target)
  )
    throw new Error('E_DOMAIN_LIGHT_BOUNDS: shadow camera is unrepresentable')
  return {
    position: position.toArray(),
    target: target.toArray(),
    up: up.toArray(),
    left: -halfX,
    right: halfX,
    bottom: -halfY,
    top: halfY,
    near,
    far,
    mapSize: [mapSize[0], mapSize[1]]
  }
}
