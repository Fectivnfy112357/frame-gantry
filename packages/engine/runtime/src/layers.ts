import { existsSync, readFileSync } from 'node:fs'
import { decodeRgba, inspectPng } from './png.ts'
import { scanFrameFiles } from './capture.ts'
import { sha256Hex } from '@framegantry/schema'
import { readLayerCaptureBinding } from '@framegantry/schema/internal/layers'
import type { CaptureLayerId, LayerCaptureBinding } from '@framegantry/schema/internal/layers'

/**
 * 分层捕获（EXT-04，runtime 侧）。
 *
 * 谁负责什么：
 *  - 编译期：解算层组声明、产出每层的合成页、把页的字节身份绑到产物上（唯一产源）；
 *  - runtime：同段、同绝对帧地把每层各抓一遍（同一条 argv 产源，只换合成页），
 *    续渲时按层集合与页摘要拒绝错配；
 *  - postprocess：按宿主 z 序调色并合成。
 *
 * 这里只做「绑定读回 + 起浏览器前的页校验 + 目录换算」，不解释任何创作语义。
 */
export interface LayerCapturePlan {
  binding: LayerCaptureBinding
  layers: CaptureLayerId[]
}

export function layerCapturePlanOf(artifact: object): LayerCapturePlan | null {
  const binding = readLayerCaptureBinding(artifact)
  if (!binding) return null
  return { binding, layers: [...binding.layers] }
}

/**
 * 起浏览器前验页：每一页都必须存在，且字节摘要与绑定时一致。
 *
 * 为什么不用捕获凭据兜这一条：凭据（qpc/1.0.0）是冻结契约，加字段就是契约变更。
 * 分层页是这条能力自己的产物，所以由它自己的绑定负责；不一致就拒绝，
 * 不允许「拿旧页当这次的层」。
 */
export function assertLayerEntries(plan: LayerCapturePlan): void {
  if (plan.layers.length === 0) throw new Error('E_LAYER_CAPTURE_EMPTY: binding lists no layers')
  for (const id of plan.layers) {
    const entry = plan.binding.entries[id]
    if (!entry) throw new Error('E_LAYER_PAGE_UNBOUND: layer ' + id + ' has no composition page')
    if (!existsSync(entry.file)) throw new Error('E_LAYER_PAGE_MISSING: ' + entry.file)
    const actual = sha256Hex(readFileSync(entry.file))
    if (actual !== entry.digest)
      throw new Error(
        'E_LAYER_PAGE_MISMATCH: layer ' +
          id +
          ' page digest ' +
          actual.slice(0, 12) +
          ' != bound ' +
          entry.digest.slice(0, 12)
      )
  }
}

/** 允许被捕获的合成页（assertCaptureArgv 用）：只看绑定里登记过的那几页。 */
export function allowedLayerCompositions(plan: LayerCapturePlan): string[] {
  return plan.layers
    .map((id) => plan.binding.entries[id]?.file)
    .filter((file): file is string => typeof file === 'string')
}

export function layerDirOf(segmentDir: string, layer: CaptureLayerId): string {
  return segmentDir + '/layers/' + layer
}

/**
 * PNG 是否带 alpha 通道：只看 IHDR 的 color type（4 = 灰度+alpha、6 = RGBA）。
 * 这只回答「文件格式能不能表示透明」，**不回答「画面里有没有透明」**——判定后者要解像素。
 */
export function pngHasAlpha(file: string): boolean {
  return inspectPng(file).hasAlpha
}
export interface PngAlphaStats {
  width: number
  height: number
  /** 是否带 alpha 通道（color type 4 / 6） */
  hasAlpha: boolean
  /** 全部像素里 alpha 的最小值：255 = 整张不透明 */
  minAlpha: number
  /** alpha < 255 的像素数（透明 + 半透明都算覆盖） */
  coveredPixels: number
}

/**
 * 解出 PNG 的 alpha 覆盖统计（EXT-04 捕获后校验）。
 *
 * 为什么必须解像素：IHDR 的 color type 只说明「这张图允许带 alpha」。宿主完全可以把
 * clear alpha 写成 255、或者把画布背后的烘底一起截进来，得到的仍是 RGBA —— 格式合法、
 * 合成却把它当整块覆盖。这类错误在文件头上看不出来，只能读 alpha 通道本身。
 *
 * 依赖边界：只用 node:zlib 解 IDAT，不引入 PNG 解码库（那是一条长期依赖，G27 门槛）。
 * 只认 8 位、非隔行的灰度+alpha / RGBA —— 宿主截图链产出的就是这两种；其它形态**具名拒绝**，
 * 不做「猜一个近似」。
 */
export function pngAlphaStats(file: string): PngAlphaStats {
  const png = decodeRgba(file)
  let minAlpha = 255
  let coveredPixels = 0
  for (let p = 0; p < png.rgba.length; p += 4) {
    const av = png.rgba[p + 3] as number
    if (av < minAlpha) minAlpha = av
    if (av < 255) coveredPixels++
  }
  return { width: png.width, height: png.height, hasAlpha: png.hasAlpha, minAlpha, coveredPixels }
}
/** 透明捕获的证明状态：`empty-window` 才有证据；`unproven` 是缺口，不能当通过。 */
export interface LayerAlphaProof {
  proof: 'empty-window' | 'unproven'
  /** 段内落在「该层无实例活动」窗口里的帧数（>0 才可能证明） */
  emptyFrames: number
}

/**
 * 声明了透明捕获的层：**逐帧**必须有 alpha 通道，且段内落在空窗口里的帧必须是全透明。
 *
 * 为什么证明落在空窗口而不是「某些像素半透明」：几何体确实可能铺满画幅（实例活动 + 几何覆盖
 * 整帧），那种帧整幅不透明是**合法遮挡**；用「必须有不透明以下的覆盖」判会把合法画面判成烘底。
 * 反过来，该层没有任何实例活动的帧里出现不透明像素，没有第二种解释——那就是宿主烘底
 * 或截图链把透明写死了。所以：
 *
 *  1 逐帧查 IHDR 通道（1..N 全覆盖，不是抽样）；
 *  2 段内空窗口帧**逐像素**解 alpha，必须全 0，否则 `E_LAYER_CAPTURE_BAKED_BACKGROUND`；
 *  3 段内没有空窗口帧时**不假称证明**：返回 `unproven`，由调用方把它记成缺口，
 *    而不是把「检查跑过了」当成「透明被证实了」。
 *
 * 这是**校验**，不是产出：真正让透明成立的是编译页（透明底 + 隐藏铺底容器）与捕获端的
 * clear alpha 0；这里只负责在字节层面把它证伪或证实。
 */
export function assertCapturedLayerAlpha(
  plan: LayerCapturePlan,
  segmentDir: string,
  layer: CaptureLayerId,
  segmentStartFrame: number,
  frames: number
): LayerAlphaProof {
  const entry = plan.binding.entries[layer]
  if (entry?.captureAlpha !== true) return { proof: 'empty-window', emptyFrames: 0 }
  const dir = layerDirOf(segmentDir, layer)
  const paths: string[] = []
  for (let n = 1; n <= frames; n++) {
    const file = dir + '/frame_' + String(n).padStart(6, '0') + '.png'
    if (!existsSync(file)) throw new Error('E_LAYER_CAPTURE_NO_FRAME: ' + file + ' was never written')
    if (!pngHasAlpha(file))
      throw new Error(
        'E_LAYER_CAPTURE_NO_ALPHA: layer ' +
          layer +
          ' was rendered with a transparent background but ' +
          file +
          ' carries no alpha channel (IHDR color type ' +
          String(readFileSync(file)[25]) +
          '); the screenshot chain writes opaque PNGs, so the composite would treat this layer as full coverage'
      )
    paths.push(file)
  }
  const windows = entry.emptyWindows ?? []
  const isEmptyAbsolute = (absolute: number): boolean => windows.some((w) => absolute >= w.start && absolute <= w.end)
  let emptyFrames = 0
  for (let n = 1; n <= frames; n++) {
    const absolute = segmentStartFrame + n - 1
    if (!isEmptyAbsolute(absolute)) continue
    emptyFrames++
    const stats = pngAlphaStats(paths[n - 1] as string)
    if (stats.minAlpha !== 0)
      throw new Error(
        'E_LAYER_CAPTURE_BAKED_BACKGROUND: layer ' +
          layer +
          ' has no active instance at absolute frame ' +
          String(absolute) +
          ' but ' +
          (paths[n - 1] as string) +
          ' carries an opaque pixel (min alpha ' +
          String(stats.minAlpha) +
          '); the host baked a background into the transparent layer'
      )
  }
  return { proof: emptyFrames > 0 ? 'empty-window' : 'unproven', emptyFrames }
}
/**
 * 一层是否**恰好**覆盖 1..expected 这一段（同段同帧）。
 *
 * 只看「文件数等于段帧数」不够：缺一帧又多一张旧图时计数照样相等；
 * 编号跳变也会让合成后的时间轴错位。这里按编号集合判，续用与合成前都用它。
 */
export function layerSequenceState(
  dir: string,
  expected: number
): { complete: boolean; frames: number; first: number | null; last: number | null } {
  const files = scanFrameFiles(dir)
  const frames = files.length
  const first = files[0]?.frame ?? null
  const last = files[files.length - 1]?.frame ?? null
  const complete = frames === expected && first === 1 && last === expected
  return { complete, frames, first, last }
}
