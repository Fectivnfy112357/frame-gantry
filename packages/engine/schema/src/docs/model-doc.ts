/**
 * ModelDoc 的文档族声明（D3；设计 §2.8.2 的第一行）。
 *
 * **只有类型，没有运行期代码**——这是刻意的：`scene3d` 会把 `model-doc` 打进页面 vendor
 * （`vendor/scene3d.min.js`），而 `@framegantry/schema` 的运行期入口带着 zod。
 * 让 `scene3d` 运行期 import 本包，等于把 zod 悄悄带进每个三维页面。
 * 所以这里只放「形状」，可执行的那一份在 `scene3d/src/model-doc.ts`（它 `import type` 本文件）。
 *
 * 本批新增的三个字段（计划 §5.3 D3「需改造 7 之一」）：
 *  - `tool`：产出本份节点树的求解工具名（`geo.*` / `form.*` / `path.*` 之一）。封闭名单由
 *    `authoring` 从 `MEMBER_NAMES` 派生并注入 scene3d；scene3d 在 validate/build 期拒绝名单外名称。
 *    `params` 仅保留工具参数面，本批不执行工具求解。
 *  - `params`：该工具的参数面。纯数据（JSON 标量/数组/对象），必带 `tool` 才有意义。
 *  - `variants`：变体集声明（组合而非复制），单 doc ≤ 3 组；选择结果进 fingerprint 的 V 集合。
 *    布尔失败仍走 `degraded[]`，与变体无关。
 */
import type { DocVariantSet } from './common.ts'

export type Vec3 = [number, number, number]
export type Vec2 = [number, number]

export interface Transform {
  position?: Vec3
  rotation?: Vec3
  scale?: Vec3
}

export interface MaterialSpec {
  /** 颜色取语义 token 名（color.accent 这类），不写色值 */
  base: string
  roughness?: number | string
  metalness?: number | string
  emissive?: string
  opacity?: number
  transmission?: number
}

export interface ModelNode {
  id: string
  type: string
  material?: string
  transform?: Transform
  children?: string[]
  [param: string]: unknown
}

export interface ModelDoc {
  units?: 'm' | 'cm' | 'mm'
  materials?: Record<string, MaterialSpec>
  nodes: ModelNode[]
  /** 产出 nodes 的求解工具名；给了就必须给 params（反之亦然） */
  tool?: string
  /** 工具参数面（纯数据） */
  params?: Record<string, unknown>
  /** 变体集：≤ 3 组；`select` 缺省取 `options[0]`，选择结果进 fingerprint 的 V 集合 */
  variants?: Record<string, DocVariantSet>
}
