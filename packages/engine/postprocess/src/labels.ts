import { readFileSync } from 'node:fs'
import { runTool } from './ffmpeg.ts'

/**
 * 输出标签（QP3-02）：读**实际写出的字节/码流**，不按扩展名猜。
 *
 * 约定：无标签的 SDR 静态图按 sRGB 处理并标记「未带标签」（labeled: false），
 * 这是缺省而不是推断；带非 sRGB profile 的图明示不支持，不当成 sRGB 冒险转换。
 */
export type StillProfile = {
  labeled: 'srgb' | 'none' | 'other-profile'
  /** PNG 里实际出现的色彩相关块 */
  chunks: string[]
  gama?: number
}

const COLOR_CHUNKS = new Set(['sRGB', 'iCCP', 'gAMA', 'cHRM'])

export function pngColorProfile(bytes: Uint8Array): StillProfile {
  const raw = Buffer.from(bytes)
  if (raw.length < 8 || raw.readUInt32BE(0) !== 0x89504e47) return { labeled: 'none', chunks: [] }
  const chunks: string[] = []
  let gama: number | undefined
  let hasSrgb = false
  let hasProfile = false
  let at = 8
  while (at + 12 <= raw.length) {
    const len = raw.readUInt32BE(at)
    const type = raw.subarray(at + 4, at + 8).toString('latin1')
    if (COLOR_CHUNKS.has(type)) {
      chunks.push(type)
      if (type === 'sRGB') hasSrgb = true
      if (type === 'iCCP') hasProfile = true
      if (type === 'gAMA') gama = raw.readUInt32BE(at + 8) / 100000
    }
    at += 12 + len
    if (type === 'IEND') break
  }
  if (hasProfile && !hasSrgb) return { labeled: 'other-profile', chunks, ...(gama !== undefined ? { gama } : {}) }
  if (hasSrgb) return { labeled: 'srgb', chunks, ...(gama !== undefined ? { gama } : {}) }
  return { labeled: 'none', chunks, ...(gama !== undefined ? { gama } : {}) }
}

/** 读不出确定 profile 的静帧：明示不支持，不猜。 */
export function assertStillProfileReadable(bytes: Uint8Array): StillProfile {
  const p = pngColorProfile(bytes)
  if (p.labeled === 'other-profile')
    throw new Error(
      'E_STILL_PROFILE_UNKNOWN: embedded iCCP is not the sRGB profile; tag it as sRGB or convert explicitly'
    )
  return p
}

export interface VideoColorTags {
  primaries?: string
  transfer?: string
  space?: string
  range?: string
}

/** 从**码流**读颜色标记（不是读我们传进去的参数）。 */
export async function probeVideoColor(path: string): Promise<VideoColorTags> {
  const r = await runTool('ffprobe', [
    '-hide_banner',
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=color_primaries,color_transfer,color_space,color_range',
    '-of',
    'json',
    path
  ])
  if (r.code !== 0) throw new Error('E_PROBE_COLOR: ffprobe failed: ' + r.stderr.split('\n').slice(-2).join(' | '))
  const stream = (JSON.parse(r.stdout) as { streams?: Array<Record<string, string>> }).streams?.[0] ?? {}
  return {
    ...(stream.color_primaries ? { primaries: stream.color_primaries } : {}),
    ...(stream.color_transfer ? { transfer: stream.color_transfer } : {}),
    ...(stream.color_space ? { space: stream.color_space } : {}),
    ...(stream.color_range ? { range: stream.color_range } : {})
  }
}

/** 视频标签判据：三项照 encodeSpec，range 必须显式 limited（yuv 全片约定）。 */
export function assertVideoColorTags(tags: VideoColorTags, expect: VideoColorTags): void {
  for (const key of ['primaries', 'transfer', 'space', 'range'] as const) {
    const want = expect[key]
    if (want === undefined) continue
    if (tags[key] !== want)
      throw new Error('E_VIDEO_COLOR_TAG: ' + key + ' is ' + String(tags[key]) + ', expected ' + want)
  }
}

export function readFileProfile(path: string): StillProfile {
  return pngColorProfile(readFileSync(path))
}
