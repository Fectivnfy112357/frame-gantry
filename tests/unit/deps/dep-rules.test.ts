import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const cfg = require('../../../.dependency-cruiser.cjs') as {
  forbidden: Array<{ name: string; from: { path: string }; to?: { path: string }; module?: { path: string } }>
}
const root = fileURLToPath(new URL('../../../', import.meta.url))

/** M4 骨架搬迁后的源码根：内核包 + SDK + 组件库（与被测规则里的前缀一一对应）。 */
const SOURCE_ROOTS = ['packages/engine', 'packages/sdk', 'components']
const ENGINE_PACKAGES = [
  'schema',
  'det',
  'raster',
  'registry',
  'compiler',
  'runtime',
  'postprocess',
  'validator',
  'gates',
  'game',
  'scene3d'
]

interface Edge {
  from: string
  to: string
  spec: string
}

function collect(dir: string, edges: Edge[], relBase = ''): Edge[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    const rel = relBase ? relBase + '/' + e.name : e.name
    if (e.isDirectory()) collect(p, edges, rel)
    else if (e.name.endsWith('.ts')) {
      const text = readFileSync(p, 'utf8')
      for (const m of text.matchAll(/from '([^']+)'/g)) {
        edges.push({ from: rel, to: '', spec: m[1] as string })
      }
    }
  }
  return edges
}

/** 作用域名 → 磁盘目录。SDK 的两个包不在 packages/engine 下，不能在映射里压成同一层。 */
function scopedPackageDir(pkg: string): string | null {
  if (ENGINE_PACKAGES.includes(pkg)) return 'packages/engine/' + pkg
  if (pkg === 'sdk') return 'packages/sdk/api'
  if (pkg === 'cli') return 'packages/sdk/cli'
  return null
}

function resolveTarget(fromRel: string, spec: string): string | null {
  if (spec.startsWith('@framegantry/')) {
    const pkg = spec.slice('@framegantry/'.length).split('/')[0] as string
    return scopedPackageDir(pkg)
  }
  if (!spec.startsWith('.')) return null
  const base = fromRel.split('/').slice(0, -1).join('/')
  const parts = (base ? base.split('/') : []).concat(spec.split('/'))
  const out: string[] = []
  for (const part of parts) {
    if (part === '.' || part === '') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return out.join('/')
}

/**
 * 两种判据：
 *  - to.path：按解析后的目标路径（磁盘上的文件）判；
 *  - module.path（规则级，不是 to 的属性）：按源码里写的模块说明符判——
 *    深导入只有这一种判法，因为解析后它与包根同形。
 */
function violates(
  rule: { from: { path: string }; to?: { path: string }; module?: { path: string } },
  edge: Edge
): boolean {
  if (!new RegExp(rule.from.path).test(edge.from)) return false
  if (rule.module) return new RegExp(rule.module.path).test(edge.spec)
  return new RegExp((rule.to as { path: string }).path).test(edge.to)
}

test('UT-DEP-01..08 十条依赖规则（8 条骨架 + 族下行与深导入）：真实源码零违规', () => {
  const edges: Edge[] = []
  for (const dir of SOURCE_ROOTS) collect(join(root, dir), edges, '')
  const withTarget = edges.map((e) => ({ ...e, to: resolveTarget(e.from, e.spec) ?? '' }))
  const violations: string[] = []
  for (const rule of cfg.forbidden) {
    for (const e of withTarget) {
      if (violates(rule, e)) violations.push(rule.name + ': ' + e.from + ' -> ' + e.spec)
    }
  }
  assert.deepEqual(violations, [])
  // 10 条逻辑规则（8 条骨架 + §4.3 C5 的族下行与深导入）：runtime ↔ validator 双向禁入在 depcruise 里
  // 必须拆成两条，因此配置文件有 11 个 forbidden 项。
  assert.equal(cfg.forbidden.length, 11)
  const logical = new Set(
    cfg.forbidden.map((r) => (r.name === 'no-validator-imports-runtime' ? 'no-runtime-validator-cross' : r.name))
  )
  assert.equal(logical.size, 10)
  // 规则表不得残留搬迁前的路径前缀：引擎与 SDK 都在 packages/** 下、组件在 components/，规则若还写
  // src/engine、src/sdk、src/components 就是空规则。光看字面不够——前缀还得指得到磁盘上的真目录，
  // 否则规则虽然能编译，却一条边都匹配不上（M1 踩过的「静默变绿」）。
  for (const rule of cfg.forbidden) {
    const sides: Array<[string, string]> = [['from', rule.from.path]]
    // module 判据的「路径」是模块说明符，不是磁盘前缀，不参与「前缀能在磁盘上解析」这一条
    if (rule.to?.path) sides.push(['to', rule.to.path])
    for (const [side, path] of sides) {
      assert.ok(
        !path.includes('src/engine') && !path.includes('src/sdk') && !path.includes('src/components'),
        side + ' 仍在用搬迁前的路径前缀: ' + rule.name
      )
      assert.match(
        path,
        /^\^(packages|components|src)(\/|$)/,
        side + ' 的路径必须锚定在 packages/、components/ 或 src/ 下: ' + rule.name
      )
      // 前缀可能指向目录（…/postprocess），也可能指向文件前缀（…/schema/src/project → project.ts）
      const literal = path.replace(/^\^/, '').split('(')[0]!.replace(/\/$/, '')
      const abs = join(root, literal)
      const resolvable =
        existsSync(abs) ||
        (existsSync(dirname(abs)) && readdirSync(dirname(abs)).some((n) => n.startsWith(basename(abs))))
      assert.ok(resolvable, side + ' 的前缀在磁盘上解析不到任何文件（空规则）: ' + rule.name + ' → ' + literal)
    }
  }
})

test('UT-DEP-01..08b 每条规则都能拦住构造出的负例（不是空规则）', () => {
  const negative: Record<string, Edge> = {
    'no-postprocess-writes-frames': {
      from: 'packages/engine/postprocess/src/mux.ts',
      to: 'packages/engine/runtime/src/index.ts',
      spec: '@framegantry/runtime'
    },
    'no-validator-mutates': {
      from: 'packages/engine/validator/src/scan.ts',
      to: 'packages/engine/compiler/src/index.ts',
      spec: '@framegantry/compiler'
    },
    'no-component-imports-runtime': {
      from: 'components/shots/open/src/index.ts',
      to: 'packages/engine/runtime/src/index.ts',
      spec: '@framegantry/runtime'
    },
    'no-layer-imports-gates': {
      from: 'packages/sdk/api/src/index.ts',
      to: 'packages/engine/gates/src/index.ts',
      spec: '@framegantry/gates'
    },
    'no-assets-see-project': {
      from: 'packages/engine/registry/src/loader.ts',
      to: 'packages/engine/schema/src/project.ts',
      spec: '@framegantry/schema/internal/project'
    },
    'no-sdk-imports-components': {
      from: 'packages/sdk/api/src/index.ts',
      to: 'components/shots/open/src/index.ts',
      spec: '../../../components/shots/open/src/index.ts'
    },
    'no-gates-import-sdk': {
      from: 'packages/engine/gates/src/index.ts',
      to: 'packages/sdk/api/src/index.ts',
      spec: '@framegantry/sdk'
    },
    'no-runtime-validator-cross': {
      from: 'packages/engine/runtime/src/index.ts',
      to: 'packages/engine/validator/src/scan.ts',
      spec: '@framegantry/validator'
    },
    'no-validator-imports-runtime': {
      from: 'packages/engine/validator/src/index.ts',
      to: 'packages/engine/runtime/src/index.ts',
      spec: '@framegantry/runtime'
    },
    'no-family-imports-downstream': {
      from: 'packages/engine/raster/src/browser.ts',
      to: 'packages/engine/compiler/src/index.ts',
      spec: '@framegantry/compiler'
    },
    'no-deep-package-imports': {
      from: 'packages/engine/compiler/src/index.ts',
      to: 'packages/engine/schema/src/plan.ts',
      spec: '@framegantry/schema/src/plan.ts'
    }
  }
  for (const rule of cfg.forbidden) {
    const edge = negative[rule.name]
    assert.ok(edge, '规则缺少负例: ' + rule.name)
    assert.equal(violates(rule, edge), true, rule.name + ' 没能拦住自己的负例')
  }
})
