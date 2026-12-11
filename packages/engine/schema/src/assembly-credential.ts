/**
 * 捕获凭据（QP2-03）：编译产物一侧的**捕获身份**，runtime 在接纳/恢复/分片时验它。
 *
 * 它回答的问题只有一个：这次要捕获的东西，是编译时确实被核验过的那一份吗？
 *  - 是：能出片（凭据本身的成立不依赖 QP4 的结构记录）；
 *  - 否或缺失：拒绝，不起浏览器，不产生「看起来像成功」的半片。
 *
 * 它不是：请求指纹（fingerprint）、不是 QP4 的结构记录、不是门禁裁决、不是对外契约。
 * QP4 记录可以引用这里的 digest，但**不能**反向授权或改写凭据。
 */
import { digestOf } from './digest.ts'
import type { BuildArtifact } from './artifact.ts'

export const CAPTURE_CREDENTIAL_CONTRACT = 'qpc/1.0.0'

/** 私有 brand：调用者构造不出「通过校验的」凭据（与 BuildArtifact 同一手法）。 */
export const captureCredentialBrand: unique symbol = Symbol.for('framegantry.CaptureCredential')

/**
 * 组件根来源。'unknown' = 生产 compile 只拿到 componentDirs，不追踪根的来源；
 * 候选装配由解析器给出确切来源。缺这一项会让生产凭据编造一个根来源。
 */
export type CredentialRootKind = 'project' | 'packaged' | 'extra' | 'fixture' | 'unknown'

export interface CaptureConstraints {
  compositionId: string
  fps: number
  width: number
  height: number
  durationFrames: number
  seed: number
}

export interface CaptureSealed {
  contract: string
  /** 'assembly' 或 'project'（生产 compile）；写进凭据而不是靠调用方自报 */
  source: string
  assemblyVersion: string
  assemblyDigest: string
  constraints: CaptureConstraints
  roots: Array<{ kind: CredentialRootKind; path: string }>
  components: Array<{
    id: string
    version: string
    stage: string
    rootKind: CredentialRootKind
    manifestDigest: string
    moduleDigest: string
    bundleFile: string
  }>
  atoms: Array<{ stage: string; atom: string; instancePath: string }>
  vendor: Array<{ file: string; digest: string }>
  assets: Array<{ logicalPath: string; sha256: string; bytes: number }>
  hostHtmlDigest: string
}

export interface CaptureCredential {
  readonly [captureCredentialBrand]: true
  readonly contract: string
  readonly digest: string
  readonly sealed: CaptureSealed
}

function sortSealed(sealed: CaptureSealed): CaptureSealed {
  const by = <T>(list: T[], key: (x: T) => string): T[] =>
    [...list].sort((a, b) => {
      const ka = key(a)
      const kb = key(b)
      return ka < kb ? -1 : ka > kb ? 1 : 0
    })
  return {
    ...sealed,
    roots: by(sealed.roots, (r) => r.kind + '|' + r.path),
    components: by(sealed.components, (c) => c.id + '@' + c.version),
    atoms: by(sealed.atoms, (a) => a.stage + '|' + a.instancePath),
    vendor: by(sealed.vendor, (v) => v.file),
    assets: by(sealed.assets, (a) => a.logicalPath)
  }
}

/** 封存摘要的唯一算法：规范化（排序）后整体 hash。两边都走它，避免「各算一份」。 */
export function captureSealedDigest(sealed: CaptureSealed): string {
  return digestOf(sortSealed(sealed))
}

export function sealCaptureCredential(sealed: CaptureSealed): CaptureCredential {
  const normalized = sortSealed(sealed)
  const credential = {
    [captureCredentialBrand]: true as const,
    contract: CAPTURE_CREDENTIAL_CONTRACT,
    digest: digestOf(normalized),
    sealed: normalized
  }
  return Object.freeze(credential) as CaptureCredential
}

/**
 * 把凭据挂到产物上：**不可枚举**，因此任何 JSON 序列化（run-manifest / fingerprint / 报告）
 * 都不会多出字段；它不是对外契约，只供 runtime 在接纳时读。
 */
export function attachCaptureCredential(artifact: BuildArtifact, credential: CaptureCredential): void {
  Object.defineProperty(artifact, 'captureCredential', {
    value: credential,
    enumerable: false,
    writable: false,
    configurable: false
  })
}

export function readCaptureCredential(artifact: BuildArtifact): CaptureCredential | undefined {
  const value = (artifact as unknown as { captureCredential?: CaptureCredential }).captureCredential
  if (!value || value[captureCredentialBrand] !== true) return undefined
  return value
}

export interface CredentialMismatch {
  facet: string
  expected: string
  actual: string
}

/**
 * 逐面比对：不只说「摘要不符」。需要知道**哪一面**不符，才能判是重新编译还是拒绝。
 * 比较的是规范化后的稳定序列化串，所以顺序差异不会被当成不一致。
 */
export function compareCaptureSealed(
  expected: CaptureSealed,
  actual: CaptureSealed,
  only?: ReadonlyArray<keyof CaptureSealed>
): CredentialMismatch[] {
  const a = sortSealed(expected)
  const b = sortSealed(actual)
  const facets: Array<keyof CaptureSealed> = only
    ? [...only]
    : [
        'contract',
        'source',
        'assemblyVersion',
        'assemblyDigest',
        'constraints',
        'roots',
        'components',
        'atoms',
        'vendor',
        'assets',
        'hostHtmlDigest'
      ]
  const out: CredentialMismatch[] = []
  for (const facet of facets) {
    const left = digestOf(a[facet])
    const right = digestOf(b[facet])
    if (left !== right) out.push({ facet, expected: left, actual: right })
  }
  return out
}

export interface CaptureVerifyResult {
  ok: boolean
  mismatches: CredentialMismatch[]
}

/**
 * 纯函数校验：凭据的 sealed 与「现在盘上/计划里实际是什么」逐面比。
 *
 * only 是**可重算**的那几面：runtime 只能重算盘上的东西（约束、组件 bundle、vendor、资产、宿主页），
 * 声明侧的 roots/atoms/stage/assemblyDigest 在编译期已经核过、且不随运行变化，
 * 把它们列进来只会变成「凭据自己跟自己比」。
 */
export function verifyCaptureCredential(
  credential: CaptureCredential,
  actual: CaptureSealed,
  only?: ReadonlyArray<keyof CaptureSealed>
): CaptureVerifyResult {
  const mismatches = compareCaptureSealed(credential.sealed, actual, only)
  return { ok: mismatches.length === 0, mismatches }
}
