/**
 * 合成期可见性见证的整帧逐像素比对。
 *
 * 判定只有一个来源：同一帧在「有这条实例」与「这条实例不参与」两张画面上的**整帧 RGB24 逐像素差**。
 *  - 不看边框、不看深度、不做子采样：差为 0 就是这一帧完全没有它的贡献（含被完全遮没、半透明但
 *    透不出来、不在合成区间三种情形，报告里区分不开就如实说区分不开）；
 *  - 差大于 0 就是它有像素进入了最终画面——这是「进入画面且未被完全遮没」的可观察定义；
 *  - 不完整曝光窗（只测了部分帧）不推出「首次可见」，由调用方按覆盖是否完整决定能否确认。
 *
 * 它不判、不写记录、不进默认创作流程：只把逐帧读数交出去。
 */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { VisibilityFrameFact, VisibilityWitnessFact } from '@framegantry/schema/internal'

export const VISIBILITY_WITNESS_VERSION = 'qpv/1.0.0'

/** 把一帧 PNG 解成 RGB24（尺寸与像素格式由解码输出决定；两侧不一致就是错，不缩放对齐）。 */
export function decodePngToRgb(file: string): Buffer {
  const run = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], {
    maxBuffer: 1 << 30
  })
  if (run.error || run.status !== 0) {
    const reason =
      run.error?.message ?? (run.stderr?.toString().trim() || 'ffmpeg exited with ' + (run.signal ?? run.status))
    throw new Error('E_VIS_DECODE: ' + file + ' — ' + reason, { cause: run.error })
  }
  return run.stdout
}

/** 整帧逐像素差：任一通道不同即该像素记为不同。尺寸不同直接拒绝（不做缩放后的「差不多」）。 */
export function compareRgbFrames(base: Buffer, variant: Buffer): { changedPixels: number; totalPixels: number } {
  if (base.length !== variant.length) {
    throw new Error('E_VIS_SIZE: frame sizes differ: ' + base.length + ' vs ' + variant.length + ' bytes')
  }
  if (base.length % 3 !== 0) throw new Error('E_VIS_SIZE: RGB24 buffer length is not a multiple of 3')
  const totalPixels = base.length / 3
  let changedPixels = 0
  for (let i = 0; i < base.length; i += 3) {
    if (base[i] !== variant[i] || base[i + 1] !== variant[i + 1] || base[i + 2] !== variant[i + 2]) changedPixels++
  }
  return { changedPixels, totalPixels }
}

/** 帧文件名按名字排序（`frame_000001.png` 这类零填充命名下，排序即时间序）。 */
export function listFrameFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.png'))
    .sort()
    .map((name) => join(dir, name))
}

export interface WitnessOptions {
  /** 目标实例的声明路径（与 operations[].visible 同一写法）。 */
  instancePath: string
  /** 「有这条实例」的帧目录。 */
  baseDir: string
  /** 「这条实例不参与」的对照帧目录（`visibilityWitnessVariant` 造的那张图渲出来的帧）。 */
  variantDir: string
  /** 首帧的绝对帧号（帧目录里的第一个文件对应哪一帧）。 */
  startFrame: number
}

/**
 * 逐帧比对两个帧目录。两侧帧数不同直接拒绝：缺帧不能当成「那一帧没有变化」。
 */
export function witnessFrames(o: WitnessOptions): VisibilityWitnessFact {
  const base = listFrameFiles(o.baseDir)
  const variant = listFrameFiles(o.variantDir)
  if (base.length === 0) throw new Error('E_VIS_EMPTY: no frames in ' + o.baseDir)
  if (base.length !== variant.length) {
    throw new Error('E_VIS_FRAME_COUNT: ' + base.length + ' vs ' + variant.length + ' frames')
  }
  const frames: VisibilityFrameFact[] = []
  for (let i = 0; i < base.length; i++) {
    const diff = compareRgbFrames(decodePngToRgb(base[i]!), decodePngToRgb(variant[i]!))
    frames.push({ frame: o.startFrame + i, changedPixels: diff.changedPixels, totalPixels: diff.totalPixels })
  }
  return { instancePath: o.instancePath, method: 'full-frame-exact-diff', version: VISIBILITY_WITNESS_VERSION, frames }
}
