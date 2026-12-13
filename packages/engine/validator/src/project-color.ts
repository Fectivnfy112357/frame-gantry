import { PNG } from 'pngjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SampleRegion, ProjectQuality } from '@framegantry/schema'
import { tokenToRgb } from './color.ts'

type Result = {
  status: 'pass' | 'block' | 'needs-evidence' | 'needs-threshold'
  detail: string
  worstRatio?: number
  frame?: number
}
export function projectColor(
  dir: string,
  region: SampleRegion,
  tokens: Record<string, string>,
  config: NonNullable<ProjectQuality['colors']>[string],
  start: number,
  end: number
): Result {
  const { expect: e, rect } = region
  const { x, y, width: w, height: h } = rect
  if (e.kind === 'effect' || e.kind === 'notJudged') return { status: 'block', detail: 'not a color region' }
  const names = e.kind === 'ramp' ? [e.from, e.to] : e.kind === 'palette' ? e.tokens : [e.token]
  const colors = names.map((n) => tokenToRgb(tokens, n))
  if (!colors.length || colors.some((c) => !c)) return { status: 'block', detail: 'unresolved colors' }
  if (e.kind === 'ramp' && !config.axis) return { status: 'needs-threshold', detail: 'missing ramp axis' }
  const size = config.axis === 'x' ? w : h
  if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w < 1 || h < 1 || (e.kind === 'ramp' && size < 2))
    return { status: 'block', detail: 'invalid bounds' }
  let worst = -1,
    frame = -1
  for (let f = start; f < end; f++) {
    if (Array.isArray(region.frames) && !region.frames.includes(f)) continue
    let png: PNG
    try {
      png = PNG.sync.read(readFileSync(join(dir, 'frame_' + String(f + 1).padStart(6, '0') + '.png')))
    } catch (err) {
      return { status: 'needs-evidence', detail: String(err) }
    }
    if (x + w > png.width || y + h > png.height) return { status: 'block', detail: 'region outside frame' }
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
    if (!total) return { status: 'needs-evidence', detail: 'no visible pixels', frame: f }
    if (bad / total > worst) {
      worst = bad / total
      frame = f
    }
  }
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
