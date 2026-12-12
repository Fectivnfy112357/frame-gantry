/**
 * 分层调色与合成（EXT-04，postprocess 侧）。
 *
 * 输入是 runtime 逐层抓到的透明帧序列（同一段、同一批绝对帧）。流程：
 *  1 被声明的层各自过自己的 .cube（作用域解算已保证同一层只碰一次）；
 *  2 保留源 alpha：LUT 只改 RGB，alpha 由 alphaextract 原样叠回（半透明边缘不被压平）；
 *  3 按宿主 z 序（backdrop < three < pixi < dom）逐层 overlay。
 *
 * 为什么合成顺序取自绑定而不是调用顺序：宿主 z-index 是编译期决定的，
 * 合成顺序要是跟着「谁先被传进来」走，同一份声明就会有两种画面。
 *
 * 等价性口径：这是「按层调色后重新合成」，**不声称与整片直渲逐像素等价**；
 * 等价与否要另做像素比对，未做之前按未验证处理。
 */
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { mustRun } from './ffmpeg.ts'

export interface LayerCompositeLayer {
  /** 层标识（backdrop/three/pixi/dom），只用于报错与清单，不参与排序 */
  id: string
  /** 该层的透明帧序列目录（frame_%06d.png，从 1 起） */
  dir: string
  /** 该层要施加的 .cube；null = 不调色（原样参与合成） */
  cubeFile: string | null
}

export interface LayerCompositeInput {
  /** 合成顺序即数组顺序（z 序由调用方按绑定的 CAPTURE_LAYER_ORDER 给出） */
  layers: LayerCompositeLayer[]
  fps: number
  outDir: string
  /** 期望帧数：给了就自检，差一帧即拒绝 */
  expectFrames?: number
}

export interface LayerCompositeResult {
  outDir: string
  frames: number
  args: string[]
  filter: string
}

export class LayerCompositeError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(code + ': ' + message)
    this.name = 'LayerCompositeError'
    this.code = code
  }
}

/** filtergraph 里的路径转义：冒号与反斜杠会被当成选项分隔，必须转义。 */
export function escapeFilterPath(path: string): string {
  return path.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'")
}

export function layerCompositeFilter(input: Pick<LayerCompositeInput, 'layers'>): string {
  if (input.layers.length === 0) throw new LayerCompositeError('E_LAYER_COMPOSITE_EMPTY', 'no layers to composite')
  const seen = new Set<string>()
  for (const layer of input.layers) {
    if (seen.has(layer.id))
      throw new LayerCompositeError('E_LAYER_COMPOSITE_DUPLICATE', 'layer ' + layer.id + ' appears twice')
    seen.add(layer.id)
  }
  const parts: string[] = []
  input.layers.forEach((layer, i) => {
    if (layer.cubeFile) {
      // 只对 RGB 查表，alpha 单独取回再叠回去：lut3d 在 rgba 上不可依赖。
      parts.push('[' + i + ':v]format=rgba,split[' + i + 'ga][' + i + 'gb]')
      parts.push('[' + i + 'ga]format=rgb24,lut3d=' + escapeFilterPath(layer.cubeFile) + '[' + i + 'gr]')
      parts.push('[' + i + 'gb]alphaextract[' + i + 'al]')
      parts.push('[' + i + 'gr][' + i + 'al]alphamerge[L' + i + ']')
    } else {
      parts.push('[' + i + ':v]format=rgba[L' + i + ']')
    }
  })
  let current = 'L0'
  for (let i = 1; i < input.layers.length; i++) {
    parts.push('[' + current + '][L' + i + ']overlay=0:0:format=auto[C' + i + ']')
    current = 'C' + i
  }
  parts.push('[' + current + ']format=rgba[out]')
  return parts.join(';')
}

/** 帧序列 → 分层调色合成帧序列的唯一参数构造点。 */
export function layerCompositeArgs(input: LayerCompositeInput): string[] {
  if (!Number.isFinite(input.fps) || input.fps <= 0)
    throw new LayerCompositeError('E_LAYER_COMPOSITE_FPS', 'fps must be a positive number')
  const args = ['-hide_banner', '-nostats', '-y']
  for (const layer of input.layers) {
    args.push('-framerate', String(input.fps), '-start_number', '1', '-i', join(layer.dir, 'frame_%06d.png'))
  }
  args.push(
    '-filter_complex',
    layerCompositeFilter(input),
    '-map',
    '[out]',
    '-pix_fmt',
    'rgba',
    '-start_number',
    '1',
    join(input.outDir, 'frame_%06d.png')
  )
  return args
}

/**
 * 调色并合成一层帧序列。写入 outDir 前先验每个层的首帧存在：缺层的输入不能靠 ffmpeg 报错才发现。
 */
export async function gradeLayersAndComposite(input: LayerCompositeInput): Promise<LayerCompositeResult> {
  for (const layer of input.layers) {
    if (!existsSync(join(layer.dir, 'frame_000001.png')))
      throw new LayerCompositeError(
        'E_LAYER_COMPOSITE_NO_FRAMES',
        layer.id + ' has no frame_000001.png in ' + layer.dir
      )
    if (layer.cubeFile && !existsSync(layer.cubeFile))
      throw new LayerCompositeError('E_LAYER_COMPOSITE_NO_CUBE', 'no such .cube: ' + layer.cubeFile)
  }
  mkdirSync(input.outDir, { recursive: true })
  const args = layerCompositeArgs(input)
  await mustRun('ffmpeg', args, { timeoutMs: 600000 })
  const frames = readdirSync(input.outDir).filter((n) => /^frame_\d{6}\.png$/.test(n)).length
  if (!existsSync(join(input.outDir, 'frame_000001.png')) || frames === 0)
    throw new LayerCompositeError('E_LAYER_COMPOSITE_EMPTY_OUTPUT', 'ffmpeg produced no frames in ' + input.outDir)
  if (input.expectFrames !== undefined && frames !== input.expectFrames)
    throw new LayerCompositeError(
      'E_LAYER_COMPOSITE_FRAME_COUNT',
      'composited ' + frames + ' frames, expected ' + input.expectFrames
    )
  return { outDir: input.outDir, frames, args, filter: layerCompositeFilter(input) }
}
