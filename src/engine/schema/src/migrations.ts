import { RefuseError } from './internal/errors.ts'
import { MANIFEST_VERSION, PLAN_VERSION } from './version.ts'
import { inferAssetKind } from './manifest.ts'

/**
 * §4.3 G30②③：版本兼容与迁移。
 *
 * 「旧 plan 必须被拒绝或**显式**迁移，不得尽力解析」——本文件是那条口径的唯一实现：
 *  - readPlanStrict：只接受当前 PLAN_VERSION；旧版本直接 Refuse（F3），不做字段猜测；
 *  - migratePlan：按 PLAN_MIGRATIONS 的显式步骤逐跳迁移，每一步都有名字与 breaking 清单；
 *  - 没有登记路径的版本 → E_PLAN_VERSION_UNSUPPORTED（拒绝，而不是「读一半」）。
 */
export interface PlanMigration {
  from: string
  to: string
  /** 该跳里发生的破坏性变更（升版本的理由，逐条可读） */
  breaking: string[]
  note: string
}

type MigrationStep = (plan: Record<string, unknown>) => Record<string, unknown>

/** 0.1.0 → 0.2.0：拆分 composition/output 尺寸，新增 reproStrategy（§2.3.1 v0.2 修正）。 */
const step_0_1_0_to_0_2_0: MigrationStep = (plan) => {
  const width = plan.compositionWidth ?? plan.width
  const height = plan.compositionHeight ?? plan.height
  const out: Record<string, unknown> = { ...plan }
  delete out.width
  delete out.height
  return {
    ...out,
    planVersion: '0.2.0',
    compositionWidth: width,
    compositionHeight: height,
    outputWidth: plan.outputWidth ?? width,
    outputHeight: plan.outputHeight ?? height,
    reproStrategy: plan.reproStrategy ?? 'none'
  }
}

export const PLAN_MIGRATIONS: PlanMigration[] = [
  {
    from: '0.1.0',
    to: '0.2.0',
    breaking: [
      'split width/height into compositionWidth/compositionHeight + outputWidth/outputHeight',
      'added reproStrategy (default none: one render per run)'
    ],
    note: 'DEVELOPMENT §2.3.1 v0.2 修正：G22 退役后默认只渲一次，旧 plan 迁移时补 reproStrategy=none'
  }
]

/**
 * G30②：manifest / schema 两个契约的版本线迁移说明（plan 走 PLAN_MIGRATIONS）。
 * 「升了版本但没有迁移说明」是阻断项，不是记录项。
 */
export interface ContractMigrationNote {
  contract: 'plan' | 'manifest' | 'project'
  from: string
  to: string
  note: string
}

export const CONTRACT_MIGRATION_NOTES: ContractMigrationNote[] = [
  ...PLAN_MIGRATIONS.map((m) => ({ contract: 'plan' as const, from: m.from, to: m.to, note: m.note })),
  {
    contract: 'manifest',
    from: '1.0.0',
    to: '1.1.0',
    note:
      'assets[] 新增必填字段 kind（封闭枚举：model/scene/model-doc/texture/environment/font/animation/audio/other）；' +
      'license 改为可空（null = 未登记来源，只作溯源留痕，不再参与任何准入裁决）。' +
      '迁移：用 migrateManifestAssets() 为旧条目按扩展名与内容推断一次 kind 并写回；推断不了的落 other。' +
      '旧版本清单声明新类型（例如 kind=scene 但 manifestVersion=1.0.0）应拒绝，不得静默当 other。'
  }
]

export interface MigratedManifest {
  manifestVersion: string
  assets: unknown[]
  [key: string]: unknown
}

/**
 * 清单契约 1.0.0 → 1.1.0 的显式迁移（§10.3）。
 * 只补 kind 与版本号；不做其它字段猜测（拒绝「尽力解析」）。
 */
export function migrateManifestAssets(
  raw: Record<string, unknown>,
  readContent?: (path: string) => string | undefined
): MigratedManifest {
  const assets = Array.isArray(raw.assets) ? raw.assets : []
  const migrated = assets.map((a) => {
    const entry = a as Record<string, unknown>
    if (typeof entry.kind === 'string' && entry.kind.trim() !== '') return entry
    const path = typeof entry.path === 'string' ? entry.path : ''
    const content = readContent && path ? readContent(path) : undefined
    return { ...entry, kind: inferAssetKind(path, content) }
  })
  return { ...raw, manifestVersion: MANIFEST_VERSION, assets: migrated }
}

const STEPS: Record<string, MigrationStep> = {
  '0.1.0->0.2.0': step_0_1_0_to_0_2_0
}

/** 返回 from → to 的逐跳迁移清单；已是 to 时返回 []；没有登记路径返回 null。 */
export function findPlanMigrationPath(from: string, to: string = PLAN_VERSION): PlanMigration[] | null {
  if (from === to) return []
  const path: PlanMigration[] = []
  let cursor = from
  for (let hop = 0; hop < 16; hop++) {
    const next = PLAN_MIGRATIONS.find((m) => m.from === cursor && m.to !== cursor)
    if (!next) return null
    path.push(next)
    cursor = next.to
    if (cursor === to) return path
  }
  return null
}

function planVersionOf(plan: Record<string, unknown>): string | undefined {
  const v = plan.planVersion
  return typeof v === 'string' && v.trim() ? v : undefined
}

/** 显式迁移：每一步都必须有 STEPS 实现，否则拒绝（登记了却没实现 = 迁移是假的）。 */
export function migratePlan(raw: unknown): { plan: Record<string, unknown>; migrations: PlanMigration[] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new RefuseError('E_PLAN_MALFORMED', {
      what: 'plan object',
      why: 'plan must be a JSON object with a planVersion field',
      alternatives: ['write a RenderPlan with the current compiler (framegantry full)']
    })
  }
  const plan = { ...(raw as Record<string, unknown>) }
  const from = planVersionOf(plan)
  if (!from) {
    throw new RefuseError('E_PLAN_VERSION_MISSING', {
      what: 'plan.planVersion',
      why: 'a plan without planVersion cannot be checked against the contract',
      alternatives: ['regenerate the plan with the current compiler']
    })
  }
  const path = findPlanMigrationPath(from)
  if (!path) {
    throw new RefuseError('E_PLAN_VERSION_UNSUPPORTED', {
      what: 'plan.planVersion ' + from,
      why: 'no registered migration reaches ' + PLAN_VERSION + '; best-effort parsing would silently mis-render',
      alternatives: [
        'regenerate the plan with the current compiler',
        'register an explicit migration in schema/migrations.ts'
      ]
    })
  }
  let current = plan
  for (const migration of path) {
    const key = migration.from + '->' + migration.to
    const step = STEPS[key]
    if (!step) {
      throw new RefuseError('E_PLAN_MIGRATION_NOT_IMPLEMENTED', {
        what: key,
        why: 'the migration is registered in PLAN_MIGRATIONS but has no implementation',
        alternatives: ['implement the step in schema/migrations.ts or remove the registration']
      })
    }
    current = step(current)
    current.planVersion = migration.to
  }
  return { plan: current, migrations: path }
}

/** 严格读取：当前版本原样返回，旧版本拒绝并要求显式迁移（不默默升级）。 */
export function readPlanStrict(text: string): { plan: Record<string, unknown>; migrations: PlanMigration[] } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (err) {
    throw new RefuseError('E_PLAN_MALFORMED', {
      what: 'plan.json',
      why: 'not valid JSON: ' + (err as Error).message.slice(0, 120),
      alternatives: ['regenerate the plan with the current compiler']
    })
  }
  const plan = (parsed ?? {}) as Record<string, unknown>
  const from = planVersionOf(plan)
  if (!from) {
    throw new RefuseError('E_PLAN_VERSION_MISSING', {
      what: 'plan.planVersion',
      why: 'a plan without planVersion cannot be checked against the contract',
      alternatives: ['regenerate the plan with the current compiler']
    })
  }
  if (from !== PLAN_VERSION) {
    throw new RefuseError('E_PLAN_VERSION_REQUIRES_MIGRATION', {
      what: 'plan.planVersion ' + from,
      why: 'the current contract is ' + PLAN_VERSION + '; old plans are not parsed best-effort',
      alternatives: [
        'migratePlan(plan) to apply the registered migrations',
        'regenerate the plan with the current compiler'
      ]
    })
  }
  return { plan, migrations: [] }
}
