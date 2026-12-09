import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { ComponentManifest, ComponentManifestSet, TimelineNode } from '@framegantry/schema'
import { manifestKey } from '@framegantry/schema'

/**
 * 组件库的生产根（相对调用方传入的 root）。
 * 只有这个根进 registry 索引、库尺度审计与发布判据；G3a 的字面量扫描共用同一个常量。
 */
export const COMPONENT_ROOT = 'src/components'

/**
 * 组件库的测试根：门禁夹具（带 .fixture 标记）住在这里。
 * 解析阶段可见（工程可以引用夹具组件），枚举/索引/发布判据不可见——
 * 「哪些组件是库成员」由 listComponents 只扫 COMPONENT_ROOT 决定，不靠夹具自己声明。
 */
export const TEST_COMPONENT_ROOT = 'tests/fixtures/components'

/**
 * 组件解析根列表（唯一一份）：生产根优先，其次是测试根。
 * 同一个 id 在两处都存在时取生产根——夹具不得遮蔽库成员。
 */
export const COMPONENT_ROOTS: readonly string[] = [COMPONENT_ROOT, TEST_COMPONENT_ROOT]

/**
 * 组件分组白名单（唯一产源）。
 *
 * 搬迁前这里有两份不一致的副本：findComponentDir 用 9 组、listComponents 用 8 组，且两份都含
 * 一个磁盘上并不存在的 `assets` 组——结果是「索引里能列出、按 id 却找不到」的分叉。assets 是
 * 资产目录概念，不是组件分组；两份合成这一处并去掉它。
 */
export const COMPONENT_GROUPS: readonly string[] = [
  'atoms',
  'effects',
  'shots',
  'segments',
  'layouts',
  'dataviz',
  'hud',
  'shared'
]

/**
 * 按 id 解析组件目录（多根，Phase A：不发布、不做按需优化）。
 * 根的顺序见 COMPONENT_ROOTS：生产根先行，测试根兜底。
 */
export function findComponentDir(root: string, id: string): string | null {
  const last = id.split('.').pop() as string
  for (const r of COMPONENT_ROOTS) {
    for (const g of COMPONENT_GROUPS) {
      // 先按目录名（manifest.id 的末段）直取，再按 manifest.id 精确匹配
      const direct = join(root, r, g, last)
      if (existsSync(join(direct, 'manifest.json'))) {
        const m = JSON.parse(readFileSync(join(direct, 'manifest.json'), 'utf8')) as { id?: string }
        if (m.id === id) return direct
      }
    }
  }
  for (const r of COMPONENT_ROOTS) {
    for (const g of COMPONENT_GROUPS) {
      const gp = join(root, r, g)
      if (!existsSync(gp)) continue
      for (const name of readdirSync(gp)) {
        const dir = join(gp, name)
        if (!existsSync(join(dir, 'manifest.json'))) continue
        const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { id?: string }
        if (m.id === id) return dir
      }
    }
  }
  return null
}

export function loadManifest(root: string, id: string): ComponentManifest | null {
  const dir = findComponentDir(root, id)
  if (!dir) return null
  return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as ComponentManifest
}

export function loadManifestSet(root: string, nodes: TimelineNode[]): { set: ComponentManifestSet; missing: string[] } {
  const set: ComponentManifestSet = new Map()
  const missing: string[] = []
  const seen = new Set<string>()
  const walk = (list: TimelineNode[]) => {
    for (const n of list) {
      const key = manifestKey(n.component.id, n.component.version)
      if (!seen.has(key)) {
        seen.add(key)
        const m = loadManifest(root, n.component.id)
        if (m) set.set(key, m)
        else missing.push(n.component.id)
      }
      if (n.children) walk(n.children)
    }
  }
  walk(nodes)
  return { set, missing }
}

/**
 * 枚举库成员：**只扫生产根**（COMPONENT_ROOT）。
 * registry 索引、G25⑤ 索引同步与 G29 库尺度审计都以这份枚举为准，所以测试根
 * （tests/fixtures/components）不会进索引或发布判据——区分点在这里，不在夹具的 .fixture 标记上。
 */
export function listComponents(root: string): Array<{ id: string; dir: string }> {
  const out: Array<{ id: string; dir: string }> = []
  for (const g of COMPONENT_GROUPS) {
    const gp = join(root, COMPONENT_ROOT, g)
    if (!existsSync(gp)) continue
    for (const name of readdirSync(gp)) {
      const dir = resolve(gp, name)
      if (!statSync(dir).isDirectory()) continue
      if (!existsSync(join(dir, 'manifest.json'))) continue
      // 故障夹具（.fixture 标记）不参与库尺度审计与索引发布：它们是门的输入，不是库成员。
      if (existsSync(join(dir, '.fixture'))) continue
      out.push({ id: name, dir })
    }
  }
  return out
}
