import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { escapeFilterPath, mustRun } from './ffmpeg.ts'

/**
 * 全片调色：对**已落盘的整片帧序列**按 .cube 做一次 LUT。
 *
 * 为什么必须显式声明 includesDisplayReference：
 * 这一步作用在扁平帧上，UI、字幕、视频层与场景**一起**被改色。它和「仅场景」
 * 是两种不同的承诺，所以不声明就拒绝——不允许把一次全片调色说成场景调色。
 *
 * 为什么用 ffmpeg 的 lut3d 而不是在 Node 里解 PNG：生产包不带 PNG 解码器；
 * 引入一个解码器等于为一个可选步骤加一条长期依赖（依赖回归 的门槛）。
 * 数值一致性由测试对着 TS 侧的三线性参考逐格核对，而不是靠「相信 ffmpeg」。
 */
export interface FrameGradeOptions {
  framesDir: string
  outDir: string
  fps: number
  /** .cube 路径：LUT 资产的唯一参数来源（由 LutRecord 生成，不在这里解释格点） */
  cubeFile: string
  /** 全片作用必须显式承认它会改到显示参考层（UI/字幕/视频） */
  includesDisplayReference: boolean
}

export interface FrameGradeResult {
  frames: number
  outDir: string
  /** ffmpeg 实际使用的参数（证据：同一份输入只能有一种调用） */
  args: string[]
}

export class FrameGradeError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(code + ': ' + message)
    this.name = 'FrameGradeError'
    this.code = code
  }
}

/** 帧序列调色的唯一参数构造点。 */
export function gradeArgs(i: { framesDir: string; outDir: string; fps: number; cubeFile: string }): string[] {
  return [
    '-hide_banner',
    '-nostats',
    '-y',
    '-framerate',
    String(i.fps),
    '-start_number',
    '1',
    '-i',
    join(i.framesDir, 'frame_%06d.png'),
    '-vf',
    'lut3d=' + escapeFilterPath(i.cubeFile),
    '-pix_fmt',
    'rgb24',
    '-start_number',
    '1',
    join(i.outDir, 'frame_%06d.png')
  ]
}

export async function gradeFrameSequence(o: FrameGradeOptions): Promise<FrameGradeResult> {
  if (o.includesDisplayReference !== true)
    throw new FrameGradeError(
      'E_GRADE_FILM_UNDECLARED',
      'film-scope grading rewrites ui/subtitles/video too; declare includesDisplayReference: true'
    )
  if (!existsSync(o.cubeFile)) throw new FrameGradeError('E_GRADE_CUBE_MISSING', 'no such .cube: ' + o.cubeFile)
  if (!existsSync(join(o.framesDir, 'frame_000001.png')))
    throw new FrameGradeError('E_GRADE_NO_FRAMES', 'framesDir has no frame_000001.png: ' + o.framesDir)
  mkdirSync(o.outDir, { recursive: true })
  const args = gradeArgs(o)
  await mustRun('ffmpeg', args, { timeoutMs: 600000 })
  const frames = readdirSync(o.outDir).filter((n) => /^frame_\d{6}\.png$/.test(n)).length
  const first = join(o.outDir, 'frame_000001.png')
  if (!existsSync(first) || statSync(first).size === 0)
    throw new FrameGradeError('E_GRADE_EMPTY_OUTPUT', 'ffmpeg produced no usable first frame in ' + o.outDir)
  return { frames, outDir: o.outDir, args }
}
