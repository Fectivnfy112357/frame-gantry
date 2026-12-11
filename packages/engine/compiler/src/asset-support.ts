import type { AssetKind } from '@framegantry/schema'
import { RefuseError } from '@framegantry/schema'

/**
 * 素材支持表与拒绝口径（QP3-05 的最小范围）。
 *
 * U-A（首版真实素材与字体范围及许可）未到之前，这里**不承诺**首版素材能力：
 * 表里能写的是「当前按什么口径解读这份字节」，写不了的是「这些素材已获准随包分发」。
 * 所以：
 *  - 方向：kind → 允许的扩展名 + 解读模式（loaded／data-only／undeclared）；
 *  - 拒绝：可执行内容（脚本、自定义 loader、需要扩展的运行入口）在加载前就拒；
 *  - 许可：单独一步（`assertDistributable`），不混进「能不能读」。
 *
 * 「data-only」不是降级：矢量、场景、模型、时间线、相机计划在本版本里只能被
 * 当作数据解释，不能带脚本、自定义 loader 或运行入口。
 */
export type AssetMode = 'loaded' | 'data-only' | 'undeclared'

export interface AssetSupportEntry {
  mode: AssetMode
  extensions: string[]
  reason: string
  /**
   * undeclared 是否构成硬拒绝。
   * font：kind 明确、范围待 U-A → 拒绝（不静默按支持处理）。
   * other：kind 未分类，只适用通用判据（哈希/大小/脚本），拒绝会与 schema 的合法枚举冲突。
   */
  requiresDeclaration: boolean
}

export const ASSET_SUPPORT: Readonly<Record<AssetKind, AssetSupportEntry>> = {
  model: {
    mode: 'data-only',
    extensions: ['.glb', '.gltf'],
    reason: 'glTF data only: no scripts, no custom loaders',
    requiresDeclaration: false
  },
  scene: { mode: 'data-only', extensions: ['.json'], reason: 'scene description is data', requiresDeclaration: false },
  'model-doc': {
    mode: 'data-only',
    extensions: ['.json'],
    reason: 'model description is data',
    requiresDeclaration: false
  },
  texture: {
    mode: 'loaded',
    extensions: ['.png', '.jpg', '.jpeg', '.webp'],
    reason: 'raster texture',
    requiresDeclaration: false
  },
  environment: {
    mode: 'loaded',
    extensions: ['.hdr', '.exr'],
    reason: 'image-based lighting data',
    requiresDeclaration: false
  },
  font: {
    mode: 'undeclared',
    extensions: ['.ttf', '.otf', '.woff', '.woff2'],
    reason: 'first-release font scope and licence await U-A; metric fixtures are not real glyph support',
    requiresDeclaration: true
  },
  animation: { mode: 'data-only', extensions: ['.json'], reason: 'keyframe data', requiresDeclaration: false },
  audio: {
    mode: 'loaded',
    extensions: ['.wav', '.mp3', '.m4a', '.aac', '.ogg', '.flac'],
    reason: 'audio track',
    requiresDeclaration: false
  },
  character: {
    mode: 'data-only',
    extensions: ['.json'],
    reason: 'character description is data',
    requiresDeclaration: false
  },
  timeline: {
    mode: 'data-only',
    extensions: ['.json'],
    reason: 'timeline description is data',
    requiresDeclaration: false
  },
  'camera-plan': {
    mode: 'data-only',
    extensions: ['.json'],
    reason: 'camera plan is data',
    requiresDeclaration: false
  },
  palette: { mode: 'data-only', extensions: ['.json'], reason: 'palette table is data', requiresDeclaration: false },
  other: {
    mode: 'undeclared',
    extensions: [],
    reason: 'not classified in v1; only the generic checks apply',
    requiresDeclaration: false
  }
}

export interface AssetShape {
  kind: AssetKind
  logicalPath: string
  bytes: Uint8Array
}

export interface AssetClassification {
  status: 'supported' | 'limited' | 'unsupported' | 'undeclared'
  mode: AssetMode
  reason: string
  /** 被拒的具体依据（空 = 通过） */
  violations: string[]
}

/**
 * 字节级标记：**不看扩展名**，任何资产都扫。
 * 只看扩展名会放过 `.js`/`.html` 这类同样可执行的文本（第二轮复核用真 planAssets 实测过）。
 */
const BYTE_MARKERS: Array<{ needle: string; why: string }> = [
  { needle: '<script', why: 'embedded <script>' },
  { needle: 'javascript:', why: 'javascript: url' }
]

/**
 * ASCII 大小写不敏感的字节搜索：标签名与 URL scheme 本就大小写不敏感，
 * 用 `Buffer.indexOf` 直接比小写字面量会把 `<SCRIPT>`/`JaVaScRiPt:` 放过去
 * （第三轮复核用 A/B 探针实测过这处回退）。这里不分配整串，只逐字节折叠大小写。
 */
function indexOfAsciiFold(hay: Buffer, needle: string): number {
  const n = Buffer.from(needle, 'latin1')
  outer: for (let i = 0; i + n.length <= hay.length; i++) {
    for (let k = 0; k < n.length; k++) {
      const c = hay[i + k] as number
      const folded = c >= 65 && c <= 90 ? c + 32 : c
      if (folded !== (n[k] as number)) continue outer
    }
    return i
  }
  return -1
}

/** 行内事件处理器只能按文本判（需要引号结构）；只在字节像文本时才做。 */
const INLINE_HANDLER = /\bon[a-z]+\s*=\s*["']/i

function decodeText(bytes: Uint8Array): string | null {
  // 只对看起来是文本的字节做脚本扫描：二进制贴图/音频不做字符串匹配（会误报也会漏报）
  const head = Buffer.from(bytes.subarray(0, 4096)).toString('utf8')
  // 不用控制字符正则（lint 禁止）：按码点判断可打印率
  let printableLength = 0
  for (const ch of head) {
    const code = ch.codePointAt(0) ?? 0
    if (!(code <= 8 || (code >= 14 && code <= 31))) printableLength++
  }
  if (printableLength < head.length * 0.9) return null
  return Buffer.from(bytes).toString('utf8')
}

/**
 * 判定一份资产按什么口径解读。脚本与需要扩展的运行入口在这里就当违规，
 * 而不是等到浏览器里执行了才发现。
 */
export function classifyAsset(a: AssetShape): AssetClassification {
  const entry = ASSET_SUPPORT[a.kind]
  const lower = a.logicalPath.toLowerCase()
  const ext = lower.slice(lower.lastIndexOf('.'))
  const violations: string[] = []
  if (entry.extensions.length > 0 && !entry.extensions.includes(ext))
    violations.push('extension ' + ext + ' not accepted for ' + a.kind)
  const bytes = Buffer.from(a.bytes)
  for (const m of BYTE_MARKERS) if (indexOfAsciiFold(bytes, m.needle) >= 0) violations.push(m.why)
  const text = decodeText(a.bytes)
  if (text !== null) {
    if (INLINE_HANDLER.test(text)) violations.push('inline event handler')
    if (a.kind === 'model' && /"extensionsRequired"\s*:\s*\[/.test(text))
      violations.push('glTF extensionsRequired: v1 loads no extension')
  }
  // 违规先判：脚本/扩展钩子在「未声明」的 kind 上同样不许放过
  if (violations.length > 0) return { status: 'unsupported', mode: entry.mode, reason: entry.reason, violations }
  if (entry.mode === 'undeclared') return { status: 'undeclared', mode: entry.mode, reason: entry.reason, violations }
  return {
    status: entry.mode === 'data-only' ? 'limited' : 'supported',
    mode: entry.mode,
    reason: entry.reason,
    violations
  }
}

/** 在落盘/加载前执行判据：不支持与被禁止的内容直接拒绝，不做「先拷过去再说」。 */
export function assertAssetUsable(a: AssetShape): AssetClassification {
  const c = classifyAsset(a)
  if (c.status === 'unsupported') {
    throw new RefuseError('E_ASSET_UNSUPPORTED', {
      what: a.kind + ':' + a.logicalPath,
      why: c.violations.join('; ') || c.reason,
      alternatives: [
        'ship a data-only variant without scripts or extension hooks',
        'drop the asset from manifest.assets[] and stop referencing it'
      ]
    })
  }
  // 只有「kind 明确、范围未定」才硬拒（font）；未分类的 other 只走通用判据，
  // 否则 schema 的合法枚举会在编译期变成硬失败（G5 的合法基线正是 kind: other）。
  if (c.status === 'undeclared' && ASSET_SUPPORT[a.kind].requiresDeclaration) {
    throw new RefuseError('E_ASSET_UNDECLARED', {
      what: a.kind + ':' + a.logicalPath,
      why: c.reason,
      alternatives: ['ask for the first-release asset scope (U-A) before relying on this kind']
    })
  }
  return c
}

export interface DistributionRecord {
  logicalPath: string
  license: string | null
  redistributable: boolean
}

/**
 * 分发判据单独一步：能读 ≠ 能随包发。
 * 缺许可或声明不可分发都拒绝——不允许用「读得出来」代替授权。
 */
export function assertDistributable(records: readonly DistributionRecord[]): void {
  for (const r of records) {
    if (r.redistributable !== true) {
      throw new RefuseError('E_ASSET_NOT_DISTRIBUTABLE', {
        what: r.logicalPath,
        why: 'manifest declares redistributable=false',
        alternatives: ['use it only in a local run', 'replace it with a licensed asset']
      })
    }
    if (r.license === null || r.license.trim().length === 0) {
      throw new RefuseError('E_ASSET_LICENSE_MISSING', {
        what: r.logicalPath,
        why: 'no licence recorded in the manifest asset entry',
        alternatives: ['record the licence text/id in the manifest', 'remove the asset from the shipped set']
      })
    }
  }
}
