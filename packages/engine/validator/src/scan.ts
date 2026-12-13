import { readFileSync, writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { DEFAULT_THRESHOLDS, sha256Hex } from '@framegantry/schema'
import type { FrameRef } from './frame-source.ts'

export interface FrameStats {
  frame: number
  width: number
  height: number
  pixelSha256: string
  meanLuma: number
  diffPrev: number
  /** 与上一帧 RGB 差的均方根。局部强变化在大面积静止背景中仍可见。 */
  diffRms?: number
}

export interface RegionSpec {
  /** 实例路径与区域 id，由 regionSampleKey 编码 */
  key: string
  rect: { x: number; y: number; width: number; height: number }
  expectRgb: { r: number; g: number; b: number } | null
  maxDelta: number
  startFrame: number
  endFrame: number
  /** 声明侧 frames 过滤：'all' 或具体帧号（sampleRegions[].frames） */
  frames?: 'all' | number[]
}

export interface RegionResult {
  key: string
  worstFrame: number
  worstRatio: number
  worstMeanDelta: number
  framesJudged: number
  /** 区域平均亮度：只作记录（平均亮度会误判稀疏效果，） */
  minMeanLuma: number
  /** 至少存在一个非黑像素的帧数（effect 区判据的唯一取数处，不做帧内平均） */
  framesWithContent: number
  /** 区域内单像素最大亮度（0–255）：稀疏粒子的存在性证据 */
  maxPixelLuma: number
}

export interface ScanSummary {
  frames: FrameStats[]
  regions: RegionResult[]
  ndjsonPath: string | null
}

export interface ScanOptions {
  regions?: RegionSpec[]
  ndjsonPath?: string
}

/**
 * 单遍扫描（架构 9.4）：内存上界 = 当前帧 PNG + 上一帧 RGBA + 聚合统计。
 * 区域色差与帧差都在同一遍里算，不再回扫（区域颜色 逐帧取最差帧、镜头切点 用 diffPrev）。
 */
export function scanSequence(frames: FrameRef[], opts: ScanOptions | string = {}): ScanSummary {
  const options: ScanOptions = typeof opts === 'string' ? { ndjsonPath: opts } : opts
  const out: FrameStats[] = []
  const regions = options.regions ?? []
  const regionAgg = new Map<string, RegionResult>()
  let prev: Uint8Array | null = null

  for (const f of frames) {
    const buf = readFileSync(f.path)
    const png = PNG.sync.read(buf)
    const px = png.data
    let sum = 0
    for (let i = 0; i < px.length; i += 4) {
      sum += 0.2126 * (px[i] as number) + 0.7152 * (px[i + 1] as number) + 0.0722 * (px[i + 2] as number)
    }
    const meanLuma = px.length ? sum / (px.length / 4) : 0
    let diffPrev = 0
    let diffRms = 0
    if (prev && prev.length === px.length) {
      let dsum = 0
      let squares = 0
      for (let i = 0; i < px.length; i += 4) {
        const r = px[i]! - prev[i]!
        const g = px[i + 1]! - prev[i + 1]!
        const b = px[i + 2]! - prev[i + 2]!
        dsum += Math.abs(r) + Math.abs(g) + Math.abs(b)
        squares += r * r + g * g + b * b
      }
      diffPrev = dsum / (px.length / 4) / 3 / 255
      diffRms = Math.sqrt(squares / (px.length / 4) / 3) / 255
    }
    const frameIndex = f.frame - 1
    out.push({
      frame: frameIndex,
      width: png.width,
      height: png.height,
      pixelSha256: sha256Hex(px),
      meanLuma,
      diffPrev,
      diffRms
    })

    // 区域统计（同一遍）
    for (const spec of regions) {
      if (frameIndex < spec.startFrame || frameIndex >= spec.endFrame) continue
      if (spec.frames !== undefined && spec.frames !== 'all' && !spec.frames.includes(frameIndex)) continue
      const x0 = Math.max(0, spec.rect.x)
      const y0 = Math.max(0, spec.rect.y)
      const x1 = Math.min(png.width, spec.rect.x + spec.rect.width)
      const y1 = Math.min(png.height, spec.rect.y + spec.rect.height)
      let total = 0
      let bad = 0
      let deltaSum = 0
      let lumaSum = 0
      let frameMaxLuma = 0
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (png.width * y + x) * 4
          const r = px[i] as number
          const g = px[i + 1] as number
          const b = px[i + 2] as number
          const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
          lumaSum += luma
          if (luma > frameMaxLuma) frameMaxLuma = luma
          total++
          if (spec.expectRgb) {
            const d = Math.max(
              Math.abs(r - spec.expectRgb.r),
              Math.abs(g - spec.expectRgb.g),
              Math.abs(b - spec.expectRgb.b)
            )
            deltaSum += d
            if (d > spec.maxDelta) bad++
          }
        }
      }
      const ratio = total ? bad / total : 1
      const meanDelta = total ? deltaSum / total : 255
      const meanLumaRegion = total ? lumaSum / total : 0
      //「存在非黑像素」用逐像素阈值（复用黑场亮度默认值），不用区域平均亮度。
      const hasContent = total > 0 && frameMaxLuma > DEFAULT_THRESHOLDS.blackLumaThreshold
      const prevAgg = regionAgg.get(spec.key)
      if (!prevAgg) {
        regionAgg.set(spec.key, {
          key: spec.key,
          worstFrame: frameIndex,
          worstRatio: ratio,
          worstMeanDelta: meanDelta,
          framesJudged: 1,
          minMeanLuma: meanLumaRegion,
          framesWithContent: hasContent ? 1 : 0,
          maxPixelLuma: frameMaxLuma
        })
      } else {
        prevAgg.framesJudged++
        prevAgg.minMeanLuma = Math.min(prevAgg.minMeanLuma, meanLumaRegion)
        if (hasContent) prevAgg.framesWithContent++
        if (frameMaxLuma > prevAgg.maxPixelLuma) prevAgg.maxPixelLuma = frameMaxLuma
        if (ratio > prevAgg.worstRatio) {
          prevAgg.worstRatio = ratio
          prevAgg.worstFrame = frameIndex
          prevAgg.worstMeanDelta = meanDelta
        }
      }
    }
    prev = new Uint8Array(px)
  }

  let path: string | null = null
  if (options.ndjsonPath) {
    writeFileSync(options.ndjsonPath, out.map((s) => JSON.stringify(s)).join('\n') + '\n')
    path = options.ndjsonPath
  }
  return { frames: out, regions: [...regionAgg.values()], ndjsonPath: path }
}

/** 区域像素统计（保留给单帧工具/测试；实时管线走 scanSequence 的 regions）。 */
export function regionColorStats(
  path: string,
  rect: { x: number; y: number; width: number; height: number },
  expected: { r: number; g: number; b: number },
  maxDelta: number
): { total: number; outOfTolerance: number; ratio: number; meanDelta: number } {
  const png = PNG.sync.read(readFileSync(path))
  const px = png.data
  let total = 0
  let bad = 0
  let deltaSum = 0
  for (let y = rect.y; y < Math.min(rect.y + rect.height, png.height); y++) {
    for (let x = rect.x; x < Math.min(rect.x + rect.width, png.width); x++) {
      const i = (png.width * y + x) * 4
      const d = Math.max(
        Math.abs((px[i] as number) - expected.r),
        Math.abs((px[i + 1] as number) - expected.g),
        Math.abs((px[i + 2] as number) - expected.b)
      )
      total++
      deltaSum += d
      if (d > maxDelta) bad++
    }
  }
  return { total, outOfTolerance: bad, ratio: total ? bad / total : 1, meanDelta: total ? deltaSum / total : 255 }
}

// 配置可以由同类组件共用，观测只属于一个实例。元组编码避免路径和区域名发生分隔符碰撞。
export function regionSampleKey(instancePath: string, regionId: string): string {
  return JSON.stringify([instancePath, regionId])
}
export function sampleFrames(start: number, end: number, frames: readonly number[] | 'all' | undefined) {
  const selected = Array.isArray(frames) ? new Set(frames) : null
  return Array.from({ length: end - start }, (_, i) => start + i).filter((f) => !selected || selected.has(f))
}
