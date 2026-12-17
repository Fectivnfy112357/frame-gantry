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
} & ({ lineX: number } | { jumpBeforeX: number } | { enter: Readonly<{ body: string; area: Rect }> })

type Settlement = { frame: number; rule: string; target: string; value: boolean; lap?: number }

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
  const rules = structuredClone(declarations)
  const ids = new Set<string>()
  const resets = new Map<string, boolean>()
  const registered = new Set(targets)
  const bodyIds = new Set(bodies)
  for (const rule of rules) {
    if (
      typeof rule.id !== 'string' ||
      !rule.id ||
      ids.has(rule.id) ||
      Number('lineX' in rule) + Number('jumpBeforeX' in rule) + Number('enter' in rule) !== 1 ||
      ('lineX' in rule && !Number.isFinite(rule.lineX)) ||
      ('jumpBeforeX' in rule && !Number.isFinite(rule.jumpBeforeX)) ||
      ('enter' in rule && (!rule.enter || !bodyIds.has(rule.enter.body) || !validRect(rule.enter.area))) ||
      (rule.requires !== undefined && !registered.has(rule.requires)) ||
      typeof rule.target !== 'string' ||
      !registered.has(rule.target) ||
      typeof rule.value !== 'boolean' ||
      (rule.reset !== undefined && rule.reset !== 'lap') ||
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
    // Observations are discrete. No subframe contact root is asserted.
    const candidates = rules.filter((rule) => {
      if (activeRules.has(rule.id) || (rule.requires !== undefined && prior.get(rule.requires) !== true)) return false
      if ('lineX' in rule) return !wrap && previousX !== undefined && previousX < rule.lineX && x >= rule.lineX
      if ('jumpBeforeX' in rule) return jump && !previousJump && x < rule.jumpBeforeX
      return !wrap && committedFrame >= 0 && !previousOccupancy.has(rule.id) && occupancy.has(rule.id)
    })
    const writes = new Map<string, boolean>()
    for (const rule of candidates) {
      if (writes.has(rule.target) && writes.get(rule.target) !== rule.value)
        throw new Error('E_PREVIEW_RULE_CONFLICT: ' + rule.target)
      writes.set(rule.target, rule.value)
    }
    return () => {
      if (frame !== committedFrame + 1) throw new Error('E_PREVIEW_RULE: settlement no longer owns this step')
      result = prior
      settled = activeRules
      lap = nextLap
      for (const [target, value] of writes) result.set(target, value)
      for (const { id, target, value } of candidates) {
        settled.add(id)
        receipts.push({ frame, rule: id, target, value, ...(lap > 0 ? { lap } : {}) })
      }
      previousX = x
      previousJump = jump
      previousOccupancy = occupancy
      committedFrame = frame
    }
  }
  return {
    prepare,
    step: (...args: Parameters<typeof prepare>) => prepare(...args)(),
    lap: () => lap,
    state: () => Object.fromEntries(result) as Readonly<Record<string, boolean>>,
    receipt: () => structuredClone(receipts)
  }
}
