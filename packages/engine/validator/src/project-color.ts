import type { PNG } from 'pngjs'
import type { SampleRegion, ProjectQuality } from '@framegantry/schema'
import { tokenToRgb } from './color.ts'
import { sampleFrames } from './scan.ts'

export type ProjectColorResult = {
  status: 'pass' | 'block' | 'needs-evidence' | 'needs-threshold'
  detail: string
  worstRatio?: number
  frame?: number
}

type Config = NonNullable<ProjectQuality['colors']>[string]
export interface ProjectColorSample {
  identity: string
  frames: Set<number>
  observe(frame: number, png: PNG): void
  result(): ProjectColorResult
}
export function colorIdentity(
  region: SampleRegion,
  tokens: Record<string, string>,
  config: Config,
  start: number,
  end: number
) {
  const e = region.expect
  const names =
    e.kind === 'ramp' ? [e.from, e.to] : e.kind === 'palette' ? e.tokens : e.kind === 'solid' ? [e.token] : []
  return JSON.stringify([region, config, start, end, names.map((n) => tokenToRgb(tokens, n))])
}
export function projectColorSample(
  region: SampleRegion,
  tokens: Record<string, string>,
  config: Config,
  start: number,
  end: number
): ProjectColorSample {
  const identity = colorIdentity(region, tokens, config, start, end)
  const frames = new Set(sampleFrames(start, end, region.frames))
  const invalid = (status: ProjectColorResult['status'], detail: string): ProjectColorSample => ({
    identity,
    frames: new Set(),
    observe() {},
    result: () => ({ status, detail })
  })
  const { expect: e, rect } = region
  const { x, y, width: w, height: h } = rect
  if (e.kind === 'effect' || e.kind === 'notJudged') return invalid('block', 'not a color region')
  const names = e.kind === 'ramp' ? [e.from, e.to] : e.kind === 'palette' ? e.tokens : [e.token]
  const colors = names.map((n) => tokenToRgb(tokens, n))
  if (!colors.length || colors.some((c) => !c)) return invalid('block', 'unresolved colors')
  if (e.kind === 'ramp' && !config.axis) return invalid('needs-threshold', 'missing ramp axis')
  const size = config.axis === 'x' ? w : h
  if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w < 1 || h < 1 || (e.kind === 'ramp' && size < 2))
    return invalid('block', 'invalid bounds')
  let worst = -1,
    frame = -1

  let error: ProjectColorResult | undefined
  function observe(f: number, png: PNG) {
    if (error || !frames.delete(f)) return
    if (x + w > png.width || y + h > png.height) {
      error = { status: 'block', detail: 'region outside frame', frame: f }
      return
    }
    let bad = 0,
      total = 0
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const offset = ((y + j) * png.width + x + i) * 4
        if (!png.data[offset + 3]) continue
        total++
        const matches = (r: number, g: number, b: number) =>
          Math.max(
            Math.abs(png.data[offset]! - r),
            Math.abs(png.data[offset + 1]! - g),
            Math.abs(png.data[offset + 2]! - b)
          ) <= config.maxDelta
        if (e.kind === 'ramp') {
          const t = (config.axis === 'x' ? i : j) / (size - 1)
          const channel = (k: 'r' | 'g' | 'b') => Math.round(colors[0]![k] * (1 - t) + colors[1]![k] * t)
          if (!matches(channel('r'), channel('g'), channel('b'))) bad++
        } else if (!colors.some((c) => matches(c!.r, c!.g, c!.b))) bad++
      }
    if (!total) {
      error = { status: 'needs-evidence', detail: 'no visible pixels', frame: f }
      return
    }
    if (bad / total > worst) {
      worst = bad / total
      frame = f
    }
  }

  function result(): ProjectColorResult {
    if (error) return error
    if (frames.size > 0) return { status: 'needs-evidence', detail: 'missing sampled frames' }
    if (frame < 0) return { status: 'needs-evidence', detail: 'no sampled frames' }
    const limit =
      e.kind === 'palette' && e.maxOutOfPalette !== undefined
        ? Math.min(e.maxOutOfPalette, config.maxOutlierRatio)
        : config.maxOutlierRatio
    return {
      status: worst > limit ? 'block' : 'pass',
      detail: 'frame ' + frame + ' outlier ratio ' + worst + ' limit ' + limit,
      worstRatio: worst,
      frame
    }
  }
  return { identity, frames, observe, result }
}
