import { createHash } from 'node:crypto'
import { createReadStream, linkSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The final filename is the commit point. Readers can find the immutable
 * success receipt by hashing its bytes; abandoned attempts never replace it. */
export async function commitAssemblyFilm(
  outDir: string,
  staged: string,
  receipt: { frames: number; fps: number; audio: boolean }
): Promise<{ file: string; sha256: string }> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(staged)) hash.update(chunk)
  const sha256 = hash.digest('hex')
  const evidence = join(outDir, '.delivery-success')
  const stagedReceipt = staged + '.json'
  mkdirSync(evidence, { recursive: true })
  writeFileSync(stagedReceipt, JSON.stringify({ sha256, ...receipt }, null, 2) + '\n')
  try {
    linkSync(stagedReceipt, join(evidence, sha256 + '.json'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  const file = join(outDir, 'out.mp4')
  renameSync(staged, file)
  return { file, sha256 }
}
