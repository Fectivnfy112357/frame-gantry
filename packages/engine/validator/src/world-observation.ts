import type { Vec3, GateStatus } from '@framegantry/schema'
import { sha256Hex } from '@framegantry/schema'
import { readFileSync } from 'node:fs'
import { PNG } from 'pngjs'

type File = { path: string; sha256: string }
export type FrameEvidence = {
  frame: number
  seconds: number
  evidence: { file: File; image: File; page: string; ordinal: number }
  states: { sourceSeconds: number; position: Vec3; velocity: Vec3 }[]
  reads: {
    instancePath: string
    key: string
    indices: number[]
    projections: { compositionPixel: number[] | null }[]
  }[]
}
type Contact = {
  kind: 'enter' | 'exit' | 'persist'
  seconds: number
  surfaceId: string
  worldPoint: Vec3
  isInitialOverlap: boolean
}
type Window = { frames: [number, number]; sourceStartSeconds: number; rate: number }
type Reader = { instancePath: string; key: string; frames: [number, number] }
export type WorldReference = {
  object: string
  playbackId: string
  clock: Window
  fps: number
  readers: Reader[]
  // 参照取自独立标尺。每个穿越面限定在对应轨迹的直线段，时间范围为源秒半开区间。
  trajectory?: {
    positionAtZero: Vec3
    velocity: Vec3
    surfaceId: string
    axis: 0 | 1 | 2
    min: number
    max: number
    seconds: [number, number]
  }
  tolerance?: { seconds: number; metres: number; speed: number }
  projection?: { instancePath: string; radiusPx?: number; marker: [number, number, number] }
}
export type OcclusionReference = {
  frame: number
  x: number
  y: number
  front: File
  back: File
  composite: File
  expectedFront: [number, number, number, number]
  expectedBack: [number, number, number, number]
  expectedComposite?: [number, number, number, number]
}
export type Measurement = {
  rule: string
  status: GateStatus
  expected: unknown
  actual: unknown
  frame?: number
  evidence: string
}
function png(file: File) {
  const bytes = readFileSync(file.path)
  if (sha256Hex(bytes) !== file.sha256) throw Error('changed ' + file.path)
  return PNG.sync.read(bytes)
}
export function inspectOcclusion(ref: OcclusionReference): Measurement {
  const { frame, x, y, front, back, composite, expectedFront, expectedBack } = ref
  const base = {
    frame,
    evidence: composite.path,
    rule: 'OCCLUSION',
    expected: { front: expectedFront, back: expectedBack, composite: ref.expectedComposite ?? expectedFront }
  }
  if (expectedFront[3] !== 255 || expectedBack[3] !== 255)
    return { ...base, status: 'not-implemented', actual: 'translucent layers' }
  if (expectedFront.every((value, i) => value === expectedBack[i]))
    return { ...base, status: 'needs-evidence', actual: 'indistinguishable layer references' }
  try {
    const [upper, lower, merged] = [front, back, composite].map((file) => {
      const { width, height, data } = png(file)
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= width || y < 0 || y >= height)
        throw Error('outside layer ' + file.path)
      const i = 4 * (y * width + x)
      return [...data.subarray(i, i + 4)]
    })
    const actual = { front: upper, back: lower, composite: merged }
    return { ...base, actual, status: JSON.stringify(base.expected) === JSON.stringify(actual) ? 'pass' : 'block' }
  } catch (error) {
    return {
      ...base,
      actual: String(error),
      status: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'needs-evidence' : 'block'
    }
  }
}

export function inspectFrames(
  reference: WorldReference,
  samples: FrameEvidence[],
  events: Contact[],
  source: string
): Measurement[] {
  const { clock, fps, readers, trajectory, tolerance, projection } = reference
  const result = new Map<string, Measurement>()
  const record = (
    rule: string,
    status: GateStatus,
    expected: unknown,
    actual: unknown,
    frame?: number,
    evidence = source
  ) => {
    if (result.get(rule)?.status !== 'pass' && result.has(rule)) return
    result.set(rule, { rule, status, expected, actual, frame, evidence })
  }
  const [from, to] = clock.frames
  const order = (a: FrameEvidence, b: FrameEvidence) => a.frame - b.frame
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from < 0 ||
    to <= from ||
    !Number.isFinite(fps) ||
    fps <= 0
  )
    return [{ rule: 'COMMIT', status: 'block', expected: 'finite reference clock', actual: clock, evidence: source }]
  const rows = samples.filter((s) => s.frame >= from && s.frame < to).sort(order)
  const duplicate = rows.find((s, i) => s.frame === rows[i - 1]?.frame)
  if (duplicate) record('COMMIT', 'block', 'one observation per absolute frame', 'duplicate', duplicate.frame)
  const submissions = new Set<string>()
  if (!readers.length) record('READ', 'needs-evidence', 'declared reader', null)
  const precise =
    tolerance && [tolerance.seconds, tolerance.metres, tolerance.speed].every((x) => Number.isFinite(x) && x >= 0)
  if (!precise) record('CLOCK', 'needs-threshold', 'time and motion tolerances', tolerance)
  if (!trajectory) record('CROSSING', 'needs-evidence', 'independent affine reference', null)
  else if (!precise) record('CROSSING', 'needs-threshold', 'time and motion tolerances', tolerance)
  const close = (a: number, b: number, max: number) => Math.abs(a - b) <= max
  const equal = (a: Vec3, b: Vec3, max: number) =>
    a.length === 3 && b.length === 3 && a.every((n, i) => close(n, b[i]!, max))
  const position = (seconds: number) =>
    trajectory!.positionAtZero.map((x, i) => x + trajectory!.velocity[i]! * seconds) as Vec3
  for (let frame = from; frame < to; frame++) {
    const row = rows[frame - from]
    if (!row || row.frame !== frame || !row.evidence.file?.path || !row.evidence.image?.path) {
      record('COMMIT', 'needs-evidence', frame, row?.frame, frame)
      break
    }
    const { file, image, page, ordinal } = row.evidence
    const key = JSON.stringify([page, ordinal])
    const [state] = row.states
    if (
      !state ||
      row.states.length !== 1 ||
      !page ||
      !Number.isSafeInteger(ordinal) ||
      ordinal < 0 ||
      submissions.has(key)
    ) {
      record(
        'COMMIT',
        'block',
        'one state and distinct submission',
        { states: row.states.length, page, ordinal },
        frame,
        file.path
      )
      continue
    }
    try {
      if ([file, image].some((f) => sha256Hex(readFileSync(f.path)) !== f.sha256))
        throw Error('changed observation or image')
      record('COMMIT', 'pass', 'unique submitted frame', key, frame, file.path)
    } catch (error) {
      record(
        'COMMIT',
        (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'needs-evidence' : 'block',
        'published bytes',
        String(error),
        frame,
        file.path
      )
    }
    submissions.add(key)
    const t = clock.sourceStartSeconds + ((frame - from) / fps) * clock.rate
    if (precise) {
      record(
        'CLOCK',
        close(t, state.sourceSeconds, tolerance.seconds) && close(frame / fps, row.seconds, tolerance.seconds)
          ? 'pass'
          : 'block',
        { output: frame / fps, source: t },
        { output: row.seconds, source: state.sourceSeconds },
        frame,
        file.path
      )
      if (trajectory) {
        const p = position(t)
        record(
          'TRAJECTORY',
          equal(state.position, p, tolerance.metres) && equal(state.velocity, trajectory.velocity, tolerance.speed)
            ? 'pass'
            : 'block',
          { position: p, velocity: trajectory.velocity },
          { position: state.position, velocity: state.velocity },
          frame,
          file.path
        )
      }
    }
    for (const reader of readers) {
      if (frame < reader.frames[0] || frame >= reader.frames[1]) continue
      const actual = row.reads.find(
        (r) => r.instancePath === reader.instancePath && r.key === reader.key && r.indices.includes(0)
      )
      record('READ', actual ? 'pass' : 'block', reader, actual?.instancePath ?? 'missing', frame, file.path)
    }
    if (projection) {
      const { instancePath, radiusPx, marker } = projection
      if (marker.length !== 3 || marker.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) {
        record('PROJECTION', 'block', 'RGB8 marker', marker, frame)
        continue
      }
      const point = row.reads.find((r) => r.instancePath === instancePath)?.projections[0]?.compositionPixel
      if (!point) record('PROJECTION', 'needs-evidence', 'submitted projection', null, frame, file.path)
      else if (radiusPx === undefined || !Number.isFinite(radiusPx) || radiusPx < 0)
        record('PROJECTION', 'needs-threshold', 'pixel radius', radiusPx, frame)
      else
        try {
          const { width, height, data } = png(image)
          let distance = Infinity
          for (let i = 0; i < width * height; i++)
            if (data[i * 4 + 3] === 255 && marker.every((v, c) => v === data[i * 4 + c]))
              distance = Math.min(
                distance,
                Math.hypot((i % width) + 0.5 - point[0]!, Math.floor(i / width) + 0.5 - point[1]!)
              )
          record(
            'PROJECTION',
            distance <= radiusPx ? 'pass' : 'block',
            { point, marker, radiusPx },
            Number.isFinite(distance) ? distance : 'missing marker',
            frame,
            image.path
          )
        } catch (error) {
          record('PROJECTION', 'needs-evidence', point, String(error), frame, image.path)
        }
    }
  }
  if (!result.has('READ')) record('READ', 'needs-evidence', 'active reader window', readers)
  if (trajectory && precise) {
    const {
      min,
      max,
      axis,
      velocity,
      positionAtZero,
      surfaceId,
      seconds: [a, b]
    } = trajectory
    const v = velocity[axis]
    const expected = [min, max]
      .map((value) => (value - positionAtZero[axis]) / v)
      .sort((x, y) => x - y)
      .map((seconds, i) => ({
        kind: i ? 'exit' : 'enter',
        seconds,
        worldPoint: position(seconds)
      }))
      .filter((e) => a <= e.seconds && e.seconds < b)
    const actual = events.filter((e) => e.surfaceId === surfaceId && a <= e.seconds && e.seconds < b)
    if (!v || !(min < max && a < b) || !expected.length)
      record('CROSSING', 'not-implemented', 'isolated axis crossing', trajectory)
    else
      for (let i = 0; i < Math.max(actual.length, expected.length); i++) {
        const e = expected[i],
          r = actual[i]
        const at = e?.seconds ?? r!.seconds
        const frame = clock.rate ? from + ((at - clock.sourceStartSeconds) * fps) / clock.rate : undefined
        record(
          'CROSSING',
          e &&
            r &&
            !r.isInitialOverlap &&
            r.kind === e.kind &&
            close(e.seconds, r.seconds, tolerance.seconds) &&
            equal(e.worldPoint, r.worldPoint, tolerance.metres)
            ? 'pass'
            : 'block',
          e ?? null,
          r ?? null,
          frame
        )
      }
  }
  return [...result.values()]
}
