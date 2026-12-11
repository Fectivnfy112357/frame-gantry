import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  MANIFEST_VERSION,
  PLAN_VERSION,
  SCHEMA_VERSION,
  CONTRACT_MIGRATION_NOTES,
  diffContract,
  isAdditiveOnly,
  liveContract,
  FINGERPRINT_FIELDS,
  FINGERPRINT_VERSION
} from '@framegantry/schema'
import { contractSnapshotPath, readContractSnapshot } from '@framegantry/schema/contracts-io'
import { findPlanMigrationPath, migratePlan, readPlanStrict, planSchema } from '@framegantry/schema'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const legacy = readFileSync(join(root, 'tests/fixtures/plans/plan-0.1.0-legacy.json'), 'utf8')

// —— G30① 的机械内核：破坏性变更 = 删字段 / 枚举取值减少 / 类型变更 ——

test('UT-SCHEMA-PROJECT-RECT-MIGRATION Project 0.2 → 0.3 明确记录可选 rect 迁移', () => {
  assert.equal(SCHEMA_VERSION, '0.3.0')
  assert.ok(
    CONTRACT_MIGRATION_NOTES.some(
      (m) => m.contract === 'project' && m.from === '0.2.0' && m.to === '0.3.0' && m.note.includes('rect')
    )
  )
})

test('GR-G30-01 三个契约的 live 字段集合相对冻结快照只增不减', () => {
  const expected: Record<string, string> = { plan: PLAN_VERSION, manifest: MANIFEST_VERSION, project: SCHEMA_VERSION }
  for (const [contract, version] of Object.entries(expected)) {
    const snap = readContractSnapshot(root, contract as 'plan' | 'manifest' | 'project')
    assert.equal(snap.version, version, contract + ' 快照版本必须等于当前契约版本（升版本要先换快照）')
    const live = liveContract(contract as 'plan' | 'manifest' | 'project')
    assert.deepEqual(live.fields, snap.fields, contract + ' 字段集合与快照不一致')
    const diff = diffContract(snap, live)
    assert.deepEqual(diff, { removedFields: [], addedFields: [], removedEnumValues: [], changedTypes: [] }, contract)
    assert.equal(isAdditiveOnly(diff), true)
  }
})

test('GT-G30-01a 删字段被判为破坏性变更', () => {
  const snap = readContractSnapshot(root, 'plan')
  const live = liveContract('plan')
  const mutated = { ...live, fields: live.fields.filter((f) => f !== 'encodeSpec') }
  const diff = diffContract(snap, mutated)
  assert.deepEqual(diff.removedFields, ['encodeSpec'])
  assert.equal(isAdditiveOnly(diff), false)
})

test('GT-G30-01b 枚举取值减少被判为破坏性变更', () => {
  const snap = readContractSnapshot(root, 'plan')
  const live = liveContract('plan')
  const values = live.enums.reproStrategy ?? []
  const mutated = { ...live, enums: { ...live.enums, reproStrategy: values.slice(0, 1) } }
  const diff = diffContract(snap, mutated)
  assert.deepEqual(diff.removedEnumValues, [{ field: 'reproStrategy', values: values.slice(1) }])
  assert.equal(isAdditiveOnly(diff), false)
})

test('GT-G30-01c 字段类型变更被判为破坏性变更', () => {
  const snap = readContractSnapshot(root, 'plan')
  const live = liveContract('plan')
  const mutated = { ...live, types: { ...live.types, fps: 'string' } }
  const diff = diffContract(snap, mutated)
  assert.deepEqual(diff.changedTypes, [{ field: 'fps', from: 'number', to: 'string' }])
  assert.equal(isAdditiveOnly(diff), false)
})

test('GR-G30-01b 新增字段不算破坏性变更（只增允许）', () => {
  const snap = readContractSnapshot(root, 'plan')
  const live = liveContract('plan')
  const mutated = { ...live, fields: [...live.fields, 'futureField'] }
  const diff = diffContract(snap, mutated)
  assert.deepEqual(diff.addedFields, ['futureField'])
  assert.equal(isAdditiveOnly(diff), true)
})

// —— G30③ 的机械内核：旧 plan 必须被拒绝或显式迁移，不得尽力解析 ——

test('GT-G30-02 旧 planVersion 的 plan 直接读 → 拒绝并要求显式迁移', () => {
  assert.throws(
    () => readPlanStrict(legacy),
    (err: Error & { reason?: string }) => err.reason === 'E_PLAN_VERSION_REQUIRES_MIGRATION'
  )
})

test('GR-G30-01c 显式迁移后 planVersion 升到当前值且通过 schema', () => {
  const migrated = migratePlan(JSON.parse(legacy))
  assert.equal(migrated.plan.planVersion, PLAN_VERSION)
  assert.equal(migrated.plan.outputWidth, 320, '0.2.0 拆分 output 尺寸')
  assert.equal(migrated.plan.compositionWidth, 320)
  assert.equal(migrated.plan.reproStrategy, 'none', '默认只渲一次')
  assert.equal(migrated.plan.width, undefined, '旧字段必须被移走（planSchema 是严格对象）')
  const parsed = planSchema.safeParse(migrated.plan)
  assert.equal(parsed.success, true, parsed.success ? '' : JSON.stringify(parsed.error.issues.slice(0, 3)))
  assert.deepEqual(
    migrated.migrations.map((m) => m.from + '->' + m.to),
    ['0.1.0->0.2.0', '0.2.0->0.3.0']
  )
})

test('GT-G30-02b 没有迁移路径的旧版本 → 拒绝而不是猜测', () => {
  assert.equal(findPlanMigrationPath('0.0.9'), null)
  assert.equal(findPlanMigrationPath(PLAN_VERSION)?.length, 0)
  const ancient = { ...JSON.parse(legacy), planVersion: '0.0.9' }
  assert.throws(
    () => migratePlan(ancient),
    (err: Error & { reason?: string }) => err.reason === 'E_PLAN_VERSION_UNSUPPORTED'
  )
})

test('GR-G30-01d 当前版本的 plan 原样通过（不产生迁移记录）', () => {
  const current = {
    ...JSON.parse(legacy),
    planVersion: PLAN_VERSION,
    compositionWidth: 320,
    compositionHeight: 240,
    outputWidth: 320,
    outputHeight: 240,
    reproStrategy: 'none'
  }
  delete (current as Record<string, unknown>).width
  delete (current as Record<string, unknown>).height
  const r = readPlanStrict(JSON.stringify(current))
  assert.deepEqual(r.migrations, [])
  assert.equal(r.plan.planVersion, PLAN_VERSION)
})

test('UT-EV-01 fingerprint 字段集合只增：快照的每个字段都还在实现里', () => {
  const snap = JSON.parse(readFileSync(join(root, 'packages/engine/schema/contracts/fingerprint.json'), 'utf8')) as {
    version: string
    fields: string[]
  }
  const live: readonly string[] = FINGERPRINT_FIELDS
  const missing = snap.fields.filter((f) => !live.includes(f))
  assert.deepEqual(missing, [], 'fingerprint 只允许增字段')
  // 版本必须与实现里的 FINGERPRINT_VERSION 一致：升了字段却没升版本号 = 快照在说谎。
  assert.equal(snap.version, FINGERPRINT_VERSION)
})

test('UT-EV-01b 契约快照路径按契约名派生（不靠人工传路径）', () => {
  assert.equal(contractSnapshotPath('/repo', 'plan'), '/repo/packages/engine/schema/contracts/plan.json')
})
