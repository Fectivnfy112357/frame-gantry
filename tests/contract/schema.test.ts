import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import Ajv from 'ajv'
import { PACKAGE_SCOPE } from '@render-sdk/schema'

const root = fileURLToPath(new URL('../../', import.meta.url))
const schemaDir = join(root, 'packages/schema/src/json-schema')

const sampleManifest = {
  manifestVersion: '1.0.0',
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
  walk(join(root, 'packages'))
  const hits = files.filter(
    (f) => !f.endsWith('naming.ts') && readFileSync(f, 'utf8').includes("'" + PACKAGE_SCOPE + "'")
  )
  assert.deepEqual(hits, [], '除 naming.ts 外不得出现包前缀字面量')

  for (const dir of readdirSync(join(root, 'packages'))) {
    const pkg = JSON.parse(readFileSync(join(root, 'packages', dir, 'package.json'), 'utf8'))
    assert.equal(pkg.name, PACKAGE_SCOPE + '/' + dir, 'package.json name 必须等于 PACKAGE_SCOPE + / + 目录名')
  }
})
