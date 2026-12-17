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

/** Resolve a numerically ambiguous tangent or half-open fence without snapping. */
function entersExact(start: HorizontalState, remaining: number, obstacle: HorizontalObstacle): boolean {
  const dt = binary64Units(remaining)
  const vx = binary64Units(start.vx) * dt
  const vz = binary64Units(start.vz) * dt
  const x = (binary64Units(start.x) - binary64Units(obstacle.x)) << 1074n
  const z = (binary64Units(start.z) - binary64Units(obstacle.z)) << 1074n
  const radius = binary64Units(obstacle.radius) << 1074n
  const a = vx * vx + vz * vz
  const b = x * vx + z * vz
  if (b >= 0n) return false
  const c = x * x + z * z - radius * radius
  if (c <= 0n) return true
  // F(t) = A*t² + 2*B*t + C. If the closest point is at or past
  // t=1, only a *strictly* negative right-end value enters in this step.
  return a + b <= 0n ? a + 2n * b + c < 0n : b * b > a * c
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

/**
 * Supported model: a swept centre against static expanded circles in XZ.
 * Stages a whole step, never writes the prior state, never resolves an
 * ambiguous simultaneous contact by array order.
 */
export function solveHorizontalContact(
  start: Readonly<HorizontalState>,
  dt: number,
  obstacles: readonly HorizontalObstacle[] | HorizontalConstraintSource,
  contactRetention: number
): HorizontalStep {
  if (![start.x, start.z, start.vx, start.vz, dt].every(Number.isFinite) || dt <= 0)
    return fail('E_GAME_STEP_STATE', pointer, 'non-finite horizontal state or step')
  const source = 'gather' in obstacles ? obstacles : undefined
  const all = 'gather' in obstacles ? undefined : obstacles
  const total = source?.count ?? all!.length
  const snapshot = source?.openStep?.()
  const gather = (x: number, z: number, endX = x, endZ = z) =>
    (snapshot ? snapshot.gather(x, z, endX, endZ) : source?.gather(x, z, endX, endZ)) ?? all!
  const state = { ...start }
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
    nz: number
  ) {
    const incoming: HorizontalContact['incoming'] = [state.vx, state.vz]
    removeInwardVelocity(state, nx, nz, contactRetention)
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
      outgoing: [state.vx, state.vz]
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
    respond('initial-correction', 0, touching, nx, nz)
    affected = true
  }

  // One contact per obstacle is the supported complexity of this arcade
  // step. Continuous cycles/more complex constraint sets fail as a unit.
  for (let accepted = 0; remaining > 0; accepted++) {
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
      if (obstacle === touching) continue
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
    if (candidates.some((other) => other !== first && other.distance - distance <= error + other.error))
      conflict('simultaneous contacts lack a declared resolution')
    if (accepted >= total) conflict('contact sequence does not converge within the supported model')
    const rest = remaining - distance / speed
    const boundary = distance === 0 ? elapsed : dt - rest
    if (distance > 0 && !(boundary > elapsed && boundary < dt))
      return fail('E_GAME_STEP_STATE', pointer, 'contact time aliases an existing step boundary')
    legTo(boundary)
    state.x += ux * distance
    state.z += uz * distance
    travelX += ux * distance
    travelZ += uz * distance
    const dx = state.x - obstacle.x,
      dz = state.z - obstacle.z
    const d = Math.hypot(dx, dz)
    if (d === 0 || !reconstructedBoundary(state.x, state.z, obstacle, d))
      return fail('E_GAME_STEP_STATE', pointer, 'contact position cannot reconstruct the circle boundary')
    const nx = dx / d,
      nz = dz / d
    state.x = obstacle.x + nx * obstacle.radius
    state.z = obstacle.z + nz * obstacle.radius
    if (!(state.vx * nx + state.vz * nz < 0))
      return fail('E_GAME_STEP_STATE', pointer, 'entry has no representable inward velocity')
    respond('enter', boundary, obstacle, nx, nz)
    remaining = rest
    touching = obstacle
    affected = true
  }
  if (affected && gather(state.x, state.z).some((obstacle) => penetration(state, obstacle) !== null))
    conflict('resolved step ends inside an obstacle')
  snapshot?.validate()
  return { ...state, dt, affected, travelX, travelZ, legs, contacts }
}
