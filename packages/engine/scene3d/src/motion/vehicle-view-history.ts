import type { Vec3 } from '../model-doc.ts'

type Heading = readonly [forwardX: number, forwardZ: number]
type ViewBasis = Readonly<{ position: Vec3; heading: Heading; damping: number }>
type RootViewState = Readonly<{ x: number; y: number; z: number; heading: number }>
export type ChaseRootRow = readonly [x: number, y: number, z: number, heading: number]
// Raw inputs only support edits to the recurrence; the fixed-size filtered
// basis is enough for captures with the same damping, however long the prefix.
// The disk envelope applies a separate exact-byte bound.
export const VIEW_HISTORY_ROWS = 512
export function readChaseRootRows(value: unknown, nextFrame: number): ChaseRootRow[] | null {
  if (!Array.isArray(value) || value.length !== nextFrame || value.length > VIEW_HISTORY_ROWS) return null
  return value.every((row) => tuple(row, 4)) ? value.map((row) => [...row] as unknown as ChaseRootRow) : null
}
type CameraView = Readonly<{ distance: number; height: number; lookAhead: number; damping: number }>

const tuple = (value: unknown, n: number) =>
  Array.isArray(value) && value.length === n && Array.from(value).every(Number.isFinite)

/**
 * A chase view is an affine combination of solved positions and headings.
 * Store their filtered bases rather than a view-specific camera point: a
 * new boom length or height can use the exact same trajectory prefix.
 */
export function vehicleChaseView(camera: CameraView | null, candidate?: ViewBasis | null) {
  const damping = camera && Math.max(0, Math.min(1, camera.damping))
  const weight = damping === null ? 1 : 1 - damping * 0.95
  const compatible =
    damping === null ||
    weight === 1 ||
    (candidate?.damping === damping && tuple(candidate.position, 3) && tuple(candidate.heading, 2))
  let state =
    damping !== null &&
    compatible &&
    candidate?.damping === damping &&
    tuple(candidate.position, 3) &&
    tuple(candidate.heading, 2)
      ? { position: [...candidate.position] as Vec3, heading: [...candidate.heading] as Heading, damping }
      : null
  const mix = (prior: number | undefined, current: number) =>
    prior === undefined || weight === 1 ? current : prior + (current - prior) * weight
  return {
    compatible,
    sample(root: RootViewState): { position: Vec3; lookAt: Vec3 } {
      if (!camera || damping === null) throw new Error('E_GAME_CAMERA: chase view channel was not declared')
      const fx = Math.sin(root.heading)
      const fz = Math.cos(root.heading)
      const position: Vec3 = [
        mix(state?.position[0], root.x),
        mix(state?.position[1], root.y),
        mix(state?.position[2], root.z)
      ]
      const heading: Heading = [mix(state?.heading[0], fx), mix(state?.heading[1], fz)]
      const sample: { position: Vec3; lookAt: Vec3 } = {
        position: [
          position[0] - heading[0] * camera.distance,
          position[1] + camera.height,
          position[2] - heading[1] * camera.distance
        ],
        lookAt: [root.x + fx * camera.lookAhead, root.y + 0.6, root.z + fz * camera.lookAhead]
      }
      if (![...sample.position, ...sample.lookAt].every(Number.isFinite))
        throw new Error('E_GAME_CAMERA: chase view not representable')
      state = { position, heading, damping }
      return sample
    },
    rebuild(rows: readonly ChaseRootRow[]): void {
      if (!camera) throw new Error('E_GAME_VIEW_HISTORY: missing chase view')
      state = null
      for (const [x, y, z, heading] of rows) this.sample({ x, y, z, heading })
    },
    checkpoint(): ViewBasis | null {
      return state && { position: [...state.position], heading: [...state.heading], damping: state.damping }
    }
  }
}
