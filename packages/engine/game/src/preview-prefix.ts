import type { InputState } from './input.ts'

export type PreviewPrefix = {
  ticks: number
  script: readonly (InputState & { frame: number })[]
}

export function readPreviewPrefix(bytes: string, identity: string, frames: number): PreviewPrefix {
  if (bytes.length > 1024 + frames * 128) throw new Error('E_PREVIEW_PREFIX: recording exceeds its frame window')
  const record = JSON.parse(bytes)
  if (
    !record ||
    record.format !== 'framegantry-local-preview-prefix/2' ||
    record.identity !== identity ||
    !Number.isSafeInteger(record.ticks) ||
    record.ticks < 0 ||
    record.ticks > frames ||
    !Array.isArray(record.script) ||
    record.script.length > record.ticks
  )
    throw new Error('E_PREVIEW_PREFIX: incompatible preview or frame window')
  let previous = -1
  const script: (InputState & { frame: number })[] = []
  for (const key of record.script) {
    if (
      !key ||
      !Number.isSafeInteger(key.frame) ||
      key.frame <= previous ||
      key.frame >= record.ticks ||
      typeof key.left !== 'boolean' ||
      typeof key.right !== 'boolean' ||
      typeof key.jump !== 'boolean'
    )
      throw new Error('E_PREVIEW_PREFIX: invalid adopted input')
    previous = key.frame
    script.push({ frame: key.frame, left: key.left, right: key.right, jump: key.jump })
  }
  return { ticks: record.ticks, script }
}
