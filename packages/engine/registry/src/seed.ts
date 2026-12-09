import { createHash } from 'node:crypto'
import type { InstancePath } from '@framegantry/schema'

/** 架构 5.6：instanceSeed 只由 projectSeed + instancePath 派生，不依赖实例序号。 */
export function deriveInstanceSeed(projectSeed: number, path: InstancePath): number {
  const h = createHash('sha256')
    .update(String(projectSeed) + ':' + path)
    .digest()
  return h.readUInt32BE(0)
}
