import { readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'

export interface FrameRef {
  frame: number
  path: string
}

/** 顺序只读帧源（架构 9.4）：只暴露一次迭代，二次消费抛错。 */
export function openFrameSource(dir: string): { frames: FrameRef[]; consume: () => FrameRef[] } {
  if (!existsSync(dir)) return { frames: [], consume: () => [] }
  const frames: FrameRef[] = readdirSync(dir)
    .map((n) => {
      const m = n.match(/^frame_(\d{6})\.png$/)
      return m ? { frame: Number(m[1]), path: join(dir, n) } : null
    })
    .filter((x): x is FrameRef => x !== null)
    .sort((a, b) => a.frame - b.frame)
  let consumed = false
  return {
    frames,
    consume: () => {
      if (consumed) throw new Error('E_RESCAN: frame source consumed twice')
      consumed = true
      return frames
    }
  }
}
