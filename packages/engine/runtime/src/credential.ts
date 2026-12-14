import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { RefuseError, readCaptureCredential, sha256Hex } from '@framegantry/schema'
import type { BuildArtifact, CaptureCredential, CredentialMismatch, RenderPlan } from '@framegantry/schema'

/**
 * 捕获接纳与分片续渲的凭据校验。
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

  // 资产按**多重集**核对，不按 logicalPath 取第一条。
  //
  // 为什么：落盘、URL 与 __renderSdkAssets 的键都已经按 componentId 隔离
  // （assets/<componentId>/<path>、<componentId>#<logicalPath>），但凭据的资产面只存
  // {logicalPath, sha256, bytes}——两个组件声明同一条逻辑路径（比如都写 assets/kart.model.json）
  // 且字节不同时，按 logicalPath 取第一条会把另一条判成「被替换」，整片被拒。
  // 这里改成：每条封存资产必须能匹配到一条同 logicalPath、同 sha、同 bytes 的文件（每条文件只能被认领一次），
  // 再核对盘上字节没变。**没有给封存结构加字段**（那也是 已签的类型）。
  // 错误面只标一次 assets/ 前缀：logicalPath 本身可能就写成 assets/xxx。
  const assetFacet = (logicalPath: string): string =>
    logicalPath.startsWith('assets/') ? logicalPath : 'assets/' + logicalPath
  const claimed = new Set<string>()
  for (const asset of sealed.assets) {
    const candidates = artifact.assetFiles.filter(
      (a) =>
        a.logicalPath === asset.logicalPath &&
        a.sha256 === asset.sha256 &&
        a.bytes === asset.bytes &&
        !claimed.has(a.diskPath)
    )
    const file = candidates[0]
    if (!file) {
      const fallback = artifact.assetFiles.find((a) => a.logicalPath === asset.logicalPath)
      const path = fallback
        ? fallback.diskPath
        : join(artifact.workDir, 'assets', asset.logicalPath.split('/').pop() ?? '')
      const actual = existsSync(path) ? fileDigest(path) : 'MISSING'
      mismatches.push({ facet: assetFacet(asset.logicalPath), expected: asset.sha256, actual })
      continue
    }
    claimed.add(file.diskPath)
    const actual = existsSync(file.diskPath) ? fileDigest(file.diskPath) : 'MISSING'
    if (actual !== asset.sha256) {
      mismatches.push({ facet: assetFacet(asset.logicalPath), expected: asset.sha256, actual })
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
  if (!credential || credential.sealed.source !== 'assembly') {
    throw new RefuseError('E_CAPTURE_CREDENTIAL_ABSENT', {
      what: 'build artifact 上没有捕获凭据',
      why: '凭据是捕获身份的唯一权威；来源不明（不是本仓库 compileAssembly 产出的）产物不能进入捕获',
      alternatives: ['用 compileAssembly 重新产出产物', '不要手工拼 BuildArtifact 或复用旧产物目录']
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
  | 'fresh'
  | 'no-meta'
  | 'unreadable-meta'
  | 'plan-digest'
  | 'credential'
  | 'frames'
  | 'env'
  /** 层集合／页摘要或任一份分层帧对不上（含「这次要分层、旧段没有」） */
  | 'layers'

export interface SegmentMetaLike {
  planDigest?: string
  credentialDigest?: string
  frames?: number
  env?: { chromeVersion?: string; browserPath?: string; gpuModeObserved?: string; captureModeActual?: string }
  renderer?: string
  /** 分段时的层集合与页摘要（图层计划摘要）；没有分层时缺省 */
  layerPlanDigest?: string | null
  /** 每层落盘的帧数（键 = 层标识） */
  layerFrames?: Record<string, number>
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
  device: { chromeVersion: string; browserPath: string; renderer: string }
  layerPlanDigest: string | null
  /** 盘上每层的帧数（只在本层集合内）；缺省视为没有分层产物。 */
  layerPresent?: Record<string, number> | null
  /** 本次绑定要求的层标识；给了就要求盘上/元数据里的键集合与它完全一致。 */
  layerIds?: readonly string[]
}): { reuse: boolean; reason: SegmentReuseReason } {
  const { meta } = input
  if (meta === null) return { reuse: false, reason: 'no-meta' }
  if (typeof meta.planDigest !== 'string') return { reuse: false, reason: 'unreadable-meta' }
  if (meta.planDigest !== input.planDigest) return { reuse: false, reason: 'plan-digest' }
  if (meta.credentialDigest !== input.credentialDigest) return { reuse: false, reason: 'credential' }
  if (meta.frames !== input.frames || input.present !== input.frames) return { reuse: false, reason: 'frames' }
  if (
    !meta.env ||
    !input.device.chromeVersion ||
    !input.device.browserPath ||
    meta.env.chromeVersion !== input.device.chromeVersion ||
    meta.env.browserPath !== input.device.browserPath ||
    meta.env.gpuModeObserved !== 'hardware' ||
    meta.env.captureModeActual !== 'screenshot' ||
    meta.renderer !== input.device.renderer
  )
    return { reuse: false, reason: 'env' }
  // 分层续用：层集合/页摘要必须相同，且每层帧数必须齐——缺一层就等于这一段的层不完整。
  const want = input.layerPlanDigest
  if (want !== meta.layerPlanDigest) return { reuse: false, reason: 'layers' }
  if (want !== null) {
    const present = input.layerPresent ?? {}
    const wantIds = [...(input.layerIds ?? Object.keys(present))].sort()
    if (wantIds.length === 0) return { reuse: false, reason: 'layers' }
    const presentIds = Object.keys(present).sort()
    const metaIds = Object.keys(meta.layerFrames ?? {}).sort()
    // 键集合必须与绑定完全一致：多一层、少一层都不是同一次捕获。
    const sameKeys = (a: readonly string[], b: readonly string[]) =>
      a.length === b.length && a.every((k, i) => k === b[i])
    if (!sameKeys(presentIds, wantIds) || !sameKeys(metaIds, wantIds)) return { reuse: false, reason: 'layers' }
    for (const id of wantIds) {
      if (present[id] !== input.frames) return { reuse: false, reason: 'layers' }
      if (meta.layerFrames?.[id] !== input.frames) return { reuse: false, reason: 'layers' }
    }
  }
  return { reuse: true, reason: 'fresh' }
}

/** 捕获时必须绑定的合成页旗标（唯一产源是 argv.ts 的 --composition=）。 */
export const COMPOSITION_FLAG = '--composition='

/**
 * 捕获要素绑定：`--composition=` 必须指向本产物的 entry。
 *
 * 为什么接纳之后还要查这一条：接纳校验的是「产物内部文件没被换」，
 * 但 `opts.argv` 由调用方传入，换一个 `--composition=` 就能用这份凭据去捕获任意页面。
 * 凭据是捕获身份的唯一权威，所以「抓哪一页」不能由调用方在接纳之后重写。
 */
export function assertCaptureArgv(
  artifact: BuildArtifact,
  argv: readonly string[],
  /**
   * 产物绑定的**分层合成页**。它们与整片页同属这份产物（同一批脚本/资产/主题），
   * 只是「显示哪一层」不同；不在这个白名单里的页面仍然被拒绝。
   */
  layerCompositions: readonly string[] = []
): void {
  // 查**全部** `--composition=`：只看第一处在「宿主取最后一次」时就是一条旁路。
  const flags = argv.filter((a) => a.startsWith(COMPOSITION_FLAG))
  if (flags.length === 0) {
    throw new RefuseError('E_CAPTURE_COMPOSITION_UNBOUND', {
      what: 'argv 里没有 ' + COMPOSITION_FLAG + '，无法把这次捕获绑到产物',
      why: '没有 --composition= 时宿主抓哪一页不由产物决定，凭据也就失去约束力',
      alternatives: ['用 buildHyperframesArgv({ compositionFile: artifact.entry, ... }) 生成 argv']
    })
  }
  const allowed = new Set<string>([resolve(artifact.entry), ...layerCompositions.map((p) => resolve(p))])
  for (const [i, flag] of flags.entries()) {
    const target = resolve(flag.slice(COMPOSITION_FLAG.length))
    if (!allowed.has(target)) {
      throw new RefuseError('E_CAPTURE_COMPOSITION_MISMATCH', {
        what: 'argv 第 ' + (i + 1) + ' 个合成页与产物不符：' + target,
        why: '凭据绑定的是编译产物那一页；用同一份凭据抓别的页面会让下游把它当成该闭包的捕获',
        alternatives: ['把 --composition 全部指回 ' + artifact.entry + ' 或该产物绑定的分层页']
      })
    }
  }
}
