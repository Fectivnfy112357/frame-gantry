import { RefuseError } from './internal/errors.ts'
import { PLAN_VERSION } from './version.ts'
import { inferAssetKind, layoutSchema, slotSchema } from './manifest.ts'
import { versionLessThan } from './version.ts'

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

/** 0.2.0 → 0.3.0：两个新字段都是可选的，迁移只升版本号，不改任何数据。 */
const step_0_2_0_to_0_3_0: MigrationStep = (plan) => ({ ...plan, planVersion: '0.3.0' })

export const PLAN_MIGRATIONS: PlanMigration[] = [
  {
    from: '0.1.0',
    to: '0.2.0',
    breaking: [
      'split width/height into compositionWidth/compositionHeight + outputWidth/outputHeight',
      'added reproStrategy (default none: one render per run)'
    ],
    note: 'DEVELOPMENT §2.3.1 v0.2 修正：G22 退役后默认只渲一次，旧 plan 迁移时补 reproStrategy=none'
  },
  {
    from: '0.2.0',
    to: '0.3.0',
    breaking: [
      'PlanComponent gained optional rect (absent = full frame, same pixels as before)',
      'PlanComponent gained optional nodeId (stable addressing for CameraDoc.target and slots)'
    ],
    note:
      'v0.3：只加两个可选字段，缺省语义与 0.2.0 逐位一致（rect 缺省=整帧、nodeId 缺省=无按节点寻址）；' +
      '迁移不改数据，只升 planVersion——不补 rect，补了就等于把「缺省」固化成值。'
  }
]

/**
 * G30②：manifest / schema 两个契约的版本线迁移说明（plan 走 PLAN_MIGRATIONS）。
 * 「升了版本但没有迁移说明」是阻断项，不是记录项。
 */
export interface ContractMigrationNote {
  contract: 'plan' | 'manifest' | 'project' | 'fingerprint'
  from: string
  to: string
  note: string
}

export const CONTRACT_MIGRATION_NOTES: ContractMigrationNote[] = [
  ...PLAN_MIGRATIONS.map((m) => ({ contract: 'plan' as const, from: m.from, to: m.to, note: m.note })),
  {
    contract: 'project',
    from: '0.2.0',
    to: '0.3.0',
    note:
      'TimelineNode 新增可选 rect{x,y,w,h}，坐标为合成画幅像素，供相同实例的 RenderPlan.rect 与栅格面板消费。' +
      '旧 Project 无需改写：缺省 rect 继续表示整帧；迁移不注入默认矩形，需使用局部面板时由调用方显式声明。'
  },
  {
    contract: 'manifest',
    from: '1.0.0',
    to: '1.1.0',
    note:
      'assets[] 新增必填字段 kind（封闭枚举：model/scene/model-doc/texture/environment/font/animation/audio/other）；' +
      'license 改为可空（null = 未登记来源，只作溯源留痕，不再参与任何准入裁决）。' +
      '迁移：用 migrateManifestAssets() 为旧条目按扩展名与内容推断一次 kind 并写回；推断不了的落 other。' +
      '旧版本清单声明新类型（例如 kind=scene 但 manifestVersion=1.0.0）应拒绝，不得静默当 other。'
  },
  {
    contract: 'manifest',
    from: '1.1.0',
    to: '1.2.0',
    note:
      '新增两个可选字段：layout{designWidth,designHeight,origin}（缺省 320×240 + top-left）与 ' +
      'slots[]{name,accepts,required}（缺省空集）；assets[].kind 扩到 13 值（新增 character/timeline/' +
      'camera-plan/palette，按 kind 记引入版本，1.1.0 清单声明这四个 kind 由 G4 阻断）。' +
      '迁移：migrateManifest() 补缺省并返回 warnings；写坏的值不改写、只记 warn 让 schema 继续拒。'
  },
  {
    contract: 'fingerprint',
    from: '1.0.0',
    to: '1.1.0',
    note:
      '只增三个字段，均为加法：variantSelections（V 集合：ModelDoc/CharacterDoc/TimelineDoc/CameraDoc 的' +
      '变体选择结果，键排序）、authoringVersion（T 集合：authoring 求解器版本）、authoringDegraded' +
      '（求解降级留痕：node/level/reason/errorBound/storageMode）。' +
      '迁移：migrateFingerprint() 只升 contractVersion 并留 warn，**不补空值**——1.0.0 的指纹' +
      '「没有记录」不等于「记录为空」，因此 compareFingerprints() 会对缺项判 C3（*-missing），' +
      '不得与 1.1.0 判 C1。旧基线不变：baseline/* 目录里的 fingerprint.json 原样可读。'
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
  return { ...raw, manifestVersion: '1.1.0', assets: migrated }
}

export interface MigratedManifestResult {
  manifest: Record<string, unknown>
  /** 实际执行的跳（'1.0.0->1.1.0' 形式），按序 */
  migrations: string[]
  /** 缺省回退与「值写坏了」的留痕；空数组 = 无需迁移 */
  warnings: string[]
}

/**
 * 清单契约的逐跳迁移（1.0.0 → 1.1.0 → 1.2.0）。
 *
 * 纪律与 plan 侧一致：**只补缺省，不猜已有值**。写坏的 layout/slots 不改写，
 * 只记 warn，让 manifestSchema 继续拒——迁移器不是「修复器」，把坏值修成好值
 * 会让「作者写错了」这件事在门禁之前就消失。
 */
export function migrateManifest(
  raw: Record<string, unknown>,
  readContent?: (path: string) => string | undefined
): MigratedManifestResult {
  const from = typeof raw.manifestVersion === 'string' ? raw.manifestVersion : ''
  const need110 = !from || versionLessThan(from, '1.1.0')
  const need120 = !from || versionLessThan(from, '1.2.0')
  let current: Record<string, unknown> = { ...raw }
  const migrations: string[] = []
  const warnings: string[] = []

  if (need110) {
    current = migrateManifestAssets(current, readContent) as Record<string, unknown>
    migrations.push('1.0.0->1.1.0')
  }
  if (need120) {
    if (current.layout === undefined) {
      current.layout = { designWidth: 320, designHeight: 240, origin: 'top-left' }
      warnings.push(
        'manifest.layout missing → default {designWidth:320,designHeight:240,origin:"top-left"} (same pixels as before; declare it to scale to 1080p)'
      )
    } else if (!layoutSchema.safeParse(current.layout).success) {
      warnings.push('manifest.layout present but invalid → not repaired; manifestSchema will reject it')
    }
    if (current.slots === undefined) {
      current.slots = []
      warnings.push(
        'manifest.slots missing → default [] (named slots are opt-in; declare them to let a TimelineDoc bind here)'
      )
    } else if (!Array.isArray(current.slots) || current.slots.some((s) => !slotSchema.safeParse(s).success)) {
      warnings.push('manifest.slots present but invalid → not repaired; manifestSchema will reject it')
    }
    current.manifestVersion = '1.2.0'
    migrations.push('1.1.0->1.2.0')
  }
  return { manifest: current, migrations, warnings }
}

const STEPS: Record<string, MigrationStep> = {
  '0.1.0->0.2.0': step_0_1_0_to_0_2_0,
  '0.2.0->0.3.0': step_0_2_0_to_0_3_0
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
