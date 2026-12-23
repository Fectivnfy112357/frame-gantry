import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { isSharedArrayBuffer } from 'node:util/types'
import { decodeSrgbV1, encodeSrgbV1, exposureCapturePlan } from '@framegantry/compiler'
import type { ExposureCapturePlan, ShotBounds } from '@framegantry/compiler'
import { decodeRgba, encodeRgba } from './png.ts'
import { addExposureRows, createExposureRows } from './exposure-rows.ts'

/**
 * 逐曝光采样 + 预乘累加。
 *
 * 它把编译器解出的「这一帧要采哪几个绝对时刻、各占多少权重」真正执行掉：
 *  1 每个采样时刻都是**绝对帧时**（可为小数），交给 `renderSample` 用子帧页
 *     （`index.exposure.html`，绘制时间不折叠到整数帧）渲一帧；
 *  2 解出的 8 位 sRGB 值先按 `decodeSrgbV1` 还原到**线性光**，预乘 alpha 后按权重求和
 *     累加使用采样计划的固定顺序；结果反预乘、再按 `encodeSrgbV1` 编回 sRGB 写 PNG；
 *  3 一个输出帧 = N 次真实渲染的加权平均，不是同一张图复制 N 份。
 *
 * 编码口径（输入/输出都写死在这里，不靠猜）：
 *  - **输入**：宿主截图链的 8 位 PNG，按 sRGB 编码解释（与 color v1 的 `transfer: 'srgb'` 同一口径）；
 *  - **中间**：线性光、预乘 alpha、0..1 归一化浮点（累加只在这一层做）；
 *  - **输出**：8 位 sRGB PNG（同一份 encode 函数）。
 *
 * 三条边界：
 *  - **默认关闭**：调用方没给 `exposure` 时这条链一次都不跑；未授权时 `exposureCapturePlan`
 *    直接抛 `E_MOTION_BLUR_NOT_AUTHORIZED`，不存在「装上就开」的路径；
 *  - **不编预算**：`samples` 只由调用方给，这里不给默认值、不按帧率推算；
 *  - **不读历史**：每帧的采样只由 (frame, fps, shutter, shot) 决定，独立 seek 与顺序渲染同值。
 *
 * 与普通捕获的关系：采样渲染每次都落到**本次新建的独占目录**，跑完只删这一个目录；
 * 整片/整段的 `framesDir`、捕获凭据与 argv 的既有分支都不经过这里。
 */
export interface ExposureSequenceInput {
  fps: number
  width: number
  height: number
  /** 输出帧数：帧号 1..frames */
  frames: number
  /** 第 1 个输出帧的**绝对帧号**（分段时是本段起点） */
  firstFrame: number
  /** 快门占一帧的比例（180° = 0.5） */
  shutter: number
  shot: ShotBounds
  hardCuts?: readonly number[]
  /** 采样数：预算由调用方给，这里不自造默认值 */
  samples: number
  /** 授权位：未授权时计划解算直接拒绝 */
  authorized: boolean
  /** Existing host worker limit; independent CPU rows can share one captured sample. */
  workers?: number
  scaleAt?: (absolute: number) => number
  outDir: string
  /** 按绝对帧时（可为小数）渲一帧，产物写到 outPath */
  renderSample(time: number, outPath: string, outputFrame: number): Promise<void>
  renderDisplayReference?(outputFrame: number, outPath: string): Promise<void>
}

export interface ExposureSequenceResult {
  archives?: import('./capture-archive.ts').CaptureArchive[]
  dir: string
  frames: number
  /** 每帧的解算计划（证据：采了哪些时刻、权重多少、窗口被谁裁过） */
  plans: ExposureCapturePlan[]
}

// Pre-evaluate the existing transfer function at the only 256 values a decoded PNG can supply.
const SRGB8_TO_LINEAR = Float64Array.from({ length: 256 }, (_, code) => decodeSrgbV1(code / 255))

function assertExposureShape(out: Float64Array, rgba: Uint8Array): void {
  if (rgba.length % 4 !== 0 || out.length !== rgba.length)
    throw new Error('E_EXPOSURE_PIXELS: RGBA length and output must match a multiple of 4')
}

/** 已经捕获的子帧与现场捕获共用同一个 sRGB 传递和预乘积分。 */
export function resolveExposurePixels(input: {
  width: number
  height: number
  samples: readonly Uint8Array[]
  weights: readonly number[]
  opaque?: boolean
}): Uint8Array {
  const { width, height, samples, weights, opaque = false } = input
  const length = width * height * 4
  if (
    ![width, height, length].every((n) => Number.isSafeInteger(n) && n > 0) ||
    !Array.isArray(samples) ||
    !samples.length ||
    !Array.isArray(weights) ||
    weights.length !== samples.length ||
    typeof opaque !== 'boolean'
  )
    throw Error('E_EXPOSURE_PIXELS: invalid shape or count')
  let sum = 0
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i],
      w = weights[i]!
    if (!(sample instanceof Uint8Array) || sample.length !== length || !Number.isFinite(w) || w < 0)
      throw Error('E_EXPOSURE_PIXELS: invalid input at ' + i)
    if (opaque)
      for (let p = 3; p < length; p += 4)
        if (sample[p] !== 255) throw Error('E_EXPOSURE_PIXELS: expected opaque sample')
    sum += w
  }
  if (Math.abs(sum - 1) > Number.EPSILON * weights.length * 2) throw Error('E_EXPOSURE_PIXELS: weights must sum to one')
  // 离线导出可并行处理多张大图，每个工作线程只保留一块浮点累加区。
  const out = new Uint8Array(length)
  const block = new Float64Array(Math.min(length, 4 * 16384))
  for (let pos = 0; pos < length; pos += block.length) {
    const part = block.subarray(0, length - pos).fill(0)
    for (const [i, sample] of samples.entries())
      addExposureRows(part, sample.subarray(pos, pos + part.length), SRGB8_TO_LINEAR, weights[i]!)
    out.set(linearPremultipliedToSrgb8(part), pos)
  }
  return out
}

/** Display-referred source-over: one integer-time paint, never a shutter sample. */
function compositeDisplayReference(out: Float64Array, rgba: Uint8Array): void {
  assertExposureShape(out, rgba)
  for (let p = 0; p < rgba.length; p += 4) {
    const a = rgba[p + 3]! / 255
    if (a === 0) continue
    const remain = 1 - a
    out[p] = SRGB8_TO_LINEAR[rgba[p]!]! * a + out[p]! * remain
    out[p + 1] = SRGB8_TO_LINEAR[rgba[p + 1]!]! * a + out[p + 1]! * remain
    out[p + 2] = SRGB8_TO_LINEAR[rgba[p + 2]!]! * a + out[p + 2]! * remain
    out[p + 3] = a + out[p + 3]! * remain
  }
}

/** Convert straight RGBA8 to linear premultiplied values, with no prior sample. */
export function premultiplyLinear(rgba: Uint8Array, out: Float64Array = new Float64Array(rgba.length)): Float64Array {
  assertExposureShape(out, rgba)
  const intersects =
    rgba.byteOffset < out.byteOffset + out.byteLength && out.byteOffset < rgba.byteOffset + rgba.byteLength
  // Structured clones of SharedArrayBuffer can alias the same storage without JS object identity.
  const mayShareStorage =
    rgba.buffer === out.buffer || (isSharedArrayBuffer(rgba.buffer) && isSharedArrayBuffer(out.buffer))
  if (intersects && mayShareStorage) throw new Error('E_EXPOSURE_PIXELS: input and output views must not overlap')
  addExposureRows(out.fill(0), rgba, SRGB8_TO_LINEAR, 1)
  return out
}

/** 线性光预乘累加 → 8 位 sRGB 直通 RGBA（写 PNG 用）。alpha 为 0 的像素保持全 0。 */
export function linearPremultipliedToSrgb8(acc: Float64Array): Uint8Array {
  const out = new Uint8Array(acc.length)
  for (let p = 0; p < acc.length; p += 4) {
    const a = acc[p + 3] as number
    if (a <= 0) continue
    const k = 1 / a
    out[p] = Math.max(0, Math.min(255, Math.round(encodeSrgbV1((acc[p] as number) * k) * 255)))
    out[p + 1] = Math.max(0, Math.min(255, Math.round(encodeSrgbV1((acc[p + 1] as number) * k) * 255)))
    out[p + 2] = Math.max(0, Math.min(255, Math.round(encodeSrgbV1((acc[p + 2] as number) * k) * 255)))
    out[p + 3] = Math.max(0, Math.min(255, Math.round(a * 255)))
  }
  return out
}

/**
 * 跑一段曝光采样序列。每帧 N 次真实渲染 + 一次预乘累加，落盘 1 张图。
 *
 * 采样目录：`mkdtempSync` 在 `outDir` 下建**本次独占**的目录，结束只删自己那一个
 * （不按固定名字删、不碰别人的产物；中途失败也不留半截目录）。
 */
export function exposureShot(shot: ShotBounds, frame: number, cuts: readonly number[]): ShotBounds {
  let { start, end } = shot
  for (const cut of cuts) {
    if (cut <= frame) start = Math.max(start, cut)
    else end = Math.min(end, cut - 1)
  }
  if (frame < start || frame > end) throw new Error('E_EXPOSURE_FRAME: frame outside shot')
  return { ...shot, start, end }
}

export async function captureExposureFrameSequence(o: ExposureSequenceInput): Promise<ExposureSequenceResult> {
  if (!Number.isInteger(o.frames) || o.frames <= 0)
    throw new Error('E_EXPOSURE_FRAMES: frames must be a positive integer')
  if (!Number.isSafeInteger(o.samples) || o.samples < 1)
    throw new Error('E_EXPOSURE_SAMPLES: samples must be a positive integer')
  const workers = o.workers ?? 1
  if (
    !Number.isSafeInteger(workers) ||
    workers < 1 ||
    ![o.width, o.height].every((n) => Number.isSafeInteger(n) && n > 0)
  )
    throw new Error('E_EXPOSURE_SHAPE: positive integer dimensions and worker budget required')
  mkdirSync(o.outDir, { recursive: true })
  const workDir = mkdtempSync(join(o.outDir, 'samples-'))
  let rows: ReturnType<typeof createExposureRows> | undefined
  let captureMs = 0
  let decodeMs = 0
  let reduceMs = 0
  try {
    const plans: ExposureCapturePlan[] = []
    for (let i = 0; i < o.frames; i++) {
      const absolute = o.firstFrame + i
      const plan = exposureCapturePlan(
        { frame: absolute, fps: o.fps, shutter: o.shutter, shot: exposureShot(o.shot, absolute, o.hardCuts ?? []) },
        o.samples,
        o.authorized,
        o.scaleAt?.(absolute)
      )
      // 计划层已经拒绝「同一时刻采多次」；这里再核一遍，免得上层换了实现后静默退化。
      if (new Set(plan.times).size !== plan.times.length)
        throw new Error(
          'E_EXPOSURE_DUPLICATE_SAMPLE: plan repeats a sample instant at absolute frame ' + String(absolute)
        )
      plans.push(plan)
      rows?.out.fill(0)
      for (const [k, time] of plan.times.entries()) {
        const samplePath = join(workDir, 'frame_' + String(i + 1).padStart(6, '0') + '.s' + String(k) + '.png')
        const requested = performance.now()
        await o.renderSample(time, samplePath, absolute)
        const captured = performance.now()
        captureMs += captured - requested
        const png = decodeRgba(samplePath)
        const decoded = performance.now()
        decodeMs += decoded - captured
        if (png.width !== o.width || png.height !== o.height)
          throw new Error(
            'E_EXPOSURE_SHAPE: sample ' +
              samplePath +
              ' is ' +
              png.width +
              'x' +
              png.height +
              ', expected ' +
              o.width +
              'x' +
              o.height
          )
        rows ??= createExposureRows(o.width, o.height, workers, SRGB8_TO_LINEAR)
        assertExposureShape(rows.out, png.rgba)
        await rows.add(png.rgba, plan.weights[k]!)
        reduceMs += performance.now() - decoded
        unlinkSync(samplePath)
      }
      if (!rows) throw new Error('E_EXPOSURE_EMPTY: capture produced no samples')
      if (o.renderDisplayReference) {
        const path = join(workDir, 'display-reference.png')
        await o.renderDisplayReference(absolute, path)
        const png = decodeRgba(path)
        if (png.width !== o.width || png.height !== o.height)
          throw new Error('E_EXPOSURE_SHAPE: display-reference frame does not match output dimensions')
        compositeDisplayReference(rows.out, png.rgba)
        unlinkSync(path)
      }
      encodeRgba(
        join(o.outDir, 'frame_' + String(i + 1).padStart(6, '0') + '.png'),
        o.width,
        o.height,
        linearPremultipliedToSrgb8(rows.out)
      )
    }
    writeFileSync(
      join(o.outDir, 'exposure-execution.json'),
      JSON.stringify({
        frames: o.frames,
        lanes: rows?.lanes ?? 0,
        captureMs,
        decodeMs,
        reduceMs,
        inFlightSamples: 1,
        reductionStorageBytes: rows?.peakStorageBytes ?? 0,
        decodedSampleBytes: o.width * o.height * 4,
        outputPixelsBytes: o.width * o.height * 4,
        input: 'sRGB8',
        accumulation: 'linear-premultiplied-f64'
      }) + '\n'
    )
    return { dir: o.outDir, frames: o.frames, plans }
  } finally {
    await rows?.close()
    rmSync(workDir, { recursive: true, force: true })
  }
}
