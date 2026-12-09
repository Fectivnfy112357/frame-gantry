import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RenderFingerprint } from '@framegantry/schema'

/** G22 的 registered-baseline 存储：baseline/<id>/{fingerprint.json, frame-file-hashes.ndjson, meta.json}。 */
export const BASELINE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export interface StoredBaseline {
  id: string
  fingerprint: RenderFingerprint
  frameFileSha256: string[]
}

export function baselineDir(root: string, id: string): string {
  return join(root, 'baseline', id)
}

export function writeBaselineStore(
  root: string,
  id: string,
  fingerprint: RenderFingerprint,
  frameFileSha256: string[]
): string {
  const dir = baselineDir(root, id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'fingerprint.json'), JSON.stringify(fingerprint, null, 2) + '\n')
  writeFileSync(
    join(dir, 'frame-file-hashes.ndjson'),
    frameFileSha256.map((h) => JSON.stringify({ sha256: h })).join('\n') + '\n'
  )
  writeFileSync(
    join(dir, 'meta.json'),
    JSON.stringify({ id, frames: frameFileSha256.length, registeredAt: new Date().toISOString() }, null, 2) + '\n'
  )
  return dir
}

export function readBaselineStore(root: string, id: string): StoredBaseline | null {
  const dir = baselineDir(root, id)
  const fpPath = join(dir, 'fingerprint.json')
  if (!existsSync(fpPath)) return null
  const fingerprint = JSON.parse(readFileSync(fpPath, 'utf8')) as RenderFingerprint
  const ndPath = join(dir, 'frame-file-hashes.ndjson')
  const frameFileSha256 = existsSync(ndPath)
    ? readFileSync(ndPath, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => (JSON.parse(l) as { sha256: string }).sha256)
    : []
  return { id, fingerprint, frameFileSha256 }
}
