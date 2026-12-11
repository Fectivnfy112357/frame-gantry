import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { RefuseError, readCaptureCredential, sha256Hex } from '@framegantry/schema'
import type { BuildArtifact, CaptureCredential, CredentialMismatch, RenderPlan } from '@framegantry/schema'

/**
 * 捕获接纳与分片续渲的凭据校验（QP2-03，runtime 侧）。
 *
 * 权威在编译产物：runtime 只做两件事——
 *  1 接纳（admitCapture）：凭据必须存在，且盘上能重算的每一面都要与凭据一致；
 *  2 分片（segmentReuseVerdict）：段元数据里记的凭据摘要必须与本次凭据相同，否则不续用。
 *
 * 为什么接纳失败要抛而不是记一条 verdict：凭据不符时「捕获什么」根本不成立，
 * 出一个 0 帧或旧帧的结果会被下游当成一次正常渲染。抛错 = 终止这次输出，
 * 且 force/waiver 这类门禁侧的放行对它无效（它不是 GateVerdict）。
 */

function fileDigest(path: string): string {
  return sha256Hex(readFileSync(path))
}

function vendorFiles(workDir: string): string[] {
  const dir = join(workDir, 'vendor')
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => name.endsWith('.js'))
    .map((name) => 'vendor/' + name)
    .sort()
}

export interface CaptureRecompute {
  mismatches: CredentialMismatch[]
  /** 盘上多出、凭据里没有的 vendor 文件（外部新 vendor 混入的直接证据） */
  unexpectedVendor: string[]
}

/** 只重算盘上能重算的面：约束、组件 bundle、vendor、资产字节、宿主页。 */
export function recomputeCaptureFacets(
  artifact: BuildArtifact,
  plan: RenderPlan,
  credential: CaptureCredential
): CaptureRecompute {
  const sealed = credential.sealed
  const mismatches: CredentialMismatch[] = []
  const compare = (facet: string, expected: unknown, actual: unknown) => {
    const left = sha256Hex(JSON.stringify(expected))
    const right = sha256Hex(JSON.stringify(actual))
    if (left !== right) mismatches.push({ facet, expected: left, actual: right })
  }

  compare(
    'constraints',
    {
      compositionId: sealed.constraints.compositionId,
      fps: sealed.constraints.fps,
      width: sealed.constraints.width,
      height: sealed.constraints.height,
      durationFrames: sealed.constraints.durationFrames,
      seed: sealed.constraints.seed
    },
    {
      compositionId: plan.compositionId,
      fps: plan.fps,
      width: plan.compositionWidth,
      height: plan.compositionHeight,
      durationFrames: plan.durationFrames,
      seed: plan.seed
    }
  )

  for (const component of sealed.components) {
    const bundlePath = join(artifact.workDir, component.bundleFile)
    if (!existsSync(bundlePath)) {
      mismatches.push({
        facet: 'components/' + component.id + '@' + component.version,
        expected: component.moduleDigest,
        actual: 'MISSING:' + component.bundleFile
      })
      continue
    }
    const actualDigest = fileDigest(bundlePath)
    if (actualDigest !== component.moduleDigest) {
      mismatches.push({
        facet: 'components/' + component.id + '@' + component.version,
        expected: component.moduleDigest,
        actual: actualDigest
      })
    }
  }

  const sealedVendor = sealed.vendor.map((v) => v.file).sort()
  const onDisk = vendorFiles(artifact.workDir)
  const unexpectedVendor = onDisk.filter((f) => !sealedVendor.includes(f))
  if (unexpectedVendor.length > 0) {
    mismatches.push({ facet: 'vendor', expected: sealedVendor.join(','), actual: onDisk.join(',') })
  }
  for (const v of sealed.vendor) {
    const path = join(artifact.workDir, v.file)
    const actual = existsSync(path) ? fileDigest(path) : 'MISSING'
    if (actual !== v.digest) mismatches.push({ facet: 'vendor/' + v.file, expected: v.digest, actual })
  }

  for (const asset of sealed.assets) {
    const file = artifact.assetFiles.find((a) => a.logicalPath === asset.logicalPath)
    const path = file ? file.diskPath : join(artifact.workDir, 'assets', asset.logicalPath.split('/').pop() ?? '')
    const actual = existsSync(path) ? fileDigest(path) : 'MISSING'
    if (actual !== asset.sha256) {
      mismatches.push({ facet: 'assets/' + asset.logicalPath, expected: asset.sha256, actual })
    }
  }

  const htmlDigest = existsSync(artifact.entry) ? fileDigest(artifact.entry) : 'MISSING'
  if (htmlDigest !== sealed.hostHtmlDigest) {
    mismatches.push({ facet: 'hostHtmlDigest', expected: sealed.hostHtmlDigest, actual: htmlDigest })
  }

  return { mismatches, unexpectedVendor }
}

/** 接纳：没有凭据即拒绝；有凭据但盘上对不上也拒绝。返回凭据供调用方记进段元数据。 */
export function admitCapture(artifact: BuildArtifact, plan: RenderPlan): CaptureCredential {
  const credential = readCaptureCredential(artifact)
  if (!credential) {
    throw new RefuseError('E_CAPTURE_CREDENTIAL_ABSENT', {
      what: 'build artifact 上没有捕获凭据',
      why: '凭据是捕获身份的唯一权威；来源不明（不是本仓库 compile 产出的）产物不能进入捕获',
      alternatives: ['用 compile/compileAssembly 重新产出产物', '不要手工拼 BuildArtifact 或复用旧产物目录']
    })
  }
  const recomputed = recomputeCaptureFacets(artifact, plan, credential)
  if (recomputed.mismatches.length > 0) {
    const detail = recomputed.mismatches
      .slice(0, 4)
      .map((m) => m.facet + ' expected=' + m.expected.slice(0, 12) + ' actual=' + String(m.actual).slice(0, 12))
      .join('; ')
    throw new RefuseError('E_CAPTURE_CREDENTIAL_MISMATCH', {
      what: '捕获凭据与盘上产物不符（' + recomputed.mismatches.length + ' 面）：' + detail,
      why: '编译后被替换的 bundle/vendor/资产/宿主页会改变画面，不能按旧身份继续捕获；也不能被 force/waiver 放行',
      alternatives: ['重新编译（compile 或 compileAssembly）后再捕获']
    })
  }
  return credential
}

export type SegmentReuseReason =
  'fresh' | 'no-meta' | 'unreadable-meta' | 'plan-digest' | 'credential' | 'frames' | 'env'

export interface SegmentMetaLike {
  planDigest?: string
  credentialDigest?: string
  frames?: number
  env?: unknown
}

/**
 * 分片续用判据（纯函数，便于单测）：凭据摘要、计划摘要、帧数、环境观测四者全符才续用。
 * 缺凭据摘要 = 旧版段元数据：不续用（重渲同一段，而不是把来历不明的帧当成功）。
 */
export function segmentReuseVerdict(input: {
  meta: SegmentMetaLike | null
  planDigest: string
  credentialDigest: string
  frames: number
  present: number
}): { reuse: boolean; reason: SegmentReuseReason } {
  const { meta } = input
  if (meta === null) return { reuse: false, reason: 'no-meta' }
  if (typeof meta.planDigest !== 'string') return { reuse: false, reason: 'unreadable-meta' }
  if (meta.planDigest !== input.planDigest) return { reuse: false, reason: 'plan-digest' }
  if (meta.credentialDigest !== input.credentialDigest) return { reuse: false, reason: 'credential' }
  if (meta.frames !== input.frames || input.present !== input.frames) return { reuse: false, reason: 'frames' }
  if (meta.env === undefined) return { reuse: false, reason: 'env' }
  return { reuse: true, reason: 'fresh' }
}
