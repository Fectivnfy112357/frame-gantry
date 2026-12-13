import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const PKG_GROUPS = ['packages/engine', 'packages/sdk']

interface Pkg {
  name: string
  dir: string
  exports: Record<string, unknown>
}

function workspacePackages(): Pkg[] {
  const out: Pkg[] = []
  for (const group of PKG_GROUPS) {
    for (const e of readdirSync(join(root, group), { withFileTypes: true })) {
      if (!e.isDirectory()) continue
      const dir = join(root, group, e.name)
      const manifest = join(dir, 'package.json')
      if (!existsSync(manifest)) continue
      const json = JSON.parse(readFileSync(manifest, 'utf8')) as {
        name: string
        exports?: Record<string, unknown>
      }
      out.push({ name: json.name, dir, exports: json.exports ?? {} })
    }
  }
  return out
}

const packages = workspacePackages()

/** 导入声明里的所有包作用域 specifier（含 import() 动态导入）。 */
function collectSpecifiers(dir: string, acc: string[]): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === '.worktrees') continue
      collectSpecifiers(p, acc)
    } else if (e.name.endsWith('.ts') || e.name.endsWith('.mjs') || e.name.endsWith('.mts')) {
      const text = readFileSync(p, 'utf8')
      for (const m of text.matchAll(/from '(@framegantry\/[^']+)'/g)) acc.push(m[1] as string)
      for (const m of text.matchAll(/import\('(@framegantry\/[^']+)'\)/g)) acc.push(m[1] as string)
    }
  }
  return acc
}

/** '@framegantry/gates/pre/slot-values' → { pkg: '@framegantry/gates', sub: './pre/slot-values' } */
function splitSpecifier(spec: string): { pkg: string; sub: string | null } {
  const rest = spec.slice('@framegantry/'.length)
  const at = rest.indexOf('/')
  if (at < 0) return { pkg: spec, sub: null }
  return { pkg: '@framegantry/' + rest.slice(0, at), sub: '.' + rest.slice(at) }
}

function specifierFor(pkg: string, exportsKey: string): string {
  return exportsKey === '.' ? pkg : pkg + exportsKey.slice(1)
}

test('UT-EXPORTS-01 每个工作区包的 exports 是显式白名单：无通配、有 . 入口、条目都指向存在的文件', () => {
  assert.ok(packages.length >= 11, 'workspace packages: ' + packages.length)
  for (const p of packages) {
    const keys = Object.keys(p.exports)
    assert.ok(keys.includes('.'), p.name + ': exports 缺 . 入口')
    for (const key of keys) {
      assert.ok(!key.includes('*'), p.name + ': exports 含通配键 ' + key)
      const target = p.exports[key]
      assert.equal(typeof target, 'string', p.name + ': exports[' + key + '] 必须是字符串')
      assert.ok(existsSync(join(p.dir, target as string)), p.name + ': exports[' + key + '] 指向不存在的文件 ' + target)
    }
  }
})

test('UT-EXPORTS-02 仓内所有 @framegantry/<pkg>/<sub> 导入都在该包 exports 白名单内', () => {
  const specs = [
    ...collectSpecifiers(join(root, 'packages'), []),
    ...collectSpecifiers(join(root, 'components'), []),
    ...collectSpecifiers(join(root, 'src'), []),
    ...collectSpecifiers(join(root, 'tests'), [])
  ]
  assert.ok(specs.length > 200, '扫描到的包作用域导入数异常: ' + specs.length)
  const byName = new Map(packages.map((p) => [p.name, p]))
  const offenders: string[] = []
  for (const spec of specs) {
    const { pkg, sub } = splitSpecifier(spec)
    if (sub === null) continue
    const p = byName.get(pkg)
    if (!p) {
      offenders.push(spec + '（未知包）')
      continue
    }
    if (!Object.prototype.hasOwnProperty.call(p.exports, sub)) offenders.push(spec)
  }
  assert.deepEqual([...new Set(offenders)], [], '白名单外的深层导入：' + [...new Set(offenders)].join(', '))
})

test('UT-EXPORTS-03 白名单外的子路径导入被 Node 拒绝（含「文件存在但未导出」）', async () => {
  const cases = [
    // 文件确实存在于包里，但没进白名单
    '@framegantry/gates/pre/project-schema',
    '@framegantry/gates/probe/browser-backend',
    '@framegantry/schema/src/plan.ts',
    // 曾经通配可用的形态：既有别名子路径不复存在
    '@framegantry/schema/plan'
  ]
  for (const spec of cases) {
    await assert.rejects(
      () => import(spec),
      (err: NodeJS.ErrnoException) => {
        assert.equal(err.code, 'ERR_PACKAGE_PATH_NOT_EXPORTED', spec + ' 应以 ERR_PACKAGE_PATH_NOT_EXPORTED 拒绝')
        return true
      }
    )
  }
})

test('UT-EXPORTS-04 白名单内的入口仍然可用（. 与每一条显式子路径都能真导入）', async () => {
  const failures: string[] = []
  let loaded = 0
  for (const p of packages) {
    for (const key of Object.keys(p.exports)) {
      const spec = specifierFor(p.name, key)
      try {
        const mod = (await import(spec)) as Record<string, unknown>
        assert.equal(typeof mod, 'object')
        loaded++
      } catch (err) {
        failures.push(spec + ': ' + (err as Error).message)
      }
    }
  }
  assert.deepEqual(failures, [])
  const expected = packages.reduce((n, p) => n + Object.keys(p.exports).length, 0)
  assert.equal(loaded, expected, '每个白名单入口都应导入成功')
})

test('UT-EXPORTS-05 深层导入不是靠 tsconfig paths 绕过的（paths 只映射包根，不映射子路径）', () => {
  const raw = readFileSync(join(root, 'tsconfig.json'), 'utf8')
  const jsonc = raw
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
  const ts = JSON.parse(jsonc) as { compilerOptions?: { paths?: Record<string, string[]> } }
  const paths = ts.compilerOptions?.paths ?? {}
  const keys = Object.keys(paths)
  assert.ok(keys.includes('@framegantry/*'), 'tsconfig paths 必须包含包作用域通配入口')
  assert.deepEqual(
    paths['@framegantry/sdk'],
    ['packages/sdk/api/src/index.ts'],
    'SDK 根 alias 只用于让当前 checkout 的包入口参与 typecheck'
  )
  for (const key of keys) {
    assert.ok(
      key === '@framegantry/*' || /^@framegantry\/[^/]+$/.test(key),
      'paths 只能映射包根，不能映射子路径：' + key
    )
    for (const target of paths[key] ?? []) {
      assert.ok(
        target.endsWith('/src/index.ts') || target.endsWith('/index.ts'),
        'paths 只能映射到包入口，不能映射到子路径：' + target
      )
    }
  }
  // 反向证据：同一解析器对白名单外子路径解析失败（paths 没有把它救回来）
  assert.throws(() => import.meta.resolve('@framegantry/gates/pre/project-schema'), {
    code: 'ERR_PACKAGE_PATH_NOT_EXPORTED'
  })
  // 正向证据：包根解析到该包自己的 src 入口
  const resolved = import.meta.resolve('@framegantry/gates')
  assert.ok(
    resolved.endsWith('/packages/engine/gates/src/index.ts'),
    '包根应解析到 packages/engine/gates/src/index.ts: ' + resolved
  )
})
