import { binary64Units } from '@framegantry/det'
import { fail } from '../validate.ts'

export interface HorizontalObstacle {
  x: number
  z: number
  radius: number
  readonly ownerId?: string
  // The stationary proxy radius, before expansion by the moving envelope.
  readonly stationaryRadius?: number
}

export interface HorizontalConstraintSource {
  readonly count: number
  gather(x0: number, z0: number, x1: number, z1: number): readonly HorizontalObstacle[]
  openStep?(): {
    gather: HorizontalConstraintSource['gather']
    check(): void
    validate(): void
  }
}

type HorizontalState = { x: number; z: number; vx: number; vz: number }

type MotionLeg = Readonly<{ from: number; to: number; state: Readonly<HorizontalState> }>
type HorizontalContact = Readonly<{
  kind: 'enter' | 'initial-correction'
  seconds: number
  obstacle: Readonly<HorizontalObstacle>
  ownerId?: string
  proxySurfaceXZ?: readonly [x: number, z: number]
  centreAtContact: readonly [x: number, z: number]
  normal: readonly [x: number, z: number]
  incoming: readonly [x: number, z: number]
  outgoing: readonly [x: number, z: number]
}>
type HorizontalStep = HorizontalState & {
  readonly dt: number
  readonly affected: boolean
  readonly rightStart: Readonly<HorizontalState>
  readonly travelX: number
  readonly travelZ: number
  readonly legs: readonly MotionLeg[]
  readonly contacts: readonly HorizontalContact[]
}

/** Read the adopted path, not the prediction that existed before contact. */
export function sampleHorizontalMotion(step: HorizontalStep, seconds: number): HorizontalState {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > step.dt)
    return fail('E_GAME_STEP_STATE', pointer, 'horizontal sample lies outside the solved step')
  if (seconds === step.dt) {
    const { x, z, vx, vz } = step
    return { x, z, vx, vz }
  }
  const leg = step.legs.find(({ from, to }) => seconds >= from && seconds < to)
  if (!leg) return fail('E_GAME_STEP_STATE', pointer, 'horizontal sample has no adopted trajectory leg')
  const { x, z, vx, vz } = leg.state
  const elapsed = seconds - leg.from
  return elapsed === 0 ? { x, z, vx, vz } : { x: x + vx * elapsed, z: z + vz * elapsed, vx, vz }
}

const pointer = '/game/vehicle'
const conflict = (why: string): never => fail('E_GAME_STEP_CONTACT_CONFLICT', pointer, why)

/** Bound reconstruction roundoff at a circle boundary, not physical overlap. */
function reconstructedBoundary(x: number, z: number, obstacle: HorizontalObstacle, distance: number): boolean {
  const scale = Math.max(Math.abs(x), Math.abs(z), Math.abs(obstacle.x), Math.abs(obstacle.z), obstacle.radius)
  return Math.abs(distance - obstacle.radius) <= scale * Number.EPSILON * 8
}

function circlePolynomial(start: HorizontalState, remaining: number, obstacle: HorizontalObstacle) {
  const dt = binary64Units(remaining)
  const vx = binary64Units(start.vx) * dt
  const vz = binary64Units(start.vz) * dt
  const x = (binary64Units(start.x) - binary64Units(obstacle.x)) << 1074n
  const z = (binary64Units(start.z) - binary64Units(obstacle.z)) << 1074n
  const radius = binary64Units(obstacle.radius) << 1074n
  const a = vx * vx + vz * vz
  const b = x * vx + z * vz
  return { a, b, c: x * x + z * z - radius * radius }
}

/** Resolve a numerically ambiguous tangent or half-open fence without snapping. */
function entersExact(start: HorizontalState, remaining: number, obstacle: HorizontalObstacle): boolean {
  const { a, b, c } = circlePolynomial(start, remaining, obstacle)
  if (b >= 0n) return false
  if (c <= 0n) return true
  // F(t) = A*t² + 2*B*t + C. If the closest point is at or past
  // t=1, only a *strictly* negative right-end value enters in this step.
  return a + b <= 0n ? a + 2n * b + c < 0n : b * b > a * c
}

/** A floating point overlap is not proof that two constraints enter together.
 * For a common path the quadratic term is identical, so either the two
 * polynomials match, or their common root must be an exact rational. */
function sameEnter(start: HorizontalState, dt: number, left: HorizontalObstacle, right: HorizontalObstacle) {
  const { a, b, c } = circlePolynomial(start, dt, left)
  const other = circlePolynomial(start, dt, right)
  if (b === other.b) return c === other.c
  let n = other.c - c,
    d = 2n * (b - other.b)
  if (d < 0n) [n, d] = [-n, -d]
  return n >= 0n && n < d && a * n + b * d < 0n && a * n * n + 2n * b * n * d + c * d * d === 0n
}

/** Analytic entry along a ray, in metres. Exact grazing and the right endpoint are not entries. */
function circleEntry(
  start: HorizontalState,
  ux: number,
  uz: number,
  travel: number,
  remaining: number,
  obstacle: HorizontalObstacle
): { distance: number; error: number } | null {
  const ox = obstacle.x - start.x,
    oz = obstacle.z - start.z
  if (![ox, oz].every(Number.isFinite))
    return fail('E_GAME_STEP_STATE', pointer, 'obstacle separation is not representable')
  const radius = obstacle.radius
  // Local, scaled arithmetic avoids a length-squared overflow and the
  // cancellation of b²-4ac for a narrow intersection far along the ray.
  const scale = Math.max(Math.abs(ox), Math.abs(oz), radius)
  const x = ox / scale,
    z = oz / scale,
    r = radius / scale
  if (r === 0) return fail('E_GAME_STEP_STATE', pointer, 'obstacle radius is not representable in the query')
  const along = x * ux + z * uz
  const across = Math.abs(x * uz - z * ux)
  const arithmeticBound = 16 * Number.EPSILON
  if (along <= 0 || across >= r) {
    const mightRoundIntoMiss = along >= -arithmeticBound && across <= r + arithmeticBound
    if (mightRoundIntoMiss && entersExact(start, remaining, obstacle))
      return fail('E_GAME_STEP_STATE', pointer, 'near-grazing entry has no reliable numerical root')
    return null
  }
  const halfChord = Math.sqrt(r - across) * Math.sqrt(r + across)
  const uncertainGrazing = r - across <= arithmeticBound || along <= arithmeticBound
  if (uncertainGrazing && !entersExact(start, remaining, obstacle)) return null
  const fromCenter = Math.hypot(ox, oz)
  // The two endpoints can both be outside. Use the near root, rationalized
  // near the starting boundary; the far root can never cause an entry.
  const gap = (fromCenter - radius) / scale
  const distance = gap <= 0 ? 0 : gap * ((fromCenter / scale + r) / (along + halfChord)) * scale
  if (!Number.isFinite(distance)) return fail('E_GAME_STEP_STATE', pointer, 'contact root is not representable')
  // Half-chord sensitivity grows towards grazing. This bound only chooses
  // whether to evaluate exact predicates; it never moves a contact across
  // a window or silently promotes a near miss to a hit.
  const error = arithmeticBound * scale * Math.max(1, r / halfChord)
  if (Math.abs(distance - travel) <= error) {
    if (!entersExact(start, remaining, obstacle)) return null
    if (distance >= travel)
      return fail('E_GAME_STEP_STATE', pointer, 'entry is before the step end but its distance aliases the boundary')
  } else if (distance >= travel) return null
  return { distance, error }
}

function penetration(state: HorizontalState, obstacle: HorizontalObstacle): number | null {
  const distance = Math.hypot(state.x - obstacle.x, state.z - obstacle.z)
  return distance < obstacle.radius && !reconstructedBoundary(state.x, state.z, obstacle, distance) ? distance : null
}

function removeInwardVelocity(state: HorizontalState, nx: number, nz: number, contactRetention: number) {
  const inward = state.vx * nx + state.vz * nz
  if (inward >= 0) return
  const tangent = (-state.vx * nz + state.vz * nx) * contactRetention
  state.vx = -nz * tangent
  state.vz = nx * tangent
}

type ContactNormal = readonly [number, number]

function chooseContactVelocity(
  incoming: ContactNormal,
  normals: readonly ContactNormal[],
  retention: number
): ContactNormal {
  const [vx, vz] = incoming
  const feasible = ([x, z]: ContactNormal) =>
    normals.every(([nx, nz]) => x * nx + z * nz >= -Number.EPSILON * 8 * Math.hypot(x, z))
  // The projection onto a 2D homogeneous feasible cone lies at the apex or
  // on one active edge. Solve against the common incoming state, never in list order.
  const candidates: ContactNormal[] = [
    [0, 0],
    ...normals.map(([nx, nz]) => {
      const tangent = -vx * nz + vz * nx
      return [-nz * tangent, nx * tangent] as const
    })
  ]
  const choices = candidates.filter(feasible)
  const deviation = ([x, z]: ContactNormal) => Math.hypot(vx - x, vz - z)
  choices.sort((left, right) => deviation(left) - deviation(right) || left[0] - right[0] || left[1] - right[1])
  const best = choices[0]!
  return [best[0] * retention, best[1] * retention]
}

const boundaryKey = ({ ownerId, x, z, radius }: HorizontalObstacle) => JSON.stringify([ownerId, x, z, radius])

/**
 * Supported model: a swept centre against static expanded circles in XZ.
 * Stages a whole step, never writes the prior state, never resolves an
 * ambiguous simultaneous contact by array order.
 */
export function solveHorizontalContact(
  start: Readonly<HorizontalState>,
  dt: number,
  obstacles: readonly HorizontalObstacle[] | HorizontalConstraintSource,
  contactRetention: number,
  beforeForces: ContactNormal = [start.vx, start.vz]
): HorizontalStep {
  if (![start.x, start.z, start.vx, start.vz, ...beforeForces, dt].every(Number.isFinite) || dt <= 0)
    return fail('E_GAME_STEP_STATE', pointer, 'non-finite horizontal state or step')
  const source = 'gather' in obstacles ? obstacles : undefined
  const all = 'gather' in obstacles ? undefined : obstacles
  const total = source?.count ?? all!.length
  const snapshot = source?.openStep?.()
  const gather = (x: number, z: number, endX = x, endZ = z) =>
    (snapshot ? snapshot.gather(x, z, endX, endZ) : source?.gather(x, z, endX, endZ)) ?? all!
  const state = { ...start }
  const rightStart = { x: start.x, z: start.z, vx: beforeForces[0], vz: beforeForces[1] }
  function adoptRightBoundary(seconds: number, normals: readonly ContactNormal[]) {
    if (seconds !== 0) return
    const incoming = [rightStart.vx, rightStart.vz] as const
    // Geometry and active constraints come from the accepted step. Its
    // instantaneous response acts on the velocity *before* ordinary forces.
    rightStart.x = state.x
    rightStart.z = state.z
    if (normals.length === 1) {
      const [nx, nz] = normals[0]!
      removeInwardVelocity(rightStart, nx, nz, contactRetention)
    } else if (normals.some(([nx, nz]) => rightStart.vx * nx + rightStart.vz * nz < 0)) {
      ;[rightStart.vx, rightStart.vz] = chooseContactVelocity([rightStart.vx, rightStart.vz], normals, contactRetention)
    }
    return { incoming, outgoing: [rightStart.vx, rightStart.vz] as const }
  }
  let affected = false
  let remaining = dt,
    elapsed = 0
  const legs: MotionLeg[] = []
  const contacts: HorizontalContact[] = []
  function respond(
    kind: HorizontalContact['kind'],
    seconds: number,
    obstacle: HorizontalObstacle,
    nx: number,
    nz: number,
    simultaneous?: { incoming: ContactNormal; outgoing: ContactNormal },
    boundary?: { incoming: ContactNormal; outgoing: ContactNormal }
  ) {
    const incoming: HorizontalContact['incoming'] = boundary?.incoming ?? simultaneous?.incoming ?? [state.vx, state.vz]
    if (simultaneous) [state.vx, state.vz] = simultaneous.outgoing
    else removeInwardVelocity(state, nx, nz, contactRetention)
    if (![state.x, state.z, state.vx, state.vz].every(Number.isFinite))
      return fail('E_GAME_STEP_STATE', pointer, 'accepted contact state is not representable')
    // This is the boundary of the supported XZ proxy, not a contact
    // point on an authored box or on the visible mesh. There is no Y.
    const radius = obstacle.stationaryRadius
    const proxySurfaceXZ =
      radius === undefined ? undefined : ([obstacle.x + nx * radius, obstacle.z + nz * radius] as const)
    if (proxySurfaceXZ && !proxySurfaceXZ.every(Number.isFinite))
      return fail('E_GAME_STEP_STATE', pointer, 'horizontal proxy surface is not representable')
    contacts.push({
      kind,
      seconds,
      obstacle: { x: obstacle.x, z: obstacle.z, radius: obstacle.radius },
      ...(obstacle.ownerId === undefined ? {} : { ownerId: obstacle.ownerId }),
      ...(proxySurfaceXZ === undefined ? {} : { proxySurfaceXZ }),
      centreAtContact: [state.x, state.z],
      normal: [nx, nz],
      incoming,
      outgoing: boundary?.outgoing ?? [state.vx, state.vz]
    })
  }
  function legTo(to: number) {
    if (to <= elapsed) return
    legs.push({ from: elapsed, to, state: { ...state } })
    elapsed = to
  }
  let travelX = 0,
    travelZ = 0
  // Distinct simultaneous overlaps have no declared arbitration in this
  // model. A unique initial overlap can be projected once if it clears all.
  let touching: HorizontalObstacle | undefined
  for (const obstacle of gather(state.x, state.z)) {
    if (![obstacle.x, obstacle.z, obstacle.radius].every(Number.isFinite) || obstacle.radius <= 0)
      return fail('E_GAME_STEP_STATE', pointer, 'invalid horizontal obstacle')
    const distance = penetration(state, obstacle)
    if (distance === null) continue
    if (touching) conflict('simultaneous initial overlaps lack a unique correction')
    touching = obstacle
  }
  if (touching) {
    const x = state.x - touching.x,
      z = state.z - touching.z
    const distance = Math.hypot(x, z)
    if (distance === 0) conflict('initial overlap has no unique outward direction')
    const nx = x / distance,
      nz = z / distance
    state.x = touching.x + nx * touching.radius
    state.z = touching.z + nz * touching.radius
    if (gather(state.x, state.z).some((obstacle) => penetration(state, obstacle) !== null))
      conflict('initial correction leaves overlapping constraints')
    const adopted = adoptRightBoundary(0, [[nx, nz]])
    respond('initial-correction', 0, touching, nx, nz, undefined, adopted)
    affected = true
  }

  let closedBoundary = new Set(touching ? [boundaryKey(touching)] : [])
  // One contact per obstacle is the supported complexity of this arcade
  // step. Continuous cycles/more complex constraint sets fail as a unit.
  for (let accepted = 0; remaining > 0;) {
    const speed = Math.hypot(state.vx, state.vz),
      travel = speed * remaining
    if (!Number.isFinite(travel)) return fail('E_GAME_STEP_STATE', pointer, 'horizontal travel is not representable')
    if (travel === 0) {
      legTo(dt)
      break
    }
    const ux = state.vx / speed,
      uz = state.vz / speed
    let first: { obstacle: HorizontalObstacle; distance: number; error: number } | undefined
    const candidates = []
    // Re-gather after every accepted response; the prior leg's candidates
    // do not cover the new trajectory. Query bounds are inclusive.
    for (const obstacle of gather(state.x, state.z, state.x + state.vx * remaining, state.z + state.vz * remaining)) {
      // This straight segment starts on the last circle with no inward
      // component; it cannot enter it before another accepted contact.
      if (closedBoundary.has(boundaryKey(obstacle))) continue
      const entry = circleEntry(state, ux, uz, travel, remaining, obstacle)
      if (!entry) continue
      const candidate = { obstacle, ...entry }
      candidates.push(candidate)
      if (!first || candidate.distance < first.distance) first = candidate
    }
    if (!first) {
      legTo(dt)
      state.x += state.vx * remaining
      state.z += state.vz * remaining
      travelX += state.vx * remaining
      travelZ += state.vz * remaining
      break
    }
    const { obstacle, distance, error } = first
    const near = candidates.filter((other) => other.distance - distance <= error + other.error)
    for (const other of near)
      if (other !== first && !sameEnter(state, remaining, obstacle, other.obstacle))
        conflict('nearby contact roots do not prove simultaneous entry')
    if (accepted + near.length > total) conflict('contact sequence does not converge within the supported model')
    accepted += near.length
    const rest = remaining - distance / speed
    const boundary = distance === 0 ? elapsed : dt - rest
    if (distance > 0 && !(boundary > elapsed && boundary < dt))
      return fail('E_GAME_STEP_STATE', pointer, 'contact time aliases an existing step boundary')
    legTo(boundary)
    state.x += ux * distance
    state.z += uz * distance
    travelX += ux * distance
    travelZ += uz * distance
    const impending = near
      .map(({ obstacle }) => {
        const x = state.x - obstacle.x,
          z = state.z - obstacle.z
        const d = Math.hypot(x, z)
        if (d === 0 || !reconstructedBoundary(state.x, state.z, obstacle, d))
          return fail('E_GAME_STEP_STATE', pointer, 'contact position cannot reconstruct the circle boundary')
        const normal = [x / d, z / d] as const
        if (!(state.vx * normal[0] + state.vz * normal[1] < 0))
          return fail('E_GAME_STEP_STATE', pointer, 'entry has no representable inward velocity')
        return { obstacle, normal, key: boundaryKey(obstacle) }
      })
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    closedBoundary = new Set(impending.map(({ key }) => key))
    if (closedBoundary.size !== impending.length) conflict('simultaneous constraints do not have unique identities')
    if (impending.length === 1) {
      const {
        obstacle,
        normal: [nx, nz]
      } = impending[0]!
      // Correct representational drift onto the proven single circle only.
      state.x = obstacle.x + nx * obstacle.radius
      state.z = obstacle.z + nz * obstacle.radius
      const adopted = adoptRightBoundary(boundary, [[nx, nz]])
      respond('enter', boundary, obstacle, nx, nz, undefined, adopted)
    } else {
      const incoming = [state.vx, state.vz] as const
      const normals = impending.map(({ normal }) => normal)
      const adopted = adoptRightBoundary(boundary, normals)
      const outgoing = chooseContactVelocity(incoming, normals, contactRetention)
      for (const {
        obstacle,
        normal: [nx, nz]
      } of impending)
        respond('enter', boundary, obstacle, nx, nz, { incoming, outgoing }, adopted)
    }
    remaining = rest
    affected = true
  }
  if (affected && gather(state.x, state.z).some((obstacle) => penetration(state, obstacle) !== null))
    conflict('resolved step ends inside an obstacle')
  snapshot?.validate()
  return { ...state, dt, affected, rightStart, travelX, travelZ, legs, contacts }
}
