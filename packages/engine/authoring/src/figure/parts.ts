import type { Pt } from '../types.ts'

export interface PartNode {
  id: string
  parent: string | null
  pivot: Pt
  restAngle: number
  length: number
  hinge?: ((seconds: number) => number) | undefined
  /** Signed change of tangent from the hinge angle, in radians. */
  bend?: ((s: number, seconds: number) => number) | undefined
  /** A bent strip is represented by this many equal-length segments. */
  surfaceSamples?: number
  /** Seconds between the base and tip, not an index in the output frame sequence. */
  delaySeconds?: number
  /** Attach in the parent's deformed local frame at this normalized arc position. */
  attachAt?: number
  representation?: 'planar' | 'two-sided'
}

type Affine = readonly [number, number, number, number, number, number]
type Frame = { x: number; y: number; angle: number }
export type PartPose = {
  transform: Affine
  /** Local arc position and transverse displacement use the same frame for outline, pattern and attachment. */
  point(s: number, across: number): Pt
}

const reject = (id: string, detail: string): never => {
  throw new Error('E_FIGURE_PART: ' + id + ' / ' + detail)
}

function place(frame: Frame, x: number, y: number): Pt {
  const c = Math.cos(frame.angle),
    s = Math.sin(frame.angle)
  return { x: frame.x + x * c - y * s, y: frame.y + x * s + y * c }
}

/** Bind an immutable 2D part graph. Art, material, 3D weight channels and time sources live outside this solver. */
export function prepareParts(input: readonly PartNode[]) {
  const nodes = new Map<string, PartNode>()
  for (const node of input) {
    const { id, parent, pivot, restAngle, length, delaySeconds = 0, attachAt, surfaceSamples = 1 } = node
    if (!id || nodes.has(id)) return reject(id, 'missing or duplicate identifier')
    if (
      !pivot ||
      ![pivot.x, pivot.y, restAngle, length, delaySeconds].every(Number.isFinite) ||
      length <= 0 ||
      delaySeconds < 0 ||
      (node.hinge !== undefined && typeof node.hinge !== 'function') ||
      (node.bend !== undefined && typeof node.bend !== 'function') ||
      !Number.isSafeInteger(surfaceSamples) ||
      surfaceSamples < 1 ||
      (attachAt !== undefined && (parent === null || !Number.isFinite(attachAt) || attachAt < 0 || attachAt > 1))
    )
      return reject(id, 'invalid planar structure')
    if (node.representation !== undefined && node.representation !== 'planar')
      return reject(id, 'two-sided flip needs the geometry thin surface')
    nodes.set(id, { ...node, pivot: { ...pivot } })
  }
  const ordered: PartNode[] = []
  const completed = new Set<string>()
  for (const node of nodes.values()) {
    const pending: PartNode[] = []
    const path = new Set<string>()
    let next: PartNode | undefined = node
    while (next && !completed.has(next.id)) {
      if (path.has(next.id)) return reject(next.id, 'cycle in parent chain')
      path.add(next.id)
      pending.push(next)
      const parent: string | null = next.parent
      if (parent !== null && !nodes.has(parent)) return reject(next.id, 'missing parent ' + parent)
      next = parent === null ? undefined : nodes.get(parent)
    }
    for (const next of pending.reverse()) {
      ordered.push(next)
      completed.add(next.id)
    }
  }

  return (seconds: number): ReadonlyMap<string, PartPose> => {
    if (!Number.isFinite(seconds)) return reject('time', 'expected finite local seconds')
    const poses = new Map<string, PartPose>()
    const frames = new Map<string, { joint: Frame; surface(s: number): Frame }>()
    for (const {
      id,
      parent,
      pivot,
      restAngle,
      hinge,
      bend,
      length,
      surfaceSamples = 1,
      delaySeconds = 0,
      attachAt
    } of ordered) {
      const inherited = parent === null ? undefined : frames.get(parent)!
      const basis = !inherited
        ? { x: 0, y: 0, angle: 0 }
        : attachAt === undefined
          ? inherited.joint
          : inherited.surface(attachAt)
      const origin = place(basis, pivot.x, pivot.y)
      const angle = basis.angle + restAngle + (hinge?.(seconds) ?? 0)
      if (![origin.x, origin.y, angle].every(Number.isFinite)) return reject(id, 'non-finite joint frame')
      const c = Math.cos(angle),
        z = Math.sin(angle)
      const transform: Affine = [c, z, -z, c, origin.x, origin.y]
      let frameAt = (s: number): Frame => ({ ...place({ ...origin, angle }, s * length, 0), angle })
      if (bend) {
        const step = length / surfaceSamples
        const pieces: Frame[] = []
        let position = origin
        for (let i = 0; i < surfaceSamples; i++) {
          const s = (i + 0.5) / surfaceSamples
          const pieceAngle = angle + bend(s, seconds - delaySeconds * s)
          if (!Number.isFinite(pieceAngle)) return reject(id, 'non-finite bend')
          pieces.push({ ...position, angle: pieceAngle })
          position = place(pieces[i]!, step, 0)
          if (![position.x, position.y].every(Number.isFinite)) return reject(id, 'non-finite bent frame')
        }
        frameAt = (s) => {
          const n = s * surfaceSamples
          const i = Math.min(Math.floor(n), surfaceSamples - 1)
          const frame = pieces[i]!
          // Keep the arc-length centerline, but interpolate the cross-section
          // orientation between midpoint samples. Off-axis points and children
          // must share a continuous frame at every centerline segment boundary.
          const sample = Math.max(0, Math.min(n - 0.5, surfaceSamples - 1))
          const left = Math.floor(sample)
          const a = pieces[left]!.angle
          const b = pieces[Math.min(left + 1, surfaceSamples - 1)]!.angle
          const angle = a + (b - a) * (sample - left)
          if (!Number.isFinite(angle)) return reject(id, 'non-finite interpolated bend')
          return { ...place(frame, (n - i) * step, 0), angle }
        }
      }
      frames.set(id, { joint: { ...origin, angle }, surface: frameAt })
      poses.set(id, {
        transform,
        point(s, across) {
          if (![s, across].every(Number.isFinite) || s < 0 || s > 1) return reject(id, 'invalid surface coordinates')
          return place(frameAt(s), 0, across)
        }
      })
    }
    return poses
  }
}
