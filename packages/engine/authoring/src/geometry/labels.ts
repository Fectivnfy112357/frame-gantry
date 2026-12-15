import type { ScreenProjection } from '@framegantry/schema'
import { fail } from '../errors.ts'
import type { Box2D } from './layout.ts'

type Point = readonly [number, number]
type HiddenReason = 'behind' | 'clipped' | 'absent' | 'occluded' | 'unknown' | 'no-direction' | 'no-space'
type Placement = {
  state: 'inside' | 'edge' | 'behind' | 'clipped'
  point: Point | null
  box: Box2D | null
  leader: readonly [Point, Point] | null
  hiddenReason: HiddenReason | null
  visibility: ScreenProjection['visibility'] | null
  clip: ScreenProjection['clip'] | null
  obstruction: boolean
}
export interface ScreenLabelRequest {
  viewId: string
  width: number
  height: number
  margin: number
  gap: number
  offscreen?: 'hide' | 'edge' | 'require-edge'
  /** Projection-only annotations are not declarations of visibility. */
  requireVisible?: boolean
  obstacle?: Readonly<Box2D>
  textOffset?: Point
}

function reject(detail: string): never {
  return fail('E_DOMAIN_2D_LABEL_INPUT', '/label', detail)
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))

/** Input is the current, already selected camera result; no camera, history or writable scene object is involved. */
export function placeScreenLabel(
  result: Readonly<ScreenProjection> | null,
  request: Readonly<ScreenLabelRequest>
): Placement {
  const {
    viewId,
    width,
    height,
    margin,
    gap,
    offscreen = 'hide',
    requireVisible,
    obstacle,
    textOffset = [0, 0]
  } = request
  if (
    !viewId ||
    ![width, height, margin, gap].every(Number.isFinite) ||
    width <= 0 ||
    height <= 0 ||
    margin < 0 ||
    gap < 0 ||
    !['hide', 'edge', 'require-edge'].includes(offscreen) ||
    !textOffset.every(Number.isFinite) ||
    (obstacle &&
      (![obstacle.x, obstacle.y, obstacle.w, obstacle.h].every(Number.isFinite) || obstacle.w < 0 || obstacle.h < 0))
  )
    reject('invalid view identity, dimensions, policy or obstacle')
  const hidden = (state: Placement['state'], hiddenReason: HiddenReason): Placement => ({
    state,
    hiddenReason,
    point: null,
    box: null,
    leader: null,
    visibility: result?.visibility ?? null,
    clip: result?.clip ?? null,
    obstruction: false
  })
  if (!result || result.viewId !== viewId) return { ...hidden('clipped', 'absent'), visibility: null, clip: null }

  const { width: vw, height: vh } = result.viewport
  if (![vw, vh].every(Number.isFinite) || vw <= 0 || vh <= 0) reject('invalid projection viewport')
  if (result.clip === 'near' || result.clip === 'far') return hidden('clipped', 'clipped')
  const base = result.clip === 'behind' ? 'behind' : result.clip === 'inside' ? 'inside' : 'clipped'
  if (base !== 'inside' && offscreen === 'hide') return hidden(base, base === 'behind' ? 'behind' : 'clipped')
  if (result.visibility.kind === 'occluded') return hidden(base, 'occluded')
  if ((requireVisible ?? base === 'inside') && result.visibility.kind === 'unknown') return hidden(base, 'unknown')
  if (!(vw - 2 * margin >= width && vh - 2 * margin >= height)) return hidden(base, 'no-space')

  let point: Point
  let state: Placement['state'] = 'inside'
  if (base === 'inside') {
    if (!result.point || !result.point.every(Number.isFinite)) reject('inside projection requires a finite point')
    point = [result.point![0], result.point![1]]
  } else {
    const direction = result.edgeDirection
    if (!direction || !direction.every(Number.isFinite) || (direction[0] === 0 && direction[1] === 0)) {
      if (offscreen === 'require-edge')
        fail('E_DOMAIN_2D_LABEL_DIRECTION', '/label', viewId + '/' + result.objectId + '/' + result.resultName)
      return hidden(base, 'no-direction')
    }
    const [dx, dy] = direction
    const magnitude = Math.max(Math.abs(dx), Math.abs(dy))
    const [ux, uy] = [dx / magnitude, dy / magnitude]
    const [cx, cy] = [vw / 2, vh / 2]
    const t = Math.min(ux ? (cx - margin) / Math.abs(ux) : Infinity, uy ? (cy - margin) / Math.abs(uy) : Infinity)
    point = [cx + ux * t, cy + uy * t]
    state = 'edge'
  }
  const [px, py] = point
  for (const [x, y] of [
    [px + gap, py - height / 2],
    [px - width - gap, py - height / 2],
    [px - width / 2, py + gap],
    [px - width / 2, py - height - gap]
  ]) {
    const bx = clamp(x! + textOffset[0], margin, vw - width - margin)
    const by = clamp(y! + textOffset[1], margin, vh - height - margin)
    const obstruction =
      !!obstacle &&
      bx < obstacle.x + obstacle.w &&
      bx + width > obstacle.x &&
      by < obstacle.y + obstacle.h &&
      by + height > obstacle.y
    if (px > bx && px < bx + width && py > by && py < by + height) continue
    return {
      state,
      point,
      box: { x: bx, y: by, w: width, h: height },
      leader: [point, [clamp(px, bx, bx + width), clamp(py, by, by + height)]],
      hiddenReason: null,
      visibility: result.visibility,
      clip: result.clip,
      obstruction
    }
  }
  return hidden(base, 'no-space')
}
