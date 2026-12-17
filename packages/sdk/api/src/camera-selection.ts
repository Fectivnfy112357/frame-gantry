import type { AssemblyDoc } from '@framegantry/schema'

type CameraPlan = NonNullable<NonNullable<AssemblyDoc['camera']>['plan']>
type PlanShot = CameraPlan['shots'][number]

export interface CameraFact {
  id: string
  frame: number
}

export interface CameraFactObservation extends CameraFact {
  /** Fact measured from the named candidate's view at this frame. */
  state: 'visible' | 'occluded' | 'outside' | 'unknown'
}

export interface CameraCandidate {
  /** Use the same ID in consecutive windows for the same intended setup. */
  id: string
  shot: PlanShot
  observations: readonly CameraFactObservation[]
  /** Non-negative framing/motion cost declared by the caller, after feasibility. */
  penalty: number
}

export interface CameraSelectionWindow {
  span: [from: number, to: number]
  required: readonly CameraFact[]
  candidates: readonly CameraCandidate[]
  lockedId?: string
}

type MeasuredCandidate = Omit<CameraCandidate, 'shot'>
type MeasuredWindow<C extends MeasuredCandidate> = Omit<CameraSelectionWindow, 'candidates'> & {
  candidates: readonly C[]
}

type Rejection = { from: number; candidate: string; reason: string; fact?: CameraFact }

export type CameraSelection =
  | {
      ok: true
      plan: CameraPlan
      choices: Array<{ from: number; id: string; locked: boolean }>
      rejections: Rejection[]
      penalty: number
    }
  | { ok: false; from: number; rejections: Rejection[] }

/**
 * Author-window selection for offline assembly. The caller measures candidates and owns that
 * evidence. Never infer visibility from the shot description or promote unknown to visible.
 */
export function selectCameraSequence(input: {
  id: string
  windows: readonly CameraSelectionWindow[]
  switchPenalty: number
}): CameraSelection {
  if (!input.id || input.id.length > 80 || input.windows.length === 0 || !validCost(input.switchPenalty))
    throw new Error('E_CAMERA_SELECTION: expected an id, windows and a finite non-negative switch penalty')

  const measured = selectMeasuredCameras(input.windows, input.switchPenalty, (c, [from, to]) => {
    if (c.shot.span[0] !== from || c.shot.span[1] !== to)
      throw new Error('E_CAMERA_SELECTION: candidate span is invalid at frame ' + from)
    return Boolean(c.shot.path && c.shot.lookAt?.kind === 'point' && !c.shot.dof)
  })
  if (!measured.ok) return measured
  return {
    ok: true,
    plan: {
      id: input.id,
      unit: 'declared-scene-unit',
      shots: measured.best.candidates.map((c) => structuredClone(c.shot))
    },
    choices: measured.best.candidates.map((c, i) => ({
      from: input.windows[i]!.span[0],
      id: c.id,
      locked: input.windows[i]!.lockedId === c.id
    })),
    penalty: measured.best.penalty,
    rejections: measured.rejections
  }
}

/** Bound camera orientations and authored tracks share the same required-fact and sequence selection. */
export function selectMeasuredCameras<C extends MeasuredCandidate>(
  windows: readonly MeasuredWindow<C>[],
  switchPenalty: number | ((before: C, after: C) => number),
  valid: (candidate: C, span: [number, number]) => boolean = () => true
) {
  const rejections: Rejection[] = []
  let nextFrame = 0
  const layers = windows.map((window) => {
    const [from, to] = window.span
    if (!Number.isSafeInteger(to) || from !== nextFrame || to <= from)
      throw new Error('E_CAMERA_SELECTION: windows must be ordered and contiguous from frame zero')
    nextFrame = to
    const required = recordFacts(window.required, from, to)
    const seen = new Set<string>()
    const allowed: C[] = []
    for (const c of window.candidates) {
      if (!c.id || seen.has(c.id) || !validCost(c.penalty))
        throw new Error('E_CAMERA_SELECTION: candidate identity, cost or span is invalid at frame ' + from)
      const supported = valid(c, window.span)
      seen.add(c.id)
      const observations = recordFacts(c.observations, from, to)
      if (window.lockedId !== undefined && c.id !== window.lockedId) {
        rejections.push({ from, candidate: c.id, reason: 'locked-to-other-candidate' })
        continue
      }
      if (!supported) {
        rejections.push({ from, candidate: c.id, reason: 'unsupported-camera' })
        continue
      }
      let feasible = true
      for (const [key, fact] of required) {
        const state = observations.get(key)?.state
        if (state !== 'visible') {
          rejections.push({ from, candidate: c.id, reason: state ?? 'missing-fact', fact })
          feasible = false
        }
      }
      if (feasible) allowed.push(c)
    }
    if (window.lockedId !== undefined && !seen.has(window.lockedId))
      rejections.push({ from, candidate: window.lockedId, reason: 'locked-candidate-absent' })
    return allowed
  })

  const impossible = layers.findIndex((row) => row.length === 0)
  if (impossible >= 0) return { ok: false as const, from: windows[impossible]!.span[0], rejections }

  type Route = { penalty: number; candidates: C[] }
  function compare(a: Route, b: Route): number {
    if (a.penalty !== b.penalty) return a.penalty - b.penalty
    for (let i = 0; i < a.candidates.length; i++) {
      const left = a.candidates[i]!.id
      const right = b.candidates[i]!.id
      if (left !== right) return left < right ? -1 : 1
    }
    return 0
  }

  let routes: Route[] = layers[0]!.map((c) => ({ penalty: c.penalty, candidates: [c] }))
  for (const layer of layers.slice(1)) {
    routes = layer
      .map((c) => {
        let best: Route | undefined
        for (const prev of routes) {
          const last = prev.candidates.at(-1)!
          const change =
            typeof switchPenalty === 'number' ? (last.id === c.id ? 0 : switchPenalty) : switchPenalty(last, c)
          const cost = prev.penalty + change + c.penalty
          if (!Number.isFinite(cost)) continue
          const route = { penalty: cost, candidates: [...prev.candidates, c] }
          if (!best || compare(route, best) < 0) best = route
        }
        return best
      })
      .filter((route): route is Route => route !== undefined)
    if (routes.length === 0) throw new Error('E_CAMERA_SELECTION: sequence cost exceeds finite range')
  }
  const best = routes.reduce((a, b) => (compare(a, b) <= 0 ? a : b))
  return { ok: true as const, best, rejections }
}

function validCost(cost: number): boolean {
  return Number.isFinite(cost) && cost >= 0
}

function recordFacts<T extends CameraFact>(facts: readonly T[], from: number, to: number): Map<string, T> {
  const byKey = new Map<string, T>()
  for (const fact of facts) {
    const key = JSON.stringify([fact.id, fact.frame])
    if (!fact.id || !Number.isSafeInteger(fact.frame) || fact.frame < from || fact.frame >= to || byKey.has(key))
      throw new Error('E_CAMERA_SELECTION: invalid or duplicate fact at frame ' + fact.frame)
    byKey.set(key, fact)
  }
  return byKey
}
