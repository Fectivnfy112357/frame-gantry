type Kind = 'support' | 'grip' | 'gaze'
type Window = Readonly<{
  id: string
  joint: string
  kind: Kind
  target: string
  from: number
  to: number
  priority: number
  hard: boolean
}>
const kindPriority: Readonly<Record<Kind, number>> = { support: 0, grip: 1, gaze: 2 }
const cmp = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1)

/** Resolve preparation conflicts before adoption. Targets are stable binding identities, not object addresses. */
export function prepareConstraintWindows<W extends Window>(
  actor: string,
  input: readonly W[],
  { exclusiveWriter = false }: { exclusiveWriter?: boolean } = {}
) {
  const ids = new Set<string>()
  const requests = input
    .map((request) => {
      const { id, joint, target, kind, from, to, priority } = request
      if (
        !id ||
        ids.has(id) ||
        !joint ||
        !target ||
        !Object.hasOwn(kindPriority, kind) ||
        ![from, to, priority].every(Number.isFinite) ||
        !(from < to)
      )
        throw new Error('E_CHARACTER_CONSTRAINT: ' + actor + ' / ' + id)
      ids.add(id)
      return { ...request }
    })
    .sort((a, b) => kindPriority[a.kind] - kindPriority[b.kind] || b.priority - a.priority || cmp(a.id, b.id))
  const byJoint = new Map<string, W[]>()
  for (const request of requests) {
    const prior = byJoint.get(request.joint) ?? []
    for (const other of prior) {
      if (
        !other.hard ||
        !request.hard ||
        other.kind !== request.kind ||
        other.priority !== request.priority ||
        (!exclusiveWriter && other.target === request.target)
      )
        continue
      const overlap = [Math.max(request.from, other.from), Math.min(request.to, other.to)]
      if (overlap[0]! < overlap[1]!)
        throw new Error(
          'E_CHARACTER_CONFLICT: ' +
            (exclusiveWriter ? 'multiple writers for one joint: ' : '') +
            JSON.stringify({
              actor,
              joint: request.joint,
              targets: [other.target, request.target],
              constraints: [other.id, request.id],
              overlap
            })
        )
    }
    prior.push(request)
    byJoint.set(request.joint, prior)
  }
  return (seconds: number): W[] => {
    if (!Number.isFinite(seconds)) throw new Error('E_CHARACTER_CONSTRAINT_TIME: ' + actor)
    return requests.filter(({ from, to }) => seconds >= from && seconds < to).map((request) => ({ ...request }))
  }
}

/** Clamp one requested rotation while preserving its signed, unfulfilled amount. */
export function limitJointAngle(actor: string, joint: string, angle: number, limits: readonly [number, number]) {
  const [min, max] = limits
  if (![angle, min, max].every(Number.isFinite) || min > max)
    throw new Error('E_CHARACTER_LIMIT: ' + actor + ' / ' + joint)
  const adopted = Math.min(max, Math.max(min, angle))
  return { angle: adopted, residual: angle - adopted }
}

/** A refused hard constraint keeps the geometric candidate distinct from the requested point. */
export function endpointResidual(target: readonly [number, number, number], actual: readonly [number, number, number]) {
  return { target, actual, distance: Math.hypot(target[0] - actual[0], target[1] - actual[1], target[2] - actual[2]) }
}
