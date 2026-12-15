import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import Ajv from 'ajv'
import { PACKAGE_SCOPE, projectSchema } from '@framegantry/schema'

const root = fileURLToPath(new URL('../../', import.meta.url))
const schemaDir = join(root, 'packages/engine/schema/src/json-schema')

const sampleManifest = {
  manifestVersion: '1.2.0',
  id: 'shot.open',
  version: '1.0.0',
  granularity: 'shot',
  modality: 'dom',
  inputs: [{ name: 'label', type: 'text', required: false, maxLength: 24 }],
  children: null,
  themeTokens: { consumes: ['color.surface'], optional: [] },
  assets: [],
  license: { source: 'self', license: 'MIT', redistributable: true },
  timing: { durationFrames: 24, cutPointsDeclared: [] },
  randomness: { usesSeed: false },
  acceptance: {
    colorDeviation: {
      sampleRegions: [
        {
          id: 'r',
          frames: 'all',
          rect: { x: 0, y: 0, width: 8, height: 8 },
          expect: { kind: 'solid', token: 'color.surface' }
        }
      ]
    }
  },
  capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
  drawContract: { perFrameRender: true, awaitReady: true, deterministic: true },
  failureHints: {}
}

test('CT-SCHEMA-01 手写 sample 能过落盘 JSON Schema；改一个枚举值必须失败', () => {
  const ajv = new Ajv({ strict: false, allErrors: true })
  const schema = JSON.parse(readFileSync(join(schemaDir, 'manifest.schema.json'), 'utf8'))
  const validate = ajv.compile(schema)
  assert.equal(validate(sampleManifest), true, JSON.stringify(validate.errors))
  const bad = { ...sampleManifest, granularity: 'sprite' }
  assert.equal(validate(bad), false, '非法 granularity 必须被机器可校验 schema 拒绝')
})

test('CT-SCHEMA-01b project.schema.json 也能拒绝未知字段', () => {
  const ajv = new Ajv({ strict: false, allErrors: true })
  const schema = JSON.parse(readFileSync(join(schemaDir, 'project.schema.json'), 'utf8'))
  const validate = ajv.compile(schema)
  const ok = { id: 'x', fps: 24, width: 320, height: 240, durationFrames: 24, seed: 7, theme: { base: 'dark-grid' } }
  assert.equal(validate(ok), true, JSON.stringify(validate.errors))
  assert.equal(validate({ ...ok, nope: 1 }), false)
})

test('项目 JSON Schema 与运行时一致校验多层子节点结果引用', () => {
  const schema = JSON.parse(readFileSync(join(schemaDir, 'project.schema.json'), 'utf8'))
  const validate = new Ajv({ strict: false, allErrors: true }).compile(schema)
  const ref = { instancePath: 'shot', objectId: 'person', resultName: 'hand' }
  const node = (id: string) => ({ id, component: { id: 'shot.open', version: '1.0.0' } })
  const project = {
    id: 'x',
    fps: 24,
    width: 320,
    height: 240,
    durationFrames: 24,
    seed: 7,
    theme: { base: 'dark-grid' },
    timeline: [
      {
        ...node('root'),
        children: [{ ...node('child'), children: [{ ...node('leaf'), resultRefs: { target: ref } }] }]
      }
    ]
  }
  assert.equal(projectSchema.safeParse(project).success, true)
  assert.equal(validate(project), true, JSON.stringify(validate.errors))
  const leaf = project.timeline[0]!.children[0]!.children[0]!
  leaf.resultRefs.target = { ...ref, extra: true } as typeof ref
  assert.equal(projectSchema.safeParse(project).success, false)
  assert.equal(validate(project), false, '递归子节点不得绕过结果引用字段校验')
})

test('CT-SCHEMA-09 包前缀只在 naming.ts 出现一次；package.json name 与常量一致', () => {
  const files: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      if (name.name === 'node_modules' || name.name === 'json-schema') continue
      const p = join(dir, name.name)
      if (name.isDirectory()) walk(p)
      else if (name.name.endsWith('.ts')) files.push(p)
    }
  }
  // M4 骨架搬迁：内核包在 packages/engine/，SDK 在 packages/sdk/。两处都要扫，且必须真扫到包——
  // 目录扫空会让下面的 deepEqual 空过，把「改名没覆盖到」变成静默变绿。
  const PKG_ROOTS = ['packages/engine', 'packages/sdk']
  for (const pkgRoot of PKG_ROOTS) walk(join(root, pkgRoot))
  const hits = files.filter(
    (f) => !f.endsWith('naming.ts') && readFileSync(f, 'utf8').includes("'" + PACKAGE_SCOPE + "'")
  )
  assert.deepEqual(hits, [], '除 naming.ts 外不得出现包前缀字面量')

  const pkgs: Array<{ dir: string; file: string }> = []
  for (const pkgRoot of PKG_ROOTS) {
    for (const d of readdirSync(join(root, pkgRoot), { withFileTypes: true })) {
      if (!d.isDirectory()) continue
      const file = join(root, pkgRoot, d.name, 'package.json')
      if (existsSync(file)) pkgs.push({ dir: d.name, file })
    }
  }
  assert.equal(pkgs.length, 14, '必须真扫到 14 个包（packages/engine 12 + packages/sdk 2）')
  // 目录名不总等于包名：packages/sdk/api 里的包仍叫 @framegantry/sdk（改名口径是旧作用域 → @framegantry/*）。
  const PKG_NAME_OF_DIR: Record<string, string> = { api: 'sdk', cli: 'cli' }
  for (const { dir, file } of pkgs) {
    const pkg = JSON.parse(readFileSync(file, 'utf8'))
    const pkgName = PKG_NAME_OF_DIR[dir] ?? dir
    assert.equal(pkg.name, PACKAGE_SCOPE + '/' + pkgName, 'package.json name 必须等于 PACKAGE_SCOPE + / + 包名')
  }
})
