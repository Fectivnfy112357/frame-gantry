import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ComponentRootError,
  findComponentDir,
  listComponents,
  listComponentsIn,
  loadManifest,
  loadManifestSet,
  resolveComponentRoots
} from '@framegantry/registry'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const rootA = 'tests/fixtures/component-roots/root-a'
const p4Shells = 'tests/fixtures/component-roots/primitive-shells'
const scratch = join(root, 'out/unit/registry-roots')

function freshScratch(): string {
  rmSync(scratch, { recursive: true, force: true })
  mkdirSync(scratch, { recursive: true })
  return scratch
}

function writeComponent(rootAbs: string, group: string, dir: string, id: string): void {
  const p = join(rootAbs, group, dir)
  mkdirSync(join(p, 'src'), { recursive: true })
  writeFileSync(
    join(p, 'manifest.json'),
    JSON.stringify({ id, version: '1.0.0', granularity: 'hud', modality: 'dom' }, null, 2) + '\n'
  )
  writeFileSync(join(p, 'src/index.ts'), 'export default { mount() {}, drawAt() {} }\n')
}

const codeOf = (fn: () => unknown): string => {
  try {
    fn()
  } catch (err) {
    return (err as ComponentRootError).code
  }
  return 'NO_THROW'
}

test('UT-REG-ROOT-01 项目级自定义根参与按 id 解析，且不进库成员枚举', () => {
  const resolved = resolveComponentRoots(root, [rootA])
  assert.equal(resolved.length, 1)
  const dir = findComponentDir(root, 'hud.local-badge', [rootA])
  assert.ok(dir && existsSync(join(dir, 'manifest.json')), 'custom root component must resolve')
  const m = loadManifest(root, 'hud.local-badge', [rootA])
  assert.equal(m?.id, 'hud.local-badge')
  // 不给根时同一个 id 解析不到：自定义根是显式入口，不是隐式扫描
  assert.equal(findComponentDir(root, 'hud.local-badge'), null)
  // 索引口径不变：listComponents 只扫生产根
  const library = listComponents(root).map((c) => c.id)
  assert.ok(!library.includes('hud.local-badge'), 'custom root must not become a library member')
  assert.ok(
    listComponentsIn(resolved).some((c) => c.id === 'hud.local-badge'),
    'listComponentsIn must see it'
  )
})

test('UT-REG-ROOT-02 同一个 id 在多处出现时显式冲突，不静默遮蔽', () => {
  const s = freshScratch()
  // 与库内组件同名
  const extra = join(s, 'extra')
  writeComponent(join(s, 'components'), 'hud', 'subtitle-bar', 'hud.subtitle-bar')
  writeComponent(extra, 'hud', 'subtitle-bar', 'hud.subtitle-bar')
  assert.equal(
    codeOf(() => findComponentDir(s, 'hud.subtitle-bar', [extra])),
    'E_COMPONENT_ID_CONFLICT'
  )
  // 两个自定义根提供同一个 id
  const s2 = join(s, 'second')
  writeComponent(s2, 'hud', 'local-badge', 'hud.local-badge')
  assert.equal(
    codeOf(() => findComponentDir(root, 'hud.local-badge', [rootA, s2])),
    'E_COMPONENT_ID_CONFLICT'
  )
})

test('UT-REG-ROOT-03 非法根各有明确错误码（不存在/非目录/库内部/未知分组/重复声明）', () => {
  const s = freshScratch()
  assert.equal(
    codeOf(() => resolveComponentRoots(root, [join(s, 'nope')])),
    'E_COMPONENT_ROOT_MISSING'
  )
  writeComponent(s, 'hud', 'x', 'hud.x')
  assert.equal(
    codeOf(() => resolveComponentRoots(root, [join(s, 'hud/x/manifest.json')])),
    'E_COMPONENT_ROOT_NOT_DIR'
  )
  assert.equal(
    codeOf(() => {
      mkdirSync(join(s, 'components/atoms'), { recursive: true })
      return resolveComponentRoots(s, ['components/atoms'])
    }),
    'E_COMPONENT_ROOT_INSIDE_LIBRARY'
  )
  const badGroup = join(s, 'bad-group')
  mkdirSync(join(badGroup, 'widgets'), { recursive: true })
  assert.equal(
    codeOf(() => resolveComponentRoots(root, [badGroup])),
    'E_COMPONENT_ROOT_GROUP_UNKNOWN'
  )
  assert.equal(
    codeOf(() => resolveComponentRoots(root, [rootA, rootA])),
    'E_COMPONENT_ROOT_DUPLICATE'
  )
})

test('UT-REG-ROOT-04 loadManifestSet 走自定义根，missing 为空；缺失时仍如实报告', () => {
  const nodes = [
    {
      id: 'badge',
      component: { id: 'hud.local-badge', version: '1.0.0' },
      startFrame: 0,
      durationFrames: 4,
      slots: {}
    }
  ]
  const withRoot = loadManifestSet(root, nodes as never, [rootA])
  assert.deepEqual(withRoot.missing, [])
  assert.equal(withRoot.set.size, 1)
  const without = loadManifestSet(root, nodes as never)
  assert.deepEqual(without.missing, ['hud.local-badge'])
  assert.equal(without.set.size, 0)
})

test('UT-REG-ROOT-07 package components supplement the project root while project components override same ids', () => {
  const s = freshScratch()
  const packagedComponents = join(s, 'provided-components')
  writeComponent(join(s, 'components'), 'layouts', 'title-card', 'layout.title-card')
  writeComponent(packagedComponents, 'hud', 'package-only', 'hud.package-only')
  writeComponent(packagedComponents, 'layouts', 'title-card', 'layout.title-card')

  assert.equal(
    findComponentDir(s, 'layout.title-card', [], packagedComponents),
    join(s, 'components/layouts/title-card'),
    'project components/ must override the packaged copy with the same id'
  )
  assert.equal(
    findComponentDir(s, 'hud.package-only', [], packagedComponents),
    join(packagedComponents, 'hud/package-only'),
    'components absent from the project must resolve from the installed package'
  )

  const nodes = [
    {
      id: 'title',
      component: { id: 'layout.title-card', version: '1.0.0' },
      startFrame: 0,
      durationFrames: 4,
      slots: {}
    },
    {
      id: 'extra',
      component: { id: 'hud.package-only', version: '1.0.0' },
      startFrame: 4,
      durationFrames: 4,
      slots: {}
    }
  ]
  const resolved = loadManifestSet(s, nodes as never, [], packagedComponents)
  assert.deepEqual(resolved.missing, [])
  assert.equal(resolved.set.size, 2)
})

test('UT-REG-ROOT-05 assets 不在分组白名单：资产是清单路径，不是组件分组', async () => {
  const loader = await import('@framegantry/registry')
  assert.ok(!loader.COMPONENT_GROUPS.includes('assets'), 'assets must not be a component group')
  const s = freshScratch()
  mkdirSync(join(s, 'assets'), { recursive: true })
  assert.equal(
    codeOf(() => resolveComponentRoots(root, [s])),
    'E_COMPONENT_ROOT_GROUP_UNKNOWN'
  )
})

test('UT-REG-ROOT-06 P4 薄壳仅在自定义根可发现并消费注入能力', async () => {
  const ids = ['shared.camera-shell', 'shared.raster-shell', 'shared.shape-shell']
  const roots = resolveComponentRoots(root, [p4Shells])
  assert.deepEqual(
    listComponentsIn(roots)
      .map((c) => c.id)
      .sort(),
    ids
  )
  const production = listComponents(root).map((c) => c.id)
  for (const id of ids) {
    assert.ok(!production.includes(id), id + ' must stay out of the production component root/index')
    assert.ok(findComponentDir(root, id, [p4Shells]))
    assert.equal(findComponentDir(root, id), null)
    assert.equal(loadManifest(root, id, [p4Shells])?.id, id)
  }

  const shapeCalls: unknown[] = []
  const shapeEl: Record<string, unknown> = {}
  const shape = (await import('../../fixtures/component-roots/primitive-shells/shared/shape-shell/src/index.ts'))
    .default
  shape.mount(shapeEl, {
    authoring: {
      solve: {
        shape: (spec: unknown) => {
          shapeCalls.push(spec)
          return { solved: true }
        }
      }
    }
  })
  assert.deepEqual(shapeCalls, [{}])
  assert.deepEqual(shapeEl.__p4Shape, { solved: true })

  const rasterCalls: unknown[] = []
  const rasterEl: Record<string, unknown> = {}
  const raster = (await import('../../fixtures/component-roots/primitive-shells/shared/raster-shell/src/index.ts'))
    .default
  raster.mount(rasterEl, {
    raster: {
      grid: (spec: unknown) => {
        rasterCalls.push(spec)
        return { grid: true }
      }
    }
  })
  assert.deepEqual(rasterCalls, [{}])
  assert.deepEqual(rasterEl.__p4Raster, { grid: true })

  const cameraCalls: unknown[] = []
  const cameraEl: Record<string, unknown> = {}
  const camera = (await import('../../fixtures/component-roots/primitive-shells/shared/camera-shell/src/index.ts'))
    .default
  camera.mount(cameraEl, {})
  camera.drawAt({
    el: cameraEl,
    authoring: {
      query: {
        camera: (query: unknown) => {
          cameraCalls.push(query)
          return { camera: 'queried' }
        }
      }
    }
  })
  assert.deepEqual(cameraCalls, [{}])
  assert.deepEqual(cameraEl.__p4Camera, { camera: 'queried' })
  assert.equal(Object.hasOwn(shapeEl, 'draw'), false)
  assert.equal(Object.hasOwn(rasterEl, 'draw'), false)
  assert.equal(Object.hasOwn(cameraEl, 'draw'), false)
})
