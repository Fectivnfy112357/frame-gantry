// Preview rules only propose business-state writes. Sampling motion and
// publishing a view are owned by the component and the host respectively.
type Rect = Readonly<{ x: number; y: number; width: number; height: number }>
export type PreviewBodies = Readonly<Record<string, Rect>>
export type PreviewRule = {
  id: string
  target: string
  value: boolean
  requires?: string
  reset?: 'lap'
  effect?: 'lock-motion'
} & ({ lineX: number } | { jumpBeforeX: number } | { enter: Readonly<{ body: string; area: Rect }> })

type Settlement = { frame: number; rule: string; target: string; value: boolean; lap?: number }
type HeldMotion = Readonly<{ rule: string; x: number; reset?: 'lap' }>
type MotionPart = Readonly<{ from: number; to: number; fromX: number; toX: number }>
type MotionCommit = Readonly<{ frame: number; x: number; owner: string | null; trajectory: readonly MotionPart[] }>

function validRect(rect: Rect | undefined): rect is Rect {
  return (
    !!rect &&
    [rect.x, rect.y, rect.width, rect.height, rect.x + rect.width, rect.y + rect.height].every(Number.isFinite) &&
    rect.width > 0 &&
    rect.height > 0 &&
    rect.x + rect.width > rect.x &&
    rect.y + rect.height > rect.y
  )
}

export function createPreviewRules(
  declarations: readonly PreviewRule[],
  targets: readonly string[],
  bodies: readonly string[] = []
) {
  if (!Array.isArray(declarations) || declarations.length > 16)
    throw new Error('E_PREVIEW_RULE: expected at most 16 declared rules')
  const rules = structuredClone(declarations)
  const hasOnly = (value: object, names: string[]) => Object.keys(value).every((key) => names.includes(key))
  const ids = new Set<string>()
  const resets = new Map<string, boolean>()
  const registered = new Set(targets)
  const bodyIds = new Set(bodies)
  for (const rule of rules) {
    if (
      !rule ||
      Array.isArray(rule) ||
      typeof rule !== 'object' ||
      !hasOnly(rule, ['id', 'target', 'value', 'requires', 'reset', 'effect', 'lineX', 'jumpBeforeX', 'enter']) ||
      typeof rule.id !== 'string' ||
      !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(rule.id) ||
      ids.has(rule.id) ||
      Number('lineX' in rule) + Number('jumpBeforeX' in rule) + Number('enter' in rule) !== 1 ||
      ('lineX' in rule && !Number.isFinite(rule.lineX)) ||
      ('jumpBeforeX' in rule && !Number.isFinite(rule.jumpBeforeX)) ||
      ('enter' in rule &&
        (!rule.enter ||
          typeof rule.enter !== 'object' ||
          !hasOnly(rule.enter, ['body', 'area']) ||
          !bodyIds.has(rule.enter.body) ||
          !validRect(rule.enter.area) ||
          !hasOnly(rule.enter.area, ['x', 'y', 'width', 'height']))) ||
      (rule.requires !== undefined && !registered.has(rule.requires)) ||
      typeof rule.target !== 'string' ||
      !registered.has(rule.target) ||
      typeof rule.value !== 'boolean' ||
      (rule.reset !== undefined && rule.reset !== 'lap') ||
      (rule.effect !== undefined && (rule.effect !== 'lock-motion' || !('lineX' in rule) || !rule.value)) ||
      (resets.has(rule.target) && resets.get(rule.target) !== (rule.reset === 'lap'))
    )
      throw new Error('E_PREVIEW_RULE: invalid trigger or target declaration')
    ids.add(rule.id)
    resets.set(rule.target, rule.reset === 'lap')
  }
  let previousX: number | undefined
  let previousJump = false
  let previousOccupancy = new Set<string>()
  let committedFrame = -1
  let lap = 0
  let settled = new Set<string>()
  let result = new Map<string, boolean>()
  let held: HeldMotion | undefined
  let motion: MotionCommit | undefined
  const receipts: Settlement[] = []
  function prepare(frame: number, x: number, jump = false, geometry: PreviewBodies = {}, nextLap = lap) {
    if (frame !== committedFrame + 1 || !Number.isFinite(x)) throw new Error('E_PREVIEW_RULE: missing motion sample')
    if (!Number.isSafeInteger(nextLap) || nextLap < lap || nextLap > lap + 1 || (frame === 0 && nextLap !== 0))
      throw new Error('E_PREVIEW_RULE: invalid lap')
    const wrap = nextLap !== lap
    const activeRules = wrap
      ? new Set(rules.filter(({ id, reset }) => reset !== 'lap' && settled.has(id)).map(({ id }) => id))
      : settled
    const prior = wrap ? new Map([...result].filter(([target]) => !resets.get(target))) : result
    const occupancy = new Set<string>()
    for (const rule of rules) {
      if (!('enter' in rule)) continue
      const { body, area } = rule.enter
      const rect = Object.hasOwn(geometry, body) ? geometry[body] : undefined
      // A missing body is not an outside observation and must not arm a
      // later entry. The required subject needs a real sample every step.
      if (!validRect(rect)) throw new Error('E_PREVIEW_RULE: missing or invalid body ' + body)
      if (
        rect.x >= area.x &&
        rect.y >= area.y &&
        rect.x + rect.width <= area.x + area.width &&
        rect.y + rect.height <= area.y + area.height
      )
        occupancy.add(rule.id)
    }
    const isEligible = ({ id, requires }: PreviewRule) =>
      !activeRules.has(id) && (requires === undefined || prior.get(requires) === true)
    // Right-side continuity is owned by the next step. A physical lock at
    // an ending boundary must wait for that step, unlike an ordinary
    // output-frame sample of the discrete crossing condition.
    const startX = wrap ? x : (previousX ?? x)
    const retained = held && !(wrap && held.reset === 'lap') ? held : undefined
    const physical =
      retained || wrap || x <= startX
        ? []
        : rules
            .flatMap((rule) =>
              rule.effect === 'lock-motion' &&
              'lineX' in rule &&
              isEligible(rule) &&
              startX <= rule.lineX &&
              rule.lineX < x
                ? [{ rule, lineX: rule.lineX }]
                : []
            )
            .sort((a, b) => a.lineX - b.lineX)
    const first = physical[0]
    if (first && physical[1]?.lineX === first.lineX)
      throw new Error('E_PREVIEW_RULE_CONFLICT: multiple owners for player position')
    const nextHeld = retained ?? (first ? { rule: first.rule.id, x: first.lineX, reset: first.rule.reset } : undefined)
    const acceptedX = nextHeld?.x ?? x
    const contact = first ? (first.lineX - startX) / (x - startX) : 0
    const trajectory: MotionPart[] =
      first && contact > 0
        ? [
            { from: 0, to: contact, fromX: startX, toX: acceptedX },
            { from: contact, to: 1, fromX: acceptedX, toX: acceptedX }
          ]
        : [{ from: 0, to: 1, fromX: nextHeld ? acceptedX : startX, toX: acceptedX }]
    const nextMotion: MotionCommit = { frame, x: acceptedX, owner: nextHeld?.rule ?? null, trajectory }
    const candidates = rules.filter((rule) => {
      if (!isEligible(rule)) return false
      if (rule.effect === 'lock-motion') return rule === first?.rule
      if ('lineX' in rule) return !wrap && previousX !== undefined && previousX < rule.lineX && acceptedX >= rule.lineX
      if ('jumpBeforeX' in rule) return jump && !previousJump && acceptedX < rule.jumpBeforeX
      return !wrap && committedFrame >= 0 && !previousOccupancy.has(rule.id) && occupancy.has(rule.id)
    })
    const writes = new Map<string, boolean>()
    for (const rule of candidates) {
      if (writes.has(rule.target) && writes.get(rule.target) !== rule.value)
        throw new Error('E_PREVIEW_RULE_CONFLICT: ' + rule.target)
      writes.set(rule.target, rule.value)
    }
    function commit() {
      if (frame !== committedFrame + 1) throw new Error('E_PREVIEW_RULE: settlement no longer owns this step')
      result = prior
      settled = activeRules
      lap = nextLap
      for (const [target, value] of writes) result.set(target, value)
      for (const { id, target, value } of candidates) {
        settled.add(id)
        receipts.push({ frame, rule: id, target, value, ...(lap > 0 ? { lap } : {}) })
      }
      held = nextHeld
      motion = nextMotion
      previousX = acceptedX
      previousJump = jump
      previousOccupancy = occupancy
      committedFrame = frame
    }
    return { commit, movement: structuredClone(nextMotion) }
  }
  return {
    prepare,
    step: (...args: Parameters<typeof prepare>) => prepare(...args).commit(),
    movement: () => structuredClone(motion),
    lap: () => lap,
    state: () => Object.fromEntries(result) as Readonly<Record<string, boolean>>,
    receipt: () => structuredClone(receipts)
  }
}
