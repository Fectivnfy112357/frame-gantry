type Box = readonly [x: number, y: number, width: number, height: number]
export type PreviewTarget = {
  objectId: string
  generation: number
  origin: readonly [number, number]
  xAxis?: -1 | 1
  visible: readonly Box[]
}
export type PreviewView = {
  viewId: string
  width: number
  height: number
  targets: readonly PreviewTarget[]
}

type Position = readonly [number, number]
type Hit = { objectId: string; generation: number; localPoint: Position }
type Seen = { viewId: string; frame: number; revision: number; viewport: readonly [number, number]; point: Position }
type Rejection = 'no-presented-frame' | 'outside-viewport' | 'no-object' | 'paused' | 'stopped'
type Receipt =
  | { sequence: number; accepted: false; reason: Rejection; seen?: Seen }
  | { sequence: number; accepted: false; reason: 'object-changed'; seen: Seen; tick: number }
  | { sequence: number; accepted: true; seen: Seen; tick: number; target: Hit }

export function createPreviewPicking() {
  let presented: { frame: number; revision: number; view: PreviewView } | undefined
  let revision = 0
  let sequence = 0
  const pending: { sequence: number; seen: Seen; target: Hit; tick: number }[] = []
  const receipts: Receipt[] = []

  function publish(frame: number, view: PreviewView | undefined) {
    revision++
    presented = view ? { frame, revision, view: structuredClone(view) } : undefined
  }

  function prepareAdoption(tick: number, generationOf: (object: string) => number | undefined) {
    const adopted: Receipt[] = []
    for (const { sequence, seen, target, tick: requested } of pending) {
      if (requested > tick) break
      if (requested < tick) throw new Error('E_PREVIEW_PICK: adoption missed its simulation step')
      adopted.push(
        generationOf(target.objectId) === target.generation
          ? { sequence, accepted: true, seen, target, tick }
          : { sequence, accepted: false, reason: 'object-changed', seen, tick }
      )
    }
    return () => {
      pending.splice(0, adopted.length)
      for (const row of adopted) receipts.push(row)
    }
  }

  function click(x: number, y: number, running: boolean, tick?: number) {
    const id = sequence++
    if (!presented) {
      receipts.push({ sequence: id, accepted: false, reason: 'no-presented-frame' })
      return
    }
    const { frame, revision, view } = presented
    const seen: Seen = { frame, revision, viewId: view.viewId, viewport: [view.width, view.height], point: [x, y] }
    if (![x, y].every(Number.isFinite) || x < 0 || y < 0 || x >= view.width || y >= view.height) {
      receipts.push({ sequence: id, accepted: false, reason: 'outside-viewport', seen })
      return
    }
    if (!running) {
      receipts.push({ sequence: id, accepted: false, reason: 'paused', seen })
      return
    }
    if (tick === undefined) {
      receipts.push({ sequence: id, accepted: false, reason: 'stopped', seen })
      return
    }
    if (!Number.isSafeInteger(tick) || tick <= frame || (pending.at(-1)?.tick ?? -1) > tick)
      throw new Error('E_PREVIEW_PICK: invalid simulation step')
    const hit = [...view.targets]
      .reverse()
      .find(({ visible }) =>
        visible.some(([left, top, width, height]) => x >= left && x < left + width && y >= top && y < top + height)
      )
    if (!hit) {
      receipts.push({ sequence: id, accepted: false, reason: 'no-object', seen })
      return
    }
    pending.push({
      sequence: id,
      seen,
      tick,
      target: {
        objectId: hit.objectId,
        generation: hit.generation,
        localPoint: [(x - hit.origin[0]) * (hit.xAxis ?? 1), y - hit.origin[1]]
      }
    })
  }

  function cancel(reason: 'paused' | 'stopped') {
    for (const { sequence, seen } of pending.splice(0)) receipts.push({ sequence, accepted: false, reason, seen })
    if (reason === 'stopped') presented = undefined
  }

  return {
    publish,
    prepareAdoption,
    adopt: (...args: Parameters<typeof prepareAdoption>) => prepareAdoption(...args)(),
    click,
    cancel,
    receipt: () => structuredClone(receipts).sort((a, b) => a.sequence - b.sequence)
  }
}
