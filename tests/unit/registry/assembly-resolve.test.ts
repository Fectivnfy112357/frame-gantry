import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ASSEMBLY_VERSION } from '@framegantry/schema'
import type { AssemblyDoc } from '@framegantry/schema'
import { resolveAssembly } from '@framegantry/registry'

test('同次解析复用清单快照，下次解析可见文件修改', () => {
  const dir = fresh()
  const root = join(dir, 'components')
  const id = 'effect.sample'
  writeComponent(root, 'effects', 'sample', id, '1.0.0')
  const doc = docFor(Array.from({ length: 10 }, (_, i) => ({ path: 'item' + i, id, version: '1.0.0' })))
  const res = resolveAssembly(doc, { root: dir, packagedComponentRoot: root })
  assert.equal(res.components.length, 10)
  assert.equal(new Set(res.components.map((c) => c.manifest)).size, 1)
  writeComponent(root, 'effects', 'sample', id, '1.0.1')
  assert.equal(resolveAssembly(doc, { root: dir }).faults[0]?.code, 'E_ASM_VERSION_NOT_PINNED')
})

const root = fileURLToPath(new URL('../../../', import.meta.url))
const scratch = join(root, 'out/unit/assembly-roots')

function writeComponent(base: string, group: string, dir: string, id: string, version: string): void {
  const at = join(base, group, dir)
  mkdirSync(join(at, 'src'), { recursive: true })
  writeFileSync(
    join(at, 'manifest.json'),
    JSON.stringify({ id, version, manifestVersion: '1.2.0', granularity: 'effect', modality: 'dom' }, null, 2) + '\n'
  )
  writeFileSync(join(at, 'src/index.ts'), 'export default { mount() {}, drawAt() {} }\n')
}

function fresh(): string {
  rmSync(scratch, { recursive: true, force: true })
  mkdirSync(scratch, { recursive: true })
  return scratch
}

function docFor(components: Array<{ path: string; id: string; version: string }>, extras?: string[]): AssemblyDoc {
  return {
    assemblyVersion: ASSEMBLY_VERSION,
    composition: { id: 'assembly-resolve', width: 320, height: 180, fps: 30, durationFrames: 10, seed: 3 },
    theme: { base: 'dark-grid' },
    ...(extras ? { roots: { extras } } : {}),
    components: components.map((c) => ({
      path: c.path,
      component: { id: c.id, version: c.version },
      stage: 'dom' as const
    }))
  } as AssemblyDoc
}

test('UT 装配解析：项目根覆盖随包根，额外根只补充', () => {
  const base = fresh()
  const project = join(base, 'project')
  const packaged = join(base, 'packaged')
  const extra = join(project, 'extra-root')
  writeComponent(join(project, 'components'), 'effects', 'pulse', 'effect.pulse', '1.0.0')
  writeComponent(packaged, 'effects', 'pulse', 'effect.pulse', '1.0.0')
  writeComponent(extra, 'hud', 'status', 'hud.status', '1.0.0')

  const both = resolveAssembly(docFor([{ path: 'a', id: 'effect.pulse', version: '1.0.0' }]), {
    root: project,
    packagedComponentRoot: packaged
  })
  assert.equal(both.ok, true, JSON.stringify(both.faults))
  assert.equal(both.components[0]!.rootKind, 'project', '项目根提供时不该用随包那份')

  const withExtra = resolveAssembly(
    docFor(
      [
        { path: 'a', id: 'effect.pulse', version: '1.0.0' },
        { path: 'b', id: 'hud.status', version: '1.0.0' }
      ],
      [extra]
    ),
    { root: project, packagedComponentRoot: packaged }
  )
  assert.equal(withExtra.ok, true, JSON.stringify(withExtra.faults))
  assert.equal(withExtra.components[1]!.rootKind, 'extra')
  assert.ok(withExtra.roots.some((r) => r.kind === 'extra'))
  assert.ok(withExtra.roots.some((r) => r.kind === 'project'))
})

test('UT 装配解析：额外根与项目根同 id 即冲突，不静默遮蔽', () => {
  const base = fresh()
  const project = join(base, 'project')
  const extra = join(project, 'extra-root')
  writeComponent(join(project, 'components'), 'effects', 'pulse', 'effect.pulse', '1.0.0')
  writeComponent(extra, 'effects', 'pulse', 'effect.pulse', '1.0.0')
  const out = resolveAssembly(docFor([{ path: 'a', id: 'effect.pulse', version: '1.0.0' }], [extra]), {
    root: project
  })
  assert.equal(out.ok, false)
  assert.equal(out.faults[0]!.code, 'E_ASM_ROOT_CONFLICT')
})

test('UT 装配解析：同一个根里两份同 id 即拒绝（不取第一个）', () => {
  const base = fresh()
  const project = join(base, 'project')
  writeComponent(join(project, 'components'), 'effects', 'pulse-a', 'effect.pulse', '1.0.0')
  writeComponent(join(project, 'components'), 'effects', 'pulse-b', 'effect.pulse', '1.0.0')
  const out = resolveAssembly(docFor([{ path: 'a', id: 'effect.pulse', version: '1.0.0' }]), { root: project })
  assert.equal(out.ok, false)
  assert.equal(out.faults[0]!.code, 'E_ASM_ROOT_DUPLICATE')
})

test('UT 装配解析：版本不符不回落（目录版本不顶替声明版本）', () => {
  const base = fresh()
  const project = join(base, 'project')
  writeComponent(join(project, 'components'), 'effects', 'pulse', 'effect.pulse', '1.0.0')
  const out = resolveAssembly(docFor([{ path: 'a', id: 'effect.pulse', version: '2.0.0' }]), { root: project })
  assert.equal(out.ok, false)
  assert.equal(out.faults[0]!.code, 'E_ASM_VERSION_NOT_PINNED')
  assert.equal(out.faults[0]!.componentVersion, '2.0.0')
  assert.equal(out.faults[0]!.pointer, '/components/0/component')
})

test('UT 装配解析：夹具根只在显式允许时可用', () => {
  const base = fresh()
  const project = join(base, 'project')
  writeComponent(join(project, 'tests/fixtures/components'), 'effects', 'only-fixture', 'effect.fixture-only', '1.0.0')
  const doc = docFor([{ path: 'a', id: 'effect.fixture-only', version: '1.0.0' }])
  const production = resolveAssembly(doc, { root: project })
  assert.equal(production.ok, false)
  assert.equal(production.faults[0]!.code, 'E_ASM_FIXTURE_NOT_ALLOWED')
  const isolated = resolveAssembly(doc, { root: project, allowFixtureRoot: true })
  assert.equal(isolated.ok, true, JSON.stringify(isolated.faults))
  assert.equal(isolated.components[0]!.rootKind, 'fixture')
})

test('UT 装配解析：额外根必须在项目根内，缺失组件明确拒绝', () => {
  const base = fresh()
  const project = join(base, 'project')
  mkdirSync(join(project, 'components'), { recursive: true })
  const outside = join(base, 'outside')
  writeComponent(outside, 'hud', 'status', 'hud.status', '1.0.0')
  const out = resolveAssembly(docFor([{ path: 'a', id: 'hud.status', version: '1.0.0' }], [outside]), {
    root: project
  })
  assert.equal(out.ok, false)
  assert.equal(out.faults[0]!.code, 'E_ASM_ROOT_OUTSIDE')

  const missing = resolveAssembly(docFor([{ path: 'a', id: 'hud.none', version: '1.0.0' }]), { root: project })
  assert.equal(missing.ok, false)
  assert.equal(missing.faults[0]!.code, 'E_ASM_COMPONENT_MISSING')
})
