/** 几何、材质、连杆、排版和运动共用这份能力目录。描述参数与执行逻辑来自同一个成员定义，避免查询结果漂移。 */
import { fail } from './errors.ts'
import type { MemberSpec } from './spec.ts'
import { GEOMETRY_SPECS } from './geometry/index.ts'
import { SHADING_SPECS } from './shading/index.ts'
import { LINKAGE_SPECS } from './linkage/index.ts'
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
  'linkage.rig',
  'linkage.fk',
  'linkage.ik',
  'linkage.attach',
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
  ...LINKAGE_SPECS,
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

/** 唯一清单：describe与测试都从这里读，不在别处维护第二份。 */
export const AUTHORING_CATALOG: Record<MemberName, MemberSpec> = build()

/** 供生成 `catalog.json` 与 describe 使用：按子目录分组的稳定顺序。 */
export function catalogEntries(): MemberSpec[] {
  return MEMBER_NAMES.map((name) => AUTHORING_CATALOG[name])
}
