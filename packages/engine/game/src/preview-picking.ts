type Box = readonly [x: number, y: number, width: number, height: number]
export type PreviewTarget = {
  objectId: string
  generation: number
  origin: readonly [number, number]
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
type Seen = { viewId: string; frame: number; viewport: readonly [number, number]; point: Position }
type Rejection = 'no-presented-frame' | 'outside-viewport' | 'no-object' | 'paused' | 'stopped'
type Receipt =
  | { sequence: number; accepted: false; reason: Rejection; seen?: Seen }
  | { sequence: number; accepted: false; reason: 'object-changed'; seen: Seen; tick: number }
  | { sequence: number; accepted: true; seen: Seen; tick: number; target: Hit }

export function createPreviewPicking() {
  let presented: { frame: number; view: PreviewView } | undefined
  let sequence = 0
  const pending: { sequence: number; seen: Seen; target: Hit }[] = []
  const receipts: Receipt[] = []

  function publish(frame: number, view: PreviewView | undefined, adopt: boolean) {
    presented = view ? { frame, view: structuredClone(view) } : undefined
    if (!adopt) return
    let adopted = 0
    for (const { sequence, seen, target } of pending) {
      if (frame <= seen.frame) break
      adopted++
      const current = view?.targets.find((item) => item.objectId === target.objectId)
      receipts.push(
        current?.generation === target.generation
          ? { sequence, accepted: true, seen, target, tick: frame }
          : { sequence, accepted: false, reason: 'object-changed', seen, tick: frame }
      )
    }
    pending.splice(0, adopted)
  }

  function click(x: number, y: number, running: boolean) {
    const id = sequence++
    if (!presented) {
      receipts.push({ sequence: id, accepted: false, reason: 'no-presented-frame' })
      return
    }
    const { frame, view } = presented
    const seen: Seen = { frame, viewId: view.viewId, viewport: [view.width, view.height], point: [x, y] }
    if (![x, y].every(Number.isFinite) || x < 0 || y < 0 || x >= view.width || y >= view.height) {
      receipts.push({ sequence: id, accepted: false, reason: 'outside-viewport', seen })
      return
    }
    if (!running) {
      receipts.push({ sequence: id, accepted: false, reason: 'paused', seen })
      return
    }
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
      target: { objectId: hit.objectId, generation: hit.generation, localPoint: [x - hit.origin[0], y - hit.origin[1]] }
    })
  }

  function cancel(reason: 'paused' | 'stopped') {
    for (const { sequence, seen } of pending.splice(0)) receipts.push({ sequence, accepted: false, reason, seen })
    if (reason === 'stopped') presented = undefined
  }

  return { publish, click, cancel, receipt: () => structuredClone(receipts).sort((a, b) => a.sequence - b.sequence) }
}
