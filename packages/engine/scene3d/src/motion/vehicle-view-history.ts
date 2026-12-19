import type { Vec3 } from '../model-doc.ts'

type Heading = readonly [forwardX: number, forwardZ: number]
export type ViewBasis = Readonly<{ position: Vec3; heading: Heading; damping: number }>
type RootViewState = Readonly<{ x: number; y: number; z: number; heading: number }>
export type ChaseRootRow = readonly [x: number, y: number, z: number, heading: number]
export type ViewTrace = Readonly<{ from: number; data: string }>
export const VEHICLE_VIEW_VERSION = 'vehicle-chase-v1'
// The transport emits at most one bounded delta per adopted window. Larger
// shows attach successive deltas instead of copying the entire prefix.
export const VIEW_TRACE_FRAMES = 8192
const ROW_BYTES = 4 * Float64Array.BYTES_PER_ELEMENT
export const VIEW_TRACE_MAX_BASE64 = 4 * Math.ceil((VIEW_TRACE_FRAMES * ROW_BYTES) / 3)
export function encodeViewTrace(from: number, rows: readonly ChaseRootRow[]): ViewTrace {
  const buffer = new Uint8Array(rows.length * ROW_BYTES)
  const view = new DataView(buffer.buffer)
  for (const [i, row] of rows.entries()) for (let n = 0; n < 4; n++) view.setFloat64((i * 4 + n) * 8, row[n]!, true)
  let binary = ''
  for (let i = 0; i < buffer.length; i += 4096) binary += String.fromCharCode(...buffer.subarray(i, i + 4096))
  return { from, data: btoa(binary) }
}
export function hasViewTraceShape(trace: ViewTrace | null | undefined, nextFrame: number): trace is ViewTrace {
  return (
    !!trace &&
    Number.isSafeInteger(nextFrame) &&
    Number.isSafeInteger(trace.from) &&
    trace.from >= 0 &&
    trace.from < nextFrame &&
    nextFrame - trace.from <= VIEW_TRACE_FRAMES &&
    typeof trace.data === 'string' &&
    trace.data.length === 4 * Math.ceil(((nextFrame - trace.from) * ROW_BYTES) / 3)
  )
}
export function readViewTrace(trace: ViewTrace | null | undefined, nextFrame: number): ChaseRootRow[] | null {
  if (!hasViewTraceShape(trace, nextFrame)) return null
  try {
    const binary = atob(trace.data)
    if (binary.length !== (nextFrame - trace.from) * ROW_BYTES) return null
    const view = new DataView(Uint8Array.from(binary, (c) => c.charCodeAt(0)).buffer)
    const rows: ChaseRootRow[] = []
    for (let p = 0; p < view.byteLength; p += ROW_BYTES) {
      const row: ChaseRootRow = [0, 8, 16, 24].map((i) => view.getFloat64(p + i, true)) as unknown as ChaseRootRow
      if (!row.every(Number.isFinite)) return null
      rows.push(row)
    }
    return rows
  } catch {
    return null
  }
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
    append(rows: readonly ChaseRootRow[]): void {
      if (!camera) throw new Error('E_GAME_VIEW_HISTORY: missing chase view')
      for (const [x, y, z, heading] of rows) this.sample({ x, y, z, heading })
    },
    checkpoint(): ViewBasis | null {
      return state && { position: [...state.position], heading: [...state.heading], damping: state.damping }
    }
  }
}
