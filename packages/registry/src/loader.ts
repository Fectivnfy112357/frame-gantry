import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { ComponentManifest, ComponentManifestSet, TimelineNode } from '@render-sdk/schema'
import { manifestKey } from '@render-sdk/schema'

/** 本地目录扫描版索引（Phase A：不发布、不做按需优化）。 */
export function findComponentDir(root: string, id: string): string | null {
  const groups = ['atoms', 'effects', 'shots', 'segments', 'layouts', 'dataviz', 'hud', 'assets', 'shared']
  const last = id.split('.').pop() as string
  for (const g of groups) {
    // 先按目录名（manifest.id 的末段）直取，再按 manifest.id 精确匹配
    const direct = join(root, 'components', g, last)
    if (existsSync(join(direct, 'manifest.json'))) {
      const m = JSON.parse(readFileSync(join(direct, 'manifest.json'), 'utf8')) as { id?: string }
      if (m.id === id) return direct
    }
  }
  for (const g of groups) {
    const gp = join(root, 'components', g)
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
  const groups = ['atoms', 'effects', 'shots', 'segments', 'layouts', 'dataviz', 'hud', 'assets']
  for (const g of groups) {
    const gp = join(root, 'components', g)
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
