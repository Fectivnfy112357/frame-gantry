import { readdirSync, readFileSync, statSync, existsSync, openSync, closeSync, readSync } from 'node:fs'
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

function readHeader(path: string): Buffer {
  const fd = openSync(path, 'r')
  try {
    const header = Buffer.allocUnsafe(24)
    let n = 0
    while (n < header.length) {
      const count = readSync(fd, header, n, header.length - n, n)
      if (!count) throw new Error('E_PNG_TRUNCATED: ' + path)
      n += count
    }
    return header
  } finally {
    closeSync(fd)
  }
}

function pngSize(buf: Buffer, path: string) {
  if (buf.length < 24) throw new Error('E_PNG_TRUNCATED: ' + path)
  if (
    buf.readUInt32BE(0) !== 0x89504e47 ||
    buf.readUInt32BE(4) !== 0x0d0a1a0a ||
    buf.readUInt32BE(8) !== 13 ||
    buf.readUInt32BE(12) !== 0x49484452
  )
    throw new Error('E_PNG_HEADER: ' + path)
  const width = buf.readUInt32BE(16),
    height = buf.readUInt32BE(20)
  if (!width || !height) throw new Error('E_PNG_HEADER: ' + path)
  return { width, height }
}

/** 只依赖 node:fs 的目录扫描（不起浏览器）；帧文件命名约定 frame_%06d.png。 */
export function scanFrameFiles(dir: string): FrameFileRef[] {
  return scan(dir)
}
function scan(dir: string, hashes?: Map<number, string>): FrameFileRef[] {
  if (!existsSync(dir)) return []
  const out: FrameFileRef[] = []
  for (const name of readdirSync(dir)) {
    const m = name.match(/^frame_(\d{6})\.png$/)
    if (!m) continue
    const path = join(dir, name)
    const st = statSync(path)
    const buf = hashes ? readFileSync(path) : readHeader(path)
    const size = pngSize(buf, path)
    hashes?.set(Number(m[1]), sha256Hex(buf))
    out.push({ frame: Number(m[1]), path, bytes: st.size, mtimeMs: st.mtimeMs, width: size.width, height: size.height })
  }
  out.sort((a, b) => a.frame - b.frame)
  return out
}

export function scanFrames(dir: string): FrameSet {
  const hashes = new Map<number, string>()
  const files = scan(dir, hashes)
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
    frameFileSha256: files.map((f) => hashes.get(f.frame)!)
  }
}
