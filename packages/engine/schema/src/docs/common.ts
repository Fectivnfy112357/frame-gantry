/**
 * 资产文档族共用的结构件（D4 / 设计 §2.8 的三条铁律）。
 *
 * 三条铁律在这里各有对应的机器形态：
 *  1 纯数据可哈希 → 所有字段都是 JSON 标量/数组/对象，没有函数、表达式、代码字符串；
 *    判据是 `checkDoc` 的往返检查（serialize → deserialize → serialize 逐字节相等）。
 *  2 不进 `Project` → 本文件里没有任何一个类型被 Project 引用；文档走 `manifest.assets[]`。
 *  3 必带 `schemaVersion` + `variants` → 每个文档的 zod 形态都要求 `schemaVersion`，
 *    并把 `variants` 收在同一份 `variantsSchema` 上（单 doc 变体集 ≤ 3 组是硬限）。
 *
 * 为什么单独成文件：CharacterDoc / TimelineDoc / CameraDoc / StageDoc / MotionDoc /
 * AudioScoreDoc / PlayDoc 七份 schema 都要用同一个变体集判据；写七份就必然漂移。
 */
import { z } from 'zod'

/** 单 doc 变体集上限（设计 §2.10 的 V 集合；「我们加的限」）。 */
export const VARIANT_MAX_SETS = 3

/** 文档结构版本：迁移用。所有资产文档必带，缺了 zod 直接拒。 */
export const DOC_SCHEMA_VERSION = '1.0.0'

export interface DocVariantSet {
  /** 封闭可选集：未列出的选择在 checkDoc 里被拒（不做事后补救） */
  options: string[]
  /** 选择结果；缺省取 options[0]。选择结果进 fingerprint 的 V 集合 */
  select?: string
}

export const schemaVersionSchema = z.string().regex(/^\d+\.\d+\.\d+$/, 'schemaVersion must be MAJOR.MINOR.PATCH')

export const variantSetSchema = z.strictObject({
  options: z.array(z.string().min(1)).min(1).max(16),
  select: z.string().min(1).optional()
})

/**
 * 变体集表：≤ 3 组（硬限），且每组的选择必须落在自己的 options 里。
 *
 * 用 superRefine 而不是两段 refine：错一个 `select` 必须指到那一组的指针，
 * 而不是在文档根上给一句「变体选择非法」——作者要能直接改到那一行。
 */
export const variantsSchema = z.record(z.string().min(1), variantSetSchema).superRefine((variants, ctx) => {
  const names = Object.keys(variants)
  if (names.length > VARIANT_MAX_SETS) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [],
      message: 'at most ' + VARIANT_MAX_SETS + ' variant sets per document, got ' + names.length
    })
  }
  for (const name of names) {
    const set = variants[name]
    if (!set) continue
    if (set.select !== undefined && !set.options.includes(set.select)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [name, 'select'],
        message: 'select "' + set.select + '" is not in options ' + JSON.stringify(set.options)
      })
    }
  }
})

/**
 * 变体选择结果的**稳定形式**：键排序，值取 `select ?? options[0]`。
 *
 * 这是 fingerprint `V` 集合的唯一取数口（设计 §2.10：选择结果必须进指纹）。
 * 纯函数、不读墙钟、不依赖对象键序——同一份文档两次调用必须逐字节相等。
 */
export function readVariantSelection(variants: Record<string, DocVariantSet> | undefined): Record<string, string> {
  if (!variants) return {}
  const out: Record<string, string> = {}
  for (const name of Object.keys(variants).sort()) {
    const set = variants[name]
    if (!set) continue
    const picked = set.select ?? set.options[0]
    if (typeof picked === 'string' && picked.length > 0) out[name] = picked
  }
  return out
}

/** 带 id 的文档的最小形态（收集变体选择时只需要这三项）。 */
export interface VariantBearingDoc {
  kind: string
  id?: string
  variants?: Record<string, DocVariantSet>
}

/**
 * 把一组文档的变体选择摊平成 `<docKey>#<setName> → 选择` 的稳定表。
 *
 * docKey 取 `id`；没有 id 的文档（ModelDoc）用 `<kind>[<index>]`——索引来自调用方给的数组，
 * 因此「同一组文档、同一顺序」必然得到同一个表。键排序，值可哈希。
 */
export function collectVariantSelections(docs: readonly VariantBearingDoc[]): Record<string, string> {
  const out: Record<string, string> = {}
  docs.forEach((doc, i) => {
    const key = typeof doc.id === 'string' && doc.id.length > 0 ? doc.id : doc.kind + '[' + i + ']'
    const picked = readVariantSelection(doc.variants)
    for (const name of Object.keys(picked)) out[key + '#' + name] = picked[name] as string
  })
  const sorted: Record<string, string> = {}
  for (const key of Object.keys(out).sort()) sorted[key] = out[key] as string
  return sorted
}
