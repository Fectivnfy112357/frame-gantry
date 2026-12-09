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

function resolveTarget(fromRel: string, spec: string): string | null {
  if (spec.startsWith('@render-sdk/')) {
    const pkg = spec.slice('@render-sdk/'.length).split('/')[0] as string
    return 'packages/' + pkg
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
  for (const dir of ['packages', 'components']) collect(join(root, dir), edges, '')
  const withTarget = edges.map((e) => ({
    ...e,
    to: resolveTarget('packages/' + e.from.replace(/^packages\//, ''), e.spec) ?? resolveTarget(e.from, e.spec) ?? ''
  }))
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
})

test('UT-DEP-01..08b 每条规则都能拦住构造出的负例（不是空规则）', () => {
  const negative: Record<string, Edge> = {
    'no-postprocess-writes-frames': {
      from: 'packages/postprocess/src/mux.ts',
      to: 'packages/runtime/src/index.ts',
      spec: '@render-sdk/runtime'
    },
    'no-validator-mutates': {
      from: 'packages/validator/src/scan.ts',
      to: 'packages/compiler/src/index.ts',
      spec: '@render-sdk/compiler'
    },
    'no-component-imports-runtime': {
      from: 'components/shots/open/src/index.ts',
      to: 'packages/runtime/src/index.ts',
      spec: '@render-sdk/runtime'
    },
    'no-layer-imports-gates': {
      from: 'packages/sdk/src/run.ts',
      to: 'packages/gates/src/index.ts',
      spec: '@render-sdk/gates'
    },
    'no-assets-see-project': {
      from: 'packages/registry/src/loader.ts',
      to: 'packages/schema/src/project.ts',
      spec: '@render-sdk/schema/internal/project'
    },
    'no-sdk-imports-components': {
      from: 'packages/sdk/src/run.ts',
      to: 'components/shots/open/src/index.ts',
      spec: '../../../components/shots/open/src/index.ts'
    },
    'no-gates-import-sdk': {
      from: 'packages/gates/src/index.ts',
      to: 'packages/sdk/src/run.ts',
      spec: '@render-sdk/sdk'
    },
    'no-runtime-validator-cross': {
      from: 'packages/runtime/src/index.ts',
      to: 'packages/validator/src/scan.ts',
      spec: '@render-sdk/validator'
    },
    'no-validator-imports-runtime': {
      from: 'packages/validator/src/index.ts',
      to: 'packages/runtime/src/index.ts',
      spec: '@render-sdk/runtime'
    }
  }
  for (const rule of cfg.forbidden) {
    const edge = negative[rule.name]
    assert.ok(edge, '规则缺少负例: ' + rule.name)
    assert.equal(violates(rule, edge), true, rule.name + ' 没能拦住自己的负例')
  }
})
