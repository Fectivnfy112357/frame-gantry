/**
 * 分层调色与合成。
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
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { digestOf, sha256Hex } from '@framegantry/schema'
import { dirname, join, resolve } from 'node:path'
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
const composites = new WeakMap<LayerCompositeResult, string>()
function proof(input: LayerCompositeInput, result: LayerCompositeResult) {
  const hashes = (dir: string) =>
    Array.from({ length: result.frames }, (_, i) =>
      sha256Hex(readFileSync(join(dir, 'frame_' + String(i + 1).padStart(6, '0') + '.png')))
    )
  return digestOf({
    input,
    result,
    inputs: input.layers.map((l) => [hashes(l.dir), l.cubeFile ? sha256Hex(readFileSync(l.cubeFile)) : null]),
    outputs: hashes(result.outDir)
  })
}
export function verifyLayerComposite(input: LayerCompositeInput, result: LayerCompositeResult) {
  return composites.has(result) && composites.get(result) === proof(input, result)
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

/** 目录里的帧号（唯一按文件名解析，不按目录项顺序）。 */
function frameNumbersOf(dir: string): number[] {
  if (!existsSync(dir)) return []
  const out: number[] = []
  for (const name of readdirSync(dir)) {
    const m = /^frame_(\d{6})\.png$/.exec(name)
    if (m) out.push(Number(m[1]))
  }
  return out.sort((a, b) => a - b)
}

/**
 * 帧序列必须恰好是 1..expected（无缺帧、无多余、无编号跳变）。
 *
 * 为什么不能只看「目录里有几个 PNG」：少了尾部一帧、多出一帧旧图、编号跳一格，
 * 计数都可能正好等于期望值；ffmpeg 的 overlay 还会用较短的输入**重复末帧**补齐，
 * 合成结果看上去仍是完整序列。这里按编号集合判，才算把「完整」说清楚。
 */
function assertExactSequence(dir: string, role: string, kind: 'input' | 'output', expected?: number): number {
  const numbers = frameNumbersOf(dir)
  if (numbers.length === 0)
    throw new LayerCompositeError(
      'E_LAYER_COMPOSITE_EMPTY_' + kind.toUpperCase(),
      role + ' has no frame_%06d.png in ' + dir
    )
  const first = numbers[0] as number
  const last = numbers[numbers.length - 1] as number
  const want = expected ?? last
  const exact = numbers.length === want && first === 1 && last === want && numbers.every((n, i) => n === i + 1)
  if (!exact)
    throw new LayerCompositeError(
      'E_LAYER_COMPOSITE_SEQUENCE_' + kind.toUpperCase(),
      role +
        ' frames are not exactly 1..' +
        String(want) +
        ' (count=' +
        String(numbers.length) +
        ', first=' +
        String(first) +
        ', last=' +
        String(last) +
        ') in ' +
        dir
    )
  return want
}

/**
 * 为本次合成**新建**一个唯一输出目录：已存在的目录一律不复用（上一轮残留不能被认成本次产物）。
 * 命名从 `<base>` 起按 `-1`、`-2`… 递增；创建用非递归 mkdir 抢占用，竞态下重试下一个名字。
 */
function claimFreshDir(base: string): string {
  mkdirSync(dirname(base), { recursive: true })
  for (let i = 0; i < 1000; i++) {
    const candidate = i === 0 ? base : base + '-' + i
    if (existsSync(candidate)) continue
    try {
      mkdirSync(candidate, { recursive: false })
      return candidate
    } catch (err) {
      if ((err as { code?: string }).code === 'EEXIST') continue
      throw err
    }
  }
  throw new LayerCompositeError('E_LAYER_COMPOSITE_OUTDIR', 'cannot claim a fresh output directory for ' + base)
}

/**
 * 调色并合成一层帧序列。
 *
 * 前置：每个输入都必须是恰好 1..N 的完整序列，且各层 N 相同——
 * 长短不一正是「末帧被重复」的来源，绝不能交给 ffmpeg 去补。
 * 后置：本次结果写进**新建的唯一目录**（不复用、不删除任何已存在目录），跑完再按编号集合验一遍，
 *       旧目录残留不能冒充本次产物。
 */
export async function gradeLayersAndComposite(input: LayerCompositeInput): Promise<LayerCompositeResult> {
  if (input.layers.length === 0) throw new LayerCompositeError('E_LAYER_COMPOSITE_EMPTY', 'no layers to composite')
  const lengths: number[] = []
  for (const layer of input.layers) {
    if (layer.cubeFile && !existsSync(layer.cubeFile))
      throw new LayerCompositeError('E_LAYER_COMPOSITE_NO_CUBE', 'no such .cube: ' + layer.cubeFile)
    lengths.push(assertExactSequence(layer.dir, layer.id, 'input', input.expectFrames))
  }
  const unique = [...new Set(lengths)]
  if (unique.length > 1)
    throw new LayerCompositeError(
      'E_LAYER_COMPOSITE_LENGTH',
      'layer sequences differ in length (' + unique.join(' / ') + '); overlay would repeat the short tail'
    )
  const expected = input.expectFrames ?? (unique[0] as number)
  // 输出目录不能与任何输入层重叠（否则会把输入写坏）。
  for (const layer of input.layers)
    if (resolve(layer.dir) === resolve(input.outDir))
      throw new LayerCompositeError('E_LAYER_COMPOSITE_OVERLAP', 'outDir equals input layer dir: ' + layer.dir)
  // 不复用、不删除任何已存在目录：本次只写本次新建的那一个，返回实际路径给调用方。
  const outDir = claimFreshDir(input.outDir)
  const args = layerCompositeArgs({ ...input, outDir })
  await mustRun('ffmpeg', args, { timeoutMs: 600000 })
  const frames = assertExactSequence(outDir, 'composite', 'output', expected)
  const result = { outDir, frames, args, filter: layerCompositeFilter(input) }
  composites.set(result, proof(input, result))
  return result
}
