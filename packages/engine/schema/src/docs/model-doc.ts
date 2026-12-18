/**
 * ModelDoc 的文档族声明。
 *
 * **只有类型，没有运行期代码**——这是刻意的：`scene3d` 会把 `model-doc` 打进页面 vendor
 * （`vendor/scene3d.min.js`），而 `@framegantry/schema` 的运行期入口带着 zod。
 * 让 `scene3d` 运行期 import 本包，等于把 zod 悄悄带进每个三维页面。
 * 所以这里只放「形状」，可执行的那一份在 `scene3d/src/model-doc.ts`（它 `import type` 本文件）。
 *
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
  /** 变体集：≤ 3 组；`select` 缺省取 `options[0]`，选择结果进 fingerprint 的 V 集合 */
  variants?: Record<string, DocVariantSet>
}
