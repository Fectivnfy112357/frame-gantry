// §2.8 第三条断言：文档字段表 ↔ 实现 schema 的属性集合不得漂移。
// 数据源是文档原文（不是手抄常量表）：
//   - ComponentManifest：ARCHITECTURE.md §5.2 的 manifest schema 表
//   - RenderPlan / PlanComponent / ProjectInput：DEVELOPMENT.md 的 TS 接口代码块
// 实现用逐行解析而非正则跨块匹配：接口体里含 inline 对象类型（Array<{...}>），
// 用 [\s\S] 跨块正则容易被花括号绊住，这正是 md-table-lint 那个教训的同族问题。
import { readFileSync } from 'node:fs'
import { projectSchema } from '../packages/schema/src/project.ts'
import { manifestSchema } from '../packages/schema/src/manifest.ts'
import { planSchema } from '../packages/schema/src/plan.ts'

const dev = readFileSync(new URL('../DEVELOPMENT.md', import.meta.url), 'utf8')
const arch = readFileSync(new URL('../ARCHITECTURE.md', import.meta.url), 'utf8')

function interfaceFields(doc, name) {
  const lines = doc.split('\n')
  const start = lines.findIndex((l) => l.startsWith('export interface ' + name + ' {'))
  if (start < 0) throw new Error('interface ' + name + ' not found')
  const fields = []
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i]
    if (line === '}') break
    const m = line.match(/^ {2}([A-Za-z_$][A-Za-z0-9_$]*)[?]?:/)
    if (m) fields.push(m[1])
  }
  return fields
}

function archTableFields(doc, startHeading, endHeading) {
  const lines = doc.split('\n')
  const start = lines.findIndex((l) => l.trim() === startHeading)
  const end = lines.findIndex((l, i) => i > start && l.trim() === endHeading)
  if (start < 0 || end < 0) throw new Error('section not found: ' + startHeading)
  const fields = []
  for (const line of lines.slice(start, end)) {
    if (!line.startsWith('| `')) continue
    const cell = line.slice(1, line.indexOf('|', 2)).trim()
    const name = cell.replace(/`/g, '').replace(/\[\]$/, '')
    if (/^[A-Za-z][A-Za-z0-9_.]*$/.test(name)) fields.push(name)
  }
  return fields
}

function compare(label, docFields, schemaFields) {
  const a = new Set(docFields)
  const b = new Set(schemaFields)
  return {
    label,
    docCount: docFields.length,
    onlyDoc: [...a].filter((x) => !b.has(x)),
    onlySchema: [...b].filter((x) => !a.has(x))
  }
}

const reports = [
  compare(
    'ComponentManifest (ARCHITECTURE §5.2)',
    archTableFields(arch, '### 5.2 manifest schema', '### 5.3 字段 → 消费方（契约有效性自证）'),
    Object.keys(manifestSchema.shape)
  ),
  compare('RenderPlan (DEVELOPMENT §2.3.1)', interfaceFields(dev, 'RenderPlan'), Object.keys(planSchema.shape)),
  compare(
    'PlanComponent (DEVELOPMENT §2.3.1)',
    interfaceFields(dev, 'PlanComponent'),
    Object.keys(planSchema.shape.components.element.shape)
  ),
  compare('ProjectInput (DEVELOPMENT §3.2)', interfaceFields(dev, 'ProjectInput'), Object.keys(projectSchema.shape))
]

let failed = false
for (const r of reports) {
  if (r.onlyDoc.length || r.onlySchema.length) {
    failed = true
    console.error('[spec-sync] ' + r.label + ': 漂移')
    console.error('  文档有、schema 无: ' + JSON.stringify(r.onlyDoc))
    console.error('  schema 有、文档无: ' + JSON.stringify(r.onlySchema))
  } else {
    console.log('[spec-sync] ' + r.label + ': 字段集合相等 (' + r.docCount + ' 字段)')
  }
}
process.exit(failed ? 1 : 0)
