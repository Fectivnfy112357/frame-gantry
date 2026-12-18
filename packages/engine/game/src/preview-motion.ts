export type HeldMotion = Readonly<{ rule: string; x: number; reset?: 'lap' }>
type MotionPart = Readonly<{ from: number; to: number; fromX: number; toX: number }>
export type MotionCommit = Readonly<{
  frame: number
  x: number
  owner: string | null
  trajectory: readonly MotionPart[]
}>
type MotionLockProposal = HeldMotion

/** The motion owner arbitrates constraints and publishes the accepted remainder.
 * Business declarations can request a lock; never read/draw the discarded path. */
export function solvePreviewTravel(
  frame: number,
  fromX: number,
  requestedX: number,
  prior: HeldMotion | undefined,
  proposals: readonly MotionLockProposal[]
) {
  const contacts = proposals
    .filter(({ x }) => requestedX > fromX && x >= fromX && x < requestedX)
    .sort((a, b) => a.x - b.x)
  const first = prior ? undefined : contacts[0]
  if (first && contacts[1]?.x === first.x)
    throw new Error('E_PREVIEW_RULE_CONFLICT: multiple owners for player position')
  const held = prior ?? first
  const x = held?.x ?? requestedX
  const contact = first ? (first.x - fromX) / (requestedX - fromX) : 0
  const trajectory: MotionPart[] =
    first && contact > 0
      ? [
          { from: 0, to: contact, fromX, toX: x },
          { from: contact, to: 1, fromX: x, toX: x }
        ]
      : [{ from: 0, to: 1, fromX: held ? x : fromX, toX: x }]
  const movement: MotionCommit = { frame, x, owner: held?.rule ?? null, trajectory }
  return { held, first, contactFraction: first ? contact : null, movement }
}

/** Read one already-committed interval. At a boundary the right-hand segment is effective. */
export function previewTravelAt(movement: MotionCommit, fraction: number): number {
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1)
    throw new Error('E_PREVIEW_RULE: sample outside committed motion')
  if (fraction === 1) return movement.x
  const segment = movement.trajectory.find(({ from, to }) => fraction >= from && fraction < to)
  if (!segment) throw new Error('E_PREVIEW_RULE: unowned motion sample')
  return segment.fromX + ((fraction - segment.from) / (segment.to - segment.from)) * (segment.toX - segment.fromX)
}
