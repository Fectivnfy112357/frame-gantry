import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { sha256Hex } from '@framegantry/schema'
import type { FrameSet } from '@framegantry/schema'

export interface FrameFileRef {
  frame: number
  path: string
  bytes: number
  mtimeMs: number
  width: number
  height: number
}

function pngSize(buf: Buffer): { width: number; height: number } {
  // PNG IHDR：宽高在第 16/20 字节
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

/** 只依赖 node:fs 的目录扫描（不起浏览器）；帧文件命名约定 frame_%06d.png。 */
export function scanFrameFiles(dir: string): FrameFileRef[] {
  if (!existsSync(dir)) return []
  const out: FrameFileRef[] = []
  for (const name of readdirSync(dir)) {
    const m = name.match(/^frame_(\d{6})\.png$/)
    if (!m) continue
    const path = join(dir, name)
    const st = statSync(path)
    const buf = readFileSync(path)
    const size = pngSize(buf)
    out.push({ frame: Number(m[1]), path, bytes: st.size, mtimeMs: st.mtimeMs, width: size.width, height: size.height })
  }
  out.sort((a, b) => a.frame - b.frame)
  return out
}

export function scanFrames(dir: string): FrameSet {
  const files = scanFrameFiles(dir)
  const first = files[0]?.frame ?? 0
  const last = files[files.length - 1]?.frame ?? 0
  const gaps: number[] = []
  for (let i = 1; i < files.length; i++) {
    const prev = files[i - 1] as FrameFileRef
    const cur = files[i] as FrameFileRef
    for (let f = prev.frame + 1; f < cur.frame; f++) gaps.push(f)
  }
  return {
    dir,
    count: files.length,
    sizes: files.map((f) => ({ frame: f.frame, width: f.width, height: f.height })),
    naming: { pattern: 'frame_%06d.png', first, last, gaps },
    frameFileSha256: files.map((f) => sha256Hex(readFileSync(f.path)))
  }
}
