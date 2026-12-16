// Preview rules only propose business-state writes. Sampling motion and
// publishing a view are owned by the component and the host respectively.
export type PreviewRule = {
  id: string
  target: string
  value: boolean
  requires?: string
} & ({ lineX: number } | { jumpBeforeX: number })

type Settlement = { frame: number; rule: string; target: string; value: boolean }

export function createPreviewRules(declarations: readonly PreviewRule[], targets: readonly string[]) {
  const rules = structuredClone(declarations)
  const ids = new Set<string>()
  const registered = new Set(targets)
  for (const rule of rules) {
    if (
      typeof rule.id !== 'string' ||
      !rule.id ||
      ids.has(rule.id) ||
      'lineX' in rule === 'jumpBeforeX' in rule ||
      !Number.isFinite('lineX' in rule ? rule.lineX : rule.jumpBeforeX) ||
      (rule.requires !== undefined && !registered.has(rule.requires)) ||
      typeof rule.target !== 'string' ||
      !registered.has(rule.target) ||
      typeof rule.value !== 'boolean'
    )
      throw new Error('E_PREVIEW_RULE: invalid crossing declaration')
    ids.add(rule.id)
  }
  let previousX: number | undefined
  let previousJump = false
  let committedFrame = -1
  const settled = new Set<string>()
  const result = new Map<string, boolean>()
  const receipts: Settlement[] = []
  function step(frame: number, x: number, jump = false) {
    if (frame !== committedFrame + 1 || !Number.isFinite(x)) throw new Error('E_PREVIEW_RULE: missing motion sample')
    // This is a discrete crossing, detected at the right-hand tick. It
    // intentionally does not report a subframe contact root.
    const candidates = rules.filter((rule) => {
      if (settled.has(rule.id) || (rule.requires !== undefined && result.get(rule.requires) !== true)) return false
      if ('lineX' in rule) return previousX !== undefined && previousX < rule.lineX && x >= rule.lineX
      return jump && !previousJump && x < rule.jumpBeforeX
    })
    const writes = new Map<string, boolean>()
    for (const rule of candidates) {
      if (writes.has(rule.target) && writes.get(rule.target) !== rule.value)
        throw new Error('E_PREVIEW_RULE_CONFLICT: ' + rule.target)
      writes.set(rule.target, rule.value)
    }
    // No result, receipt or motion cursor becomes visible until the whole
    // tick's proposed writes have been checked.
    for (const [target, value] of writes) result.set(target, value)
    for (const { id, target, value } of candidates) {
      settled.add(id)
      receipts.push({ frame, rule: id, target, value })
    }
    previousX = x
    previousJump = jump
    committedFrame = frame
  }
  return {
    step,
    state: () => Object.fromEntries(result) as Readonly<Record<string, boolean>>,
    receipt: () => structuredClone(receipts)
  }
}
