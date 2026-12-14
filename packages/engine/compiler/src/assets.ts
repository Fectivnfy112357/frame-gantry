import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { RefuseError, sha256Hex, variantsSchema, type VariantBearingDoc } from '@framegantry/schema'
import { assertAssetUsable } from './asset-support.ts'
import type { AssetFile, AssetKind, RenderPlan } from '@framegantry/schema'

/**
 * 编译期资产管线。
 *
 * 落盘与寻址：
 *   编译期：manifest.assets[] → workDir/assets/<componentId>/<relativePath>（保留子目录）
 *   运行期：ctx.asset(logicalPath) → 同一份 URL（组件不拼路径、不写绝对路径、不写外网 URL）
 *
 * 三条判据：内容寻址优先（同一 sha256 只落一份）、相对路径保留（.gltf + .bin + 贴图不 404）、
 * 失败不静默（缺失/哈希不符/尺寸不符都在渲染前阻断，不允许「少一张贴图渲染成白模」）。
 */
export interface PlannedAsset {
  variantDoc?: VariantBearingDoc
  componentId: string
  /** manifest 里写的相对路径（例如 assets/model.glb），同时是 引用闭包 的声明键 */
  logicalPath: string
  kind: AssetKind
  required: boolean
  /** 组件目录里的真实源文件 */
  sourcePath: string
  /** 落盘位置（workDir 内） */
  diskPath: string
  /** 页面可用的相对 URL（./assets/<componentId>/<logicalPath>） */
  url: string
  sha256: string
  bytes: number
}

function refuse(code: string, what: string, why: string, alternatives: string[]): never {
  throw new RefuseError(code, { what, why, alternatives })
}

/**
 * 规划并校验资产：只读磁盘、不写任何东西。
 * 校验失败直接 RefuseError —— 缺资产的渲染「成功」是本仓一直在拦的静默失败。
 */
export function planAssets(
  plan: RenderPlan,
  componentDirs: Record<string, string> | Map<string, string>
): PlannedAsset[] {
  const dirOf = (id: string): string | undefined =>
    componentDirs instanceof Map ? componentDirs.get(id) : componentDirs[id]
  const out: PlannedAsset[] = []
  for (const a of plan.assets) {
    const dir = dirOf(a.componentId)
    if (!dir) {
      refuse(
        'E_ASSET_COMPONENT_UNKNOWN',
        'componentDir for ' + a.componentId,
        'the component directory is not in scope',
        ['pass componentDirs for every component that declares assets']
      )
    }
    const sourcePath = join(dir as string, a.logicalPath)
    if (!existsSync(sourcePath)) {
      refuse(
        'E_ASSET_MISSING',
        a.componentId + ':' + a.logicalPath,
        'declared in manifest.assets[] but not on disk (' + sourcePath + ')',
        ['restore the file', 'remove the asset from manifest.assets[] and stop referencing it']
      )
    }
    const buf = readFileSync(sourcePath)
    const actualSha = sha256Hex(buf)
    if (actualSha !== a.sha256) {
      refuse(
        'E_ASSET_DIGEST',
        a.componentId + ':' + a.logicalPath,
        'sha256 ' + actualSha.slice(0, 12) + ' != declared ' + a.sha256.slice(0, 12),
        ['restore the original asset', 'bump the component version with the new sha256']
      )
    }
    const actualBytes = statSync(sourcePath).size
    if (actualBytes !== a.bytes) {
      refuse('E_ASSET_BYTES', a.componentId + ':' + a.logicalPath, 'bytes ' + actualBytes + ' != declared ' + a.bytes, [
        'restore the original asset',
        'update the declared byte count'
      ])
    }
    // 支持表与脚本判据：不支持的 kind / 带脚本的数据资产在这里就拒，不等到浏览器执行
    assertAssetUsable({ kind: a.kind, logicalPath: a.logicalPath, bytes: buf })
    let variantDoc: VariantBearingDoc | undefined
    if (['model-doc', 'scene', 'character', 'timeline', 'camera-plan', 'animation'].includes(a.kind)) {
      let doc
      try {
        doc = JSON.parse(buf.toString('utf8'))
      } catch (error) {
        refuse('E_ASSET_DOCUMENT', a.logicalPath, String(error), ['supply a JSON document'])
      }
      const variants = variantsSchema.safeParse(doc?.variants === undefined ? {} : doc.variants)
      if (!variants.success)
        refuse('E_ASSET_DOCUMENT', a.logicalPath, variants.error.message, ['correct the variant options and selection'])
      variantDoc = { kind: a.kind, id: doc?.id, variants: variants.data }
    }
    out.push({
      ...(variantDoc ? { variantDoc } : {}),
      componentId: a.componentId,
      logicalPath: a.logicalPath,
      kind: a.kind,
      required: a.required,
      sourcePath,
      diskPath: join('assets', a.componentId, a.logicalPath),
      url: './assets/' + a.componentId + '/' + a.logicalPath,
      sha256: a.sha256,
      bytes: a.bytes
    })
  }
  return out
}

/**
 * 复制并返回构建产物的实际清单。同一 sha256 只落一份：后出现的引用拿到先落盘那一份的 URL。
 * 返回的 assetFiles 只列真实存在的文件（每份内容一条）。
 */
export function copyAssets(workDir: string, planned: PlannedAsset[]): AssetFile[] {
  const bySha = new Map<string, PlannedAsset>()
  const files: AssetFile[] = []
  for (const a of planned) {
    const seen = bySha.get(a.sha256)
    if (seen) {
      a.diskPath = seen.diskPath
      a.url = seen.url
      continue
    }
    const target = join(workDir, a.diskPath)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(a.sourcePath, target)
    const file: AssetFile = {
      logicalPath: a.logicalPath,
      diskPath: target,
      sha256: a.sha256,
      bytes: a.bytes
    }
    bySha.set(a.sha256, { ...a })
    files.push(file)
  }
  return files
}

/** 资产映射的键：<componentId>#<logicalPath>（与 ctx.asset 的解析同一形状）。 */
export function assetKey(componentId: string, logicalPath: string): string {
  return componentId + '#' + logicalPath
}

/**
 * 静态可解析的资产映射（写进入口 HTML，不是一串 JSON 字符串）：
 * 每个键值一条赋值语句，门禁遍历时能逐个读到，纯字符串正则下不可见的那种写法被排除。
 */
export function assetMapOf(planned: PlannedAsset[]): Record<string, string> {
  const map: Record<string, string> = {}
  for (const a of planned) map[assetKey(a.componentId, a.logicalPath)] = a.url
  return map
}

/** 只覆盖 required 资产（不是整份清单预加载——那正是既有违规夹具判的东西）。 */
export function requiredAssetUrls(planned: PlannedAsset[]): string[] {
  return planned.filter((a) => a.required).map((a) => a.url)
}
