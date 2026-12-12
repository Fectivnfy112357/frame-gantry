import { existsSync, readFileSync } from 'node:fs'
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
