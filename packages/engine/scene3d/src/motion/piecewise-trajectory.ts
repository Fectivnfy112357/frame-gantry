import { binary64Units, roundBinary64Ratio } from '@framegantry/det'
import type { Vec3 } from '@framegantry/schema'

export interface MotionPoint {
  frame: number
  position: Vec3
}

export function interpolateMotionPoint(a: Vec3, b: Vec3, t: number): Vec3 {
  return a.map((value, i) => {
    const end = b[i]!
    const delta = end - value
    return Number.isFinite(delta) ? value + delta * t : (1 - t) * value + t * end
  }) as Vec3
}

function segmentVelocity(a: MotionPoint, b: MotionPoint, fps: number): Vec3 {
  const frameSpan = b.frame - a.frame
  const minNormal = 2 ** -1022
  const velocity = a.position.map((start, i) => {
    const end = b.position[i]!
    if (end === start) return 0
    const weightedDelta = (end - start) * fps
    const result = weightedDelta / frameSpan
    if (
      Number.isFinite(frameSpan) &&
      Number.isFinite(weightedDelta) &&
      Number.isFinite(result) &&
      Math.abs(weightedDelta) >= minNormal &&
      Math.abs(result) >= minNormal
    )
      return result
    // Avoid overflow or early underflow in the numerator and frame span.
    // The units in Δposition × fps / Δframe leave one 2^-1074 factor.
    return roundBinary64Ratio(
      (binary64Units(end) - binary64Units(start)) * binary64Units(fps),
      (binary64Units(b.frame) - binary64Units(a.frame)) << 1074n
    )
  }) as Vec3
  if (!velocity.every(Number.isFinite)) throw new Error('E_TRAJECTORY_TIME: state is not representable')
  return velocity
}

function secondsSegment(start: number, end: number) {
  if (!Number.isFinite(start) || !Number.isFinite(end))
    throw new Error('E_TRAJECTORY_TIME: key seconds are not representable')
  if (!(end > start)) throw new Error('E_TRAJECTORY_TIME: adjacent keys lose precision')
  // Opposite finite endpoints can have an infinite difference.
  const scale = Number.isFinite(end - start) ? 1 : 0.5
  return { scale, span: end * scale - start * scale }
}

/** Snapshot world keys once, then expose immutable segment inputs and pure queries. */
export function preparePiecewiseTrajectory(keys: MotionPoint[], fps: number) {
  const points = keys.map(({ frame, position }, i) => {
    if (
      !Number.isFinite(frame) ||
      Math.abs(frame) > Number.MAX_SAFE_INTEGER ||
      (i && keys[i - 1]!.frame >= frame) ||
      !Array.isArray(position) ||
      position.length !== 3 ||
      !position.every(Number.isFinite)
    )
      throw new Error('E_WATER_TRACK: invalid key ' + i)
    return { frame, position: [...position] as Vec3 }
  })
  function at(frame: number): Vec3 {
    if (!Number.isFinite(frame)) throw new Error('E_WATER_TRACK: invalid frame')
    let next = 0,
      end = points.length
    while (next < end) {
      const mid = Math.floor((next + end) / 2)
      if (points[mid]!.frame < frame) next = mid + 1
      else end = mid
    }
    if (next === 0 || next === points.length) return [...points[next === 0 ? 0 : points.length - 1]!.position]
    const a = points[next - 1]!,
      b = points[next]!
    const t = (frame - a.frame) / (b.frame - a.frame)
    return interpolateMotionPoint(a.position, b.position, t)
  }
  const secondsAtKeys = points.map((point) => point.frame / fps)
  /** 按局部秒查询同一分段线性轨迹；不将越界请求回退为端点。 */
  function trajectoryAt(seconds: number): { position: Vec3; velocity: Vec3 } {
    if (!Number.isFinite(seconds) || seconds < secondsAtKeys[0]! || seconds >= secondsAtKeys.at(-1)!)
      throw new Error('E_TRAJECTORY_TIME')
    let lo = 0,
      hi = secondsAtKeys.length
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (secondsAtKeys[mid]! <= seconds) lo = mid + 1
      else hi = mid
    }
    const right = Math.min(Math.max(lo, 1), points.length - 1)
    const a = points[right - 1]!,
      b = points[right]!
    const start = secondsAtKeys[right - 1]!,
      end = secondsAtKeys[right]!
    // A run of aliased keys has no unique position at the seam.
    if (seconds === start && secondsAtKeys[right - 2] === start)
      throw new Error('E_TRAJECTORY_TIME: adjacent keys lose precision')
    const { scale, span } = secondsSegment(start, end)
    const fraction = (seconds * scale - start * scale) / span
    const velocity = segmentVelocity(a, b, fps)
    const position =
      seconds === start ? ([...a.position] as Vec3) : interpolateMotionPoint(a.position, b.position, fraction)
    if (!position.every(Number.isFinite)) throw new Error('E_TRAJECTORY_TIME: state is not representable')
    return { position, velocity }
  }
  function contactVelocity(right: number): Vec3 {
    // The event clock must still distinguish both endpoints, but its
    // rounded endpoint seconds do not define the source derivative.
    secondsSegment(secondsAtKeys[right - 1]!, secondsAtKeys[right]!)
    return segmentVelocity(points[right - 1]!, points[right]!, fps)
  }
  for (const point of points) {
    Object.freeze(point.position)
    Object.freeze(point)
  }
  return {
    points: Object.freeze(points),
    secondsAtKeys: Object.freeze(secondsAtKeys),
    at,
    trajectoryAt,
    contactVelocity
  }
}
