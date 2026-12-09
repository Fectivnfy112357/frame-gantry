import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { ComponentManifest, ComponentManifestSet, TimelineNode } from '@framegantry/schema'
import { manifestKey } from '@framegantry/schema'

/**
 * 组件库在仓库里的位置（相对调用方传入的 root）。
 * M1 骨架搬迁：组件从 components/ 移到 src/components/，G3a 的字面量扫描共用同一个常量。
 */
export const COMPONENT_ROOT = 'src/components'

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

/** 本地目录扫描版索引（Phase A：不发布、不做按需优化）。 */
export function findComponentDir(root: string, id: string): string | null {
  const last = id.split('.').pop() as string
  for (const g of COMPONENT_GROUPS) {
    // 先按目录名（manifest.id 的末段）直取，再按 manifest.id 精确匹配
    const direct = join(root, COMPONENT_ROOT, g, last)
    if (existsSync(join(direct, 'manifest.json'))) {
      const m = JSON.parse(readFileSync(join(direct, 'manifest.json'), 'utf8')) as { id?: string }
      if (m.id === id) return direct
    }
  }
  for (const g of COMPONENT_GROUPS) {
    const gp = join(root, COMPONENT_ROOT, g)
    if (!existsSync(gp)) continue
    for (const name of readdirSync(gp)) {
      const dir = join(gp, name)
      if (!existsSync(join(dir, 'manifest.json'))) continue
      const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { id?: string }
      if (m.id === id) return dir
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
