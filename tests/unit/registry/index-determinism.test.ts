import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeRegistryIndex } from '../../../packages/engine/registry/src/index-build.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))

function tmpRoot(name: string) {
  const dir = join(root, 'out/gates/index-det', name)
  rmSync(dir, { recursive: true, force: true })
  const comp = join(dir, 'src/components/shots/x')
  mkdirSync(comp, { recursive: true })
  writeFileSync(
    join(comp, 'manifest.json'),
    JSON.stringify({
      manifestVersion: '1.0.0',
      id: 'shot.x',
      version: '1.0.0',
      granularity: 'shot',
      modality: 'dom',
      inputs: [],
      children: null,
      themeTokens: { consumes: ['color.surface'], optional: [] },
      assets: [],
      license: { source: 'self', license: 'MIT', redistributable: true },
      timing: {},
      randomness: { usesSeed: false },
      acceptance: {},
      capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
      drawContract: { perFrameRender: true, awaitReady: true, deterministic: true },
      failureHints: {}
    })
  )
  return dir
}

const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')

test('P3-2 连续两次 registry:index 字节相同（generatedAt 不抖）', () => {
  const dir = tmpRoot('stable')
  const first = writeRegistryIndex(dir, 'src/components/registry/index.json', '2026-01-01T00:00:00.000Z')
  const h1 = sha(join(dir, 'src/components/registry/index.json'))
  const second = writeRegistryIndex(dir, 'src/components/registry/index.json', new Date().toISOString())
  const h2 = sha(join(dir, 'src/components/registry/index.json'))
  assert.equal(h1, h2, '条目没变时文件必须逐字节相同')
  assert.equal(second.generatedAt, first.generatedAt, 'generatedAt 应沿用上一次的值')
})

test('P3-2b 条目变化时才更新 generatedAt', () => {
  const dir = tmpRoot('changed')
  writeRegistryIndex(dir, 'src/components/registry/index.json', '2026-01-01T00:00:00.000Z')
  const comp2 = join(dir, 'src/components/shots/y')
  mkdirSync(comp2, { recursive: true })
  writeFileSync(
    join(comp2, 'manifest.json'),
    readFileSync(join(dir, 'src/components/shots/x/manifest.json'), 'utf8').replace('shot.x', 'shot.y')
  )
  const next = writeRegistryIndex(dir, 'src/components/registry/index.json', '2026-02-02T00:00:00.000Z')
  assert.equal(next.generatedAt, '2026-02-02T00:00:00.000Z')
  assert.equal(next.entries.length, 2)
})
