import { run } from './run.ts'
import type { RunOptions, RunOutcome } from './run.ts'
import { RefuseError } from '@framegantry/schema/internal/errors'

/** F3（拒绝执行）走退出码 11；其余交给 run。 */
export async function refuseOrRun(input: unknown, opts: RunOptions): Promise<RunOutcome> {
  try {
    return await run(input, opts)
  } catch (err) {
    if (err instanceof RefuseError) throw err
    throw err
  }
}
