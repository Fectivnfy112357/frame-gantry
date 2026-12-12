import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { canonicalPaths } from '@framegantry/schema'
import type { AssemblyDoc, AssemblyFault, ComponentManifest } from '@framegantry/schema'
import { ComponentRootError, componentHits, resolveComponentRoots } from './loader.ts'
import type { ComponentRootKind } from './loader.ts'

/**
 * 装配解析（QP2-01）：把声明绑到**真实**的组件根，并在冲突处明确拒绝而不是遮蔽。
 *
 * 与生产解析的关系：这里只做「装配图需要的严格判定」，最终 plan/实例仍由
 * resolveProject（生产 resolver）产出——不另造一套解析器。
 *
 * 四条判定（都是拒绝，不是告警）：
 *  1 版本不符不回落：目录里的 manifest.version 必须等于声明版本；
 *  2 根内重复拒：同一个根里出现两份同 id 的目录；
 *  3 额外根只补充：额外根与项目根/随包根出现同一个 id 即冲突；
 *  4 夹具根不进生产：命中 tests/fixtures/components 只有在显式允许时才可用。
 */
export interface AssemblyResolveOptions {
  root: string
  packagedComponentRoot?: string
  /** 隔离测试才允许命中夹具根；生产装配必须为 false（缺省） */
  allowFixtureRoot?: boolean
}

export interface ResolvedAssemblyComponent {
  declaredPath: string
  instancePath: string
  id: string
  version: string
  stage: string
  dir: string
  rootKind: ComponentRootKind
  manifest: ComponentManifest
}

export interface AssemblyResolution {
  ok: boolean
  faults: AssemblyFault[]
  components: ResolvedAssemblyComponent[]
  roots: Array<{ kind: ComponentRootKind; path: string }>
  extras: string[]
}

function fault(input: AssemblyFault): AssemblyFault {
  return input
}

function readManifest(dir: string): ComponentManifest | null {
  const path = join(dir, 'manifest.json')
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as ComponentManifest
  } catch {
    return null
  }
}

/** 额外根必须在项目根内部：装配图不绑定外部目录（外部新 vendor/资源不在声明面）。 */
function inside(root: string, abs: string): boolean {
  const base = resolve(root)
  const target = resolve(abs)
  return target === base || target.startsWith(base + sep)
}

export function resolveAssembly(doc: AssemblyDoc, opts: AssemblyResolveOptions): AssemblyResolution {
  const faults: AssemblyFault[] = []
  const rawExtras = doc.roots?.extras ?? []
  for (const [i, extra] of rawExtras.entries()) {
    const abs = resolve(opts.root, extra)
    if (!inside(opts.root, abs)) {
      faults.push(
        fault({
          code: 'E_ASM_ROOT_OUTSIDE',
          pointer: '/roots/extras/' + i,
          stage: 'resolve',
          what: '额外组件根不在项目根内：' + extra,
          why: '候选装配只补充项目内已声明的根；外部目录等于绑定外部代码与 vendor',
          alternatives: ['把该根放进项目根内（如 components/<group>/ 或项目内的自定义根）']
        })
      )
    }
  }
  let extras: string[] = []
  try {
    extras = resolveComponentRoots(opts.root, rawExtras)
  } catch (err) {
    const e = err as ComponentRootError
    faults.push(
      fault({
        code: 'E_ASM_ROOT_INVALID',
        pointer: '/roots/extras',
        stage: 'resolve',
        what: String(e.message ?? err),
        why: '额外根先校验再解析：非法根不让「半个根能用」悄悄生效',
        alternatives: ['按 loader 的根规则修正（存在、是目录、分组名在闭集内、不重复声明）']
      })
    )
  }
  if (faults.length > 0) return { ok: false, faults, components: [], roots: [], extras }

  const canonical = canonicalPaths(doc)
  const pointers = new Map<string, string>()
  const walkPointer = (nodes: AssemblyDoc['components'], pointer: string) => {
    nodes.forEach((node, i) => {
      pointers.set(node.path, pointer + '/' + i)
      if (node.children) walkPointer(node.children, pointer + '/' + i + '/children')
    })
  }
  walkPointer(doc.components, '/components')

  const components: ResolvedAssemblyComponent[] = []
  const roots = new Map<string, { kind: ComponentRootKind; path: string }>()

  const walk = (nodes: AssemblyDoc['components']) => {
    for (const node of nodes) {
      const pointer = pointers.get(node.path) ?? '/components'
      const hits = componentHits(opts.root, node.component.id, rawExtras, opts.packagedComponentRoot)
      const label = node.component.id + '@' + node.component.version
      const reject = (code: string, what: string, why: string, alternatives: string[]) =>
        faults.push(
          fault({
            code,
            pointer: pointer + '/component',
            stage: 'resolve',
            componentId: node.component.id,
            componentVersion: node.component.version,
            what,
            why,
            alternatives
          })
        )

      const duplicates = hits.filter((h) => h.dirs.length > 1)
      if (duplicates.length > 0) {
        reject(
          'E_ASM_ROOT_DUPLICATE',
          '同一个根里出现 ' + duplicates[0]!.dirs.length + ' 份 ' + label,
          '根内重复时「按 id 取第一个」是静默遮蔽；装配图必须唯一',
          ['删掉其中一份，或在声明里换成另一份的 id']
        )
        continue
      }
      const byKind = (kind: ComponentRootKind) => hits.find((h) => h.kind === kind)
      const project = byKind('project')
      const packaged = byKind('packaged')
      const extraHits = hits.filter((h) => h.kind === 'extra')
      const fixture = byKind('fixture')

      if (extraHits.length > 0 && (project || packaged)) {
        reject(
          'E_ASM_ROOT_CONFLICT',
          '额外根与项目根/随包根同时提供 ' + label,
          '额外根只补充，不覆盖：同 id 出现两处时无法判断作者指的是哪一份',
          ['从额外根里删掉该组件，或改用随包/项目根里的那一份']
        )
        continue
      }
      if (extraHits.length > 1) {
        reject(
          'E_ASM_ROOT_CONFLICT',
          '两个额外根同时提供 ' + label,
          '额外根之间也必须唯一；多个根命中同一 id 时取哪一个都是猜',
          ['只保留一个额外根提供该组件']
        )
        continue
      }
      const isolatedFixture = fixture && opts.allowFixtureRoot ? fixture : undefined
      const winner = project ?? packaged ?? extraHits[0] ?? isolatedFixture
      if (!winner) {
        if (fixture) {
          reject(
            'E_ASM_FIXTURE_NOT_ALLOWED',
            '只有夹具根提供 ' + label,
            '夹具组件是门的输入，不是库成员；生产装配里命中夹具根等于把夹具当产品',
            ['把该组件放进项目根或随包根，或在隔离测试里显式允许夹具根']
          )
        } else {
          reject(
            'E_ASM_COMPONENT_MISSING',
            '找不到组件 ' + label,
            '装配图只能引用真实存在的组件；缺失时不存在「跳过这个节点」的降级',
            ['补齐该组件，或从装配图里删掉该节点']
          )
        }
        continue
      }
      if (project && packaged) {
        roots.set('packaged:' + packaged.root, { kind: 'packaged', path: packaged.root })
      }
      const dir = winner.dirs[0] as string
      const manifest = readManifest(dir)
      if (!manifest) {
        reject(
          'E_ASM_MANIFEST_INVALID',
          label + ' 的 manifest.json 不可读或不是 JSON',
          '清单是解析的输入；读不出清单时无法确定版本与阶段臂',
          ['修正该组件的 manifest.json']
        )
        continue
      }
      if (String(manifest.version) !== node.component.version) {
        reject(
          'E_ASM_VERSION_NOT_PINNED',
          '声明 ' + label + '，实际清单版本是 ' + String(manifest.version),
          '版本不符不回落：按目录里的版本顶替声明版本，会让「我锁的版本」变成空话',
          ['把声明版本改成 ' + String(manifest.version) + '，或换成该版本的组件目录']
        )
        continue
      }
      roots.set(winner.kind + ':' + winner.root, { kind: winner.kind, path: winner.root })
      components.push({
        declaredPath: node.path,
        instancePath: canonical.get(node.path) ?? node.path,
        id: node.component.id,
        version: node.component.version,
        stage: node.stage,
        dir,
        rootKind: winner.kind,
        manifest
      })
      if (node.children) walk(node.children)
    }
  }
  walk(doc.components)

  return {
    ok: faults.length === 0,
    faults,
    components,
    roots: [...roots.values()].sort((a, b) => (a.path < b.path ? -1 : 1)),
    extras
  }
}

/** 真实路径（用于凭据里记录「到底读的是哪个目录」；软链按解析后的真实路径记）。 */
export function realRoot(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}
