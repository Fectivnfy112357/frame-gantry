import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as pkg from '@framegantry/authoring'
import { authoring } from '@framegantry/authoring'
import { MEMBER_NAMES, catalogEntries } from '../../../packages/engine/authoring/src/catalog.ts'
import { install as installAuthoring } from '../../../packages/engine/authoring/src/vendor-entry.ts'
import { validateParams, type JsonSchema } from '../../../packages/engine/authoring/src/spec.ts'

const here = dirname(fileURLToPath(import.meta.url))
const pkgRoot = resolve(here, '../../../packages/engine/authoring')

test('UT-AUTHORING-049 ModelDoc 工具名单只从 MEMBER_NAMES 派生并经 vendor 注入', () => {
  const installed = installAuthoring({}) as { toolNames: readonly string[] }
  const expected = MEMBER_NAMES.filter((name) => /^(geo|form|path)\./.test(name))
  assert.deepEqual(installed.toolNames, expected)
  assert.ok(installed.toolNames.includes('geo.module'))
  assert.ok(!installed.toolNames.includes('camera.rig'))
})

/**
 * 核对公开成员、组合求解器、依赖边界与可组合的绘制行为。
 */

const sourceLineLimit = 1000
function checkSourceLength(file: string, source: string) {
  // 文件末尾的换行符结束当前行，不额外占一行。
  const lines = source.split('\n').length - Number(source.endsWith('\n') || !source)
  assert.ok(lines <= sourceLineLimit, `${file} 有 ${lines} 行，超过 ${sourceLineLimit} 行上限`)
}
test('造型源码允许恰好 1000 行，超过一行即拒绝', () => {
  for (const end of ['', '\n']) {
    const text = 'x\n'.repeat(999) + 'x' + end
    checkSourceLength('shape.ts', text)
    assert.throws(() => checkSourceLength('shape.ts', 'x\n' + text), /1001 行，超过 1000 行上限/)
  }
})

test(`UT-AUTHORING-000 包形态：5 个导出、5 个子目录、32 成员、单文件 ≤${sourceLineLimit} 行、跨族依赖 <3`, () => {
  const runtimeExports = Object.keys(pkg).sort()
  assert.deepEqual(
    runtimeExports,
    ['authoring', 'cameraSolve', 'motionSolve', 'shapeSolve', 'stageAssemble'],
    '包根恰好 5 个运行期导出；checkDoc 仅由 SDK 提供'
  )
  // 文档消费者：32 个求解成员之外，命名空间另有 4 个文档入口与 meta。
  // 它们**不进** MEMBER_NAMES 与 catalog.json，这里只列基础求解函数。
  const docConsumers = ['doc.character', 'doc.timeline', 'doc.camera', 'doc.subject', 'meta']
  assert.equal(Object.keys(authoring).length, 32 + docConsumers.length, '命名空间 = 32 求解 + 4 文档消费者 + meta')
  for (const name of MEMBER_NAMES) assert.ok(name in authoring, name + ' 必须在命名空间上')
  const extras = Object.keys(authoring).filter((k) => !(MEMBER_NAMES as readonly string[]).includes(k))
  assert.deepEqual(extras.sort(), [...docConsumers].sort(), '命名空间的额外键恰好是这 4 个')

  const dirs = readdirSync(join(pkgRoot, 'src'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
  assert.deepEqual(dirs, ['geometry', 'linkage', 'motion', 'shading', 'typography'], '5 个子目录')

  const files: string[] = []
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith('.ts')) files.push(p)
    }
  }
  walk(join(pkgRoot, 'src'))
  for (const file of files) {
    checkSourceLength(file.replace(pkgRoot + '/', ''), readFileSync(file, 'utf8'))
  }

  // 跨族依赖：只允许 schema 与 det
  const families = new Set<string>()
  for (const file of files) {
    for (const m of readFileSync(file, 'utf8').matchAll(/from '(@framegantry\/[a-z-]+)/g)) families.add(m[1] as string)
  }
  assert.deepEqual([...families].sort(), ['@framegantry/det', '@framegantry/schema'], '跨族依赖 2 个 < 3')
  assert.ok(statSync(pkgRoot).isDirectory())
})

test('UT-AUTHORING-000b 32 成员的参数面/默认值/错误码齐全，catalog.json 与源码一致', () => {
  const entries = catalogEntries()
  assert.equal(entries.length, 32)
  const dirs = new Set(['geometry', 'shading', 'linkage', 'typography', 'motion'])
  for (const spec of entries) {
    assert.match(spec.name, /^[a-z]+\.[a-z-]+$/)
    assert.ok(dirs.has(spec.dir), spec.name + ' 的子目录合法')
    assert.ok(['L0', 'L1', 'L2'].includes(spec.level))
    assert.equal(spec.params.type, 'object', spec.name + ' 的参数面是对象')
    assert.ok(spec.errors.length > 0, spec.name + ' 有具名错误')
    assert.ok(
      spec.errors.every((e) => e.startsWith('E_AUTHORING_')),
      spec.name + ' 的错误码前缀统一'
    )
    assert.equal(spec.since, '0.1.0')
    // 默认值只覆盖「可省略项」，所以按去掉 required 的参数面对账；点号写法（fit.maxAnchors）先展开成嵌套
    const nested: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(spec.defaults)) {
      const path = key.split('.')
      let cursor = nested
      for (const part of path.slice(0, -1)) {
        const next = (cursor[part] as Record<string, unknown> | undefined) ?? {}
        cursor[part] = next
        cursor = next
      }
      cursor[path[path.length - 1] as string] = value
    }
    const relaxed = JSON.parse(JSON.stringify(spec.params)) as { type?: string; properties?: Record<string, unknown> }
    const dropRequired = (node: Record<string, unknown>): void => {
      delete node.required
      delete node.branchGroups
      for (const child of Object.values((node.properties as Record<string, unknown>) ?? {}))
        dropRequired(child as Record<string, unknown>)
    }
    dropRequired(relaxed as Record<string, unknown>)
    const problems = validateParams(relaxed as JsonSchema, nested)
    assert.deepEqual(problems, [], spec.name + ' 的默认值能通过自己的参数面')
  }
  const generated = JSON.parse(readFileSync(join(pkgRoot, 'catalog.json'), 'utf8')) as {
    members: Array<Record<string, unknown>>
  }
  // 逐字段比对，而不是只比数量/名字：`params`/`defaults`/`errors` 任一漂移都必须红，
  // 否则 describe读到的是过期参数面而没人知道。
  const projected = entries.map((e) => ({
    name: e.name,
    dir: e.dir,
    summary: e.summary,
    level: e.level,
    since: e.since,
    params: e.params,
    defaults: e.defaults,
    errors: [...e.errors]
  }))
  assert.deepEqual(generated.members, projected, '生成物必须逐字段等于源码（改源码后跑 npm run authoring:catalog）')
})

test('UT-AUTHORING-000c 曲线、描边和相机轨迹均由对应的通用入口提供', () => {
  // form.bezier → form.path（bezier 分支）
  assert.equal(Object.keys(authoring).includes('form.bezier'), false)
  const viaBezier = authoring['form.path']({
    bezier: {
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 2 },
        { x: 2, y: 2 },
        { x: 3, y: 0 }
      ],
      segments: 4
    }
  })
  assert.equal(viaBezier.points.length, 5, 'form.path 的 bezier 分支承担原 form.bezier')
  // cel.outline → form.offset（stroke 模式）
  assert.equal(Object.keys(authoring).includes('cel.outline'), false)
  const stroke = authoring['form.offset']({
    path: [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 4, y: 4 },
      { x: 0, y: 4 }
    ],
    width: 1,
    role: 'shadow'
  })
  assert.equal(stroke.mode, 'stroke', 'form.offset 的 stroke 模式承担原 cel.outline')
  // camera.at → camera.path（s 为归一化弧长）
  assert.equal(Object.keys(authoring).includes('camera.at'), false)
  const pose = authoring['camera.path']({
    spline: {
      points: [
        [0, 0, 0],
        [10, 0, 0]
      ]
    },
    lookAt: { kind: 'point', at: [0, 0, 0] },
    s: 0.5
  })
  assert.ok(Math.abs(pose.position[0] - 5) < 1e-6, 'camera.path 的 s 承担原 camera.at 的弧长查询')
})
