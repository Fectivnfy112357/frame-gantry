import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { scanFrames } from '@framegantry/runtime'
import type { FrameStageResult } from '@framegantry/runtime'
import { renderFrames } from '@framegantry/runtime'
import type { BuildArtifact, RenderPlan } from '@framegantry/schema'
import type { RequiredFlag } from '@framegantry/runtime'

export interface RenderOptions {
  root: string
  outDir: string
  workers: number
  envDrift: boolean
  stallGapMs?: number
  totalTimeoutMs?: number
  framesDir?: string
  selfCompare?: boolean
  faultInjection?: { dropFlags: RequiredFlag[] }
  faults?: string[]
  argv: string[]
  /** 调用者提供的访问日志（产品入口；缺省仍是 <outDir>/access.log，宿主不写就 needs-evidence） */
  requestsLogPath?: string
}

export interface RenderStageOutput {
  first: FrameStageResult
  second?: FrameStageResult
  secondHashes?: string[]
  argvUsed: string[]
}

export async function renderArtifact(
  artifact: BuildArtifact,
  plan: RenderPlan,
  opts: RenderOptions
): Promise<RenderStageOutput> {
  const framesDir = opts.framesDir ?? join(opts.outDir, 'frames')
  mkdirSync(framesDir, { recursive: true })
  const first = await renderFrames(artifact, plan, {
    backend: 'chrome-swiftshader',
    workers: opts.workers,
    format: 'png-sequence',
    envDrift: opts.envDrift,
    binPath: join(opts.root, 'node_modules/.bin/hyperframes'),
    framesDir,
    logPath: join(opts.outDir, 'hyperframes.log'),
    requestsLogPath: opts.requestsLogPath ?? join(opts.outDir, 'access.log'),
    argv: opts.argv,
    ...(opts.stallGapMs !== undefined ? { stallGapMs: opts.stallGapMs } : {}),
    ...(opts.totalTimeoutMs !== undefined ? { totalTimeoutMs: opts.totalTimeoutMs } : {}),
    ...(opts.faultInjection ? { faultInjection: opts.faultInjection } : {}),
    ...(opts.faults ? { faults: opts.faults } : {})
  })

  // 第一次渲染被 watchdog kill 或没出帧时，自比对没有比较对象：不再起第二个 browser
  const wantSelfCompare =
    (opts.selfCompare ?? plan.reproStrategy === 'self-compare') && first.killed === null && first.frames.count > 0
  if (!wantSelfCompare) return { first, argvUsed: [] }

  // D8〔建议默认〕：self-compare = 第二次渲染（新 browser 实例），比较文件字节
  const secondDir = join(opts.outDir, 'run-b', 'frames')
  mkdirSync(secondDir, { recursive: true })
  const secondArgv = opts.argv.map((a) => (a.startsWith('--output=') ? '--output=' + secondDir : a))
  const secondRun = await renderFrames(artifact, plan, {
    backend: 'chrome-swiftshader',
    workers: opts.workers,
    format: 'png-sequence',
    envDrift: opts.envDrift,
    binPath: join(opts.root, 'node_modules/.bin/hyperframes'),
    argv: secondArgv,
    framesDir: secondDir,
    logPath: join(opts.outDir, 'run-b', 'hyperframes.log'),
    ...(opts.stallGapMs !== undefined ? { stallGapMs: opts.stallGapMs } : {}),
    ...(opts.totalTimeoutMs !== undefined ? { totalTimeoutMs: opts.totalTimeoutMs } : {})
  })
  const second = scanFrames(secondDir)
  return { first, second: secondRun, secondHashes: second.frameFileSha256 ?? [], argvUsed: [] }
}
