import { appendFileSync, linkSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { sha256Hex } from '@framegantry/schema'
import { identifyFile } from '@framegantry/postprocess'

export type ArrayRef = { sha256: string; bytes: number; type: 'f32' | 'u32'; length: number; endian: 'le' }
type SurfaceRefs = { position: ArrayRef; normal: ArrayRef; index: ArrayRef | null }
type Recorded = { reads?: { rays?: { surfaces?: SurfaceRefs[] }[] }[] }
function blobPath(path: string, hash: string) {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw Error('E_CAPTURE_BINARY_DIGEST')
  return join(dirname(dirname(path)), 'arrays', hash + '.bin')
}
function checkRef(ref: ArrayRef, type: string) {
  if (
    ref?.type !== type ||
    ref.endian !== 'le' ||
    !Number.isSafeInteger(ref.bytes) ||
    !Number.isSafeInteger(ref.length) ||
    ref.length < 1 ||
    ref.length % 3 !== 0 ||
    ref.bytes !== 4 * ref.length
  )
    throw Error('E_CAPTURE_BINARY_FORMAT')
}
export function readArray(path: string, ref: ArrayRef) {
  const bytes = readFileSync(blobPath(path, ref.sha256))
  if (bytes.length !== ref.bytes || sha256Hex(bytes) !== ref.sha256) throw Error('E_CAPTURE_BINARY_DAMAGED: ' + path)
  return bytes
}

// 一次只接收一个数组。成功封尾才发布，尝试失败保留其独占的未完成文件。
export function binaryReceiver(path: string, verify: boolean) {
  const stored = new Map<string, number>()
  const incoming = new Set<string>()
  let pending:
    { hash: string; chunks: number; bytes: number; digest: ReturnType<typeof createHash>; file: string } | undefined
  function invalid(): never {
    throw Error('E_CAPTURE_BINARY: ' + path)
  }
  return {
    receive(fields: string[]) {
      const [, action, hash, count, data] = fields
      if (fields.length !== 5 || !hash || !data || stored.has(hash)) return invalid()
      const output = blobPath(path, hash)
      if (action === 'blob' && !pending)
        pending = {
          hash,
          chunks: 0,
          bytes: 0,
          digest: createHash('sha256'),
          file: join(dirname(path), hash + '.partial')
        }
      if (!pending || pending.hash !== hash || count !== String(pending.chunks)) return invalid()
      if (action === 'blob') {
        const bytes = Buffer.from(data, 'base64')
        if (!bytes.length || bytes.toString('base64') !== data) invalid()
        pending.bytes += bytes.length
        if (!Number.isSafeInteger(pending.bytes)) invalid()
        pending.digest.update(bytes)
        if (!verify) appendFileSync(pending.file, bytes, { flag: pending.chunks ? 'a' : 'wx' })
        pending.chunks++
        return
      }
      if (action !== 'sealed' || data !== String(pending.bytes) || pending.digest.digest('hex') !== hash) invalid()
      if (!verify) {
        mkdirSync(dirname(output), { recursive: true })
        try {
          linkSync(pending.file, output)
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
        }
        rmSync(pending.file)
      }
      const file = identifyFile(output)
      if (file.bytes !== pending.bytes || file.sha256 !== hash) invalid()
      stored.set(hash, pending.bytes)
      incoming.add(hash)
      pending = undefined
    },
    complete(observation: Recorded | null) {
      if (pending) invalid()
      for (const read of observation?.reads ?? [])
        for (const ray of read.rays ?? [])
          for (const s of ray.surfaces ?? []) {
            checkRef(s.position, 'f32')
            checkRef(s.normal, 'f32')
            if (s.index !== null) checkRef(s.index, 'u32')
            if (s.position.length !== s.normal.length) invalid()
            for (const ref of [s.position, s.normal, s.index]) {
              if (!ref) continue
              if (stored.get(ref.sha256) !== ref.bytes) invalid()
              incoming.delete(ref.sha256)
            }
          }
      if (incoming.size) invalid()
    }
  }
}
