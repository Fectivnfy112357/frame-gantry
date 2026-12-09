import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { manifestSchema, planSchema, projectSchema } from '@framegantry/schema'

/**
 * G30④ / npm run spec:sync 的同一份实现（development §2.7 的双向一致断言）。
 *
 * 单个实现有两个消费方：
 *  - src/tooling/scripts/spec-sync.mjs（verify 里跑，退出码即可）；
 *  - G30/PUB-SCHEMA-DRIFT（PUB 段跑，把漂移变成阻断裁决）。
 * 之所以抽出来：如果门禁另写一份解析，两份会各自漂移，正好绕过它要防的那件事。
 *
 * 数据源是文档原文（不是手抄常量表），全部来自同一份拥有者文档 doc/development.md：
 *  - ComponentManifest：§2.4.1 的字段表（到 §2.4.2 标题为止）
 *  - RenderPlan / PlanComponent / ProjectInput：与之同文件的 TS 接口代码块
 */
export interface DocSchemaReport {
  label: string
  docCount: number
  onlyDoc: string[]
  onlySchema: string[]
}

export interface DocSchemaSync {
  /** 文档不存在时不得冒充「零漂移」 */
  available: boolean
  reason?: string
  reports: DocSchemaReport[]
  ok: boolean
}

function interfaceFields(doc: string, name: string): string[] {
  const lines = doc.split('\n')
  const start = lines.findIndex((l) => l.startsWith('export interface ' + name + ' {'))
  if (start < 0) throw new Error('interface ' + name + ' not found')
  const fields: string[] = []
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i] as string
    if (line === '}') break
    const m = line.match(/^ {2}([A-Za-z_$][A-Za-z0-9_$]*)[?]?:/)
    if (m) fields.push(m[1] as string)
  }
  return fields
}

function archTableFields(doc: string, startHeading: string, endHeading: string): string[] {
  const lines = doc.split('\n')
  const start = lines.findIndex((l) => l.trim() === startHeading)
  const end = lines.findIndex((l, i) => i > start && l.trim() === endHeading)
  if (start < 0 || end < 0) throw new Error('section not found: ' + startHeading)
  const fields: string[] = []
  for (const line of lines.slice(start, end)) {
    if (!line.startsWith('| `')) continue
    const cell = line.slice(1, line.indexOf('|', 2)).trim()
    const name = cell.replace(/`/g, '').replace(/\[\]$/, '')
    if (/^[A-Za-z][A-Za-z0-9_.]*$/.test(name)) fields.push(name)
  }
  return fields
}

function compare(label: string, docFields: string[], schemaFields: string[]): DocSchemaReport {
  const a = new Set(docFields)
  const b = new Set(schemaFields)
  return {
    label,
    docCount: docFields.length,
    onlyDoc: [...a].filter((x) => !b.has(x)),
    onlySchema: [...b].filter((x) => !a.has(x))
  }
}

/** development §2.7：文档字段表 ↔ 实现 schema 双向比对（少一侧都算漂移）。 */
export function compareDocsToSchema(root: string): DocSchemaSync {
  const devPath = join(root, 'doc', 'development.md')
  if (!existsSync(devPath)) return { available: false, reason: 'missing ' + devPath, reports: [], ok: false }
  const dev = readFileSync(devPath, 'utf8')
  let reports: DocSchemaReport[]
  try {
    reports = [
      compare(
        'ComponentManifest (development §2.4.1)',
        archTableFields(
          dev,
          '#### 2.4.1 ComponentManifest 字段表（16 字段）',
          '#### 2.4.2 ComponentManifest 字段 → 消费方'
        ),
        Object.keys(manifestSchema.shape)
      ),
      compare('RenderPlan (development §2.3.1)', interfaceFields(dev, 'RenderPlan'), Object.keys(planSchema.shape)),
      compare(
        'PlanComponent (development §2.3.1)',
        interfaceFields(dev, 'PlanComponent'),
        Object.keys(planSchema.shape.components.element.shape)
      ),
      compare('ProjectInput (development §3.2)', interfaceFields(dev, 'ProjectInput'), Object.keys(projectSchema.shape))
    ]
  } catch (err) {
    // 文档在但结构解析不了：这是漂移（文档被改动却没同步门禁），不是「没有证据」
    return { available: true, reason: (err as Error).message, reports: [], ok: false }
  }
  return { available: true, reports, ok: reports.every((r) => r.onlyDoc.length === 0 && r.onlySchema.length === 0) }
}
