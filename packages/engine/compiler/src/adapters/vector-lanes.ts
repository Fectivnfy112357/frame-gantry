import { pathAtom, type Point, type Rect } from './vector-atom.ts'

interface LaneSpec {
  bounds: Rect
  density: number
  amplitude: number
  phase: number
  segments: number
  budget: number
  core: string
  glow: string
  width: number
}

/** 预算计独立顶点。光晕和线芯共享同一轨，不以预算为由丢线。 */
export function laneAtoms(spec: LaneSpec) {
  const {
    bounds: [x, y, w, h],
    density,
    amplitude,
    phase,
    segments,
    budget,
    core,
    glow,
    width
  } = spec
  if (
    ![x, y, w, h, density, amplitude, phase, width].every(Number.isFinite) ||
    w <= 0 ||
    h <= 0 ||
    density <= 0 ||
    amplitude < 0 ||
    width <= 0 ||
    !Number.isSafeInteger(segments) ||
    segments < 1 ||
    !Number.isSafeInteger(budget) ||
    budget < 1
  ) {
    throw new Error('E_VECTOR_LANES: invalid bounds, density, phase or budget')
  }
  const count = Math.ceil(h * density)
  if (!Number.isSafeInteger(count) || count * (segments + 1) > budget)
    throw new Error('E_VECTOR_BUDGET: vertex budget exceeded before generation')
  const tracks = Array.from({ length: count }, (_, row) =>
    Array.from({ length: segments + 1 }, (_, col): Point => {
      const t = col / segments
      return [x + t * w, y + ((row + 0.5) * h) / count + amplitude * Math.sin(2 * Math.PI * (t + phase + row / count))]
    })
  )
  const layer = (paint: string, w: number) =>
    tracks.map((points) =>
      pathAtom({ contours: [points], closed: false, stroke: { color: paint, width: w, cap: 'round' } })
    )
  return { count, clip: spec.bounds, atoms: [...layer(glow, 3 * width), ...layer(core, width)] }
}
