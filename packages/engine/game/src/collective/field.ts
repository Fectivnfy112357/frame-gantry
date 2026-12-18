import { mapPoint, validatePoint, type Point } from './distribution.ts'

export type Quantity = 'displacement' | 'velocity' | 'acceleration'
type Sampler = (position: Point, seconds: number) => Point
type Common = Readonly<{ quantity: Quantity; strength: (seconds: number) => number }>
export type Field =
  | (Common & Readonly<{ kind: 'external' | 'guide'; sample: Sampler }>)
  | (Common & Readonly<{ kind: 'radial' | 'vortex'; center: Point; axis: Point; radius: number }>)

/** Capture the declared inputs by value, without running user callbacks. */
export function snapshotField(field: Field): Field {
  if (!field || typeof field !== 'object') throw Error('E_COLLECTIVE_FIELD: invalid declaration')
  const { kind, quantity, strength } = field
  if (quantity !== 'displacement' && quantity !== 'velocity' && quantity !== 'acceleration')
    throw Error('E_COLLECTIVE_FIELD_UNIT: unknown quantity')
  if (typeof strength !== 'function') throw Error('E_COLLECTIVE_FIELD: invalid strength')
  switch (kind) {
    case 'external':
    case 'guide': {
      const { sample } = field
      if (typeof sample !== 'function') throw Error('E_COLLECTIVE_FIELD: invalid sampler')
      return { kind, quantity, strength, sample }
    }
    case 'radial':
    case 'vortex': {
      const { center, axis, radius } = field
      validatePoint(center)
      validatePoint(axis)
      const axisLength = Math.hypot(...axis)
      if (!(axisLength > 0 && Number.isFinite(axisLength) && Number.isFinite(radius) && radius >= 0))
        throw Error('E_COLLECTIVE_FIELD: invalid axis or radius')
      return { kind, quantity, strength, center: [...center], axis: [...axis], radius }
    }
    default:
      throw Error('E_COLLECTIVE_FIELD: unknown kind')
  }
}

/** Pure field read. It never advances phase or converts unlike quantities by implication. */
export function sampleField(
  field: Field,
  position: Point,
  seconds: number
): Readonly<{ quantity: Quantity; vector: Point }> {
  validatePoint(position)
  if (!Number.isFinite(seconds)) throw Error('E_COLLECTIVE_FIELD: non-finite source seconds')
  return sampleDeclaredField(snapshotField(field), position, seconds)
}

export function sampleDeclaredField(field: Field, position: Point, seconds: number) {
  const { strength: strengthAt, quantity } = field
  const strength = strengthAt(seconds)
  if (!Number.isFinite(strength)) throw Error('E_COLLECTIVE_FIELD: non-finite strength')
  let value: Point
  if ('sample' in field) {
    const { sample } = field
    value = strength === 0 ? [0, 0, 0] : sample(position, seconds)
  } else {
    const axisLength = Math.hypot(...field.axis)
    const [ax, ay, az] = mapPoint((i) => field.axis[i] / axisLength)
    const [dx, dy, dz] = mapPoint((i) => position[i] - field.center[i])
    const along = ax * dx + ay * dy + az * dz
    const [x, y, z] = [dx - along * ax, dy - along * ay, dz - along * az] as const
    const distance = Math.hypot(x, y, z)
    if (!Number.isFinite(distance)) throw Error('E_COLLECTIVE_FIELD: unrepresentable distance')
    value =
      field.radius === 0 || distance === 0 || distance > field.radius
        ? [0, 0, 0]
        : field.kind === 'radial'
          ? [x / distance, y / distance, z / distance]
          : [(ay * z - az * y) / distance, (az * x - ax * z) / distance, (ax * y - ay * x) / distance]
  }
  validatePoint(value)
  const vector = mapPoint((i) => value[i] * strength)
  validatePoint(vector)
  return { quantity, vector }
}

export function addFields(a: ReturnType<typeof sampleField>, b: ReturnType<typeof sampleField>) {
  if (a.quantity !== b.quantity) throw Error('E_COLLECTIVE_FIELD_UNIT: unlike quantities cannot be added')
  const vector: Point = [a.vector[0] + b.vector[0], a.vector[1] + b.vector[1], a.vector[2] + b.vector[2]]
  validatePoint(vector)
  return { quantity: a.quantity, vector }
}
