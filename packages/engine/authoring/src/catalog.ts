/**
 * 32 个成员的唯一清单（计划 §7.2 + §7.4.1 的回看结果；EXT-08 新增 `anchor.route`）。
 *
 * **计数为什么是 31**：§7.2 的候选名共 34 个，按 K-1 的判据「同一份数据 + 同一套数学」合并三组：
 *   G-1 `form.path` / `form.bezier`  → `form.path`（bezier 分支）
 *   G-2 `form.offset` / `cel.outline` → `form.offset`（stroke 模式 = 外扩 − 内缩）
 *   G-3 `camera.path` / `camera.at`   → `camera.path`（同一张 3D 弧长表，s 为归一化弧长）
 * 合并**必须**满足「同一份数据 + 同一套数学」；三组都满足（见 tests/unit/authoring/catalog.test.ts 的
 * `UT-AUTHORING-000` 与开发文档 §3.14 的配对表）。
 *
 * **§7.4.1 回看的 6 个实做点怎么落**（它们不在 34 个候选名里，但计数不变）：
 *   `snapPolygonToGrid` → `form.path` 的 `snap` 选项（贴格剪影是 path 数据模型的一部分）
 *   `expandBand`        → `palette.ramp` 的 stops → samples 展开
 *   `presentCellField`  → `cel.shade` 的 `field` 直通分支（呈现层，不做第二份呈现逻辑）
 *   `unitCellReport`    → `shapeSolve` 的 `units`（单元聚合不是独立求解函数）
 *   `form/ribbon.ts`    → `form.offset` 的 `widths` 分支（带宽轮廓，N1 的形状侧）
 *   `form/taper.ts`     → 同上（由粗到细就是宽度沿弧长递减的 ribbon）
 */
import { fail } from './errors.ts'
import type { MemberSpec } from './spec.ts'
import { GEOMETRY_SPECS } from './geometry/index.ts'
import { SHADING_SPECS } from './shading/index.ts'
import { FIGURE_SPECS } from './figure/index.ts'
import { TYPOGRAPHY_SPECS } from './typography/index.ts'
import { MOTION_SPECS } from './motion/index.ts'

export const MEMBER_NAMES = [
  'anchor.route',
  'form.path',
  'form.offset',
  'form.boolean',
  'form.mirror',
  'form.measure',
  'path.spline',
  'path.at',
  'geo.module',
  'geo.array',
  'geo.scatter',
  'cel.ramp',
  'cel.shade',
  'palette.ramp',
  'palette.lock',
  'material.grade',
  'material.surface',
  'light.rig',
  'figure.rig',
  'figure.fk',
  'figure.ik',
  'figure.attach',
  'type.metrics',
  'type.layout',
  'type.mask',
  'camera.rig',
  'camera.path',
  'camera.match',
  'camera.dof',
  'anim.key',
  'anim.curve',
  'anim.stagger'
] as const

export type MemberName = (typeof MEMBER_NAMES)[number]

const ALL_SPECS: MemberSpec[] = [
  ...GEOMETRY_SPECS,
  ...SHADING_SPECS,
  ...FIGURE_SPECS,
  ...TYPOGRAPHY_SPECS,
  ...MOTION_SPECS
]

function build(): Record<MemberName, MemberSpec> {
  const out = {} as Record<MemberName, MemberSpec>
  for (const item of ALL_SPECS) {
    if (!(MEMBER_NAMES as readonly string[]).includes(item.name)) {
      fail('E_AUTHORING_CATALOG', '/' + item.name, 'spec name is not in MEMBER_NAMES')
    }
    if (out[item.name as MemberName]) fail('E_AUTHORING_CATALOG', '/' + item.name, 'duplicate spec')
    out[item.name as MemberName] = item
  }
  for (const name of MEMBER_NAMES) {
    if (!out[name]) fail('E_AUTHORING_CATALOG', '/' + name, 'member has no spec (params/defaults/errors missing)')
  }
  return out
}

/** 唯一清单：describe（P5）与测试都从这里读，不在别处维护第二份。 */
export const AUTHORING_CATALOG: Record<MemberName, MemberSpec> = build()

/** 供生成 `catalog.json` 与 describe 使用：按子目录分组的稳定顺序。 */
export function catalogEntries(): MemberSpec[] {
  return MEMBER_NAMES.map((name) => AUTHORING_CATALOG[name])
}
