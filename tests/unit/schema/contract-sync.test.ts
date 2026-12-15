import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { compareDocsToSchema } from '../../../packages/engine/gates/src/publish/contract-sync.ts'
import { contractVersionGate } from '../../../packages/engine/gates/src/publish/contract-version.ts'
import { readContractSnapshot } from '../../../packages/engine/schema/src/contracts-io.ts'
import { DEFAULT_THRESHOLDS, PLAN_VERSION, SDK_VERSION } from '../../../packages/engine/schema/src/index.ts'

const root = process.cwd()
const scratch = join(root, 'out/unit/contract-sync')

function manifestSection(): string {
  const snap = readContractSnapshot(root, 'manifest')
  const rows = snap.fields.map((f) => '| `' + f + '` | x | y |').join('\n')
  return '## 组件清单字段\n\n| 字段 | 类型 | 谁消费 |\n|---|---|---|\n' + rows + '\n\n## 清单字段的使用方式\n'
}

function devSection(planFields: string[], componentFields: string[], projectFields: string[]): string {
  const block = (name: string, fields: string[]) =>
    'export interface ' + name + ' {\n' + fields.map((f) => '  ' + f + ': unknown').join('\n') + '\n}\n'
  return (
    '## 组件清单\n\n' +
    manifestSection() +
    '\n## 渲染计划\n\n' +
    block('RenderPlan', planFields) +
    '\n' +
    block('PlanComponent', componentFields) +
    '\n## 项目输入\n\n' +
    block('ProjectInput', projectFields)
  )
}

function writeDocs(dir: string, opts: { planExtra?: string[]; planDrop?: string[] } = {}): void {
  const plan = readContractSnapshot(root, 'plan').fields.filter((f) => !(opts.planDrop ?? []).includes(f))
  const components =
    readContractSnapshot(root, 'plan').fields.length > 0
      ? Object.keys(
          // PlanComponent 的字段来自 planSchema.components.element，这里用快照里的 components 子表等价物
          {
            id: 1,
            version: 1,
            granularity: 1,
            modality: 1,
            startFrame: 1,
            endFrame: 1,
            parent: 1,
            instancePath: 1,
            instanceSeed: 1,
            resultRefs: 1,
            themeTokensUsed: 1,
            manifestDigest: 1,
            moduleDigest: 1,
            acceptance: 1,
            capabilities: 1,
            drawContract: 1,
            rect: 1,
            nodeId: 1
          }
        )
      : []
  const project = readContractSnapshot(root, 'project').fields
  mkdirSync(join(dir, 'doc', 'reference'), { recursive: true })
  writeFileSync(
    join(dir, 'doc', 'reference', 'contracts.md'),
    devSection([...plan, ...(opts.planExtra ?? [])], components, project)
  )
}

test('GR-G30-04 文档与 schema 等价时 spec-sync 判 ok', () => {
  rmSync(scratch, { recursive: true, force: true })
  writeDocs(join(scratch, 'ok'))
  const sync = compareDocsToSchema(join(scratch, 'ok'))
  assert.equal(sync.available, true)
  assert.equal(sync.ok, true, JSON.stringify(sync.reports))
  assert.equal(sync.reports.length, 4)
})

test('GT-G30-03c 文档多一个 schema 没有的字段 → 漂移被检出（双向）', () => {
  writeDocs(join(scratch, 'drift'), { planExtra: ['colorMatrixLegacy'], planDrop: ['encodeSpec'] })
  const sync = compareDocsToSchema(join(scratch, 'drift'))
  assert.equal(sync.ok, false)
  const plan = sync.reports.find((r) => r.label.startsWith('RenderPlan'))
  assert.ok(plan)
  assert.deepEqual(plan?.onlyDoc, ['colorMatrixLegacy'])
  assert.deepEqual(plan?.onlySchema, ['encodeSpec'])
})

test('GT-G30-03d 漂移时 G30④ 阻断（不是 needs-evidence）', () => {
  writeDocs(join(scratch, 'gate'), { planExtra: ['bogusField'] })
  const vs = contractVersionGate.run({
    stage: 'PUB',
    plan: { planVersion: PLAN_VERSION, sdkVersion: SDK_VERSION, compositionId: 'x', thresholds: DEFAULT_THRESHOLDS },
    project: { id: 'x' },
    manifestSet: new Map(),
    root: join(scratch, 'gate'),
    workDir: join(scratch, 'gate'),
    overrides: { forced: [], waivers: [], envDrift: false }
  } as never) as Array<{ ruleId: string; status: string; current?: string }>
  const drift = vs.find((v) => v.ruleId === 'G30/PUB-SCHEMA-DRIFT')
  assert.equal(drift?.status, 'block', JSON.stringify(vs))
  assert.match(String(drift?.current), /bogusField/)
})

test('GT-G30-04c 文档缺一个就用 needs-evidence（不得零漂移放行）', () => {
  rmSync(join(scratch, 'empty'), { recursive: true, force: true })
  mkdirSync(join(scratch, 'empty'), { recursive: true })
  const sync = compareDocsToSchema(join(scratch, 'empty'))
  assert.equal(sync.available, false)
  assert.equal(sync.ok, false)
})
