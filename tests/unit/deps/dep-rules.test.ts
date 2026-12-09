import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const cfg = require('../../../.dependency-cruiser.cjs') as {
  forbidden: Array<{ name: string; from: { path: string }; to: { path: string } }>
}
const root = fileURLToPath(new URL('../../../', import.meta.url))

/** M1 骨架搬迁后的源码根：内核包 + SDK + 组件库（与被测规则里的前缀一一对应）。 */
const SOURCE_ROOTS = ['src/engine', 'src/sdk', 'src/components']
const ENGINE_PACKAGES = [
  'schema',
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

/** 作用域名 → 磁盘目录。SDK 的两个包不在 src/engine 下，不能在映射里压成同一层。 */
function scopedPackageDir(pkg: string): string | null {
  if (ENGINE_PACKAGES.includes(pkg)) return 'src/engine/' + pkg
  if (pkg === 'sdk') return 'src/sdk/api'
  if (pkg === 'cli') return 'src/sdk/cli'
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

function violates(rule: { from: { path: string }; to: { path: string } }, edge: Edge): boolean {
  return new RegExp(rule.from.path).test(edge.from) && new RegExp(rule.to.path).test(edge.to)
}

test('UT-DEP-01..08 八条依赖规则：真实源码零违规', () => {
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
  // 8 条逻辑规则：第 8 条（runtime ↔ validator 双向禁入）在 depcruise 里必须拆成两条，
  // 因此配置文件有 9 个 forimed 项。
  assert.equal(cfg.forbidden.length, 9)
  const logical = new Set(
    cfg.forbidden.map((r) => (r.name === 'no-validator-imports-runtime' ? 'no-runtime-validator-cross' : r.name))
  )
  assert.equal(logical.size, 8)
  // 规则表不得残留搬迁前的路径前缀：磁盘上已经没有 packages/**，规则若还写旧前缀就是空规则
  for (const rule of cfg.forbidden) {
    assert.ok(!rule.from.path.includes('packages/'), 'from 仍在用旧前缀: ' + rule.name)
    assert.ok(!rule.to.path.includes('packages/'), 'to 仍在用旧前缀: ' + rule.name)
  }
})

test('UT-DEP-01..08b 每条规则都能拦住构造出的负例（不是空规则）', () => {
  const negative: Record<string, Edge> = {
    'no-postprocess-writes-frames': {
      from: 'src/engine/postprocess/src/mux.ts',
      to: 'src/engine/runtime/src/index.ts',
      spec: '@framegantry/runtime'
    },
    'no-validator-mutates': {
      from: 'src/engine/validator/src/scan.ts',
      to: 'src/engine/compiler/src/index.ts',
      spec: '@framegantry/compiler'
    },
    'no-component-imports-runtime': {
      from: 'src/components/shots/open/src/index.ts',
      to: 'src/engine/runtime/src/index.ts',
      spec: '@framegantry/runtime'
    },
    'no-layer-imports-gates': {
      from: 'src/sdk/api/src/run.ts',
      to: 'src/engine/gates/src/index.ts',
      spec: '@framegantry/gates'
    },
    'no-assets-see-project': {
      from: 'src/engine/registry/src/loader.ts',
      to: 'src/engine/schema/src/project.ts',
      spec: '@framegantry/schema/internal/project'
    },
    'no-sdk-imports-components': {
      from: 'src/sdk/api/src/run.ts',
      to: 'src/components/shots/open/src/index.ts',
      spec: '../../../components/shots/open/src/index.ts'
    },
    'no-gates-import-sdk': {
      from: 'src/engine/gates/src/index.ts',
      to: 'src/sdk/api/src/run.ts',
      spec: '@framegantry/sdk'
    },
    'no-runtime-validator-cross': {
      from: 'src/engine/runtime/src/index.ts',
      to: 'src/engine/validator/src/scan.ts',
      spec: '@framegantry/validator'
    },
    'no-validator-imports-runtime': {
      from: 'src/engine/validator/src/index.ts',
      to: 'src/engine/runtime/src/index.ts',
      spec: '@framegantry/runtime'
    }
  }
  for (const rule of cfg.forbidden) {
    const edge = negative[rule.name]
    assert.ok(edge, '规则缺少负例: ' + rule.name)
    assert.equal(violates(rule, edge), true, rule.name + ' 没能拦住自己的负例')
  }
})
