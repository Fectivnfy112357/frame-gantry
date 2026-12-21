import { EaseError } from './ease.ts'

type State = { position: number; velocity: number }
type Target = { seconds: number; value: number }
type SpringInput = State & {
  mass: number
  stiffness: number
  damping: number
  targets: readonly Target[]
}

function refuse(detail: string): never {
  throw new EaseError('E_SPRING_RESPONSE', detail)
}

/** 对分段恒定目标求 m x'' + c x' + k(x-goal) = 0，切换点传递位移与速度。 */
export function prepareSpringResponse(input: SpringInput) {
  const { mass, stiffness, damping, position, velocity, targets } = input
  const a = damping / mass / 2
  const w2 = stiffness / mass
  const disc = a * a - w2
  if (
    ![mass, stiffness, damping, position, velocity, a, w2, disc].every(Number.isFinite) ||
    mass <= 0 ||
    w2 <= 0 ||
    damping < 0 ||
    !Array.isArray(targets) ||
    targets[0]?.seconds !== 0
  )
    refuse('expected finite initial state, positive mass and stiffness, nonnegative damping and first target at zero')
  const b = Math.sqrt(Math.abs(disc))
  function step(initial: State, goal: number, dt: number): State {
    if (dt === 0) return { position: initial.position, velocity: initial.velocity }
    const x = initial.position - goal
    const v = initial.velocity
    let c: number, s: number
    if (disc > 0) {
      // 有理化慢根，避免两大数相减；不直接计算会溢出的 cosh。
      const slow = Math.exp((-w2 / (a + b)) * dt)
      const fast = Math.exp(-(a + b) * dt)
      c = (slow + fast) / 2
      s = (-slow * Math.expm1(-2 * b * dt)) / (2 * b)
    } else {
      const decay = Math.exp(-a * dt)
      c = decay * Math.cos(b * dt)
      s = decay * (b === 0 ? dt : Math.sin(b * dt) / b)
    }
    const next = { position: goal + x * c + (v + a * x) * s, velocity: v * c - (w2 * x + a * v) * s }
    if (!Number.isFinite(next.position) || !Number.isFinite(next.velocity)) refuse('unrepresentable response')
    return next
  }
  const knots: (Target & State)[] = []
  for (const { seconds, value } of targets) {
    const last = knots.at(-1)
    if (!Number.isFinite(seconds) || !Number.isFinite(value) || (last && last.seconds >= seconds))
      refuse('expected finite targets at strictly increasing times')
    const state = last ? step(last, last.value, seconds - last.seconds) : { position, velocity }
    knots.push({ seconds, value, ...state })
  }
  return {
    at(seconds: number) {
      if (!Number.isFinite(seconds) || seconds < 0) refuse('expected nonnegative source seconds')
      let lo = 0,
        hi = knots.length - 1
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2)
        if (knots[mid]!.seconds <= seconds) lo = mid
        else hi = mid - 1
      }
      const knot = knots[lo]!
      return step(knot, knot.value, seconds - knot.seconds)
    }
  }
}
