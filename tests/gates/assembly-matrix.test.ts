import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pooledSpawn } from '../helpers/render-lock.ts'
import { parseThemeViolations } from '@framegantry/runtime'
import { scanSequence, openFrameSource } from '@framegantry/validator'
const root = fileURLToPath(new URL('../../', import.meta.url))
const read = (name: string) => JSON.parse(readFileSync(join(root, name), 'utf8'))
const registry = read('components/registry/index.json').entries as Array<{
  id: string
  modality: string
  version: string
}>
// HyperFrames 共享全局渲染锁，矩阵串行以免把排队时间计作帧超时。
const matrix = read('tests/fixtures/assembly-matrix.json') as Array<{
  component: string
  width: number
  height: number
  frames: number
  slots1?: object
  slots2?: object
}>
for (const row of matrix) {
  test('CT-ASM-MATRIX-01 ' + row.component + ' 双主题双输入逐帧检查', async () => {
    const entry = registry.find((e) => e.id === row.component)
    assert.ok(entry)
    for (const seed of [7, 11]) {
      const digests = new Set<string>()
      const firstFrames = new Set<string>()
      for (const base of ['dark-grid', 'light-editorial']) {
        const id: string = entry.id.replace('.', '-') + '-' + seed + '-' + base
        const outDir = join(root, 'out/gates/assembly', id)
        mkdirSync(outDir, { recursive: true })
        const file = join(outDir, 'assembly.json')
        const doc = {
          assemblyVersion: 'qpa/1.1.0',
          composition: { id, fps: 24, width: row.width, height: row.height, durationFrames: row.frames, seed },
          theme: { base },
          components: [
            {
              path: 'main',
              stage: entry.modality === 'mixed' ? 'pixi' : entry.modality,
              component: { id: entry.id, version: entry.version },
              startFrame: 0,
              durationFrames: row.frames,
              slots: seed === 7 ? row.slots1 : row.slots2
            }
          ]
        }
        writeFileSync(file, JSON.stringify(doc))
        const res = await pooledSpawn(
          process.execPath,
          ['packages/sdk/cli/src/index.ts', 'render', '--assembly', file, '--out', outDir, '--json'],
          { cwd: root, encoding: 'utf8', timeout: 300000 }
        )
        assert.equal(res.status, 12, String(res.stderr))
        const payload = JSON.parse(String(res.stdout).trim().split('\n').at(-1)!)
        assert.equal(payload.frames, row.frames)
        assert.equal(payload.deliverable, false)
        const frames = openFrameSource(payload.framesDir).frames
        assert.equal(frames.length, row.frames)
        const stats = scanSequence(frames)
        assert.ok(
          stats.frames.some((f) => f.meanLuma > 0),
          id
        )
        firstFrames.add(stats.frames[0]!.pixelSha256)
        const log = readFileSync(join(outDir, 'hyperframes.log'), 'utf8')
        assert.deepEqual(parseThemeViolations(log), [], id)
        if (entry.id === 'shot.game-race') {
          const m = log.match(/__renderSdk:scene-game (\{[^\n]*\})/)
          assert.ok(m)
          digests.add(JSON.parse(m[1]!).digest)
        }
      }
      if (entry.id === 'shot.game-race') assert.equal(digests.size, 1)
      if (entry.id === 'layout.two-column') assert.equal(firstFrames.size, 2)
    }
  })
}
