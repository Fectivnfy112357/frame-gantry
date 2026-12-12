import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sha256Hex } from '@framegantry/schema'
import type { CaptureLayerId } from '@framegantry/schema/internal/layers'
import { CAPTURE_LAYER_ORDER, DISPLAY_REFERENCE_LAYERS } from '@framegantry/schema/internal/layers'

/**
 * 受控统一调色（QP3-03）。
 *
 * 三条硬口径：
 *  1. LUT 是有哈希、明确输入域、版本与范围的**资产**，不是一段可随手塞进管线的代码。
 *  2. 作用层必须声明：scene（仅场景，显示参考层之前）或 film（全片，**含**显示参考层）。
 *     不声明就拒绝——不允许「顺手给所有帧调一下色」。
 *  3. 同一域最多作用一次：场景一次 + 全片一次已经是两次触碰 sRGB，必须拒绝。
 * v1 只支持 sRGB 显示域与 full range；别的域/范围明示不支持，不做静默重解释。
 */
export const LUT_VERSION = 'fglut/1.0.0'
/**
 * 层组作用域的 LUT 资产格式版本（EXT-04）。
 *
 * **独立版本，不改旧含义**：1.0.0 的资产照旧只认 scene／film；
 * 1.1.0 才允许 `layers` 声明，且旧解析器（只认 1.0.0）会明确报 E_GRADE_LUT_VERSION，
 * 不会被静默当成「scene」。条目布局、域与范围口径与 1.0.0 相同。
 */
export const LUT_VERSION_LAYERS = 'fglut/1.1.0'
export const LUT_DOMAIN = 'srgb'
export const LUT_MAX_DIM = 33

export type GradeScope =
  | { kind: 'scene' }
  | { kind: 'film'; includesDisplayReference: boolean }
  | { kind: 'layers'; layers: CaptureLayerId[]; includesDisplayReference: boolean }

export interface LutRecord {
  id: string
  version: string
  /** 每边格数：dim^3 个格点 */
  dim: number
  domain: typeof LUT_DOMAIN
  range: 'full'
  /** dim^3 × 3 字节，按 b→g→r 索引 */
  entries: Uint8Array
  sha256: string
}

export interface GradeDecl {
  lut: LutRecord
  scope: GradeScope
  /** 同一作用层内的次序（小者先）；同层重复即拒绝 */
  order: number
}

export interface GradeChain {
  scene: LutRecord | null
  film: { lut: LutRecord; includesDisplayReference: true } | null
  /**
   * 层组作用（EXT-04）：每条 LUT 与它作用的层集合（z 序）；同一层最多被一条非恒等 LUT 碰到。
   * 空数组 = 没有层组声明，此时不产生任何分层捕获。
   */
  layers: Array<{ lut: LutRecord; layers: CaptureLayerId[] }>
}

export class GradeError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(code + ': ' + message)
    this.name = 'GradeError'
    this.code = code
  }
}

interface RawLut {
  lutVersion?: unknown
  id?: unknown
  version?: unknown
  dim?: unknown
  domain?: unknown
  range?: unknown
  entries?: unknown
  /** 作用层声明：'scene'（仅场景，显示参考层之前）或 'film'（全片，含显示参考层）。 */
  scope?: unknown
  /** 1.1.0 才有：指定层组（backdrop／three／pixi／dom 的非空子集）。 */
  layers?: unknown
  /** film 作用域必须显式承认会改到显示参考层。 */
  includesDisplayReference?: unknown
  /**
   * 条目字节哈希（可选）。生产路径的资产身份由**文件字节**哈希承担（清单
   * assets[].sha256，G5 同一口径），所以这里的条目哈希是第二道自证：
   * 写了就比（改了格点又改了清单哈希也照样被拒），不写就只由文件哈希绑定。
   */
  entriesSha256?: unknown
}

function entryBytes(entries: readonly number[]): Uint8Array {
  const out = new Uint8Array(entries.length)
  for (const [i, v] of entries.entries()) {
    if (!Number.isInteger(v) || v < 0 || v > 255)
      throw new GradeError('E_GRADE_LUT_ENTRIES', 'entry ' + i + ' must be an 8-bit integer, got ' + String(v))
    out[i] = v
  }
  return out
}

/**
 * 解析 LUT 资产（JSON 文本）。哈希按**条目字节**重算，与声明值逐字节比对：
 * 改一个格点就必须换哈希与版本，不能「悄悄调一点」。
 */
export function parseLut(text: string, declaredSha256: string | null): LutRecord {
  let raw: RawLut
  try {
    raw = JSON.parse(text) as RawLut
  } catch (err) {
    throw new GradeError(
      'E_GRADE_LUT_JSON',
      'lut asset is not JSON: ' + (err instanceof Error ? err.message : String(err))
    )
  }
  return parseLutRaw(raw, declaredSha256)
}

/**
 * 作用层声明：**必须显式写**。
 *  - 'scene'：仅场景层（显示参考层之前）；
 *  - 'film'：全片，且必须同时声明 includesDisplayReference: true（它会改到 UI/字幕/视频层）。
 * 不声明就拒绝——不允许「顺手给所有帧调一下色」。
 */
export type LutScopeKind = 'scene' | 'film'

export interface LutDeclaration {
  lut: LutRecord
  scope: LutScopeKind
  /** film 作用域恒为 true（声明时已强制）；scene 作用域恒为 false。 */
  includesDisplayReference: boolean
}

/**
 * 层组作用域声明（EXT-04，LUT 资产格式 1.1.0）。
 *
 * 「指定层组」说清了三件事：作用在哪些**真实绘制表面**上、是否含显示参考层、
 * 以及层序（统一取 CAPTURE_LAYER_ORDER，声明顺序不参与合成顺序）。
 */
export interface LayerLutDeclaration {
  lut: LutRecord
  scope: 'layers'
  layers: CaptureLayerId[]
  includesDisplayReference: boolean
}

export type AnyLutDeclaration = LutDeclaration | LayerLutDeclaration

function parseLutRaw(raw: RawLut, declaredSha256: string | null, expectedVersion: string = LUT_VERSION): LutRecord {
  if (raw.lutVersion !== expectedVersion)
    throw new GradeError(
      'E_GRADE_LUT_VERSION',
      'lutVersion must be ' + expectedVersion + ', got ' + String(raw.lutVersion)
    )
  if (typeof raw.id !== 'string' || raw.id.length === 0)
    throw new GradeError('E_GRADE_LUT_ID', 'lut id must be a non-empty string')
  if (typeof raw.version !== 'string' || raw.version.length === 0)
    throw new GradeError('E_GRADE_LUT_ID', 'lut version must be a non-empty string')
  if (raw.domain !== LUT_DOMAIN)
    throw new GradeError('E_GRADE_LUT_DOMAIN', 'v1 only grades in ' + LUT_DOMAIN + ', got ' + String(raw.domain))
  if (raw.range !== 'full')
    throw new GradeError('E_GRADE_LUT_RANGE', 'v1 only accepts full-range lut assets, got ' + String(raw.range))
  const dim = raw.dim
  if (typeof dim !== 'number' || !Number.isInteger(dim) || dim < 2 || dim > LUT_MAX_DIM)
    throw new GradeError('E_GRADE_LUT_DIM', 'dim must be an integer within [2,' + LUT_MAX_DIM + '], got ' + String(dim))
  if (!Array.isArray(raw.entries))
    throw new GradeError('E_GRADE_LUT_ENTRIES', 'entries must be an array of 8-bit integers')
  const want = dim * dim * dim * 3
  if (raw.entries.length !== want)
    throw new GradeError(
      'E_GRADE_LUT_ENTRIES',
      'entries must hold ' + want + ' values for dim=' + dim + ', got ' + raw.entries.length
    )
  const entries = entryBytes(raw.entries as number[])
  const actual = sha256Hex(Buffer.from(entries))
  // declaredSha256 为 null = 调用方已经用**别的口径**绑定了这份字节（生产路径用文件
  // 字节哈希，见 resolveGradeDeclarations），此时不再重复比条目哈希，但条目哈希照算
  // 并留在记录里当证据。非 null 时仍是原来的严格比对（QP3 的口径，CT-QC-10 依赖它）。
  if (declaredSha256 !== null && actual !== declaredSha256)
    throw new GradeError(
      'E_GRADE_LUT_DIGEST',
      'lut bytes hash ' + actual.slice(0, 12) + ' != declared ' + declaredSha256.slice(0, 12)
    )
  return { id: raw.id, version: raw.version, dim, domain: LUT_DOMAIN, range: 'full', entries, sha256: actual }
}

export function lutIndex(lut: LutRecord, r: number, g: number, b: number): number {
  return ((b * lut.dim + g) * lut.dim + r) * 3
}

/** 三线性插值（TS 侧参考实现；着色器与 ffmpeg 路径都要与它逐格对上）。 */
export function sampleLutTrilinear(lut: LutRecord, rgb8: readonly [number, number, number]): [number, number, number] {
  const n = lut.dim - 1
  const pos = rgb8.map((v) => (Math.min(255, Math.max(0, v)) / 255) * n)
  const lo = pos.map((p) => Math.floor(p))
  const hi = lo.map((p) => Math.min(n, p + 1))
  const frac = pos.map((p, i) => p - lo[i]!)
  const out: [number, number, number] = [0, 0, 0]
  for (let c = 0; c < 3; c++) {
    let acc = 0
    for (let corner = 0; corner < 8; corner++) {
      const r = corner & 1 ? hi[0]! : lo[0]!
      const g = corner & 2 ? hi[1]! : lo[1]!
      const b = corner & 4 ? hi[2]! : lo[2]!
      const w =
        (corner & 1 ? frac[0]! : 1 - frac[0]!) *
        (corner & 2 ? frac[1]! : 1 - frac[1]!) *
        (corner & 4 ? frac[2]! : 1 - frac[2]!)
      acc += lut.entries[lutIndex(lut, r, g, b) + c]! * w
    }
    out[c] = Math.round(acc)
  }
  return out
}

export function isIdentityLut(lut: LutRecord): boolean {
  const n = lut.dim - 1
  for (let b = 0; b < lut.dim; b++)
    for (let g = 0; g < lut.dim; g++)
      for (let r = 0; r < lut.dim; r++) {
        const at = lutIndex(lut, r, g, b)
        const want = [Math.round((r / n) * 255), Math.round((g / n) * 255), Math.round((b / n) * 255)]
        if (lut.entries[at] !== want[0] || lut.entries[at + 1] !== want[1] || lut.entries[at + 2] !== want[2])
          return false
      }
  return true
}

/** 生成 .cube 供 ffmpeg lut3d 使用（全片路径的唯一参数来源）。 */
export function lutToCube(lut: LutRecord): string {
  const lines = ['LUT_3D_SIZE ' + lut.dim, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1']
  // .cube 的顺序是 r 变化最快 → 与 entries 的 r 内层一致
  for (let b = 0; b < lut.dim; b++)
    for (let g = 0; g < lut.dim; g++)
      for (let r = 0; r < lut.dim; r++) {
        const at = lutIndex(lut, r, g, b)
        lines.push(
          (lut.entries[at]! / 255).toFixed(6) +
            ' ' +
            (lut.entries[at + 1]! / 255).toFixed(6) +
            ' ' +
            (lut.entries[at + 2]! / 255).toFixed(6)
        )
      }
  return lines.join('\n') + '\n'
}

/**
 * 解算作用链：作用层、次序与「每域最多一次」在这里判，下游不再各自解释。
 * 场景专用插在显示参考层之前；全片天然包含显示参考层，必须显式声明。
 */
export function resolveGradeChain(decls: readonly GradeDecl[]): GradeChain {
  const sorted = [...decls].sort((a, b) => a.order - b.order)
  let scene: LutRecord | null = null
  let film: { lut: LutRecord; includesDisplayReference: true } | null = null
  let sceneTouched = false
  const layers: Array<{ lut: LutRecord; layers: CaptureLayerId[] }> = []
  const layerTouched = new Set<CaptureLayerId>()
  for (const d of sorted) {
    const identity = isIdentityLut(d.lut)
    if (d.scope.kind === 'scene') {
      if (scene !== null)
        throw new GradeError('E_GRADE_DUPLICATE', 'more than one scene-scope lut on layer ' + d.lut.id)
      if (!identity) {
        if (film !== null) throw new GradeError('E_GRADE_DOMAIN_TWICE', 'scene and film both touch the srgb domain')
        // 场景层就是 three 表面的输出：已经按层组调过 three 时再按场景调一次 = 同域两次。
        if (layerTouched.has('three'))
          throw new GradeError('E_GRADE_DOMAIN_TWICE', 'three layer is already graded by a layer-scope lut')
        scene = d.lut
        sceneTouched = true
      }
    } else if (d.scope.kind === 'film') {
      if (d.scope.includesDisplayReference !== true)
        throw new GradeError(
          'E_GRADE_FILM_UNDECLARED',
          'film-scope lut ' + d.lut.id + ' must declare includesDisplayReference: true (it will grade UI/video too)'
        )
      if (film !== null) throw new GradeError('E_GRADE_DUPLICATE', 'more than one film-scope lut on layer ' + d.lut.id)
      if (!identity) {
        if (sceneTouched || layerTouched.size > 0)
          throw new GradeError(
            'E_GRADE_DOMAIN_TWICE',
            'film scope covers every layer; a scene/layer-scope lut already touches the srgb domain'
          )
        film = { lut: d.lut, includesDisplayReference: true }
      }
    } else {
      if (!identity) {
        const chosen = [...d.scope.layers]
        for (const id of chosen) {
          if (film !== null)
            throw new GradeError(
              'E_GRADE_DOMAIN_TWICE',
              'film scope already grades every layer; layer ' + id + ' would be touched twice'
            )
          if (id === 'three' && sceneTouched)
            throw new GradeError('E_GRADE_DOMAIN_TWICE', 'scene scope already grades the three surface')
          if (layerTouched.has(id))
            throw new GradeError('E_GRADE_DUPLICATE', 'layer ' + id + ' is graded by more than one layer-scope lut')
          layerTouched.add(id)
        }
        layers.push({ lut: d.lut, layers: chosen })
      }
    }
  }
  return { scene, film, layers }
}

/**
 * 解析一份**带作用层声明**的 LUT 资产。
 * 资产字节与哈希的校验口径与 parseLut 完全一致（改一个格点就必须换哈希与版本）。
 */
export function parseLutDeclaration(text: string, declaredSha256: string | null): AnyLutDeclaration {
  let raw: RawLut
  try {
    raw = JSON.parse(text) as RawLut
  } catch (err) {
    throw new GradeError(
      'E_GRADE_LUT_JSON',
      'lut asset is not JSON: ' + (err instanceof Error ? err.message : String(err))
    )
  }
  // 1.1.0 = 层组声明。旧格式（1.0.0）逐字不变；别的版本由 parseLutRaw 明确拒绝。
  if (raw.lutVersion === LUT_VERSION_LAYERS) return parseLayerLutDeclarationRaw(raw, declaredSha256)
  const lut = parseLutRaw(raw, declaredSha256)
  if (raw.scope !== 'scene' && raw.scope !== 'film')
    throw new GradeError(
      'E_GRADE_SCOPE_UNDECLARED',
      'lut ' + lut.id + ' must declare scope: "scene" or "film" (got ' + String(raw.scope) + ')'
    )
  if (raw.scope === 'film') {
    if (raw.includesDisplayReference !== true)
      throw new GradeError(
        'E_GRADE_FILM_UNDECLARED',
        'film-scope lut ' + lut.id + ' must declare includesDisplayReference: true (it will grade UI/video too)'
      )
    return { lut, scope: 'film', includesDisplayReference: true }
  }
  return { lut, scope: 'scene', includesDisplayReference: false }
}

/**
 * 层组声明的解析（LUT 资产格式 1.1.0）。
 *
 * 只在这里解释 `layers`：空集合、未知层名、重复层都拒绝；碰到显示参考层
 * （pixi／dom）时要求 `includesDisplayReference: true`——与 film 作用域同一条规矩，
 * 不允许「顺手把 UI 一起调了」。
 */
function parseLayerLutDeclarationRaw(raw: RawLut, declaredSha256: string | null): LayerLutDeclaration {
  const lut = parseLutRaw(raw, declaredSha256, LUT_VERSION_LAYERS)
  if (!Array.isArray(raw.layers) || raw.layers.length === 0)
    throw new GradeError(
      'E_GRADE_LAYERS_UNDECLARED',
      'lut ' + lut.id + ' uses ' + LUT_VERSION_LAYERS + ' and must declare a non-empty layers[]'
    )
  const chosen = new Set<CaptureLayerId>()
  for (const value of raw.layers) {
    if (typeof value !== 'string' || !(CAPTURE_LAYER_ORDER as readonly string[]).includes(value))
      throw new GradeError(
        'E_GRADE_LAYERS_UNKNOWN',
        'lut ' +
          lut.id +
          ' declares unknown layer ' +
          JSON.stringify(value) +
          '; known: ' +
          CAPTURE_LAYER_ORDER.join(', ')
      )
    const id = value as CaptureLayerId
    if (chosen.has(id))
      throw new GradeError('E_GRADE_LAYERS_DUPLICATE', 'lut ' + lut.id + ' lists layer ' + id + ' twice')
    chosen.add(id)
  }
  const layers = CAPTURE_LAYER_ORDER.filter((id) => chosen.has(id))
  const touchesDisplayReference = layers.some((id) => DISPLAY_REFERENCE_LAYERS.includes(id))
  if (touchesDisplayReference && raw.includesDisplayReference !== true)
    throw new GradeError(
      'E_GRADE_LAYERS_DISPLAY_REF',
      'lut ' +
        lut.id +
        ' grades display-reference layers (' +
        layers.filter((id) => DISPLAY_REFERENCE_LAYERS.includes(id)).join(', ') +
        '); declare includesDisplayReference: true or drop those layers'
    )
  return { lut, scope: 'layers', layers, includesDisplayReference: touchesDisplayReference }
}

/** 声明 → 解算链的入参（同一作用层内只允许一次，判定在 resolveGradeChain）。 */
export function gradeDeclsFrom(decls: readonly AnyLutDeclaration[]): GradeDecl[] {
  return decls.map((d, i) => ({
    lut: d.lut,
    scope:
      d.scope === 'scene'
        ? { kind: 'scene' as const }
        : d.scope === 'film'
          ? { kind: 'film' as const, includesDisplayReference: true as const }
          : {
              kind: 'layers' as const,
              layers: [...(d as { layers: CaptureLayerId[] }).layers],
              includesDisplayReference: d.includesDisplayReference
            },
    order: i
  }))
}

/** 计划里的一条资产（只取解析需要的字段）。 */
export interface GradeAssetRef {
  /** 声明这条资产的组件 id（资产落在组件目录下）。 */
  componentId: string
  /** 组件目录内的相对路径。 */
  logicalPath: string
  sha256: string
}

/**
 * 从计划的资产里找出调色声明。
 *
 * 认法：**按内容**（LUT 资产带 lutVersion），不新增资产 kind（kind 闭集不动）。
 * 不是 LUT 的资产跳过；是 LUT 但坏了的（版本/哈希/条目数）一律抛错，不静默跳过。
 */
export function resolveGradeDeclarations(
  assets: readonly GradeAssetRef[],
  dirOf: (componentId: string) => string | undefined
): AnyLutDeclaration[] {
  const out: AnyLutDeclaration[] = []
  for (const a of assets) {
    const dir = dirOf(a.componentId)
    if (!dir) continue
    const file = join(dir, a.logicalPath)
    if (!existsSync(file)) continue
    let raw: RawLut
    try {
      raw = JSON.parse(readFileSync(file, 'utf8')) as RawLut
    } catch {
      continue
    }
    if (!raw || typeof raw !== 'object' || raw.lutVersion === undefined) continue
    // 契约层的身份是**文件字节**哈希（清单 assets[].sha256；G5 按同一口径判）。
    // LUT 解析器比的是**条目字节**哈希（QP3 的口径）：两个口径天生不同，把清单哈希
    // 直接传进去会让每个 LUT 资产都抛 E_GRADE_LUT_DIGEST——生产路径的调色臂因此
    // 一直不可达。这里先把文件哈希与清单对齐（不一致就明确拒，不静默），再用文件内
    // 自报的 entriesSha256 比条目字节；没自报时条目字节由文件哈希绑定。
    const bytes = readFileSync(file)
    const actualFileSha = sha256Hex(bytes)
    if (typeof a.sha256 === 'string' && a.sha256.length > 0 && actualFileSha !== a.sha256)
      throw new GradeError(
        'E_GRADE_ASSET_HASH',
        'lut asset ' +
          a.logicalPath +
          ' file hash ' +
          actualFileSha.slice(0, 12) +
          ' != declared ' +
          a.sha256.slice(0, 12)
      )
    const declaredEntries =
      typeof raw.entriesSha256 === 'string' && raw.entriesSha256.length > 0 ? raw.entriesSha256 : null
    out.push(parseLutDeclaration(bytes.toString('utf8'), declaredEntries))
  }
  return out
}
