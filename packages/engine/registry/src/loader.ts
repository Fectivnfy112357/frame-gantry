import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve, sep } from 'node:path'
import type { ComponentManifest, ComponentManifestSet, TimelineNode } from '@framegantry/schema'
import { manifestKey } from '@framegantry/schema'

/**
 * 组件库的生产根（相对调用方传入的 root）。
 * 只有这个根进 registry 索引、库尺度审计与发布判据；主题 的字面量扫描共用同一个常量。
 */
export const COMPONENT_ROOT = 'components'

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
 * 项目级自定义组件根（受控入口）。
 *
 * 与两个内置根的区别：内置根里「生产根遮蔽夹具根」是既定行为；自定义根之间、以及自定义根与
 * 生产根之间出现同一个 manifest.id 时**必须失败**——静默遮蔽会让「我改了组件却没生效」变成
 * 最难查的一类故障。所以自定义根的解析先收集全部命中再判定，不取第一个。
 */
export class ComponentRootError extends Error {
  readonly code: string
  readonly target: string
  readonly detail: Record<string, unknown>
  constructor(code: string, target: string, detail: Record<string, unknown> = {}) {
    super(code + ': ' + target + (detail.message ? ' — ' + String(detail.message) : ''))
    this.name = 'ComponentRootError'
    this.code = code
    this.target = target
    this.detail = detail
  }
}

/**
 * 解析并校验项目级组件根。校验先于解析：非法根直接拒绝，不会让「半个根能用」悄悄生效。
 *
 * 拒绝项（都是显式错误码，不静默跳过）：
 *  - 路径为空 / 不存在 / 不是目录 → E_COMPONENT_ROOT_MISSING | E_COMPONENT_ROOT_NOT_DIR
 *  - 落在生产根或夹具根内部 → E_COMPONENT_ROOT_INSIDE_LIBRARY（那里由索引与夹具规则拥有）
 *  - 根下出现非分组目录 → E_COMPONENT_ROOT_GROUP_UNKNOWN（分组名单唯一产源是 COMPONENT_GROUPS）
 *  - 同一个根声明两次 → E_COMPONENT_ROOT_DUPLICATE
 *
 * 资产通过清单中的文件路径声明。
 * 把 assets 当分组会让「索引里能列出、按 id 却找不到」的分叉重新出现。
 */
export function resolveComponentRoots(root: string, extras: readonly string[] = []): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const entry of extras) {
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      throw new ComponentRootError('E_COMPONENT_ROOT_MISSING', String(entry), {
        message: 'root path must be a non-empty string'
      })
    }
    const abs = resolve(isAbsolute(entry) ? entry : join(root, entry))
    if (seen.has(abs)) {
      throw new ComponentRootError('E_COMPONENT_ROOT_DUPLICATE', entry, { message: 'root declared twice', path: abs })
    }
    if (!existsSync(abs)) {
      throw new ComponentRootError('E_COMPONENT_ROOT_MISSING', entry, { message: 'directory not found', path: abs })
    }
    if (!statSync(abs).isDirectory()) {
      throw new ComponentRootError('E_COMPONENT_ROOT_NOT_DIR', entry, { message: 'expected a directory', path: abs })
    }
    for (const builtin of COMPONENT_ROOTS) {
      const builtinAbs = resolve(root, builtin)
      if (abs === builtinAbs || abs.startsWith(builtinAbs + sep)) {
        throw new ComponentRootError('E_COMPONENT_ROOT_INSIDE_LIBRARY', entry, {
          message: 'root is inside ' + builtin + '; library membership and fixture rules are owned by that root',
          path: abs
        })
      }
    }
    for (const name of readdirSync(abs)) {
      const child = join(abs, name)
      if (!statSync(child).isDirectory()) continue
      if (!COMPONENT_GROUPS.includes(name)) {
        throw new ComponentRootError('E_COMPONENT_ROOT_GROUP_UNKNOWN', entry, {
          message: 'group directory "' + name + '" is not one of ' + COMPONENT_GROUPS.join(', '),
          path: child
        })
      }
    }
    seen.add(abs)
    out.push(abs)
  }
  return out
}

/**
 * 自定义根里的组件清单（不进 registry 索引：索引只由 listComponents 扫生产根决定）。
 * 供编译期解析日志与测试使用；顺序按 id 排序，两次调用一致。
 */
export function listComponentsIn(roots: readonly string[]): Array<{ id: string; dir: string }> {
  const out: Array<{ id: string; dir: string }> = []
  for (const rootAbs of roots) {
    for (const g of COMPONENT_GROUPS) {
      const gp = join(rootAbs, g)
      if (!existsSync(gp)) continue
      for (const name of readdirSync(gp)) {
        const dir = resolve(gp, name)
        if (!statSync(dir).isDirectory()) continue
        if (!existsSync(join(dir, 'manifest.json'))) continue
        if (existsSync(join(dir, '.fixture'))) continue
        // id 取清单里的 id，不取目录名：两者不一致时「按目录名当成 id」会让解析与审计各说一套
        const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { id?: string }
        out.push({ id: typeof m.id === 'string' ? m.id : name, dir })
      }
    }
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : 1))
}

/** 一次解析共享一个目录快照。下次编译重新读取，避免跨工程缓存清单。 */
export class ComponentIndex {
  private readonly roots = new Map<string, Map<string, string[]>>()
  private readonly manifests = new Map<string, ComponentManifest>()

  readManifest(dir: string): ComponentManifest {
    let manifest = this.manifests.get(dir)
    if (!manifest) {
      manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as ComponentManifest
      this.manifests.set(dir, manifest)
    }
    return manifest
  }

  hitsInRoot(rootAbs: string, id: string): string[] {
    let byId = this.roots.get(rootAbs)
    if (!byId) {
      byId = new Map()
      for (const g of COMPONENT_GROUPS) {
        const gp = join(rootAbs, g)
        if (!existsSync(gp)) continue
        for (const name of readdirSync(gp)) {
          const dir = join(gp, name)
          if (!existsSync(join(dir, 'manifest.json'))) continue
          const m = this.readManifest(dir)
          const dirs = byId.get(m.id) ?? []
          dirs.push(dir)
          byId.set(m.id, dirs)
        }
      }
      this.roots.set(rootAbs, byId)
    }
    return byId.get(id)?.slice() ?? []
  }
}

/**
 * 按 id 解析组件目录。
 * 顺序：项目级自定义根（显式声明，可有多个）→ 生产根 → 夹具根。
 *  - 自定义根命中多于一处、或与库内同名 → E_COMPONENT_ID_CONFLICT（不静默遮蔽）；
 *  - 生产根与夹具根同名仍按既定行为取生产根（夹具不得遮蔽库成员）。
 */
export function findComponentDir(
  root: string,
  id: string,
  extraRoots: readonly string[] = [],
  packagedComponentRoot?: string,
  index = new ComponentIndex()
): string | null {
  const extras = resolveComponentRoots(root, extraRoots)
  const customHits = extras.flatMap((r) => index.hitsInRoot(r, id))
  if (customHits.length > 1) {
    throw new ComponentRootError('E_COMPONENT_ID_CONFLICT', id, {
      message: 'component resolves to more than one custom root: ' + customHits.join(', ') + '; keep exactly one'
    })
  }
  const productionRoots = [
    resolve(root, COMPONENT_ROOT),
    ...(packagedComponentRoot ? [resolve(packagedComponentRoot)] : [])
  ]
  const productionHits = productionRoots.flatMap((componentRoot) => index.hitsInRoot(componentRoot, id))
  if (customHits.length > 0 && productionHits.length > 0) {
    throw new ComponentRootError('E_COMPONENT_ID_CONFLICT', id, {
      message: 'custom root provides ' + id + ' but a production root already has it at ' + String(productionHits[0])
    })
  }
  if (customHits.length > 0) return String(customHits[0])
  if (productionHits.length > 0) return String(productionHits[0])
  const fixtureHits = index.hitsInRoot(resolve(root, TEST_COMPONENT_ROOT), id)
  return fixtureHits.length > 0 ? String(fixtureHits[0]) : null
}
export function loadManifest(
  root: string,
  id: string,
  extraRoots: readonly string[] = [],
  packagedComponentRoot?: string,
  index = new ComponentIndex()
): ComponentManifest | null {
  const dir = findComponentDir(root, id, extraRoots, packagedComponentRoot, index)
  if (!dir) return null
  return index.readManifest(dir)
}

export function loadManifestSet(
  root: string,
  nodes: TimelineNode[],
  extraRoots: readonly string[] = [],
  packagedComponentRoot?: string,
  index = new ComponentIndex()
): { set: ComponentManifestSet; missing: string[] } {
  const set: ComponentManifestSet = new Map()
  const missing: string[] = []
  const seen = new Set<string>()
  const walk = (list: TimelineNode[]) => {
    for (const n of list) {
      const key = manifestKey(n.component.id, n.component.version)
      if (!seen.has(key)) {
        seen.add(key)
        const m = loadManifest(root, n.component.id, extraRoots, packagedComponentRoot, index)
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
 * registry 索引、G25⑤ 索引同步与 主题隔离 库尺度审计都以这份枚举为准，所以测试根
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

/** 组件根的四种来源（唯一分类）。装配解析要按来源判「覆盖 / 补充 / 冲突 / 夹具」。 */
export type ComponentRootKind = 'project' | 'packaged' | 'extra' | 'fixture'

export interface ComponentHit {
  kind: ComponentRootKind
  root: string
  dirs: string[]
}

/**
 * 按 id 收集**所有**根的命中，不做遮蔽决策。
 * 既有 findComponentDir 是「取第一个可用」的解析器：它把「同一根里两份」当成取第一个，
 * 这对装配图是静默失败——装配需要先看全量命中再判覆盖/冲突/重复，所以另给这个全量视图。
 */
export function componentHits(
  root: string,
  id: string,
  extraRoots: readonly string[] = [],
  packagedComponentRoot?: string,
  index = new ComponentIndex()
): ComponentHit[] {
  const extras = resolveComponentRoots(root, extraRoots)
  const buckets: ComponentHit[] = [
    { kind: 'project', root: resolve(root, COMPONENT_ROOT), dirs: index.hitsInRoot(resolve(root, COMPONENT_ROOT), id) },
    ...(packagedComponentRoot
      ? [
          {
            kind: 'packaged' as const,
            root: resolve(packagedComponentRoot),
            dirs: index.hitsInRoot(resolve(packagedComponentRoot), id)
          }
        ]
      : []),
    ...extras.map((r) => ({ kind: 'extra' as const, root: r, dirs: index.hitsInRoot(r, id) })),
    {
      kind: 'fixture',
      root: resolve(root, TEST_COMPONENT_ROOT),
      dirs: index.hitsInRoot(resolve(root, TEST_COMPONENT_ROOT), id)
    }
  ]
  return buckets.filter((b) => b.dirs.length > 0)
}
