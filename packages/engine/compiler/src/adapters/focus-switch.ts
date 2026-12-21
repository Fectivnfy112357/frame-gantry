import { ownPreviousTemporalSample } from './temporal.ts'

type Subject = { instancePath: string; objectId: string; resultName: string } | null

export type SubmittedFocus = Readonly<{
  frame: number
  scope: string
  sourceSeconds: number
  epochStartSeconds: number
  /** The actual prior film frame in this epoch, or null at a hard cut/start. */
  predecessorSeconds: number | null
  subject: Subject
}>

function sameSubject(a: Subject, b: Subject) {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      a.instancePath === b.instancePath &&
      a.objectId === b.objectId &&
      a.resultName === b.resultName)
  )
}

/**
 * Observe focus ownership changes only across completed adjacent main draws.
 * This history belongs to the reported transition: DOF itself is always based
 * on the currently adopted view, including when the history is unavailable.
 */
export function createSubmittedFocusHistory() {
  const samples = ownPreviousTemporalSample<SubmittedFocus>()
  return {
    clear: samples.clear,
    abort: samples.abort,
    begin() {
      const active = samples.begin()
      return (next: SubmittedFocus | null) => {
        // Fractional witness/render samples are not a published film frame.
        if (!next || !Number.isSafeInteger(next.frame)) {
          const empty = active.stageEmpty()
          return () => {
            empty()
            return null
          }
        }
        const commit = active.stage(
          next.scope,
          {
            source: { seconds: next.sourceSeconds, subsample: 0 },
            cutAtSourceSeconds: next.epochStartSeconds,
            segmentFirst: false,
            requiresHistory: true,
            required: next.predecessorSeconds === null ? [] : [{ seconds: next.predecessorSeconds, subsample: 0 }]
          },
          next
        )
        return () => {
          const { previous } = commit()
          if (!previous || next.frame !== previous.frame + 1 || sameSubject(previous.subject, next.subject)) return null
          return { fromFrame: previous.frame, frame: next.frame, from: previous.subject, to: next.subject }
        }
      }
    }
  }
}
