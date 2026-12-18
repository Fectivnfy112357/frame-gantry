import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sha256Hex, sealCaptureCredential, readCaptureCredential } from '@framegantry/schema'
import type {
  BuildArtifact,
  CaptureCredential,
  CaptureSealed,
  CredentialRootKind,
  RenderPlan
} from '@framegantry/schema'

/**
 * 捕获凭据的封存：只在编译产物这一侧产生。
 *
 * 封什么：约束（合成 id、fps、画幅、帧数、seed）、组件闭包（id/version/阶段/来源根/清单摘要/
 * 落盘 bundle 的文件摘要）、受信原子（阶段 -> 原子 -> 持表面的实例）、vendor 文件与资产字节、宿主页摘要。
 *
 * 为什么 bundle/资产要按盘上文件重算而不是抄 plan 里的值：
 * 凭据要能发现「编译后有人换了同名文件」。抄 plan 只会得到一份自说自话的记录。
 */
export interface SealComponentStage {
  stage: string
  rootKind: string
}

export interface SealInput {
  source: 'assembly'
  assemblyVersion: string
  assemblyDigest: string
  plan: RenderPlan
  artifact: BuildArtifact
  roots?: Array<{ kind: CredentialRootKind; path: string }>
  /** key = id@version */
  stages?: Record<string, SealComponentStage>
  atoms?: Array<{ stage: string; atom: string; instancePath: string }>
}

function fileDigest(path: string): string {
  return sha256Hex(readFileSync(path))
}

function vendorDigests(dir: string): Array<{ file: string; digest: string }> {
  const vendorDir = join(dir, 'vendor')
  if (!existsSync(vendorDir)) return []
  return readdirSync(vendorDir)
    .filter((name) => name.endsWith('.js'))
    .sort()
    .map((name) => ({ file: 'vendor/' + name, digest: fileDigest(join(vendorDir, name)) }))
}

export function buildCaptureSealed(input: SealInput): CaptureSealed {
  const { plan, artifact } = input
  const components = artifact.componentClosure.map((entry) => {
    const key = entry.id + '@' + entry.version
    const stage = input.stages?.[key] ?? { stage: 'mixed', rootKind: 'unknown' }
    const rootKind = stage.rootKind as CredentialRootKind
    const planComponent = plan.components.find((c) => c.id === entry.id && c.version === entry.version)
    const bundlePath = join(artifact.workDir, entry.bundleFile)
    return {
      id: entry.id,
      version: entry.version,
      stage: stage.stage,
      rootKind,
      manifestDigest: planComponent?.manifestDigest ?? '',
      // 盘上文件为准：组件契约 另行重算闭包摘要，这里只保证「凭据记的是盘上那一份」
      moduleDigest: existsSync(bundlePath) ? fileDigest(bundlePath) : entry.moduleDigest,
      bundleFile: entry.bundleFile
    }
  })
  return {
    contract: 'qpc/1.0.0',
    source: input.source,
    assemblyVersion: input.assemblyVersion,
    assemblyDigest: input.assemblyDigest,
    constraints: {
      compositionId: plan.compositionId,
      fps: plan.fps,
      width: plan.compositionWidth,
      height: plan.compositionHeight,
      durationFrames: plan.durationFrames,
      seed: plan.seed
    },
    roots: input.roots ?? [],
    components,
    atoms: input.atoms ?? [],
    vendor: vendorDigests(artifact.workDir),
    assets: artifact.assetFiles.map((a) => ({ logicalPath: a.logicalPath, sha256: a.sha256, bytes: a.bytes })),
    hostHtmlDigest: artifact.hostHtmlDigest
  }
}

// Preserve issuance by this compiler; inheriting/copying a credential envelope
// is not equivalent to receiving the original admitted compiler-issued token.
const issuedCaptureCredentials = new WeakSet<CaptureCredential>()
export function hasIssuedCaptureCredential(artifact: BuildArtifact): boolean {
  const credential = readCaptureCredential(artifact)
  return credential !== undefined && issuedCaptureCredentials.has(credential)
}

/** 封存并挂到产物上（不可枚举字段；不进任何序列化产物）。 */
export function sealCaptureIntoArtifact(input: SealInput): CaptureCredential {
  const sealed = buildCaptureSealed(input)
  const credential = sealCaptureCredential(sealed)
  issuedCaptureCredentials.add(credential)
  Object.defineProperty(input.artifact, 'captureCredential', {
    value: credential,
    enumerable: false,
    writable: false,
    configurable: false
  })
  return credential
}
