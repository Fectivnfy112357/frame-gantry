type Subject = { instancePath: string; objectId: string; resultName: string } | null

export type SubmittedFocus = Readonly<{
  frame: number
  scope: string
  cut: boolean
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

/** There is no transition history until two adjacent film frames actually complete. */
export function observedFocusSwitch(previous: SubmittedFocus | undefined, next: SubmittedFocus) {
  if (
    !previous ||
    next.cut ||
    previous.scope !== next.scope ||
    !Number.isSafeInteger(previous.frame) ||
    next.frame !== previous.frame + 1 ||
    sameSubject(previous.subject, next.subject)
  )
    return null
  return { fromFrame: previous.frame, frame: next.frame, from: previous.subject, to: next.subject }
}
